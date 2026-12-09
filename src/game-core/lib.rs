// Chibi Haven game core — compiled to WebAssembly.
// Owns companions, movement, needs, wallet, shop and village progression.
#![allow(clippy::missing_safety_doc)]

const MAX_VILLAGERS: usize = 8;
const ITEMS: usize = 18;
const SLOTS: usize = 9;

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
    house: u32,
}

const EMPTY: Villager = Villager {
    active: false, x: 0.0, z: 0.0, tx: 0.0, tz: 0.0, hx: 0.0, hz: 0.0,
    state: 0, wait: 0.0, speed: 0.8, energy: 70.0, fullness: 70.0, social: 70.0,
    bond: 0.0, house: 0,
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
    hashes: [u64; 64],
    hash_count: u32,
    visitor: u32,
    stamps: u32,
}

static mut GAME: Game = Game {
    seed: 0x9e3779b9,
    wallet: 0,
    day: 0,
    day_petals: 0,
    levels_paid: 0,
    count: 0,
    villagers: [EMPTY; MAX_VILLAGERS],
    inventory: [0; ITEMS],
    placements: [[-1; SLOTS]; MAX_VILLAGERS],
    hashes: [0; 64],
    hash_count: 0,
    visitor: 0,
    stamps: 0,
};

const PRICES: [u32; ITEMS] = [25,45,60,40,50,20,35,30,40,8,10,12,18,28,45,15,22,30];
const COMFORT: [u32; ITEMS] = [2,3,4,3,2,0,0,0,0,0,0,0,0,0,1,2,2,3];
const HOUSES: [(f32, f32); 8] = [
    (-5.0, -2.2), (4.8, -2.4), (-5.4, 2.6), (5.2, 2.4),
    (-1.4, -5.4), (2.0, -5.2), (-3.0, 5.0), (3.2, 5.0),
];

fn game() -> &'static mut Game { unsafe { &mut *core::ptr::addr_of_mut!(GAME) } }
fn rand(state: &mut u32) -> f32 {
    *state ^= *state << 13;
    *state ^= *state >> 17;
    *state ^= *state << 5;
    (*state % 10000) as f32 / 10000.0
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
    g.inventory = [0; ITEMS];
    g.placements = [[-1; SLOTS]; MAX_VILLAGERS];
    g.hashes = [0; 64];
    g.hash_count = 0;
    g.visitor = 0;
    g.stamps = 0;
}

#[no_mangle]
pub extern "C" fn add_villager(house: u32, color: u32) -> u32 {
    let g = game();
    if g.count as usize >= MAX_VILLAGERS { return u32::MAX; }
    let id = g.count as usize;
    let (hx, hz) = HOUSES[id % HOUSES.len()];
    let mut v = EMPTY;
    v.active = true;
    v.house = house % 8;
    v.hx = hx; v.hz = hz;
    v.x = hx; v.z = hz + 1.2;
    v.tx = v.x; v.tz = v.z;
    v.wait = 1.0 + rand(&mut g.seed) * 3.0;
    v.speed = 0.7 + rand(&mut g.seed) * 0.35;
    v.bond = 0.0;
    v.energy = 70.0 + rand(&mut g.seed) * 10.0;
    v.fullness = 70.0 + rand(&mut g.seed) * 10.0;
    v.social = 65.0 + rand(&mut g.seed) * 10.0;
    v.house = house;
    v.active = true;
    let _ = color;
    g.villagers[id] = v;
    g.count += 1;
    id as u32
}

fn comfort(g: &Game, id: usize) -> f32 {
    let mut c = 10.0;
    for item in g.placements[id] {
        if item >= 0 { c += COMFORT[item as usize] as f32 * 4.0; }
    }
    c.min(100.0)
}

#[no_mangle]
pub extern "C" fn tick(dt: f32) {
    let g = game();
    let dt = dt.clamp(0.0, 0.1);
    for id in 0..g.count as usize {
        let v = &mut g.villagers[id];
        if !v.active { continue; }
        v.energy = (v.energy - dt * 0.18).max(25.0);
        v.fullness = (v.fullness - dt * 0.12).max(25.0);
        v.social = (v.social - dt * 0.08).max(20.0);
        if v.state == 1 {
            let dx = v.tx - v.x;
            let dz = v.tz - v.z;
            let dist = (dx * dx + dz * dz).sqrt();
            if dist < 0.08 {
                v.x = v.tx; v.z = v.tz; v.state = 0;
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
                    v.tx = v.hx; v.tz = v.hz + 1.1;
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
    if idx >= g.count as usize { return 0; }
    let (hx, hz) = (g.villagers[idx].hx, g.villagers[idx].hz);
    let v = &mut g.villagers[idx];
    match action {
        0 => { v.tx = 0.0; v.tz = 2.2; v.state = 1; v.social = (v.social + 4.0).min(100.0); }
        1 => {
            v.state = 2; v.wait = 2.5; v.energy = (v.energy - 8.0).max(0.0);
            v.social = (v.social + 8.0).min(100.0); v.bond += 2.0;
        }
        2 => { v.tx = hx; v.tz = hz; v.state = 3; v.wait = 4.0; v.energy = (v.energy + 22.0).min(100.0); }
        3 => {
            if item >= 0 && item < ITEMS as i32 && g.inventory[item as usize] > 0 {
                g.inventory[item as usize] -= 1;
                v.fullness = (v.fullness + 22.0).min(100.0);
                v.social = (v.social + 3.0).min(100.0);
            } else { return 0; }
        }
        4 => { v.social = (v.social + 6.0).min(100.0); v.bond += 1.0; }
        _ => {}
    }
    (v.energy + v.fullness + v.social) as u32
}

#[no_mangle]
pub extern "C" fn mood(id: u32) -> f32 {
    let g = game();
    let idx = id as usize;
    if idx >= g.count as usize { return 0.0; }
    let v = &g.villagers[idx];
    (v.energy * 0.35 + v.fullness * 0.30 + v.social * 0.25 + comfort(g, idx) * 0.10).min(100.0)
}

#[no_mangle]
pub extern "C" fn buy(item: u32) -> u32 {
    let g = game();
    if item as usize >= ITEMS { return 0; }
    let price = PRICES[item as usize];
    if g.wallet < price { return 0; }
    g.wallet -= price;
    g.inventory[item as usize] += 1;
    1
}

#[no_mangle]
pub extern "C" fn place(id: u32, item: i32, slot: u32) -> u32 {
    let g = game();
    let idx = id as usize;
    if idx >= g.count as usize || slot as usize >= SLOTS || item < 0 || item as usize >= ITEMS { return 0; }
    if g.inventory[item as usize] == 0 { return 0; }
    g.inventory[item as usize] -= 1;
    g.placements[idx][slot as usize] = item;
    1
}

#[no_mangle]
pub extern "C" fn remove(id: u32, slot: u32) -> u32 {
    let g = game();
    let idx = id as usize;
    if idx >= g.count as usize || slot as usize >= SLOTS { return 0; }
    let item = g.placements[idx][slot as usize];
    if item < 0 { return 0; }
    g.placements[idx][slot as usize] = -1;
    g.inventory[item as usize] += 1;
    1
}

#[no_mangle]
pub extern "C" fn set_day(day: u32) {
    let g = game();
    if day != g.day { g.day = day; g.day_petals = 0; g.visitor = 0; }
}

#[no_mangle]
pub extern "C" fn award_study(xp: u32, levels: u32, streak: u32, hash: u64) -> u32 {
    let g = game();
    if hash != 0 {
        for i in 0..g.hash_count as usize {
            if g.hashes[i] == hash { return 0; }
        }
        let slot = (g.hash_count as usize) % 64;
        g.hashes[slot] = hash;
        g.hash_count = g.hash_count.wrapping_add(1);
    }
    let mut petals = (xp / 4).clamp(1, 5);
    if levels > 0 { petals += levels * 25; }
    if streak > 0 && g.day_petals == 0 { petals += streak.min(35); }
    petals = petals.min(60u32.saturating_sub(g.day_petals));
    g.day_petals += petals;
    g.wallet += petals;
    petals
}

#[no_mangle] pub extern "C" fn wallet() -> u32 { game().wallet }
#[no_mangle] pub extern "C" fn day_petals() -> u32 { game().day_petals }
#[no_mangle] pub extern "C" fn villager_count() -> u32 { game().count }
#[no_mangle] pub extern "C" fn villager_x(id: u32) -> f32 { let g=game(); g.villagers.get(id as usize).map(|v| v.x).unwrap_or(0.0) }
#[no_mangle] pub extern "C" fn villager_z(id: u32) -> f32 { let g=game(); g.villagers.get(id as usize).map(|v| v.z).unwrap_or(0.0) }
#[no_mangle] pub extern "C" fn villager_state(id: u32) -> u32 { let g=game(); g.villagers.get(id as usize).map(|v| v.state).unwrap_or(0) }
#[no_mangle] pub extern "C" fn villager_energy(id: u32) -> f32 { let g=game(); g.villagers.get(id as usize).map(|v| v.energy).unwrap_or(0.0) }
#[no_mangle] pub extern "C" fn villager_fullness(id: u32) -> f32 { let g=game(); g.villagers.get(id as usize).map(|v| v.fullness).unwrap_or(0.0) }
#[no_mangle] pub extern "C" fn villager_social(id: u32) -> f32 { let g=game(); g.villagers.get(id as usize).map(|v| v.social).unwrap_or(0.0) }
#[no_mangle] pub extern "C" fn villager_bond(id: u32) -> f32 { let g=game(); g.villagers.get(id as usize).map(|v| v.bond).unwrap_or(0.0) }
#[no_mangle] pub extern "C" fn villager_comfort(id: u32) -> f32 { let g=game(); comfort(g, id as usize) }
#[no_mangle] pub extern "C" fn inventory(item: u32) -> u32 { let g=game(); g.inventory.get(item as usize).copied().unwrap_or(0) }
#[no_mangle] pub extern "C" fn placement(id: u32, slot: u32) -> i32 { let g=game(); g.placements.get(id as usize).and_then(|p| p.get(slot as usize)).copied().unwrap_or(-1) }
#[no_mangle] pub extern "C" fn set_wallet(value: u32) { game().wallet = value; }
#[no_mangle] pub extern "C" fn set_inventory(item: u32, value: u32) { if (item as usize) < ITEMS { game().inventory[item as usize] = value; } }
#[no_mangle] pub extern "C" fn set_placement(id: u32, slot: u32, item: i32) { let g=game(); if (id as usize)<MAX_VILLAGERS && (slot as usize)<SLOTS { g.placements[id as usize][slot as usize] = item; } }
#[no_mangle] pub extern "C" fn set_needs(id: u32, e: f32, f: f32, s: f32) { let g=game(); if let Some(v)=g.villagers.get_mut(id as usize) { v.energy=e.clamp(0.0,100.0); v.fullness=f.clamp(0.0,100.0); v.social=s.clamp(0.0,100.0); } }
#[no_mangle] pub extern "C" fn set_levels_paid(value: u32) { game().levels_paid = value; }
#[no_mangle] pub extern "C" fn levels_paid() -> u32 { game().levels_paid }
#[no_mangle] pub extern "C" fn set_day_petals(value: u32) { game().day_petals = value; }
#[no_mangle] pub extern "C" fn chapter() -> u32 {
    let g=game();
    let residents = g.count;
    let placements: usize = g.placements.iter().map(|p| p.iter().filter(|x| **x>=0).count()).sum();
    let max_comfort = (0..g.count as usize).map(|i| comfort(g,i)).fold(0.0, f32::max);
    if residents >= 4 && placements >= 9 { 5 }
    else if residents >= 3 && max_comfort >= 50.0 { 4 }
    else if residents >= 2 && placements >= 5 { 3 }
    else if placements >= 2 && max_comfort >= 25.0 { 2 }
    else { 1 }
}
