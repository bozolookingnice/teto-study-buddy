/**
 * Companion model selector with a live Internet search.
 *
 * The search box is not a filter over a bundled list: every query goes to the
 * plugin backend, which asks Sketchfab for matching models and returns real
 * previews, creators and licences. Paging continues the same remote search
 * through Sketchfab's cursors.
 */
const SEARCH_DEBOUNCE_MS = 380;
const PAGE_SIZE = 4;

function el(tag, className = "", text = "") {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function safeHttpUrl(value) {
  try {
    const url = new URL(String(value));
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
  } catch {
    return null;
  }
}

function messageOf(error, fallback) {
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === "string" && error) return error;
  return fallback;
}

export function openModelSelector(app, { models = [] } = {}) {
  if (document.querySelector(".teto-models")) return null;
  const ctx = app.ctx;
  let handle;

  const content = (container, signal) => {
    const root = el("div", "teto-models");
    // Static markup only. Everything from the Internet is inserted with
    // textContent below so a model name can never inject markup.
    root.innerHTML = `<div class="teto-models__head">
        <strong>Model selector</strong>
        <span>Searches Sketchfab live as you type. The circle stays live.</span>
      </div>
      <label class="teto-models__searchbox">
        <span class="teto-models__searchicon" aria-hidden="true">⌕</span>
        <input class="teto-models__search" type="search" autocomplete="off" spellcheck="false"
          placeholder="Search the Internet: spongebob, dragon, anime, robot…"
          aria-label="Search 3D models on Sketchfab">
      </label>
      <div class="teto-models__filters" data-role="filters" role="group" aria-label="Filter results">
        <button type="button" data-filter="all" class="is-active">All</button>
        <button type="button" data-filter="downloadable">Free downloads</button>
        <button type="button" data-filter="animated">Animated</button>
      </div>
      <div class="teto-models__section">
        <h3>Saved / current</h3>
        <div data-role="installed" class="teto-models__list"></div>
      </div>
      <div class="teto-models__section teto-models__section--results">
        <div class="teto-models__resulthead">
          <h3 data-role="results-title">Popular online</h3>
          <span class="teto-models__count" data-role="count"></span>
        </div>
        <div data-role="catalog" class="teto-models__list" aria-live="polite"></div>
      </div>
      <div class="teto-models__actions">
        <label class="teto-btn teto-btn--ghost">Import VRM / GLB<input type="file" accept=".vrm,.glb,model/gltf-binary" hidden></label>
        <div class="teto-models__pager" data-role="pager" hidden>
          <button type="button" data-page="prev" aria-label="Previous page">‹</button>
          <span data-role="page">1</span>
          <button type="button" data-page="next" aria-label="Next page">›</button>
        </div>
        <span data-role="status" role="status" aria-live="polite" class="teto-models__status"></span>
      </div>`;

    const installed = root.querySelector('[data-role="installed"]');
    const catalog = root.querySelector('[data-role="catalog"]');
    const search = root.querySelector(".teto-models__search");
    const filters = root.querySelector('[data-role="filters"]');
    const status = root.querySelector('[data-role="status"]');
    const pager = root.querySelector('[data-role="pager"]');
    const pageLabel = root.querySelector('[data-role="page"]');
    const prevButton = pager.querySelector('[data-page="prev"]');
    const nextButton = pager.querySelector('[data-page="next"]');
    const title = root.querySelector('[data-role="results-title"]');
    const count = root.querySelector('[data-role="count"]');
    const file = root.querySelector('input[type="file"]');

    const state = {
      query: "",
      filter: "all",
      page: 0,
      cursors: [null],
      next: null,
      results: [],
      total: null,
      seq: 0,
      loading: false,
    };
    let debounce = 0;
    let disposed = false;

    const say = (text) => { status.textContent = text; };
    const plural = (n) => (n === 1 ? "model" : "models");

    /* Keep the dialog beside the companion circle instead of covering it. */
    let scroller = null;
    let panel = null;
    let oldPanel = null;
    let oldScroller = null;
    const applyPanel = () => {
      scroller = root.parentElement?.parentElement ?? null;
      panel = scroller?.parentElement ?? null;
      oldPanel = panel?.getAttribute("style") ?? null;
      oldScroller = scroller?.getAttribute("style") ?? null;
      if (panel) {
        Object.assign(panel.style, {
          position: "fixed", left: "16px", right: "auto", top: "16px",
          transform: "none", margin: "0", width: "520px", maxWidth: "520px",
          maxHeight: "calc(100dvh - 32px)",
        });
      }
      if (scroller) Object.assign(scroller.style, { overflow: "hidden", maxHeight: "none" });
    };
    const closePanelStyle = () => {
      if (panel && oldPanel !== null) panel.setAttribute("style", oldPanel);
      if (scroller && oldScroller !== null) scroller.setAttribute("style", oldScroller);
    };

    const use = (record) => {
      void app.setCompanionModel(record).then(() => {
        say(`${record.name || "Model"} is now in the circle.`);
        handle?.dispose();
      }).catch((error) => say(messageOf(error, "Could not use that model.")));
    };

    const renderInstalled = () => {
      installed.replaceChildren();
      const builtin = el("div", "teto-models__row");
      const builtinCopy = el("span");
      builtinCopy.append(el("strong", "", "Built-in Teto"), el("em", "", "Original circle portrait"));
      const builtinUse = el("button", "teto-btn teto-btn--small", "Use");
      builtinUse.addEventListener("click", () => { void app.useBuiltInCompanion().then(() => handle?.dispose()); });
      builtin.append(builtinCopy, builtinUse);
      installed.append(builtin);

      for (const record of models) {
        const row = el("div", "teto-models__row");
        const copy = el("span");
        copy.append(
          el("strong", "", record.name || "Model"),
          el("em", "", `${record.type === "vrm" ? "VRM" : "GLB"} · ${Math.round((record.size || record.blob?.size || 0) / 1024)} KB`),
        );
        const button = el("button", "teto-btn teto-btn--small", "Use");
        button.addEventListener("click", () => use(record));
        row.append(copy, button);
        installed.append(row);
      }
    };

    const renderSkeletons = () => {
      catalog.replaceChildren();
      for (let index = 0; index < PAGE_SIZE; index += 1) {
        const card = el("div", "teto-models__card teto-models__card--loading");
        card.append(el("span", "teto-models__preview teto-models__preview--empty"), el("span", "teto-models__skeleton"));
        catalog.append(card);
      }
    };

    const renderMessage = (text, { retry = false } = {}) => {
      catalog.replaceChildren();
      const box = el("div", "teto-models__message");
      box.append(el("p", "teto-models__empty", text));
      if (retry) {
        const button = el("button", "teto-btn teto-btn--small", "Try again");
        button.addEventListener("click", () => { void runSearch({ reset: true }); });
        box.append(button);
      }
      catalog.append(box);
    };

    const renderCard = (entry) => {
      const card = el("div", "teto-models__card");
      const preview = entry.preview ? safeHttpUrl(entry.preview) : null;
      let art;
      if (preview) {
        art = el("img", "teto-models__preview");
        art.src = preview;
        art.alt = `${entry.name} preview`;
        art.loading = "lazy";
        art.decoding = "async";
        art.addEventListener("error", () => {
          art.replaceWith(el("span", "teto-models__preview teto-models__preview--empty", "3D"));
        }, { once: true });
      } else {
        art = el("span", "teto-models__preview teto-models__preview--empty", "3D");
      }

      const copy = el("div", "teto-models__copy");
      copy.append(el("strong", "", entry.name));
      copy.append(el("em", "", `${entry.author} · ${entry.license}`));

      const badges = el("span", "teto-models__badges");
      if (entry.downloadable) badges.append(el("span", "teto-models__badge", "Free download"));
      if (entry.animated) badges.append(el("span", "teto-models__badge teto-models__badge--quiet", "Animated"));
      if (badges.childElementCount) copy.append(badges);

      const page = safeHttpUrl(entry.page);
      const button = el("button", "teto-btn teto-btn--small", page ? "Open" : "Unavailable");
      button.disabled = !page;
      button.addEventListener("click", () => {
        if (page) window.open(page, "_blank", "noopener,noreferrer");
      });
      copy.append(button);

      card.append(art, copy);
      if (page) {
        card.title = `${entry.name} on Sketchfab — double-click to open`;
        card.addEventListener("dblclick", () => window.open(page, "_blank", "noopener,noreferrer"));
      }
      return card;
    };

    const render = () => {
      title.textContent = state.query ? `Results for “${state.query}”` : "Popular online";
      count.textContent = state.loading ? "searching…" : state.results.length ? "on Sketchfab" : "";
      if (state.loading) return;

      catalog.replaceChildren();
      for (const entry of state.results) catalog.append(renderCard(entry));

      const showPager = state.page > 0 || Boolean(state.next);
      pager.hidden = !showPager;
      pageLabel.textContent = String(state.page + 1);
      prevButton.disabled = state.page === 0;
      nextButton.disabled = !state.next;
    };

    const runSearch = async ({ reset = false } = {}) => {
      if (disposed) return;
      if (reset) {
        state.page = 0;
        state.cursors = [null];
        state.next = null;
        state.results = [];
      }
      state.query = search.value.replace(/\s+/gu, " ").trim().slice(0, 80);
      state.seq += 1;
      const seq = state.seq;
      state.loading = true;
      const cursor = state.cursors[state.page] ?? null;
      renderSkeletons();
      render();
      say(state.query ? `Searching Sketchfab for “${state.query}”…` : "Loading popular models from Sketchfab…");

      try {
        const data = await ctx.call("models.search", {
          query: state.query,
          cursor,
          downloadable: state.filter === "downloadable",
          animated: state.filter === "animated",
        });
        if (disposed || seq !== state.seq) return;
        state.loading = false;
        state.results = Array.isArray(data?.results) ? data.results : [];
        state.next = typeof data?.next === "string" ? data.next : null;
        state.total = Number.isFinite(data?.total) ? data.total : null;
        if (!state.results.length) {
          renderMessage(state.query
            ? `Nothing on Sketchfab matches “${state.query}”${state.filter === "downloadable" ? " with a free download" : ""}. Try a different word.`
            : "Sketchfab did not return any models.");
          render();
          say("No results.");
          return;
        }
        render();
        say(state.query
          ? `${state.results.length} ${plural(state.results.length)} from Sketchfab${state.total ? ` · ${state.total.toLocaleString()} matches` : ""}.`
          : `Popular on Sketchfab. ${state.results.length} ${plural(state.results.length)}.`);
      } catch (error) {
        if (disposed || seq !== state.seq) return;
        state.loading = false;
        state.results = [];
        state.next = null;
        const message = messageOf(error, "The model search failed.");
        renderMessage(message, { retry: true });
        render();
        say(message);
      }
    };

    /* --------------------------------------------------------- interaction */

    search.addEventListener("input", () => {
      window.clearTimeout(debounce);
      debounce = window.setTimeout(() => { void runSearch({ reset: true }); }, SEARCH_DEBOUNCE_MS);
    });
    search.addEventListener("keydown", (event) => {
      if (event.key !== "Enter") return;
      event.preventDefault();
      window.clearTimeout(debounce);
      void runSearch({ reset: true });
    });
    search.addEventListener("search", () => { void runSearch({ reset: true }); });

    filters.addEventListener("click", (event) => {
      const button = event.target.closest("button[data-filter]");
      if (!button) return;
      state.filter = button.dataset.filter;
      for (const item of filters.querySelectorAll("button")) item.classList.toggle("is-active", item === button);
      void runSearch({ reset: true });
    });

    prevButton.addEventListener("click", () => {
      if (state.page === 0) return;
      state.page -= 1;
      void runSearch();
    });
    nextButton.addEventListener("click", () => {
      if (!state.next) return;
      state.page += 1;
      state.cursors[state.page] = state.next;
      void runSearch();
    });

    file.addEventListener("change", async () => {
      const chosen = file.files?.[0];
      file.value = "";
      if (!chosen) return;
      try {
        say(`Saving ${chosen.name}…`);
        const record = await app.importHavenModel(chosen);
        await app.setCompanionModel(record);
        handle?.dispose();
      } catch (error) {
        say(messageOf(error, "Import failed."));
      }
    });

    renderInstalled();
    container.append(root);
    requestAnimationFrame(applyPanel);
    void runSearch({ reset: true });

    const dispose = () => {
      disposed = true;
      window.clearTimeout(debounce);
      state.seq += 1;
      closePanelStyle();
      root.remove();
    };
    signal.addEventListener("abort", dispose, { once: true });
    return dispose;
  };

  handle = ctx.ui.openDialog({ title: "Model selector", content }, { signal: app.activationSignal });
  return handle;
}

// Older callers import openModelLibrary; keep both names working.
export const openModelLibrary = openModelSelector;
