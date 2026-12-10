import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { GameCore, hashText } from "../src/game-core.js";
import { buildHavenModels, chibiModelRecord, normalizeChibiStyle, progressSnapshotFor } from "../src/main.js";
import { Progress } from "../src/reader/progress.js";

async function core() {
  const bytes = await readFile(new URL("../src/assets/game-core.wasm", import.meta.url));
  const { instance } = await WebAssembly.instantiate(bytes, {});
  const game = new GameCore(instance.exports);
  game.init(12345);
  game.addVillager(0, 0);
  return game;
}

test("study awards petals once per sentence and caps the day", async () => {
  const game = await core();
  assert.equal(game.wallet, 0);
  const first = game.awardStudy(12, 0, 0, hashText("hello"));
  assert.equal(first, 3);
  assert.equal(game.awardStudy(12, 0, 0, hashText("hello")), 0);
  assert.equal(game.wallet, 3);
  for (let i = 0; i < 30; i += 1) game.awardStudy(24, 0, 0, hashText(`unique-${i}`));
  assert.ok(game.wallet <= 63);
});

test("buy, equip, place and unequip move ownership correctly", async () => {
  const game = await core();
  game.exports.set_wallet(100);
  assert.equal(game.buy(5), 1);
  assert.equal(game.inventory(5), 1);
  assert.equal(game.equip(0, 5, 0), 1);
  assert.equal(game.equipment(0, 0), 5);
  assert.equal(game.inventory(5), 0);
  assert.equal(game.buy(0), 1);
  assert.equal(game.place(0, 0, 0), 1);
  assert.equal(game.placement(0, 0), 0);
  assert.ok(game.comfort(0) > 10);
  assert.equal(game.unequip(0, 0), 1);
  assert.equal(game.inventory(5), 1);
});

test("visitor completes once and reload does not duplicate the daily reset", async () => {
  const game = await core();
  game.setDay(20261209);
  game.dailyReset(20261209);
  game.spawnVisitor(20261209);
  assert.equal(game.visitorStatus, 1);
  assert.equal(game.completeVisitor(), 1);
  assert.equal(game.visitorStatus, 2);
  assert.equal(game.completeVisitor(), 0);
  assert.equal(game.stamps, 1);
  const snapshot = game.snapshot();
  const restored = await core();
  restored.restore(snapshot);
  restored.setDay(20261209);
  restored.dailyReset(20261209);
  assert.equal(restored.visitorStatus, 2);
  assert.equal(restored.stamps, 1);
});

test("snapshot restore preserves explicit zero needs, petals and paid levels", async () => {
  const game = await core();
  game.addVillager(1, 0);
  game.exports.set_wallet(42);
  game.exports.set_day(20261210);
  game.exports.set_day_petals(7);
  game.exports.set_levels_paid(4);
  game.exports.set_stamps(3);
  game.exports.set_inventory(0, 2);
  game.exports.set_inventory(17, 5);
  game.exports.set_needs(0, 0, 0, 0);
  game.exports.set_bond(0, 0);
  game.exports.set_needs(1, 55, 65, 75);
  game.exports.set_equipment(0, 0, 5);
  game.exports.set_placement(0, 0, 0);
  game.exports.set_visitor(1, 2);
  const snapshot = game.snapshot();
  assert.equal(snapshot.version, 1);
  assert.equal(snapshot.villagers[0].energy, 0);

  const restored = await core();
  assert.equal(restored.restore(snapshot), true);
  assert.equal(restored.count, 2);
  assert.equal(restored.wallet, 42);
  assert.equal(restored.day, 20261210);
  assert.equal(restored.dayPetals, 7);
  assert.equal(restored.levelsPaid, 4);
  assert.equal(restored.stamps, 3);
  assert.equal(restored.inventory(0), 2);
  assert.equal(restored.inventory(17), 5);
  assert.equal(restored.energy(0), 0);
  assert.equal(restored.fullness(0), 0);
  assert.equal(restored.social(0), 0);
  assert.equal(restored.bond(0), 0);
  assert.equal(restored.energy(1), 55);
  assert.equal(restored.fullness(1), 65);
  assert.equal(restored.social(1), 75);
  assert.equal(restored.equipment(0, 0), 5);
  assert.equal(restored.placement(0, 0), 0);
  assert.equal(restored.visitorStatus, 1);
  assert.equal(restored.visitorRequest, 2);

  const future = await core();
  assert.equal(future.restore({ ...snapshot, version: 9 }), false);
});

test("daily reset and visitor completion stay idempotent across reload", async () => {
  const game = await core();
  game.setDay(20261210);
  assert.equal(game.dailyReset(20261210), 1);
  assert.equal(game.dailyReset(20261210), 0);
  const request = game.spawnVisitor(20261210);
  assert.equal(game.visitorStatus, 1);
  assert.equal(game.spawnVisitor(20261210), request);
  assert.equal(game.completeVisitor(), 1);
  assert.equal(game.visitorStatus, 2);
  assert.equal(game.stamps, 1);

  const restored = await core();
  restored.restore(game.snapshot());
  restored.setDay(20261210);
  assert.equal(restored.dailyReset(20261210), 0, "a same-day reload must not decay twice");
  assert.equal(restored.spawnVisitor(20261210), request);
  assert.equal(restored.visitorStatus, 2, "a completed visitor must not reopen on reload");
  assert.equal(restored.stamps, 1);

  // A genuinely new day runs exactly one reset and opens one fresh visitor.
  restored.setDay(20261211);
  assert.equal(restored.dailyReset(20261211), 1);
  assert.equal(restored.visitorStatus, 0);
  assert.equal(restored.spawnVisitor(20261211), restored.visitorRequest);
  assert.equal(restored.visitorStatus, 1);
  assert.equal(restored.stamps, 1);
});

test("haven roster uses the 3D chibi Teto and de-duplicates imports", () => {
  const vrmBlob = new Blob(["vrm"], { type: "model/gltf-binary" });
  const imported = [
    { name: "friend.vrm", blob: new Blob(["aaa"]), size: 3 },
    { name: "friend.glb", blob: new Blob(["bbb"]), size: 3 },
    { name: "friend.glb", blob: new Blob(["ccc"]), size: 3 },
  ];
  const models = buildHavenModels({ vrm: { name: "teto.vrm", blob: vrmBlob, builtin: true, size: 3 }, imported });
  assert.deepEqual(models[0], { name: "Teto", kind: "chibi3d", style: "teto", size: 0 });
  assert.equal(models.filter((model) => model.type === "vrm").length, 1, "built-in VRM is replaced by the 3D chibi");
  assert.equal(models.filter((model) => model.type === "glb").length, 1, "identical glb names collapse to one");

  const custom = buildHavenModels({ vrm: { name: "custom.vrm", blob: vrmBlob, builtin: false } });
  assert.equal(custom.length, 1);
  assert.equal(custom[0].type, "vrm");

  const libraryOnly = buildHavenModels({ library: [{ name: "Miku", style: "miku" }] });
  assert.equal(libraryOnly[0].kind, "chibi3d", "the default village model is 3D");
});

test("chibi records normalize to the {name,kind,style} contract", () => {
  assert.equal(normalizeChibiStyle(" Miku "), "miku");
  assert.equal(normalizeChibiStyle("../escape"), "");
  assert.deepEqual(chibiModelRecord({ name: " Miku ", style: "MIKU" }), {
    name: "Miku", kind: "chibi", style: "miku",
  });
  assert.equal(chibiModelRecord({ style: "../bad" }), null);
});

test("haven progress snapshot exposes the live level contract", () => {
  const progress = new Progress({ level: 3, xp: 40, totalXp: 510, streak: 2 });
  const snapshot = progressSnapshotFor(progress);
  assert.deepEqual(Object.keys(snapshot).sort(), [
    "level", "nextXp", "ratio", "streak", "title", "totalXp", "xp",
  ]);
  assert.equal(snapshot.level, 3);
  assert.equal(snapshot.xp, 40);
  assert.equal(snapshot.nextXp, 295);
  assert.equal(snapshot.ratio, 40 / 295);
  assert.equal(snapshot.title, "Kouhai");
  assert.equal(snapshot.streak, 2);
  assert.equal(snapshot.totalXp, 510);

  // A level-up is reflected the next time the snapshot is pulled.
  progress.add(300);
  const after = progressSnapshotFor(progress);
  assert.equal(after.level, 4);
  assert.equal(after.xp, 45);
  assert.equal(after.title, "Kouhai");
});
