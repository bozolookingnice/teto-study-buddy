/** Searchable companion-model library. Installs real 3D files into the plugin. */
const CATALOG = [
  { id: "knight", name: "Knight", tags: "knight warrior armor humanoid chibi adventure", url: "https://raw.githubusercontent.com/KayKit-Game-Assets/KayKit-Character-Pack-Adventures-1.0/main/addons/kaykit_character_pack_adventures/Characters/gltf/Knight.glb", license: "CC0 · Kay Lousberg" },
  { id: "barbarian", name: "Barbarian", tags: "barbarian warrior viking humanoid chibi adventure", url: "https://raw.githubusercontent.com/KayKit-Game-Assets/KayKit-Character-Pack-Adventures-1.0/main/addons/kaykit_character_pack_adventures/Characters/gltf/Barbarian.glb", license: "CC0 · Kay Lousberg" },
  { id: "rogue-hooded", name: "Hooded Rogue", tags: "rogue hood thief humanoid chibi adventure", url: "https://raw.githubusercontent.com/KayKit-Game-Assets/KayKit-Character-Pack-Adventures-1.0/main/addons/kaykit_character_pack_adventures/Characters/gltf/Rogue_Hooded.glb", license: "CC0 · Kay Lousberg" },
  { id: "mage", name: "Mage", tags: "mage wizard magic robe humanoid chibi adventure", url: "https://raw.githubusercontent.com/KayKit-Game-Assets/KayKit-Character-Pack-Adventures-1.0/main/addons/kaykit_character_pack_adventures/Characters/gltf/Mage.glb", license: "CC0 · Kay Lousberg" },
  { id: "rogue", name: "Rogue", tags: "rogue thief hood humanoid chibi adventure", url: "https://raw.githubusercontent.com/KayKit-Game-Assets/KayKit-Character-Pack-Adventures-1.0/main/addons/kaykit_character_pack_adventures/Characters/gltf/Rogue.glb", license: "CC0 · Kay Lousberg" },
  { id: "robot", name: "Robot", tags: "robot cute mascot animated friend", url: "https://raw.githubusercontent.com/mrdoob/three.js/dev/examples/models/gltf/RobotExpressive/RobotExpressive.glb", license: "CC0 · Tomás Laulhé" },
  { id: "fox", name: "Fox", tags: "fox animal creature cute animated pet", url: "https://raw.githubusercontent.com/KhronosGroup/glTF-Sample-Assets/main/Models/Fox/glTF-Binary/Fox.glb", license: "Model CC0 · animation CC-BY 4.0" },
  { id: "mako", name: "Mako", tags: "shark creature cute animated water friend", url: "https://static.poly.pizza/0b3ab2a2-9944-4672-abb5-0c3d2dcaafb8.glb", license: "CC0 · Quaternius" },
  { id: "witch", name: "Chibi Witch", tags: "witch hat chibi magic static", url: "https://static.poly.pizza/1544b326-69c5-4be6-a2f9-1773ec937910.glb", license: "CC0 · AliceCassie" },
  { id: "lowpoly", name: "Lowpoly Chibi", tags: "chibi blank base character lowpoly", url: "https://static.poly.pizza/e5f01c84-0e3c-4fad-930e-2f5ada4dc0b3.glb", license: "CC BY 3.0 · mehreen1919" },
];

function el(tag, className = "", text = "") {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

export function openModelLibrary(app, { models = [] } = {}) {
  const ctx = app.ctx;
  let handle;
  const content = (container, signal) => {
    const root = el("div", "teto-models");
    root.innerHTML = `<div class="teto-models__head"><strong>Companion model</strong><span>Search, install, then it replaces the model in the circle.</span></div>
      <input class="teto-models__search" type="search" placeholder="Search: knight, mage, fox, robot, chibi…" aria-label="Search companion models">
      <div class="teto-models__section"><h3>Installed</h3><div data-role="installed" class="teto-models__list"></div></div>
      <div class="teto-models__section"><h3>Online library</h3><div data-role="catalog" class="teto-models__list"></div></div>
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
      if (!models.length) installed.append(el("p", "teto-models__empty", "No installed models yet."));
    };
    const renderCatalog = () => {
      const query = search.value.trim().toLowerCase();
      catalog.replaceChildren();
      for (const entry of CATALOG.filter((item) => !query || `${item.name} ${item.tags} ${item.license}`.toLowerCase().includes(query))) {
        const row = el("div", "teto-models__row");
        row.innerHTML = `<span><strong>${entry.name}</strong><em>${entry.license}</em></span>`;
        const button = el("button", "teto-btn teto-btn--small", "Install");
        button.addEventListener("click", async () => {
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
        row.append(button); catalog.append(row);
      }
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
    signal.addEventListener("abort", () => root.remove(), { once: true });
    return () => root.remove();
  };
  handle = ctx.ui.openDialog({ title: "Companion model", content }, { signal: app.activationSignal });
  return handle;
}
