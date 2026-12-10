import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { GameCore, hashText } from "../src/game-core.js";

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
