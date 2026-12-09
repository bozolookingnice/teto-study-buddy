/** WebAssembly game core for Chibi Haven. */
export const ITEM_COUNT = 18;
export const HOUSE_COUNT = 8;

export async function loadGameCore(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Game core failed to load (${response.status}).`);
  const bytes = await response.arrayBuffer();
  const { instance } = await WebAssembly.instantiate(bytes, {});
  return new GameCore(instance.exports);
}

export function hashText(text) {
  let hash = 1469598103934665603n;
  const prime = 1099511628211n;
  for (const char of String(text || "")) {
    hash ^= BigInt(char.codePointAt(0));
    hash = BigInt.asUintN(64, hash * prime);
  }
  return hash;
}

export function localDayNumber(date = new Date()) {
  return date.getFullYear() * 10000 + (date.getMonth() + 1) * 100 + date.getDate();
}

export class GameCore {
  constructor(exports) {
    this.exports = exports;
  }

  init(seed = Date.now()) { this.exports.init(seed >>> 0); }
  addVillager(house = 0, color = 0) { return this.exports.add_villager(house, color); }
  tick(dt) { this.exports.tick(Math.max(0, Math.min(0.1, Number(dt) || 0))); }
  interact(id, action, item = -1) { return this.exports.interact(id, action, item); }
  mood(id) { return this.exports.mood(id); }
  buy(item) { return this.exports.buy(item); }
  place(id, item, slot) { return this.exports.place(id, item, slot); }
  remove(id, slot) { return this.exports.remove(id, slot); }
  setDay(day) { this.exports.set_day(day >>> 0); }
  awardStudy(xp, levels, streak, hash) {
    return this.exports.award_study(xp >>> 0, levels >>> 0, streak >>> 0, BigInt(hash || 0));
  }
  get wallet() { return this.exports.wallet(); }
  get dayPetals() { return this.exports.day_petals(); }
  get count() { return this.exports.villager_count(); }
  get levelsPaid() { return this.exports.levels_paid(); }
  get chapter() { return this.exports.chapter(); }
  x(id) { return this.exports.villager_x(id); }
  z(id) { return this.exports.villager_z(id); }
  state(id) { return this.exports.villager_state(id); }
  energy(id) { return this.exports.villager_energy(id); }
  fullness(id) { return this.exports.villager_fullness(id); }
  social(id) { return this.exports.villager_social(id); }
  bond(id) { return this.exports.villager_bond(id); }
  comfort(id) { return this.exports.villager_comfort(id); }
  inventory(item) { return this.exports.inventory(item); }
  placement(id, slot) { return this.exports.placement(id, slot); }

  snapshot() {
    const villagers = [];
    for (let id = 0; id < this.count; id += 1) {
      villagers.push({
        energy: this.energy(id), fullness: this.fullness(id), social: this.social(id),
        bond: this.bond(id),
        placements: Array.from({ length: 9 }, (_, slot) => this.placement(id, slot)),
      });
    }
    return {
      version: 1,
      wallet: this.wallet,
      dayPetals: this.dayPetals,
      levelsPaid: this.levelsPaid,
      villagers,
      inventory: Array.from({ length: ITEM_COUNT }, (_, item) => this.inventory(item)),
    };
  }

  restore(snapshot) {
    if (!snapshot || typeof snapshot !== "object") return false;
    this.init(0x51ed270b);
    for (const villager of Array.isArray(snapshot.villagers) ? snapshot.villagers.slice(0, 8) : []) {
      const id = this.addVillager(0, 0);
      this.exports.set_needs(id, Number(villager.energy) || 70, Number(villager.fullness) || 70, Number(villager.social) || 70);
      for (let slot = 0; slot < 9; slot += 1) {
        const item = villager.placements?.[slot];
        if (Number.isInteger(item) && item >= 0) this.exports.set_placement(id, slot, item);
      }
    }
    if (Number.isFinite(snapshot.wallet)) this.exports.set_wallet(Math.max(0, Math.floor(snapshot.wallet)));
    if (Number.isFinite(snapshot.dayPetals)) this.exports.set_day_petals(Math.max(0, Math.floor(snapshot.dayPetals)));
    if (Number.isFinite(snapshot.levelsPaid)) this.exports.set_levels_paid(Math.max(0, Math.floor(snapshot.levelsPaid)));
    for (let item = 0; item < ITEM_COUNT; item += 1) {
      const count = snapshot.inventory?.[item];
      if (Number.isFinite(count)) this.exports.set_inventory(item, Math.max(0, Math.floor(count)));
    }
    return true;
  }
}
