/** WebAssembly game core for Chibi Haven. */
export const ITEM_COUNT = 18;
export const HOUSE_COUNT = 8;
export const MAX_VILLAGERS = 8;
export const PLACEMENT_SLOTS = 9;
export const EQUIPMENT_SLOTS = 4;
export const SNAPSHOT_VERSION = 1;

function integer(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number)
    ? Math.min(0xFFFFFFFF, Math.max(0, Math.floor(number)))
    : fallback;
}

/** Keep an explicit 0: `Number(value) || fallback` would turn it into 70. */
function finiteOr(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function optionalIndex(value) {
  const number = Number(value);
  return Number.isInteger(number) && number >= -1 ? number : -1;
}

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
    return this.exports.award_study(
      integer(xp) >>> 0,
      integer(levels) >>> 0,
      integer(streak) >>> 0,
      BigInt(hash || 0),
    );
  }
  get wallet() { return this.exports.wallet(); }
  get dayPetals() { return this.exports.day_petals(); }
  get day() { return this.exports.day?.() ?? 0; }
  get count() { return this.exports.villager_count(); }
  get levelsPaid() { return this.exports.levels_paid(); }
  setLevelsPaid(value) { this.exports.set_levels_paid?.(integer(value)); }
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
  equipment(id, slot) { return this.exports.equipment?.(id, slot) ?? -1; }
  equip(id, item, slot) { return this.exports.equip?.(id, item, slot) ?? 0; }
  unequip(id, slot) { return this.exports.unequip?.(id, slot) ?? 0; }
  gift(id, item) { return this.exports.gift?.(id, item) ?? 0; }
  get stamps() { return this.exports.stamps?.() ?? 0; }
  get visitorStatus() { return this.exports.visitor_status?.() ?? 0; }
  get visitorRequest() { return this.exports.visitor_request?.() ?? 0; }
  get visitor() { return { status: this.visitorStatus, request: this.visitorRequest }; }
  completeVisitor() { return this.exports.visitor_complete?.() ?? 0; }
  spawnVisitor(day = 0) { return this.exports.visitor_spawn?.(day) ?? 0; }
  dailyReset(day = 0) { return this.exports.daily_reset?.(day) ?? 0; }

  snapshot() {
    const villagers = [];
    for (let id = 0; id < this.count; id += 1) {
      villagers.push({
        energy: this.energy(id), fullness: this.fullness(id), social: this.social(id),
        bond: this.bond(id),
        placements: Array.from({ length: PLACEMENT_SLOTS }, (_, slot) => this.placement(id, slot)),
        equipment: Array.from({ length: EQUIPMENT_SLOTS }, (_, slot) => this.equipment(id, slot)),
      });
    }
    return {
      version: SNAPSHOT_VERSION,
      wallet: this.wallet,
      dayPetals: this.dayPetals,
      levelsPaid: this.levelsPaid,
      day: this.day,
      visitorStatus: this.visitorStatus,
      visitorRequest: this.visitorRequest,
      stamps: this.stamps,
      villagers,
      inventory: Array.from({ length: ITEM_COUNT }, (_, item) => this.inventory(item)),
    };
  }

  /**
   * Hydrate the WASM singleton from a saved snapshot. The snapshot is local,
   * but it can still be old or hand-edited, so every scalar is clamped here
   * instead of trusting the file. Explicit zero needs are preserved.
   */
  restore(snapshot) {
    if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) return false;
    if (snapshot.version !== undefined && Number(snapshot.version) !== SNAPSHOT_VERSION) return false;
    this.init(0x51ed270b);
    const villagers = Array.isArray(snapshot.villagers)
      ? snapshot.villagers.slice(0, MAX_VILLAGERS)
      : [];
    for (const villager of villagers) {
      if (!villager || typeof villager !== "object") continue;
      const id = this.addVillager(0, 0);
      const energy = finiteOr(villager.energy, 70);
      const fullness = finiteOr(villager.fullness, 70);
      const social = finiteOr(villager.social, 70);
      this.exports.set_needs(id, energy, fullness, social);
      if (Number.isFinite(Number(villager.bond))) {
        this.exports.set_bond?.(id, Math.max(0, Math.min(100, Number(villager.bond))));
      }
      for (let slot = 0; slot < EQUIPMENT_SLOTS; slot += 1) {
        const item = optionalIndex(villager.equipment?.[slot]);
        if (item >= 0) this.exports.set_equipment?.(id, slot, item);
      }
      for (let slot = 0; slot < PLACEMENT_SLOTS; slot += 1) {
        const item = optionalIndex(villager.placements?.[slot]);
        if (item >= 0) this.exports.set_placement(id, slot, item);
      }
    }
    if (Number.isFinite(Number(snapshot.wallet))) this.exports.set_wallet(integer(snapshot.wallet));
    if (Number.isFinite(Number(snapshot.day))) this.exports.set_day?.(integer(snapshot.day));
    if (Number.isFinite(Number(snapshot.dayPetals))) this.exports.set_day_petals(integer(snapshot.dayPetals));
    if (Number.isFinite(Number(snapshot.levelsPaid))) this.exports.set_levels_paid(integer(snapshot.levelsPaid));
    if (Number.isFinite(Number(snapshot.stamps))) this.exports.set_stamps?.(integer(snapshot.stamps));
    if (Number.isFinite(Number(snapshot.visitorStatus))) {
      const status = Math.min(2, integer(snapshot.visitorStatus));
      const request = Math.min(3, integer(snapshot.visitorRequest));
      this.exports.set_visitor?.(status, request);
    }
    for (let item = 0; item < ITEM_COUNT; item += 1) {
      const count = snapshot.inventory?.[item];
      if (Number.isFinite(Number(count))) this.exports.set_inventory(item, integer(count));
    }
    return true;
  }
}
