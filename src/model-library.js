/** Searchable model selector with real online SpongeBob models. */
const MODELS = [
  {
    id: "spongeboob",
    name: "Spongebob (Poly Pizza)",
    tags: "spongebob sponge bob squarepants bikini bottom low poly",
    preview: "https://static.poly.pizza/c4c9b7db-fa62-4249-825b-db9406a75588.webp",
    url: "https://static.poly.pizza/c4c9b7db-fa62-4249-825b-db9406a75588.glb",
    page: "https://poly.pizza/m/fNyDdkUVVd1",
    license: "CC-BY 3.0 · Justin Galvez",
    source: "Poly Pizza",
  },
  {
    id: "lowpoly-sketchfab",
    name: "Low-Poly SpongeBob",
    tags: "spongebob sponge bob squarepants rigged low poly",
    preview: "https://media.sketchfab.com/models/1788ef9b785245dd9e2a6628ad01399c/thumbnails/5a5d31ce54434152be9f3f52c402a021/c5cc5292713a470c9ed49588e94b666a.jpeg",
    page: "https://sketchfab.com/3d-models/low-poly-spongebob-squarepants-1788ef9b785245dd9e2a6628ad01399c",
    license: "Free Standard · MR.Sasiska",
    source: "Sketchfab",
  },
  {
    id: "spongebob-squarepants",
    name: "SpongeBob SquarePants",
    tags: "spongebob sponge bob squarepants character",
    preview: "https://media.sketchfab.com/models/f38359179da1439c9a9b42aac1116b10/thumbnails/0ac162e34b3c4af6992c33ee8fc960f9/80cdb45e56d5445ab1a044bf2c69bd20.jpeg",
    page: "https://sketchfab.com/3d-models/f38359179da1439c9a9b42aac1116b10",
    license: "CC Attribution",
    source: "Sketchfab",
  },
  {
    id: "the-spongebob",
    name: "The SpongeBob Squarepants",
    tags: "spongebob sponge bob squarepants character",
    preview: "https://media.sketchfab.com/models/74e87e0af5b2495792d8068d561fd816/thumbnails/6bdf29fd45b246938ba7f0f7ab0ae95f/f61ef16681fc4200b00f2bf4a5b01c46.jpeg",
    page: "https://sketchfab.com/3d-models/74e87e0af5b2495792d8068d561fd816",
    license: "CC Attribution",
    source: "Sketchfab",
  },
];

function el(tag, className = "", text = "") {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

export function openModelSelector(app, { models = [] } = {}) {
  const ctx = app.ctx;
  let handle;
  const content = (container, signal) => {
    app.floatingHead?.setSuppressed(true);
    const root = el("div", "teto-models");
    root.innerHTML = `<div class="teto-models__head"><strong>Model selector</strong><span>Pick the model shown in the circle.</span></div>
      <input class="teto-models__search" type="search" placeholder="Search: spongebob, squarepants, low poly…" aria-label="Search SpongeBob models">
      <div class="teto-models__section"><h3>Saved models</h3><div data-role="installed" class="teto-models__list"></div></div>
      <div class="teto-models__section"><h3>SpongeBob models online</h3><div data-role="catalog" class="teto-models__list"></div></div>
      <div class="teto-models__actions"><label class="teto-btn teto-btn--ghost">Import VRM / GLB<input type="file" accept=".vrm,.glb,model/gltf-binary" hidden></label><span data-role="status" role="status" aria-live="polite"></span></div>`;
    const installed = root.querySelector('[data-role="installed"]');
    const catalog = root.querySelector('[data-role="catalog"]');
    const search = root.querySelector(".teto-models__search");
    const status = root.querySelector('[data-role="status"]');
    const file = root.querySelector('input[type="file"]');
    const say = (text) => { status.textContent = text; };
    const use = (record) => {
      void app.setCompanionModel(record).then(() => {
        say(`${record.name || "Model"} is now in the circle.`);
        handle?.dispose();
      }).catch((error) => say(error instanceof Error ? error.message : "Could not use that model."));
    };
    const renderInstalled = () => {
      installed.replaceChildren();
      const builtin = el("div", "teto-models__row");
      builtin.innerHTML = `<span><strong>Built-in Teto</strong><em>Original circle portrait</em></span>`;
      const button = el("button", "teto-btn teto-btn--small", "Use");
      button.addEventListener("click", () => { void app.useBuiltInCompanion().then(() => handle?.dispose()); });
      builtin.append(button); installed.append(builtin);
      for (const record of models) {
        const row = el("div", "teto-models__row");
        row.innerHTML = `<span><strong>${record.name || "Model"}</strong><em>${record.type === "vrm" ? "VRM" : "GLB"} · ${Math.round((record.size || record.blob?.size || 0) / 1024)} KB</em></span>`;
        const button = el("button", "teto-btn teto-btn--small", "Use");
        button.addEventListener("click", () => use(record));
        row.append(button); installed.append(row);
      }
    };
    const renderCatalog = () => {
      const query = search.value.trim().toLowerCase();
      catalog.replaceChildren();
      for (const entry of MODELS.filter((item) => !query || `${item.name} ${item.tags} ${item.source}`.toLowerCase().includes(query))) {
        const row = el("div", "teto-models__card");
        const preview = el("img", "teto-models__preview");
        preview.src = entry.preview;
        preview.alt = `${entry.name} preview`;
        preview.loading = "lazy";
        const copy = el("div", "teto-models__copy");
        copy.innerHTML = `<strong>${entry.name}</strong><em>${entry.license} · ${entry.source}</em>`;
        const button = el("button", "teto-btn teto-btn--small", entry.url ? "Install" : "Open");
        button.addEventListener("click", async () => {
          if (!entry.url) {
            window.open(entry.page, "_blank", "noopener,noreferrer");
            return;
          }
          button.disabled = true;
          say(`Downloading ${entry.name}…`);
          try {
            const response = await fetch(entry.url);
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            const blob = await response.blob();
            if (!blob.size) throw new Error("Empty model");
            const imported = await app.importHavenModel(new File([blob], `${entry.id}.glb`, { type: "model/gltf-binary" }));
            await app.setCompanionModel(imported);
            say(`${entry.name} installed.`);
            handle?.dispose();
          } catch (error) {
            say(`${entry.name} failed: ${error instanceof Error ? error.message : "error"}`);
            button.disabled = false;
          }
        });
        copy.append(button);
        row.append(preview, copy);
        catalog.append(row);
      }
      if (!catalog.children.length) catalog.append(el("p", "teto-models__empty", "No SpongeBob model matches that search."));
    };
    search.addEventListener("input", renderCatalog);
    file.addEventListener("change", async () => {
      const chosen = file.files?.[0];
      file.value = "";
      if (!chosen) return;
      try {
        say(`Saving ${chosen.name}…`);
        const record = await app.importHavenModel(chosen);
        await app.setCompanionModel(record);
        handle?.dispose();
      } catch (error) { say(error instanceof Error ? error.message : "Import failed."); }
    });
    renderInstalled(); renderCatalog();
    container.append(root);
    signal.addEventListener("abort", () => {
      app.floatingHead?.setSuppressed(false);
      root.remove();
    }, { once: true });
    return () => {
      app.floatingHead?.setSuppressed(false);
      root.remove();
    };
  };
  handle = ctx.ui.openDialog({ title: "Model selector", content }, { signal: app.activationSignal });
  return handle;
}
