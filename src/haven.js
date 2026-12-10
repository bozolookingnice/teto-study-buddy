/**
 * Chibi Haven — a small 3D home for imported rigged companions.
 *
 * Models are loaded directly from the user's files (VRM or GLB). Each one gets
 * a cottage, wanders between its door and the village square, and can be
 * called, played with, or sent home. The scene is intentionally self-contained:
 * no remote assets, no generated images, no server.
 */
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { VRMLoaderPlugin, VRMUtils } from "@pixiv/three-vrm";

const COLORS = [0xf3b6c8, 0xa8d8e8, 0xf6d58b, 0xb9d8a8, 0xd6b8e8, 0xf0c3a0];
const HOUSE_POSITIONS = [
  [-5, 0, -2.2], [4.8, 0, -2.4], [-5.4, 0, 2.6], [5.2, 0, 2.4],
  [-1.4, 0, -5.4], [2.0, 0, -5.2],
];

function makeLabel(text) {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "rgba(28, 22, 30, 0.82)";
  ctx.beginPath();
  ctx.roundRect(8, 20, 496, 82, 28);
  ctx.fill();
  ctx.strokeStyle = "rgba(255,255,255,0.35)";
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.fillStyle = "#fff6fa";
  ctx.font = "600 42px ui-sans-serif, system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text.slice(0, 22), 256, 61);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true, depthWrite: false }));
  sprite.scale.set(2.4, 0.6, 1);
  return sprite;
}

function house(color, label) {
  const group = new THREE.Group();
  const wall = new THREE.Mesh(
    new THREE.BoxGeometry(1.8, 1.3, 1.6),
    new THREE.MeshStandardMaterial({ color: 0xfff1df, roughness: 0.9 }),
  );
  wall.position.y = 0.65;
  group.add(wall);
  const roof = new THREE.Mesh(
    new THREE.ConeGeometry(1.55, 0.9, 4),
    new THREE.MeshStandardMaterial({ color, roughness: 0.8 }),
  );
  roof.position.y = 1.75;
  roof.rotation.y = Math.PI / 4;
  group.add(roof);
  const door = new THREE.Mesh(
    new THREE.BoxGeometry(0.5, 0.8, 0.06),
    new THREE.MeshStandardMaterial({ color: 0x8a5a44, roughness: 0.9 }),
  );
  door.position.set(0, 0.4, 0.82);
  group.add(door);
  const windowMesh = new THREE.Mesh(
    new THREE.BoxGeometry(0.35, 0.35, 0.05),
    new THREE.MeshStandardMaterial({ color: 0xffe9a8, emissive: 0xffd36a, emissiveIntensity: 0.6 }),
  );
  windowMesh.position.set(0.55, 0.85, 0.82);
  group.add(windowMesh);
  const chimney = new THREE.Mesh(
    new THREE.BoxGeometry(0.24, 0.55, 0.24),
    new THREE.MeshStandardMaterial({ color: 0xc9957a }),
  );
  chimney.position.set(-0.55, 1.55, -0.25);
  group.add(chimney);
  const sign = makeLabel(label);
  sign.position.set(0, 2.35, 0);
  group.add(sign);
  group.userData.sign = sign;
  return group;
}

function makeTree(scale = 1) {
  const group = new THREE.Group();
  const trunk = new THREE.Mesh(
    new THREE.CylinderGeometry(0.09, 0.13, 0.8, 6),
    new THREE.MeshStandardMaterial({ color: 0x8b644c, roughness: 1 }),
  );
  trunk.position.y = 0.4;
  group.add(trunk);
  const crown = new THREE.Mesh(
    new THREE.IcosahedronGeometry(0.55, 1),
    new THREE.MeshStandardMaterial({ color: 0x7fb87a, roughness: 1 }),
  );
  crown.position.y = 1.05;
  group.add(crown);
  group.scale.setScalar(scale);
  return group;
}

function normalizeModel(object, targetHeight) {
  const box = new THREE.Box3().setFromObject(object);
  const size = box.getSize(new THREE.Vector3());
  if (!Number.isFinite(size.y) || size.y <= 0) return 1;
  const scale = targetHeight / size.y;
  object.scale.setScalar(scale);
  box.setFromObject(object);
  const center = box.getCenter(new THREE.Vector3());
  object.position.x -= center.x;
  object.position.z -= center.z;
  object.position.y -= box.min.y;
  return scale;
}

export function mountHaven(container, { models = [], game = null, accent = "#e05a6b", onImport, onUse, onSave, onNotice } = {}) {
  const shell = document.createElement("div");
  shell.className = "teto-haven";
  shell.style.setProperty("--haven-accent", accent);
  shell.innerHTML = `
    <header class="teto-haven__bar">
      <div>
        <div class="teto-haven__eyebrow">A little home for your companions</div>
        <h1 class="teto-haven__title">Chibi Haven</h1>
      </div>
      <div class="teto-haven__tools">
        <span class="teto-haven__wallet" data-role="wallet" title="Page Petals earned by studying">✿ 0</span>
        <span class="teto-haven__chapter" data-role="chapter"></span>
        <span class="teto-haven__count" data-role="count"></span>
        <button type="button" class="teto-btn teto-btn--ghost" data-act="inventory">Bag</button>
        <button type="button" class="teto-btn teto-btn--ghost" data-act="shop">Shop</button>
        <button type="button" class="teto-btn teto-btn--primary" data-act="add">Add model</button>
      </div>
    </header>
    <div class="teto-haven__world">
      <canvas class="teto-haven__canvas"></canvas>
      <div class="teto-haven__hint">Drag to look around · Scroll to zoom · Click a companion</div>
      <div class="teto-haven__selected" data-role="selected" hidden>
        <div class="teto-haven__selected-name" data-role="name"></div>
        <div class="teto-haven__selected-actions">
          <button type="button" data-act="call">Call</button>
          <button type="button" data-act="play">Play</button>
          <button type="button" data-act="nap">Go home</button>
          <button type="button" data-act="use">Use in lesson</button>
        </div>
      </div>
      <div class="teto-haven__status" data-role="status" role="status" aria-live="polite"></div>
      <div class="teto-haven__chapter-card" data-role="chapter-card"></div>
      <div class="teto-haven__visitor" data-role="visitor" hidden></div>
    </div>
    <footer class="teto-haven__footer">
      <div class="teto-haven__roster" data-role="roster"></div>
      <label class="teto-haven__upload">
        <input type="file" accept=".vrm,.glb,model/gltf-binary" hidden>
        <span>+ VRM / GLB</span>
      </label>
    </footer>
    <div class="teto-haven__shop" data-role="shop" hidden>
      <div class="teto-haven__shop-head">
        <strong>Page Petal Shop</strong>
        <button type="button" data-act="close-shop" aria-label="Close shop">×</button>
      </div>
      <div class="teto-haven__shop-grid" data-role="shop-grid"></div>
    </div>
    <div class="teto-haven__care" data-role="care" hidden></div>
    <div class="teto-haven__inventory" data-role="inventory" hidden>
      <div class="teto-haven__shop-head"><strong>Your Bag</strong><button type="button" data-act="close-inventory" aria-label="Close bag">×</button></div>
      <div class="teto-haven__inventory-grid" data-role="inventory-grid"></div>
    </div>`;
  container.append(shell);

  const canvas = shell.querySelector("canvas");
  const countEl = shell.querySelector('[data-role="count"]');
  const walletEl = shell.querySelector('[data-role="wallet"]');
  const chapterEl = shell.querySelector('[data-role="chapter"]');
  const chapterCard = shell.querySelector('[data-role="chapter-card"]');
  const visitorEl = shell.querySelector('[data-role="visitor"]');
  const inventoryEl = shell.querySelector('[data-role="inventory"]');
  const inventoryGrid = shell.querySelector('[data-role="inventory-grid"]');
  const statusEl = shell.querySelector('[data-role="status"]');
  const rosterEl = shell.querySelector('[data-role="roster"]');
  const selectedEl = shell.querySelector('[data-role="selected"]');
  const selectedName = shell.querySelector('[data-role="name"]');
  const fileInput = shell.querySelector('input[type="file"]');
  const shopEl = shell.querySelector('[data-role="shop"]');
  const shopGrid = shell.querySelector('[data-role="shop-grid"]');
  const careEl = shell.querySelector('[data-role="care"]');

  const ITEMS = [
    ["Berry Cushion", 25, "Furniture", "comfort"], ["Tiny Bookshelf", 45, "Furniture", "comfort"],
    ["Cedar Nap Bed", 60, "Furniture", "comfort"], ["Tea Table", 40, "Furniture", "comfort"],
    ["Window Plant Shelf", 50, "Furniture", "comfort"], ["Red Ribbon", 20, "Clothing", "ribbon"],
    ["Cozy Cardigan", 35, "Clothing", "cardigan"], ["Garden Boots", 30, "Clothing", "boots"],
    ["Round Glasses", 40, "Clothing", "glasses"], ["Warm Baguette", 8, "Food", "food"],
    ["Strawberry Milk", 10, "Food", "food"], ["Honey Apple", 12, "Food", "food"],
    ["Yarn Ball", 18, "Toy", "play"], ["Paper Kite", 28, "Toy", "play"],
    ["Music Box", 45, "Toy", "play"], ["Flower Box", 15, "Decor", "decor"],
    ["Door Wreath", 22, "Decor", "decor"], ["String Lights", 30, "Decor", "decor"],
  ];

  const SLOT_NAMES = ["Floor left", "Floor right", "Wall", "Window", "Shelf", "Door", "Garden", "Roof", "Extra"];
  const EQUIP_NAMES = ["Head", "Face", "Body", "Feet"];
  const ITEM_SLOTS = {
    0: [0, 1], 1: [2], 2: [0, 1], 3: [0, 1], 4: [3],
    12: [0, 1], 13: [6], 14: [4], 15: [3, 6], 16: [5], 17: [7],
  };
  const EQUIP_SLOT = { 5: 0, 7: 3, 6: 2, 8: 1 };
  const VISITOR_REQUESTS = ["A warm bite — feed any companion", "A cozy corner — comfort above 30", "Playtime — play with a companion", "Green thumb — place a garden or window item"];

  function petals() { return game ? game.wallet : 0; }
  function renderWallet() {
    if (walletEl) walletEl.textContent = `✿ ${petals()}`;
  }
  function save() { void onSave?.(); }

  function slotForItem(item) {
    const slots = ITEM_SLOTS[item] || [];
    if (!selected || !game) return -1;
    return slots.find((slot) => game.placement(selected.index, slot) < 0) ?? slots[0] ?? -1;
  }

  function renderChapter() {
    if (!game) { if (chapterEl) chapterEl.textContent = ""; return; }
    const chapter = game.chapter;
    if (chapterEl) chapterEl.textContent = `Ch. ${chapter}`;
    if (chapterCard) {
      chapterCard.textContent = `Chapter ${chapter}${chapter < 5 ? " · keep building" : " · festival unlocked"}`;
    }
  }

  function renderVisitor() {
    if (!game || !visitorEl) return;
    const status = game.visitorStatus;
    visitorEl.hidden = status === 0;
    if (status === 0) return;
    const request = VISITOR_REQUESTS[game.visitorRequest] || "A visitor is waiting";
    visitorEl.innerHTML = status === 2
      ? `<strong>Visitor</strong><span>Request complete · ✿ stamp earned</span>`
      : `<strong>Visitor</strong><span>${request}</span><button type="button" data-act="complete-visit">Complete</button>`;
    visitorEl.querySelector('[data-act="complete-visit"]')?.addEventListener("click", () => {
      if (!game.completeVisitor()) return;
      renderVisitor(); renderChapter(); renderWallet(); save();
    });
  }

  function renderInventory() {
    if (!inventoryGrid) return;
    inventoryGrid.replaceChildren();
    if (!game) return;
    for (let index = 0; index < ITEMS.length; index += 1) {
      const count = game.inventory(index);
      if (!count) continue;
      const [name, , category] = ITEMS[index];
      const row = document.createElement("div");
      row.className = "teto-haven__inv-row";
      row.innerHTML = `<span><strong>${name}</strong><em>${category} · ×${count}</em></span>`;
      const actions = document.createElement("div");
      actions.className = "teto-haven__inv-actions";
      if (EQUIP_SLOT[index] !== undefined) {
        const button = document.createElement("button");
        button.textContent = `Equip ${EQUIP_NAMES[EQUIP_SLOT[index]]}`;
        button.disabled = !selected;
        button.addEventListener("click", () => {
          if (!selected || !game.equip(selected.index, index, EQUIP_SLOT[index])) return;
          renderInventory(); renderCare(); save();
        });
        actions.append(button);
      } else if ([9, 10, 11].includes(index)) {
        const button = document.createElement("button");
        button.textContent = "Feed";
        button.disabled = !selected;
        button.addEventListener("click", () => {
          if (!selected || !game.interact(selected.index, 3, index)) return;
          renderInventory(); renderCare(); save();
        });
        actions.append(button);
      } else {
        const place = document.createElement("button");
        place.textContent = "Place";
        place.disabled = !selected || slotForItem(index) < 0;
        place.addEventListener("click", () => {
          const slot = slotForItem(index);
          if (!selected || slot < 0 || !game.place(selected.index, index, slot)) return;
          refreshDecor(selected);
          renderInventory(); renderCare(); save();
        });
        actions.append(place);
      }
      const gift = document.createElement("button");
      gift.textContent = "Gift";
      gift.disabled = !selected || [9, 10, 11].includes(index);
      gift.addEventListener("click", () => {
        if (!selected || !game.gift(selected.index, index)) return;
        renderInventory(); renderCare(); save();
      });
      actions.append(gift);
      row.append(actions);
      inventoryGrid.append(row);
    }
    if (!inventoryGrid.children.length) inventoryGrid.innerHTML = `<p class="teto-haven__inv-empty">Your bag is empty. Study to earn ✿ and visit the shop.</p>`;
  }


  function renderShop() {
    shopGrid.replaceChildren();
    for (let index = 0; index < ITEMS.length; index += 1) {
      const [name, price, category, kind] = ITEMS[index];
      const card = document.createElement("div");
      card.className = "teto-haven__shop-card";
      const owned = game ? game.inventory(index) : 0;
      card.innerHTML = `<span class="teto-haven__shop-kind">${category}</span><strong>${name}</strong><span class="teto-haven__shop-price">✿ ${price}</span><span class="teto-haven__shop-owned">${owned ? `${owned} owned` : kind === "food" ? "Snack" : "Not owned"}</span>`;
      const buy = document.createElement("button");
      buy.type = "button";
      buy.textContent = game && petals() >= price ? "Buy" : "Need petals";
      buy.disabled = !game || petals() < price;
      buy.addEventListener("click", () => {
        if (!game || !game.buy(index)) return;
        renderWallet();
        renderShop();
        save();
      });
      card.append(buy);
      shopGrid.append(card);
    }
  }

  function renderCare() {
    if (!selected || !game) { careEl.hidden = true; return; }
    const id = selected.index;
    careEl.hidden = false;
    const need = (label, value) => `<div class="teto-haven__need"><span>${label}</span><i><b style="width:${Math.max(0, Math.min(100, value))}%"></b></i><em>${Math.round(value)}</em></div>`;
    careEl.innerHTML = `
      <div class="teto-haven__care-head"><strong>${selected.name}</strong><button type="button" data-act="close-care" aria-label="Close care">×</button></div>
      ${need("Energy", game.energy(id))}
      ${need("Fullness", game.fullness(id))}
      ${need("Social", game.social(id))}
      ${need("Mood", game.mood(id))}
      <div class="teto-haven__care-meta">Comfort ${Math.round(game.comfort(id))} · Bond ${Math.round(game.bond(id))}</div>
      <div class="teto-haven__care-actions">
        <button type="button" data-care="call">Call</button>
        <button type="button" data-care="talk">Talk</button>
        <button type="button" data-care="play">Play</button>
        <button type="button" data-care="nap">Nap</button>
        <button type="button" data-care="feed">Feed</button>
        <button type="button" data-act="bag">Bag</button>
      </div>
      <div class="teto-haven__slots">
        ${SLOT_NAMES.map((slot, index) => {
          const item = game.placement(id, index);
          return `<div class="teto-haven__slot"><span>${slot}</span><em>${item >= 0 ? ITEMS[item][0] : "empty"}</em>${item >= 0 ? `<button type="button" data-remove="${index}">Remove</button>` : ""}</div>`;
        }).join("")}
      </div>
      <div class="teto-haven__equipment">${EQUIP_NAMES.map((slot, index) => {
        const item = game.equipment(id, index);
        return `<span>${slot}: ${item >= 0 ? ITEMS[item][0] : "—"}</span>`;
      }).join("")}</div>`;
    careEl.querySelector('[data-act="close-care"]').addEventListener("click", () => { careEl.hidden = true; });
    careEl.querySelector('[data-act="bag"]')?.addEventListener("click", () => openInventory());
    for (const button of careEl.querySelectorAll("[data-remove]")) {
      button.addEventListener("click", () => {
        if (!game.remove(id, Number(button.dataset.remove))) return;
        refreshDecor(selected);
        renderCare(); renderInventory(); save();
      });
    }
    for (const button of careEl.querySelectorAll("[data-care]")) {
      button.addEventListener("click", () => {
        const action = { call: 0, play: 1, nap: 2, feed: 3, talk: 4 }[button.dataset.care];
        let item = -1;
        if (action === 3) {
          item = [9, 10, 11].find((candidate) => game.inventory(candidate) > 0) ?? -1;
          if (item < 0) { setStatus("Buy a snack in the shop first."); return; }
        }
        if (!game.interact(id, action, item)) { setStatus("That action is not available yet."); return; }
        if (action === 4) setStatus(`${selected.name}: ${game.bond(id) >= 40 ? "I'm glad you're here." : "Thanks for studying with me."}`);
        renderCare(); renderInventory(); renderWallet(); save();
      });
    }
  }

  function openInventory() {
    renderInventory();
    inventoryEl.hidden = false;
    shopEl.hidden = true;
  }


  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
  } catch (error) {
    // A blocklisted GPU must not turn the whole plugin view into an error page.
    shell.classList.add("teto-haven--no-webgl");
    shell.querySelector(".teto-haven__world")?.replaceChildren();
    const message = document.createElement("div");
    message.className = "teto-haven__webgl-error";
    message.innerHTML = "<strong>3D is unavailable in this window.</strong><p>WebGL could not start. Relaunch LearnHarness with software WebGL, or enable hardware acceleration.</p>";
    shell.querySelector(".teto-haven__world")?.append(message);
    onNotice?.(error instanceof Error ? error.message : "WebGL unavailable");
    return () => shell.remove();
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xfff2e2);
  scene.fog = new THREE.Fog(0xfff2e2, 14, 26);
  const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 60);
  camera.position.set(8.5, 7.2, 11.5);

  scene.add(new THREE.HemisphereLight(0xfff7ec, 0x8aa47c, 2.1));
  const sun = new THREE.DirectionalLight(0xfff0d8, 2.4);
  sun.position.set(5, 10, 6);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.camera.left = -10;
  sun.shadow.camera.right = 10;
  sun.shadow.camera.top = 10;
  sun.shadow.camera.bottom = -10;
  scene.add(sun);

  const ground = new THREE.Mesh(
    new THREE.CircleGeometry(10, 72),
    new THREE.MeshStandardMaterial({ color: 0xa9d39b, roughness: 1 }),
  );
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);
  const plaza = new THREE.Mesh(
    new THREE.CircleGeometry(2.5, 48),
    new THREE.MeshStandardMaterial({ color: 0xf0dfbd, roughness: 1 }),
  );
  plaza.rotation.x = -Math.PI / 2;
  plaza.position.y = 0.01;
  plaza.receiveShadow = true;
  scene.add(plaza);
  for (let i = 0; i < 18; i += 1) {
    const angle = (i / 18) * Math.PI * 2;
    const stone = new THREE.Mesh(
      new THREE.CylinderGeometry(0.18, 0.2, 0.03, 8),
      new THREE.MeshStandardMaterial({ color: 0xd9c8a9, roughness: 1 }),
    );
    stone.position.set(Math.cos(angle) * 2.9, 0.02, Math.sin(angle) * 2.9);
    stone.rotation.y = angle;
    scene.add(stone);
  }

  // Trees and a few rocks frame the houses.
  for (const [x, z, s] of [[-8, -5, 1.1], [8.5, -4, 0.9], [-8.5, 5, 1], [8.2, 5.2, 1.2], [-3.5, 7.5, 0.8], [3.8, 7.6, 0.95]]) {
    const tree = makeTree(s);
    tree.position.set(x, 0, z);
    scene.add(tree);
  }
  for (const [x, z, s] of [[-7, 0.5, 0.28], [7.3, 1.3, 0.22], [0.4, 8.4, 0.3], [-4.2, -7.2, 0.24]]) {
    const rock = new THREE.Mesh(
      new THREE.DodecahedronGeometry(s, 0),
      new THREE.MeshStandardMaterial({ color: 0xb8b1a4, roughness: 1 }),
    );
    rock.position.set(x, s * 0.45, z);
    rock.rotation.set(Math.random(), Math.random(), Math.random());
    scene.add(rock);
  }

  const characters = [];
  const urls = [];
  let selected = null;
  let disposed = false;
  let frame = 0;
  let orbit = { theta: 0.65, phi: 0.82, radius: 15 };
  let dragging = false;
  let dragMoved = false;
  let lastPointer = { x: 0, y: 0 };
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  const clock = new THREE.Clock();
  const loader = new GLTFLoader();
  loader.register((parser) => new VRMLoaderPlugin(parser));

  function resize() {
    const rect = canvas.getBoundingClientRect();
    const width = Math.max(1, Math.floor(rect.width));
    const height = Math.max(1, Math.floor(rect.height));
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  }
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  resize();
  updateCamera();

  function updateCamera() {
    const x = Math.sin(orbit.theta) * Math.cos(orbit.phi) * orbit.radius;
    const y = Math.sin(orbit.phi) * orbit.radius;
    const z = Math.cos(orbit.theta) * Math.cos(orbit.phi) * orbit.radius;
    camera.position.set(x, Math.max(2.5, y), z);
    camera.lookAt(0, 1.4, 0);
  }

  function setStatus(message) {
    statusEl.textContent = message;
    window.clearTimeout(setStatus.timer);
    setStatus.timer = window.setTimeout(() => { statusEl.textContent = ""; }, 6000);
  }

  function modelHeightFor(index) { return HOUSE_POSITIONS[index % HOUSE_POSITIONS.length]; }

  function refreshDecor(character) {
    if (!character?.decor) return;
    for (const child of [...character.decor.children]) {
      child.geometry?.dispose?.();
      child.material?.dispose?.();
      character.decor.remove(child);
    }
    const placements = [];
    for (let slot = 0; slot < 9; slot += 1) placements.push(character.game?.placement?.(character.index, slot) ?? -1);
    const add = (geometry, color, x, y, z) => {
      const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color, roughness: 0.8 }));
      mesh.position.set(x, y, z);
      character.decor.add(mesh);
    };
    if (placements[5] >= 0) add(new THREE.TorusGeometry(0.16, 0.045, 8, 18), 0xc45b6c, 0, 0.85, 0.82);
    if (placements[6] >= 0) {
      for (let i = 0; i < 5; i += 1) add(new THREE.SphereGeometry(0.07, 8, 6), 0xf3a6bd, -0.45 + i * 0.22, 0.06, 1.0 + (i % 2) * 0.12);
    }
    if (placements[7] >= 0) add(new THREE.BoxGeometry(1.4, 0.03, 0.03), 0xffd86a, 0, 2.15, 0.55);
    if (placements[3] >= 0) add(new THREE.BoxGeometry(0.3, 0.18, 0.14), 0x8fbf7a, 0.62, 0.72, 0.82);
  }

  function addHouse(index, name = "") {
    const [x, z] = modelHeightFor(index);
    const h = house(COLORS[index % COLORS.length], name || `Home ${index + 1}`);
    h.position.set(x, 0, z);
    h.lookAt(0, 0, 0);
    h.traverse((object) => { if (object.isMesh) { object.castShadow = true; object.receiveShadow = true; } });
    scene.add(h);
    return h;
  }

  function updateRoster() {
    countEl.textContent = `${characters.length} companion${characters.length === 1 ? "" : "s"}`;
    rosterEl.replaceChildren();
    for (const character of characters) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "teto-haven__chip";
      button.textContent = character.name;
      button.classList.toggle("is-selected", selected === character);
      button.addEventListener("click", () => select(character));
      rosterEl.append(button);
    }
  }

  function select(character) {
    selected = character;
    selectedEl.hidden = !character;
    selectedName.textContent = character?.name ?? "";
    renderCare();
    updateRoster();
    if (character) {
      const home = character.home.position;
      orbit.theta = Math.atan2(home.x, home.z);
      updateCamera();
    }
  }

  function play(character) {
    if (!character) return;
    if (game && Number.isInteger(character.index)) game.interact(character.index, 1, -1);
    character.jump = 1;
    character.idle = 2.4;
    character.target.copy(character.group.position);
    setStatus(`${character.name} is playing.`);
    save();
    renderCare();
  }

  function call(character) {
    if (!character) return;
    if (game && Number.isInteger(character.index)) game.interact(character.index, 0, -1);
    character.target.set(0, 0, 2.2);
    character.idle = 0;
    setStatus(`${character.name} is coming to the square.`);
    save();
    renderCare();
  }

  function nap(character) {
    if (!character) return;
    if (game && Number.isInteger(character.index)) game.interact(character.index, 2, -1);
    character.target.copy(character.home.position);
    character.target.z += 1.1;
    character.idle = 0;
    setStatus(`${character.name} is heading home.`);
    save();
    renderCare();
  }

  function makePlaceholder(name, color) {
    const group = new THREE.Group();
    const body = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.28, 0.55, 4, 10),
      new THREE.MeshStandardMaterial({ color, roughness: 0.8 }),
    );
    body.position.y = 0.65;
    body.castShadow = true;
    group.add(body);
    const head = new THREE.Mesh(
      new THREE.SphereGeometry(0.25, 16, 12),
      new THREE.MeshStandardMaterial({ color: 0xffd6c8, roughness: 0.9 }),
    );
    head.position.y = 1.22;
    group.add(head);
    group.userData.placeholder = true;
    return group;
  }

  function attach(record, gltf, type) {
    const index = characters.length;
    const group = new THREE.Group();
    group.position.set(...modelHeightFor(index));
    const modelRoot = gltf.scene || gltf;
    let mixer = null;
    let vrm = null;
    if (type === "vrm" || gltf.userData?.vrm) {
      vrm = gltf.userData?.vrm ?? null;
      if (vrm) {
        VRMUtils.removeUnnecessaryVertices(modelRoot);
        VRMUtils.combineSkeletons(modelRoot);
        VRMUtils.rotateVRM0(vrm);
      }
    }
    modelRoot.traverse((object) => {
      object.frustumCulled = false;
      if (object.isMesh) { object.castShadow = true; object.receiveShadow = true; }
    });
    normalizeModel(modelRoot, 1.45);
    group.add(modelRoot);
    const label = makeLabel(record.name);
    label.position.set(0, 1.95, 0);
    group.add(label);
    scene.add(group);

    const animations = gltf.animations || [];
    if (animations.length) {
      mixer = new THREE.AnimationMixer(modelRoot);
      const clip = animations.find((item) => /idle|stand|breath|wait/i.test(item.name)) ?? animations[0];
      mixer.clipAction(clip).play();
    }

    const home = new THREE.Group();
    home.position.set(group.position.x, 0, group.position.z);
    scene.add(home);
    const character = {
      name: record.name,
      record,
      index,
      group,
      modelRoot,
      mixer,
      vrm,
      home,
      target: new THREE.Vector3(group.position.x, 0, group.position.z + 1.1),
      idle: Math.random() * 3,
      speed: 0.55 + Math.random() * 0.25,
      phase: Math.random() * Math.PI * 2,
      jump: 0,
    };
    characters.push(character);
    group.userData.character = character;
    const houseMesh = addHouse(index, record.name);
    character.house = houseMesh;
    character.game = game;
    character.decor = new THREE.Group();
    character.house.add(character.decor);
    refreshDecor(character);
    updateRoster();
    setStatus(`${record.name} moved into a cottage.`);
  }

  function loadRecord(record) {
    return new Promise((resolve) => {
      const url = URL.createObjectURL(record.blob);
      urls.push(url);
      const type = record.type || (/\.vrm$/i.test(record.name) ? "vrm" : "glb");
      loader.load(url, (gltf) => {
        if (disposed) return;
        try {
          attach(record, gltf, type);
        } catch (error) {
          console.warn("Chibi Haven: model could not be attached.", error);
          addPlaceholderRecord(record);
        }
        resolve();
      }, undefined, (error) => {
        if (!disposed) {
          console.warn("Chibi Haven: model could not load.", error);
          addPlaceholderRecord(record);
          setStatus(`${record.name} could not be loaded; a placeholder is keeping its cottage.`);
        }
        resolve();
      });
    });
  }

  function addPlaceholderRecord(record) {
    const index = characters.length;
    const group = makePlaceholder(record.name, COLORS[index % COLORS.length]);
    group.position.set(...modelHeightFor(index));
    scene.add(group);
    const home = new THREE.Group();
    home.position.copy(group.position);
    scene.add(home);
    const character = {
      name: record.name, record, index, group, modelRoot: group, mixer: null, vrm: null, home,
      target: new THREE.Vector3(group.position.x, 0, group.position.z + 1.1),
      idle: Math.random() * 3, speed: 0.4, phase: 0, jump: 0,
    };
    characters.push(character);
    group.userData.character = character;
    character.house = addHouse(index, record.name);
    character.game = game;
    character.decor = new THREE.Group();
    character.house.add(character.decor);
    updateRoster();
  }

  function addModel(record) {
    if (!record?.blob) return;
    if (characters.length >= HOUSE_POSITIONS.length * 2) {
      setStatus("The haven is full (12 companions).");
      return;
    }
    if (game && game.count <= characters.length) game.addVillager(characters.length, 0);
    void loadRecord(record);
  }

  function update(dt) {
    if (game) {
      game.tick(dt);
      for (const character of characters) {
        const id = character.index;
        const group = character.group;
        const x = game.x(id);
        const z = game.z(id);
        const state = game.state(id);
        const dx = x - group.position.x;
        const dz = z - group.position.z;
        group.position.x = x;
        group.position.z = z;
        if (Math.abs(dx) + Math.abs(dz) > 0.002) group.rotation.y = Math.atan2(dx, dz);
        if (state === 2) group.position.y = Math.abs(Math.sin(performance.now() / 120)) * 0.18;
        else group.position.y = 0;
        if (character.mixer) character.mixer.update(dt);
        if (character.vrm) character.vrm.update(dt);
        const scale = selected === character ? 1.04 : 1;
        group.scale.lerp(new THREE.Vector3(scale, scale, scale), 0.12);
      }
      if (walletEl && walletEl.textContent !== `✿ ${game.wallet}`) {
        renderWallet();
        if (!shopEl.hidden) renderShop();
      }
      return;
    }
    for (const character of characters) {
      const group = character.group;
      const target = character.target;
      const dx = target.x - group.position.x;
      const dz = target.z - group.position.z;
      const distance = Math.hypot(dx, dz);
      if (distance > 0.16) {
        const step = Math.min(distance, character.speed * dt);
        group.position.x += (dx / distance) * step;
        group.position.z += (dz / distance) * step;
        group.rotation.y = Math.atan2(dx, dz);
        if (!character.mixer) group.position.y = Math.abs(Math.sin(performance.now() / 170 + character.phase)) * 0.035;
        character.idle = Math.max(character.idle, 1.2);
      } else if (character.idle > 0) {
        character.idle -= dt;
      } else {
        character.idle = 2 + Math.random() * 5;
        const roll = Math.random();
        if (roll < 0.28) {
          target.copy(character.home.position);
          target.z += 1.1;
        } else if (roll < 0.66) {
          const angle = Math.random() * Math.PI * 2;
          target.set(Math.cos(angle) * 2.4, 0, Math.sin(angle) * 2.4 + 0.6);
        } else {
          const angle = Math.random() * Math.PI * 2;
          target.set(Math.cos(angle) * 5.2, 0, Math.sin(angle) * 4.2);
        }
      }
      if (character.mixer) character.mixer.update(dt);
      if (character.vrm) character.vrm.update(dt);
      if (character.jump > 0) {
        character.jump = Math.max(0, character.jump - dt * 1.4);
        group.position.y = Math.sin((1 - character.jump) * Math.PI) * 0.35;
      } else {
        group.position.y = 0;
      }
      const scale = selected === character ? 1.04 : 1;
      group.scale.lerp(new THREE.Vector3(scale, scale, scale), 0.12);
    }
  }

  function loop() {
    if (disposed) return;
    frame = requestAnimationFrame(loop);
    const dt = Math.min(0.05, clock.getDelta());
    update(dt);
    renderer.render(scene, camera);
  }
  loop();

  function pointerDown(event) {
    if (event.button !== 0) return;
    dragging = true;
    dragMoved = false;
    lastPointer = { x: event.clientX, y: event.clientY };
    canvas.setPointerCapture?.(event.pointerId);
  }
  function pointerMove(event) {
    if (!dragging) return;
    const dx = event.clientX - lastPointer.x;
    const dy = event.clientY - lastPointer.y;
    if (Math.abs(dx) + Math.abs(dy) > 3) dragMoved = true;
    lastPointer = { x: event.clientX, y: event.clientY };
    orbit.theta -= dx * 0.006;
    orbit.phi = Math.max(0.35, Math.min(1.25, orbit.phi + dy * 0.005));
    updateCamera();
  }
  function pointerUp(event) {
    if (!dragging) return;
    dragging = false;
    canvas.releasePointerCapture?.(event.pointerId);
    if (dragMoved) return;
    const rect = canvas.getBoundingClientRect();
    pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);
    const hits = raycaster.intersectObjects(characters.map((character) => character.group), true);
    const hit = hits[0]?.object;
    let group = hit;
    while (group && !group.userData.character) group = group.parent;
    select(group?.userData.character ?? null);
  }
  function wheel(event) {
    event.preventDefault();
    orbit.radius = Math.max(7, Math.min(24, orbit.radius + event.deltaY * 0.012));
    updateCamera();
  }

  canvas.addEventListener("pointerdown", pointerDown);
  canvas.addEventListener("pointermove", pointerMove);
  canvas.addEventListener("pointerup", pointerUp);
  canvas.addEventListener("pointercancel", pointerUp);
  canvas.addEventListener("wheel", wheel, { passive: false });

  shell.querySelector('[data-act="add"]').addEventListener("click", () => fileInput.click());
  shell.querySelector('[data-act="shop"]').addEventListener("click", () => {
    shopEl.hidden = !shopEl.hidden;
    inventoryEl.hidden = true;
    if (!shopEl.hidden) { renderWallet(); renderShop(); }
  });
  shell.querySelector('[data-act="inventory"]').addEventListener("click", () => openInventory());
  shell.querySelector('[data-act="close-inventory"]').addEventListener("click", () => { inventoryEl.hidden = true; });
  shell.querySelector('[data-act="close-shop"]').addEventListener("click", () => { shopEl.hidden = true; });
  shell.querySelector('[data-act="call"]').addEventListener("click", () => call(selected));
  shell.querySelector('[data-act="play"]').addEventListener("click", () => play(selected));
  shell.querySelector('[data-act="nap"]').addEventListener("click", () => nap(selected));
  shell.querySelector('[data-act="use"]').addEventListener("click", () => {
    if (!selected?.record) return;
    void onUse?.(selected.record);
    setStatus(`${selected.name} is now your lesson companion.`);
  });
  fileInput.addEventListener("change", async () => {
    const file = fileInput.files?.[0];
    fileInput.value = "";
    if (!file) return;
    if (!onImport) { setStatus("Model import is unavailable."); return; }
    try {
      setStatus(`Adding ${file.name}…`);
      const record = await onImport(file);
      if (record) addModel(record);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Could not import that model.");
    }
  });

  for (const [index, record] of models.entries()) {
    addModel({ ...record, name: record.name || `Companion ${index + 1}`, type: record.type });
  }
  updateRoster();
  renderWallet();
  renderChapter();
  renderVisitor();
  renderShop();
  renderInventory();
  if (!characters.length) setStatus("Add a VRM or GLB to start your haven.");

  return () => {
    disposed = true;
    cancelAnimationFrame(frame);
    observer.disconnect();
    for (const url of urls) URL.revokeObjectURL(url);
    scene.traverse((object) => {
      if (object.isMesh) {
        object.geometry?.dispose?.();
        const materials = Array.isArray(object.material) ? object.material : [object.material];
        for (const material of materials) material?.dispose?.();
      }
    });
    renderer.dispose();
    renderer.forceContextLoss?.();
    shell.remove();
  };
}
