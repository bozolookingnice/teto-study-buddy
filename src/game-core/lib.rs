// Chibi Haven game core — compiled to WebAssembly.
// Owns companions, movement, needs, wallet, shop, housing, clothing, visitors
// and village progression. No external crates; the module is a plain cdylib.
#![allow(clippy::missing_safety_doc)]

const MAX_VILLAGERS: usize = 8;
const ITEMS: usize = 18;
const SLOTS: usize = 9;
const EQUIP_SLOTS: usize = 4;
const HASHES: usize = 64;
const DAILY_PETAL_CAP: u32 = 60;

// Item indices are part of the JS/UI contract:
//   0..=4 furniture, 5..=8 clothing, 9..=11 food, 12..=14 toys, 15..=17 decor.
// Clothing slots are head (0), face (1), body (2), feet (3).
const RED_RIBBON: i32 = 5;
const COZY_CARDIGAN: i32 = 6;
const GARDEN_BOOTS: i32 = 7;
const ROUND_GLASSES: i32 = 8;
const FIRST_FOOD: i32 = 9;
const LAST_FOOD: i32 = 11;
const FIRST_TOY: i32 = 12;
const LAST_TOY: i32 = 14;
const FIRST_DECOR: i32 = 15;
const LAST_DECOR: i32 = 17;

#[derive(Clone, Copy)]
struct Villager {
    active: bool,
    x: f32,
    z: f32,
    tx: f32,
    tz: f32,
    hx: f32,
    hz: f32,
    state: u32, // 0 idle, 1 walk, 2 play, 3 nap
    wait: f32,
    speed: f32,
    energy: f32,
    fullness: f32,
    social: f32,
    bond: f32,
    bond_today: f32,
    house: u32,
    equipment: [i32; EQUIP_SLOTS],
}

const EMPTY: Villager = Villager {
    active: false,
    x: 0.0,
    z: 0.0,
    tx: 0.0,
    tz: 0.0,
    hx: 0.0,
    hz: 0.0,
    state: 0,
    wait: 0.0,
    speed: 0.8,
    energy: 70.0,
    fullness: 70.0,
    social: 70.0,
    bond: 0.0,
    bond_today: 0.0,
    house: 0,
    equipment: [-1; EQUIP_SLOTS],
};

struct Game {
    seed: u32,
    wallet: u32,
    day: u32,
    day_petals: u32,
    levels_paid: u32,
    count: u32,
    villagers: [Villager; MAX_VILLAGERS],
    inventory: [u32; ITEMS],
    placements: [[i32; SLOTS]; MAX_VILLAGERS],
    hashes: [u64; HASHES],
    hash_count: u32,
    // Visitor: 0 = none, 1 = waiting, 2 = completed.
    visitor: u32,
    visitor_request: u32,
    visitor_day: u32,
    visitor_spawned: bool,
    stamps: u32,
    // Daily reset is idempotent for one concrete calendar day.
    reset_day: u32,
    reset_valid: bool,
    // set_day_petals runs just before set_day while the host hydrates a
    // snapshot; remember that so set_day does not erase restored petals.
    petals_hydrated: bool,
}

static mut GAME: Game = Game {
    seed: 0x9e37_79b9,
    wallet: 0,
    day: 0,
    day_petals: 0,
    levels_paid: 0,
    count: 0,
    villagers: [EMPTY; MAX_VILLAGERS],
    inventory: [0; ITEMS],
    placements: [[-1; SLOTS]; MAX_VILLAGERS],
    hashes: [0; HASHES],
    hash_count: 0,
    visitor: 0,
    visitor_request: 0,
    visitor_day: 0,
    visitor_spawned: false,
    stamps: 0,
    reset_day: 0,
    reset_valid: false,
    petals_hydrated: false,
};

const PRICES: [u32; ITEMS] = [
    25, 45, 60, 40, 50, // furniture
    20, 35, 30, 40, // clothing
    8, 10, 12, // food
    18, 28, 45, // toys
    15, 22, 30, // decor
];

// Comfort contributed while an item is placed in a house.
const COMFORT: [u32; ITEMS] = [
    2, 3, 4, 3, 2, // furniture
    0, 0, 0, 0, // clothing
    0, 0, 0, // food
    1, 2, 2, // toys
    1, 2, 2, // decor
];

// Mood bonus contributed while a piece of clothing is equipped.
const EQUIP_MOOD: [f32; ITEMS] = [
    0.0, 0.0, 0.0, 0.0, 0.0, 2.0, 3.0, 2.0, 2.0, // ribbon, cardigan, boots, glasses
    0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0,
];

const HOUSES: [(f32, f32); 8] = [
    (-5.0, -2.2),
    (4.8, -2.4),
    (-5.4, 2.6),
    (5.2, 2.4),
    (-1.4, -5.4),
    (2.0, -5.2),
    (-3.0, 5.0),
    (3.2, 5.0),
];

fn game() -> &'static mut Game {
    unsafe { &mut *core::ptr::addr_of_mut!(GAME) }
}

fn rand(state: &mut u32) -> f32 {
    *state ^= *state << 13;
    *state ^= *state >> 17;
    *state ^= *state << 5;
    (*state % 10000) as f32 / 10000.0
}

fn mix32(mut x: u32) -> u32 {
    x ^= x >> 16;
    x = x.wrapping_mul(0x7feb_352d);
    x ^= x >> 15;
    x = x.wrapping_mul(0x846c_a68b);
    x ^= x >> 16;
    x
}

fn is_clothing(item: i32) -> bool {
    (RED_RIBBON..=ROUND_GLASSES).contains(&item)
}

fn is_food(item: i32) -> bool {
    (FIRST_FOOD..=LAST_FOOD).contains(&item)
}

fn is_placeable(item: i32) -> bool {
    (0..=4).contains(&item) || (FIRST_TOY..=LAST_DECOR).contains(&item)
}

// Canonical clothing slot: head, face, body, feet.
fn clothing_slot(item: i32) -> Option<u32> {
    match item {
        RED_RIBBON => Some(0),
        ROUND_GLASSES => Some(1),
        COZY_CARDIGAN => Some(2),
        GARDEN_BOOTS => Some(3),
        _ => None,
    }
}

fn item_tier(item: i32) -> u32 {
    if (0..=4).contains(&item) {
        4
    } else if is_clothing(item) {
        3
    } else if (FIRST_TOY..=LAST_TOY).contains(&item) {
        2
    } else if (FIRST_DECOR..=LAST_DECOR).contains(&item) {
        1
    } else {
        0
    }
}

fn comfort_of(g: &Game, id: usize) -> f32 {
    if id >= MAX_VILLAGERS {
        return 0.0;
    }
    let mut c = 10.0;
    for item in g.placements[id] {
        if item >= 0 && (item as usize) < ITEMS {
            c += COMFORT[item as usize] as f32 * 4.0;
        }
    }
    c.min(100.0)
}

fn equipment_mood(g: &Game, id: usize) -> f32 {
    if id >= MAX_VILLAGERS {
        return 0.0;
    }
    let mut bonus = 0.0;
    for item in g.villagers[id].equipment {
        if item >= 0 && (item as usize) < ITEMS {
            bonus += EQUIP_MOOD[item as usize];
        }
    }
    bonus
}

fn add_bond(v: &mut Villager, amount: f32) {
    if amount <= 0.0 {
        return;
    }
    let next = (v.bond + amount).clamp(0.0, 100.0);
    let gained = next - v.bond;
    v.bond = next;
    if gained > 0.0 {
        v.bond_today += gained;
    }
}

fn visitor_request_for(seed: u32, day: u32) -> u32 {
    mix32(seed ^ day.wrapping_mul(0x9e37_79b1) ^ 0x85eb_ca6b) & 3
}

fn visitor_reward(seed: u32, day: u32, request: u32) -> usize {
    let roll =
        (mix32(seed ^ day.rotate_left(7) ^ request.wrapping_mul(0x27d4_eb2d)) % 1000) as usize;
    match request {
        0 => FIRST_TOY as usize + roll % 3,
        1 => FIRST_FOOD as usize + roll % 3,
        2 => FIRST_DECOR as usize + roll % 3,
        _ => roll % 5,
    }
}

fn clear_visitor(g: &mut Game) {
    g.visitor = 0;
    g.visitor_request = 0;
    g.visitor_day = 0;
    g.visitor_spawned = false;
}

#[no_mangle]
pub extern "C" fn init(seed: u32) {
    let g = game();
    g.seed = seed | 1;
    g.count = 0;
    g.wallet = 0;
    g.day = 0;
    g.day_petals = 0;
    g.levels_paid = 0;
    g.villagers = [EMPTY; MAX_VILLAGERS];
    g.inventory = [0; ITEMS];
    g.placements = [[-1; SLOTS]; MAX_VILLAGERS];
    g.hashes = [0; HASHES];
    g.hash_count = 0;
    g.visitor = 0;
    g.visitor_request = 0;
    g.visitor_day = 0;
    g.visitor_spawned = false;
    g.stamps = 0;
    g.reset_day = 0;
    g.reset_valid = false;
    g.petals_hydrated = false;
}

#[no_mangle]
pub extern "C" fn add_villager(house: u32, color: u32) -> u32 {
    let g = game();
    if g.count as usize >= MAX_VILLAGERS {
        return u32::MAX;
    }
    let id = g.count as usize;
    let (hx, hz) = HOUSES[id % HOUSES.len()];
    let mut v = EMPTY;
    v.active = true;
    v.house = house % 8;
    v.hx = hx;
    v.hz = hz;
    v.x = hx;
    v.z = hz + 1.2;
    v.tx = v.x;
    v.tz = v.z;
    v.wait = 1.0 + rand(&mut g.seed) * 3.0;
    v.speed = 0.7 + rand(&mut g.seed) * 0.35;
    v.bond = 0.0;
    v.bond_today = 0.0;
    v.equipment = [-1; EQUIP_SLOTS];
    v.energy = 70.0 + rand(&mut g.seed) * 10.0;
    v.fullness = 70.0 + rand(&mut g.seed) * 10.0;
    v.social = 65.0 + rand(&mut g.seed) * 10.0;
    let _ = color;
    g.villagers[id] = v;
    g.count += 1;
    id as u32
}

#[no_mangle]
pub extern "C" fn tick(dt: f32) {
    let g = game();
    let dt = dt.clamp(0.0, 0.1);
    for id in 0..g.count as usize {
        let v = &mut g.villagers[id];
        if !v.active {
            continue;
        }
        v.energy = (v.energy - dt * 0.18).max(25.0);
        v.fullness = (v.fullness - dt * 0.12).max(25.0);
        v.social = (v.social - dt * 0.08).max(20.0);
        if v.state == 1 {
            let dx = v.tx - v.x;
            let dz = v.tz - v.z;
            let dist = (dx * dx + dz * dz).sqrt();
            if dist < 0.08 {
                v.x = v.tx;
                v.z = v.tz;
                v.state = 0;
                v.wait = 1.5 + rand(&mut g.seed) * 4.5;
            } else {
                let step = (v.speed * dt).min(dist);
                v.x += dx / dist * step;
                v.z += dz / dist * step;
            }
        } else if v.state == 2 || v.state == 3 {
            v.wait -= dt;
            if v.wait <= 0.0 {
                v.state = 0;
                v.wait = 1.0 + rand(&mut g.seed) * 3.0;
            }
        } else {
            v.wait -= dt;
            if v.wait <= 0.0 {
                let roll = rand(&mut g.seed);
                if roll < 0.32 {
                    v.tx = v.hx;
                    v.tz = v.hz + 1.1;
                } else if roll < 0.72 {
                    let a = rand(&mut g.seed) * 6.283;
                    v.tx = a.cos() * 2.4;
                    v.tz = a.sin() * 2.4 + 0.6;
                } else {
                    let a = rand(&mut g.seed) * 6.283;
                    v.tx = a.cos() * 5.0;
                    v.tz = a.sin() * 3.8;
                }
                v.state = 1;
            }
        }
    }
}

#[no_mangle]
pub extern "C" fn interact(id: u32, action: u32, item: i32) -> u32 {
    let g = game();
    let idx = id as usize;
    if idx >= g.count as usize {
        return 0;
    }
    let (hx, hz) = (g.villagers[idx].hx, g.villagers[idx].hz);
    let v = &mut g.villagers[idx];
    match action {
        0 => {
            v.tx = 0.0;
            v.tz = 2.2;
            v.state = 1;
            v.social = (v.social + 4.0).min(100.0);
        }
        1 => {
            v.state = 2;
            v.wait = 2.5;
            v.energy = (v.energy - 8.0).max(0.0);
            v.social = (v.social + 8.0).min(100.0);
            add_bond(v, 2.0);
        }
        2 => {
            v.tx = hx;
            v.tz = hz;
            v.state = 3;
            v.wait = 4.0;
            v.energy = (v.energy + 22.0).min(100.0);
        }
        3 => {
            if item >= 0
                && (item as usize) < ITEMS
                && is_food(item)
                && g.inventory[item as usize] > 0
            {
                g.inventory[item as usize] -= 1;
                v.fullness = (v.fullness + 22.0).min(100.0);
                v.social = (v.social + 3.0).min(100.0);
                add_bond(v, 1.0);
            } else {
                return 0;
            }
        }
        4 => {
            v.social = (v.social + 6.0).min(100.0);
            add_bond(v, 1.0);
        }
        _ => {}
    }
    (v.energy + v.fullness + v.social) as u32
}

#[no_mangle]
pub extern "C" fn mood(id: u32) -> f32 {
    let g = game();
    let idx = id as usize;
    if idx >= g.count as usize {
        return 0.0;
    }
    let v = &g.villagers[idx];
    let base = v.energy * 0.30 + v.fullness * 0.25 + v.social * 0.20 + comfort_of(g, idx) * 0.15;
    let bond_bonus = v.bond.clamp(0.0, 100.0) * 0.10;
    (base + bond_bonus + equipment_mood(g, idx)).clamp(0.0, 100.0)
}

#[no_mangle]
pub extern "C" fn buy(item: u32) -> u32 {
    let g = game();
    if item as usize >= ITEMS {
        return 0;
    }
    let price = PRICES[item as usize];
    if g.wallet < price {
        return 0;
    }
    g.wallet -= price;
    g.inventory[item as usize] = g.inventory[item as usize].saturating_add(1);
    1
}

#[no_mangle]
pub extern "C" fn place(id: u32, item: i32, slot: u32) -> u32 {
    let g = game();
    let idx = id as usize;
    if idx >= g.count as usize
        || slot as usize >= SLOTS
        || item < 0
        || item as usize >= ITEMS
        || !is_placeable(item)
    {
        return 0;
    }
    if g.inventory[item as usize] == 0 {
        return 0;
    }
    // Never overwrite an occupied anchor; the caller must remove it first so
    // the previous item cannot be silently lost.
    if g.placements[idx][slot as usize] >= 0 {
        return 0;
    }
    g.inventory[item as usize] -= 1;
    g.placements[idx][slot as usize] = item;
    1
}

#[no_mangle]
pub extern "C" fn remove(id: u32, slot: u32) -> u32 {
    let g = game();
    let idx = id as usize;
    if idx >= g.count as usize || slot as usize >= SLOTS {
        return 0;
    }
    let item = g.placements[idx][slot as usize];
    if item < 0 {
        return 0;
    }
    g.placements[idx][slot as usize] = -1;
    g.inventory[item as usize] = g.inventory[item as usize].saturating_add(1);
    1
}

#[no_mangle]
pub extern "C" fn equip(id: u32, item: i32, slot: u32) -> u32 {
    let g = game();
    let idx = id as usize;
    if idx >= g.count as usize || slot as usize >= EQUIP_SLOTS {
        return 0;
    }
    if item < 0 || item as usize >= ITEMS || !is_clothing(item) {
        return 0;
    }
    if clothing_slot(item) != Some(slot) {
        return 0;
    }
    if g.inventory[item as usize] == 0 {
        return 0;
    }
    if g.villagers[idx].equipment[slot as usize] >= 0 {
        return 0;
    }
    g.inventory[item as usize] -= 1;
    g.villagers[idx].equipment[slot as usize] = item;
    add_bond(&mut g.villagers[idx], 1.0);
    1
}

#[no_mangle]
pub extern "C" fn unequip(id: u32, slot: u32) -> u32 {
    let g = game();
    let idx = id as usize;
    if idx >= g.count as usize || slot as usize >= EQUIP_SLOTS {
        return 0;
    }
    let item = g.villagers[idx].equipment[slot as usize];
    if item < 0 {
        return 0;
    }
    g.villagers[idx].equipment[slot as usize] = -1;
    g.inventory[item as usize] = g.inventory[item as usize].saturating_add(1);
    1
}

#[no_mangle]
pub extern "C" fn gift(id: u32, item: i32) -> u32 {
    let g = game();
    let idx = id as usize;
    if idx >= g.count as usize || item < 0 || item as usize >= ITEMS {
        return 0;
    }
    // Gifts are comfort items, not snacks.
    if is_food(item) || g.inventory[item as usize] == 0 {
        return 0;
    }
    g.inventory[item as usize] -= 1;
    let v = &mut g.villagers[idx];
    let gain = match item_tier(item) {
        4 => 4.0,
        3 => 6.0,
        2 => 5.0,
        _ => 3.0,
    };
    add_bond(v, gain);
    v.social = (v.social + 4.0).min(100.0);
    1
}

#[no_mangle]
pub extern "C" fn daily_reset(day: u32) -> u32 {
    let g = game();
    if g.reset_valid && g.reset_day == day {
        return 0;
    }
    g.reset_valid = true;
    g.reset_day = day;
    g.day = day;
    g.day_petals = 0;
    g.petals_hydrated = false;
    for v in g.villagers.iter_mut() {
        // Gentle overnight decay, never below zero and never increasing a need.
        if v.energy > 0.0 {
            v.energy = (v.energy - 6.0).max(0.0);
        }
        if v.fullness > 0.0 {
            v.fullness = (v.fullness - 7.0).max(0.0);
        }
        if v.social > 0.0 {
            v.social = (v.social - 5.0).max(0.0);
        }
        v.bond_today = 0.0;
    }
    clear_visitor(g);
    1
}

// `set_day` keeps its historical day-change behavior: a new day clears the
// daily petal counter and any waiting visitor. set_day_petals marks the counter
// as hydrated, so the host's post-restore set_day(today) keeps restored petals;
// daily_reset still owns decay and the full daily pass.
#[no_mangle]
pub extern "C" fn set_day(day: u32) {
    let g = game();
    if day != g.day {
        g.day = day;
        if !g.petals_hydrated {
            g.day_petals = 0;
        }
        clear_visitor(g);
    }
    g.petals_hydrated = false;
}

#[no_mangle]
pub extern "C" fn visitor_spawn(day: u32) -> u32 {
    let g = game();
    if g.visitor_spawned && g.visitor_day == day {
        return g.visitor_request;
    }
    g.visitor_day = day;
    g.visitor_spawned = true;
    g.visitor_request = visitor_request_for(g.seed, day);
    g.visitor = 1;
    g.visitor_request
}

#[no_mangle]
pub extern "C" fn visitor_status() -> u32 {
    game().visitor
}

// Compatibility alias for callers that use the descriptive state name.
#[no_mangle]
pub extern "C" fn visitor_state() -> u32 {
    game().visitor
}

#[no_mangle]
pub extern "C" fn visitor_request() -> u32 {
    game().visitor_request
}

#[no_mangle]
pub extern "C" fn visitor_complete() -> u32 {
    let g = game();
    if g.visitor != 1 {
        return 0;
    }
    g.visitor = 2;
    g.stamps = g.stamps.saturating_add(1);
    let reward = visitor_reward(g.seed, g.visitor_day, g.visitor_request);
    g.inventory[reward] = g.inventory[reward].saturating_add(1);
    1
}

#[no_mangle]
pub extern "C" fn stamps() -> u32 {
    game().stamps
}

#[no_mangle]
pub extern "C" fn award_study(xp: u32, levels: u32, streak: u32, hash: u64) -> u32 {
    let g = game();
    if hash != 0 {
        for i in 0..g.hash_count as usize {
            if g.hashes[i] == hash {
                return 0;
            }
        }
        if (g.hash_count as usize) < HASHES {
            g.hashes[g.hash_count as usize] = hash;
            g.hash_count += 1;
        } else {
            // Fixed-size anti-duplicate ring: retain the most recent 64 keys.
            g.hashes[(hash as usize) % HASHES] = hash;
        }
    }
    let mut petals = (xp / 4).clamp(1, 5);
    if levels > 0 {
        petals = petals.saturating_add(levels.saturating_mul(25));
    }
    if streak > 0 && g.day_petals == 0 {
        petals = petals.saturating_add(streak.min(35));
    }
    let remaining = DAILY_PETAL_CAP.saturating_sub(g.day_petals);
    petals = petals.min(remaining);
    if petals > 0 {
        g.day_petals += petals;
        g.wallet = g.wallet.saturating_add(petals);
    }
    petals
}

#[no_mangle]
pub extern "C" fn wallet() -> u32 {
    game().wallet
}

#[no_mangle]
pub extern "C" fn day_petals() -> u32 {
    game().day_petals
}

#[no_mangle]
pub extern "C" fn day() -> u32 {
    game().day
}

#[no_mangle]
pub extern "C" fn levels_paid() -> u32 {
    game().levels_paid
}

#[no_mangle]
pub extern "C" fn villager_count() -> u32 {
    game().count
}

#[no_mangle]
pub extern "C" fn villager_x(id: u32) -> f32 {
    game()
        .villagers
        .get(id as usize)
        .map(|v| v.x)
        .unwrap_or(0.0)
}

#[no_mangle]
pub extern "C" fn villager_z(id: u32) -> f32 {
    game()
        .villagers
        .get(id as usize)
        .map(|v| v.z)
        .unwrap_or(0.0)
}

#[no_mangle]
pub extern "C" fn villager_state(id: u32) -> u32 {
    game()
        .villagers
        .get(id as usize)
        .map(|v| v.state)
        .unwrap_or(0)
}

#[no_mangle]
pub extern "C" fn villager_energy(id: u32) -> f32 {
    game()
        .villagers
        .get(id as usize)
        .map(|v| v.energy)
        .unwrap_or(0.0)
}

#[no_mangle]
pub extern "C" fn villager_fullness(id: u32) -> f32 {
    game()
        .villagers
        .get(id as usize)
        .map(|v| v.fullness)
        .unwrap_or(0.0)
}

#[no_mangle]
pub extern "C" fn villager_social(id: u32) -> f32 {
    game()
        .villagers
        .get(id as usize)
        .map(|v| v.social)
        .unwrap_or(0.0)
}

#[no_mangle]
pub extern "C" fn villager_bond(id: u32) -> f32 {
    game()
        .villagers
        .get(id as usize)
        .map(|v| v.bond)
        .unwrap_or(0.0)
}

#[no_mangle]
pub extern "C" fn villager_comfort(id: u32) -> f32 {
    let g = game();
    if id as usize >= g.count as usize {
        return 0.0;
    }
    comfort_of(g, id as usize)
}

#[no_mangle]
pub extern "C" fn bond(id: u32) -> f32 {
    villager_bond(id)
}

#[no_mangle]
pub extern "C" fn comfort(id: u32) -> f32 {
    villager_comfort(id)
}

#[no_mangle]
pub extern "C" fn inventory(item: u32) -> u32 {
    game().inventory.get(item as usize).copied().unwrap_or(0)
}

#[no_mangle]
pub extern "C" fn placement(id: u32, slot: u32) -> i32 {
    game()
        .placements
        .get(id as usize)
        .and_then(|p| p.get(slot as usize))
        .copied()
        .unwrap_or(-1)
}

#[no_mangle]
pub extern "C" fn equipment(id: u32, slot: u32) -> i32 {
    let g = game();
    if id as usize >= g.count as usize {
        return -1;
    }
    g.villagers
        .get(id as usize)
        .and_then(|v| v.equipment.get(slot as usize))
        .copied()
        .unwrap_or(-1)
}

#[no_mangle]
pub extern "C" fn set_wallet(value: u32) {
    game().wallet = value;
}

#[no_mangle]
pub extern "C" fn set_inventory(item: u32, value: u32) {
    if (item as usize) < ITEMS {
        game().inventory[item as usize] = value;
    }
}

#[no_mangle]
pub extern "C" fn set_placement(id: u32, slot: u32, item: i32) {
    let g = game();
    if (id as usize) < MAX_VILLAGERS && (slot as usize) < SLOTS && item >= -1 && item < ITEMS as i32
    {
        g.placements[id as usize][slot as usize] = item;
    }
}

#[no_mangle]
pub extern "C" fn set_equipment(id: u32, slot: u32, item: i32) {
    let g = game();
    let idx = id as usize;
    if idx >= MAX_VILLAGERS || slot as usize >= EQUIP_SLOTS {
        return;
    }
    if item < -1 || item >= ITEMS as i32 {
        return;
    }
    if item >= 0 {
        if !is_clothing(item) || clothing_slot(item) != Some(slot) {
            return;
        }
    }
    g.villagers[idx].equipment[slot as usize] = item;
}

#[no_mangle]
pub extern "C" fn set_needs(id: u32, e: f32, f: f32, s: f32) {
    let g = game();
    if let Some(v) = g.villagers.get_mut(id as usize) {
        v.energy = e.clamp(0.0, 100.0);
        v.fullness = f.clamp(0.0, 100.0);
        v.social = s.clamp(0.0, 100.0);
    }
}

#[no_mangle]
pub extern "C" fn set_bond(id: u32, value: f32) {
    let g = game();
    if let Some(v) = g.villagers.get_mut(id as usize) {
        v.bond = if value.is_finite() {
            value.clamp(0.0, 100.0)
        } else {
            0.0
        };
    }
}

#[no_mangle]
pub extern "C" fn set_stamps(value: u32) {
    game().stamps = value;
}

#[no_mangle]
pub extern "C" fn set_visitor(status: u32, request: u32) {
    let g = game();
    let status = status.min(2);
    let request = request.min(3);
    g.visitor = status;
    if status == 0 {
        g.visitor_request = 0;
        g.visitor_day = 0;
        g.visitor_spawned = false;
    } else {
        g.visitor_request = request;
        g.visitor_day = g.day;
        g.visitor_spawned = true;
    }
    // Hydration marker for the host: loadGame() restores a snapshot and then
    // calls set_day(today) + daily_reset(today) unconditionally. The restored
    // day already had its daily pass, so a same-day reload must be a no-op;
    // a genuinely newer day still differs and applies normally.
    g.reset_day = g.day;
    g.reset_valid = true;
}

#[no_mangle]
pub extern "C" fn set_levels_paid(value: u32) {
    game().levels_paid = value;
}

#[no_mangle]
pub extern "C" fn set_day_petals(value: u32) {
    let g = game();
    g.day_petals = value;
    g.petals_hydrated = true;
}

#[no_mangle]
pub extern "C" fn chapter() -> u32 {
    let g = game();
    let residents = g.count;
    let placements: usize = g
        .placements
        .iter()
        .flat_map(|p| p.iter())
        .filter(|&&x| x >= 0)
        .count();
    let max_comfort = (0..g.count as usize)
        .map(|i| comfort_of(g, i))
        .fold(0.0, f32::max);
    if residents >= 4 && placements >= 9 && max_comfort >= 50.0 && g.stamps >= 2 {
        5
    } else if residents >= 3 && max_comfort >= 50.0 && g.stamps >= 1 {
        4
    } else if residents >= 2 && placements >= 5 {
        3
    } else if placements >= 2 && max_comfort >= 25.0 {
        2
    } else {
        1
    }
}
