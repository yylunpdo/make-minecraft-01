// The sunken atoll: one Uint8Array of blocks, its seeded generation (a ring of reef around a deep
// lagoon, six beacon daises, glow-crystal outcrops and oxygen vents), the block edits the swimmer
// makes, a voxel raycast for the crosshair, and the twist's engine: every placed block is tested for
// a face-connected path to something that holds (seabed, reef wall or a keelstone block), and an
// unheld one rises one block at a time until it floats at the surface.
import {
  AIR, BASALT, BLOCKS, CORAL, DARK, GLOW, KELP, LIFE, REEF, RUN, SAND, SHELL, TRENCH, WORLD,
} from './config.js';
import { fbm2 } from './random.js';

const { w: W, h: H, d: D, water: SEA } = WORLD;
const SIZE = W * H * D;

const indexOf = (x, y, z) => (y * D + z) * W + x;
const xOf = (i) => i % W;
const zOf = (i) => Math.floor(i / W) % D;
const yOf = (i) => Math.floor(i / (W * D));

export function createWorld(random, seed = 1) {
  const cells = new Uint8Array(SIZE);
  const heights = new Int16Array(W * D);
  const placed = new Map(); // block index -> { id, anchored, floating }
  const beacons = [];
  const vents = [];
  const pearls = [];
  const megaPearls = [];
  const updrafts = [];
  const crates = [];
  const listeners = [];
  /** The deep bowl at the atoll's edge: { x, z, radius }. */
  let trench = null;
  const state = { floatClock: 0, floating: 0, lifts: 0, rising: 0, dirty: null };

  const inside = (x, y, z) => x >= 0 && y >= 0 && z >= 0 && x < W && y < H && z < D;
  const get = (x, y, z) => (inside(x, y, z) ? cells[indexOf(x, y, z)] : DARK);
  const set = (x, y, z, id) => {
    if (inside(x, y, z)) cells[indexOf(x, y, z)] = id;
  };
  const solidId = (id) => BLOCKS[id].solid;
  const solid = (x, y, z) => BLOCKS[get(x, y, z)].solid;
  const isWater = (x, y, z) => y <= SEA && !solid(x, y, z);

  /** Subscribe to cell edits: the renderer rebuilds the chunks that changed. */
  function onChange(fn) {
    listeners.push(fn);
  }

  function touch(x, y, z) {
    for (const fn of listeners) fn(x, y, z);
  }

  // -------------------------------------------------------------------------------------------
  // Generation

  function heightAt(x, z) {
    return heights[z * W + x];
  }

  function generate() {
    // v4: the trench sits at the atoll's edge, at a bearing fixed by the seed. Its bowl is carved by
    // lowering the generated floor before the columns are filled, so it is a real deep zone and not a
    // painted patch. The circle is nudged inside the world so the whole trench is swimmable.
    const trenchAngle = 2.15 + (seed % 5) * 0.09;
    const margin = TRENCH.radius + 2;
    const clampAxis = (v, max) => Math.max(margin, Math.min(max - margin, v));
    trench = {
      x: clampAxis(W / 2 + Math.cos(trenchAngle) * TRENCH.centerRadius, W),
      z: clampAxis(D / 2 + Math.sin(trenchAngle) * TRENCH.centerRadius, D),
      radius: TRENCH.radius,
    };
    cells.fill(AIR);
    placed.clear();
    beacons.length = 0;
    vents.length = 0;
    pearls.length = 0;
    megaPearls.length = 0;
    updrafts.length = 0;
    crates.length = 0;
    state.floatClock = 0;
    state.floating = 0;
    state.lifts = 0;
    state.rising = 0;

    for (let z = 0; z < D; z += 1) {
      for (let x = 0; x < W; x += 1) {
        const r = Math.hypot(x - W / 2, z - D / 2);
        const broad = fbm2(x * 0.045, z * 0.045, seed, 4);
        const fine = fbm2(x * 0.16 + 31, z * 0.16 - 17, seed + 91, 2);
        // A reef ring around a deep, calm lagoon; the rim falls away to open seabed.
        const ring = Math.min(1, Math.max(0, (r - 25) / 11));
        const rim = r > 39 ? Math.max(0, 1 - (r - 39) / 10) : 1;
        let floor = 6 + broad * 5;
        floor += Math.pow(ring, 1.6) * (12 + fine * 18) * rim;
        if (r > 41) floor = Math.max(3, floor - (r - 41) * 1.3);
        // The trench: a smooth bowl, deepest at its centre.
        const td = Math.hypot(x - trench.x, z - trench.z);
        if (td < trench.radius) {
          const k = 1 - td / trench.radius;
          floor -= TRENCH.depth * k * k * (0.72 + 0.28 * k);
        }
        floor = Math.round(Math.max(3, Math.min(33, floor)));
        heights[z * W + x] = floor;

        for (let y = 0; y <= floor; y += 1) {
          let id = REEF;
          if (y === 0) id = DARK;
          else if (y < floor - 5) id = fbm2(x * 0.11 + y * 0.07, z * 0.11 - y * 0.05, seed + 7, 2) > 0.63 ? BASALT : REEF;
          else if (y >= floor - 1) id = broad > 0.42 ? SAND : REEF;
          if (id === SAND && fine > 0.82) id = SHELL;
          set(x, y, z, id);
        }
        // Coral crust on the sunlit ring, and the odd basalt seam on the lagoon floor.
        if (ring > 0.35 && floor < SEA - 9 && fine > 0.74) set(x, floor, z, CORAL);
        if (r < 26 && fine < 0.08) set(x, floor, z, BASALT);
      }
    }

    // Caves inside the reef wall: pockets to swim into, some of them lit by glow coral.
    for (let cave = 0; cave < 14; cave += 1) {
      const angle = random() * Math.PI * 2;
      const radius = 27 + random() * 12;
      const cx = Math.round(W / 2 + Math.cos(angle) * radius);
      const cz = Math.round(D / 2 + Math.sin(angle) * radius);
      const cy = 13 + Math.floor(random() * 13);
      const rx = 2.4 + random() * 3;
      const ry = 1.8 + random() * 2.2;
      const rz = 2.4 + random() * 3;
      for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y += 1) {
        for (let z = Math.floor(cz - rz); z <= Math.ceil(cz + rz); z += 1) {
          for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x += 1) {
            const dx = (x - cx) / rx;
            const dy = (y - cy) / ry;
            const dz = (z - cz) / rz;
            if (dx * dx + dy * dy + dz * dz < 1 && y > 2) set(x, y, z, AIR);
          }
        }
      }
      set(cx, cy - 1, cz, GLOW);
    }

    // Coral spires and kelp groves.
    for (let spire = 0; spire < 70; spire += 1) {
      const x = 4 + Math.floor(random() * (W - 8));
      const z = 4 + Math.floor(random() * (D - 8));
      const floor = heightAt(x, z);
      const r = Math.hypot(x - W / 2, z - D / 2);
      if (r < 12 || r > 45 || floor > SEA - 12) continue;
      const tall = 2 + Math.floor(random() * 8);
      for (let i = 1; i <= tall; i += 1) {
        const grow = Math.max(1, Math.round((1 - i / (tall + 1)) * 2));
        for (let dz = -grow + 1; dz <= grow - 1; dz += 1) {
          for (let dx = -grow + 1; dx <= grow - 1; dx += 1) {
            if (Math.abs(dx) + Math.abs(dz) > grow) continue;
            if (random() < 0.22) continue;
            set(x + dx, floor + i, z + dz, random() < 0.55 ? CORAL : REEF);
          }
        }
      }
      if (random() < 0.4) set(x, floor + tall + 1, z, GLOW);
    }
    for (let grove = 0; grove < 26; grove += 1) {
      const x = 5 + Math.floor(random() * (W - 10));
      const z = 5 + Math.floor(random() * (D - 10));
      const floor = heightAt(x, z);
      if (floor > SEA - 8) continue;
      const n = 3 + Math.floor(random() * 6);
      for (let i = 1; i <= n; i += 1) set(x, floor + i, z, KELP);
    }

    // Oxygen vents: basalt chimneys around the ring, each a bubble column to the surface.
    for (let v = 0; v < LIFE.vents; v += 1) {
      const angle = (v / LIFE.vents) * Math.PI * 2 + 0.35;
      const radius = 17 + (v % 3) * 6;
      let x = Math.round(W / 2 + Math.cos(angle) * radius);
      let z = Math.round(D / 2 + Math.sin(angle) * radius);
      if (!inside(x, 0, z)) continue;
      const floor = heightAt(x, z);
      const top = Math.min(SEA - 3, floor + 2);
      for (let y = floor + 1; y <= top; y += 1) {
        set(x, y, z, BASALT);
        set(x + 1, y, z, BASALT);
      }
      set(x, floor + 1, z, DARK);
      vents.push({ x: x + 0.5, y: top, z: z + 0.5, ox: x, oz: z, phase: random() * 10 });
    }

    // The six beacons: a dais in the lagoon, a clear shaft to the surface above each.
    for (let b = 0; b < LIFE.beacons; b += 1) {
      const angle = (b / LIFE.beacons) * Math.PI * 2 + 0.45 + (random() - 0.5) * 0.35;
      const radius = 13 + (b % 3) * 4.5 + random() * 1.8;
      const bx = Math.round(W / 2 + Math.cos(angle) * radius);
      const bz = Math.round(D / 2 + Math.sin(angle) * radius);
      let floor = 0;
      for (let y = 2; y < SEA; y += 1) if (solid(bx, y, bz)) floor = y;
      if (floor <= 0) floor = heightAt(bx, bz);
      // The dais.
      for (let dz = -1; dz <= 1; dz += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          const edge = Math.abs(dx) === 1 || Math.abs(dz) === 1;
          set(bx + dx, floor, bz + dz, edge ? BASALT : DARK);
          for (let y = floor + 1; y <= SEA - 2; y += 1) set(bx + dx, y, bz + dz, AIR);
        }
      }
      beacons.push({
        x: bx + 0.5,
        z: bz + 0.5,
        baseY: floor + 2.1,
        y: floor + 2.1,
        state: 'idle',
        id: b,
        spin: random() * Math.PI * 2,
      });
    }

    // Glow-crystal outcrops on open rock.
    let crystals = 0;
    for (let tries = 0; tries < 600 && crystals < LIFE.crystals; tries += 1) {
      const x = 5 + Math.floor(random() * (W - 10));
      const z = 5 + Math.floor(random() * (D - 10));
      let y = SEA - 3;
      while (y > 2 && !solid(x, y, z)) y -= 1;
      if (y < 3 || y > SEA - 5 || solid(x, y + 1, z)) continue;
      const nearBeacon = beacons.some((b) => Math.hypot(b.x - x, b.z - z) < 5);
      if (nearBeacon) continue;
      set(x, y + 1, z, GLOW);
      crystals += 1;
    }

    // Pearls: open-water treasures hung above the lagoon floor, each a small breath and a score.
    for (let p = 0; p < LIFE.pearls; p += 1) {
      for (let tries = 0; tries < 90; tries += 1) {
        const angle = random() * Math.PI * 2;
        const radius = 8 + random() * 22;
        const px = Math.round(W / 2 + Math.cos(angle) * radius);
        const pz = Math.round(D / 2 + Math.sin(angle) * radius);
        const floor = heightAt(px, pz);
        const low = floor + 3;
        const high = SEA - 6;
        if (high <= low) continue;
        const py = low + Math.floor(random() * (high - low));
        if (beacons.some((b) => Math.hypot(b.x - px, b.z - pz) < 5)) continue;
        let clear = true;
        for (let dy = -1; dy <= 1 && clear; dy += 1) {
          for (let dz = -1; dz <= 1 && clear; dz += 1) {
            for (let dx = -1; dx <= 1 && clear; dx += 1) {
              if (solid(px + dx, py + dy, pz + dz)) clear = false;
            }
          }
        }
        if (!clear) continue;
        pearls.push({ x: px + 0.5, y: py + 0.5, z: pz + 0.5, taken: false, phase: random() * 6.28 });
        break;
      }
    }

    // Golden pearls: three, set low over the dark lagoon floor where the light barely reaches.
    // They pay a flat, much richer bounty — the risk is the swim down into the murk.
    let golden = 0;
    for (let tries = 0; tries < 1200 && golden < LIFE.goldenPearls; tries += 1) {
      const angle = random() * Math.PI * 2;
      const radius = 4 + random() * 18;
      const px = Math.round(W / 2 + Math.cos(angle) * radius);
      const pz = Math.round(D / 2 + Math.sin(angle) * radius);
      if (!inside(px, 2, pz)) continue;
      const floor = heightAt(px, pz);
      if (floor < 3 || floor > 13) continue; // the deep lagoon only
      const py = floor + 3 + Math.floor(random() * 3);
      if (py >= SEA - 8 || SEA - py < 26) continue;
      if (beacons.some((b) => Math.hypot(b.x - px, b.z - pz) < 5)) continue;
      if (pearls.some((p) => Math.hypot(p.x - (px + 0.5), p.y - (py + 0.5), p.z - (pz + 0.5)) < 5)) continue;
      let clear = true;
      for (let dy = -1; dy <= 1 && clear; dy += 1) {
        for (let dz = -1; dz <= 1 && clear; dz += 1) {
          for (let dx = -1; dx <= 1 && clear; dx += 1) {
            if (solid(px + dx, py + dy, pz + dz)) clear = false;
          }
        }
      }
      if (!clear) continue;
      pearls.push({ x: px + 0.5, y: py + 0.5, z: pz + 0.5, taken: false, phase: random() * 6.28, gold: true });
      golden += 1;
    }

    // v4 MEGA pearls: fat, amber treasures hidden on the trench floor. Bigger and richer than
    // anything else in the atoll, and the trench's doubled oxygen drain is the price of the dive.
    // v5: the count follows TRENCH.megas, with the ring's radii spaced so every pearl (including
    // the last) sits well inside the trench, not on its rim.
    for (let m = 0; m < TRENCH.megas; m += 1) {
      const angle = -0.5 + (m / TRENCH.megas) * Math.PI * 2 + (seed % 7) * 0.04;
      const rr = trench.radius * (0.2 + 0.14 * m);
      const px = Math.round(trench.x + Math.cos(angle) * rr);
      const pz = Math.round(trench.z + Math.sin(angle) * rr);
      if (!inside(px, 2, pz)) continue;
      let floor = topAt(px, pz);
      const py = Math.min(SEA - 10, Math.max(5, floor + 3 + (m % 2)));
      // Carve a small clear pocket so the pearl hangs free of the trench wall.
      for (let dy = -TRENCH.clear; dy <= TRENCH.clear; dy += 1) {
        for (let dz = -TRENCH.clear; dz <= TRENCH.clear; dz += 1) {
          for (let dx = -TRENCH.clear; dx <= TRENCH.clear; dx += 1) {
            if (inside(px + dx, py + dy, pz + dz)) set(px + dx, py + dy, pz + dz, AIR);
          }
        }
      }
      megaPearls.push({ x: px + 0.5, y: py + 0.5, z: pz + 0.5, taken: false, phase: 1.1 + m * 2.1, mega: true });
    }

    // Updraft currents: three open columns that carry the swimmer toward the surface. Buoyancy as
    // a way to travel, not just an obstacle — and the renderer draws the bubbles climbing inside.
    for (let u = 0; u < LIFE.updrafts; u += 1) {
      for (let tries = 0; tries < 240; tries += 1) {
        const angle = random() * Math.PI * 2;
        const radius = 6 + random() * 17;
        const ux = Math.round(W / 2 + Math.cos(angle) * radius);
        const uz = Math.round(D / 2 + Math.sin(angle) * radius);
        if (!inside(ux, 2, uz)) continue;
        const floor = heightAt(ux, uz);
        const base = floor + 2;
        const top = SEA - 2;
        if (top - base < 10) continue;
        if (beacons.some((b) => Math.hypot(b.x - (ux + 0.5), b.z - (uz + 0.5)) < 5)) continue;
        if (updrafts.some((c) => Math.hypot(c.x - (ux + 0.5), c.z - (uz + 0.5)) < 7)) continue;
        let clear = true;
        for (let y = base; y <= top && clear; y += 1) {
          for (let dz = -1; dz <= 1 && clear; dz += 1) {
            for (let dx = -1; dx <= 1 && clear; dx += 1) {
              if (solid(ux + dx, y, uz + dz)) clear = false;
            }
          }
        }
        if (!clear) continue;
        updrafts.push({ x: ux + 0.5, z: uz + 0.5, base, top, radius: RUN.updraftRadius, phase: random() * 6.28 });
        break;
      }
    }

    // Buoyant crates: kelp-and-sand rafts left in the lagoon. Nothing holds them, so they climb
    // toward the surface one cell at a time — and a diver above one is carried up with it.
    for (let c = 0; c < LIFE.crates; c += 1) {
      const angle = (c / LIFE.crates) * Math.PI * 2 + 0.9;
      const radius = 11 + (c % 2) * 5;
      const cx = Math.round(W / 2 + Math.cos(angle) * radius);
      const cz = Math.round(D / 2 + Math.sin(angle) * radius);
      const floor = topAt(cx, cz);
      if (floor < 3) continue;
      const base = floor + 2;
      if (base + 2 >= SEA) continue;
      if (beacons.some((b) => Math.hypot(b.x - (cx + 0.5), b.z - (cz + 0.5)) < 4)) continue;
      const parts = [];
      for (let dz = 0; dz < 2; dz += 1) {
        for (let dx = 0; dx < 2; dx += 1) {
          const id = (dx + dz) % 2 === 0 ? KELP : SAND;
          if (solid(cx + dx, base, cz + dz) || solid(cx + dx, base + 1, cz + dz)) continue;
          if (place(cx + dx, base, cz + dz, id)) parts.push(indexOf(cx + dx, base, cz + dz));
        }
      }
      if (parts.length === 0) continue;
      // Tag the raft's blocks so the run can find the crate again once it has drifted up, and burst
      // it open for loot on first contact (the blocks themselves keep floating, empty).
      for (const i of parts) {
        const p = placed.get(i);
        if (p) p.crate = c;
      }
      crates.push({ id: c, looted: false });
    }
  }

  // -------------------------------------------------------------------------------------------
  // Editing

  function changed(x, y, z) {
    touch(x, y, z);
  }

  /** The solid cell a ray first hits, with the face it entered, or null. */
  function raycast(ox, oy, oz, dx, dy, dz, maxDist = 7) {
    let x = Math.floor(ox);
    let y = Math.floor(oy);
    let z = Math.floor(oz);
    const stepX = Math.sign(dx);
    const stepY = Math.sign(dy);
    const stepZ = Math.sign(dz);
    const invX = stepX === 0 ? Infinity : Math.abs(1 / dx);
    const invY = stepY === 0 ? Infinity : Math.abs(1 / dy);
    const invZ = stepZ === 0 ? Infinity : Math.abs(1 / dz);
    let tX = stepX === 0 ? Infinity : (stepX > 0 ? x + 1 - ox : ox - x) * invX;
    let tY = stepY === 0 ? Infinity : (stepY > 0 ? y + 1 - oy : oy - y) * invY;
    let tZ = stepZ === 0 ? Infinity : (stepZ > 0 ? z + 1 - oz : oz - z) * invZ;
    let nx = 0;
    let ny = 0;
    let nz = 0;
    let travelled = 0;
    for (let guard = 0; guard < 128; guard += 1) {
      if (tX < tY && tX < tZ) {
        x += stepX;
        travelled = tX;
        tX += invX;
        nx = -stepX;
        ny = 0;
        nz = 0;
      } else if (tY < tZ) {
        y += stepY;
        travelled = tY;
        tY += invY;
        nx = 0;
        ny = -stepY;
        nz = 0;
      } else {
        z += stepZ;
        travelled = tZ;
        tZ += invZ;
        nx = 0;
        ny = 0;
        nz = -stepZ;
      }
      if (travelled > maxDist) return null;
      if (!inside(x, y, z)) return null;
      if (BLOCKS[cells[indexOf(x, y, z)]].solid) return { x, y, z, nx, ny, nz, dist: travelled, id: cells[indexOf(x, y, z)] };
    }
    return null;
  }

  /**
   * Mine the cell. Returns the block id removed (never DARK bedrock or water), or AIR if the cell
   * cannot be mined. Re-checks the buoyancy of every held structure the missing block touched.
   */
  function dig(x, y, z) {
    if (!inside(x, y, z)) return AIR;
    const id = get(x, y, z);
    if (id === AIR || id === DARK) return AIR;
    const i = indexOf(x, y, z);
    set(x, y, z, AIR);
    if (placed.has(i)) placed.delete(i);
    else checkAround(x, y, z);
    changed(x, y, z);
    // A held build that stood on this cell must be re-checked.
    for (const [dx, dy, dz] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) {
      const ni = indexOf(x + dx, y + dy, z + dz);
      if (inside(x + dx, y + dy, z + dz) && placed.has(ni)) checkSupport(ni);
    }
    return id;
  }

  /** Place a block, then settle the buoyancy of the structure it joined. */
  function place(x, y, z, id) {
    if (!inside(x, y, z) || solid(x, y, z) || y > SEA + 1) return false;
    const i = indexOf(x, y, z);
    set(x, y, z, id);
    placed.set(i, { id, anchored: false, floating: false });
    checkSupport(i);
    changed(x, y, z);
    return true;
  }

  /** Re-check the support of the placed block at `start` and all placed blocks face-connected to it. */
  function checkSupport(start) {
    if (!placed.has(start)) return;
    const component = [];
    const seen = new Set([start]);
    const queue = [start];
    let anchored = false;
    while (queue.length > 0) {
      const i = queue.pop();
      const p = placed.get(i);
      component.push(i);
      if (p.id === BASALT) anchored = true;
      const x = xOf(i);
      const y = yOf(i);
      const z = zOf(i);
      for (const [dx, dy, dz] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) {
        const nx = x + dx;
        const ny = y + dy;
        const nz = z + dz;
        if (!inside(nx, ny, nz)) {
          anchored = true;
          continue;
        }
        const ni = indexOf(nx, ny, nz);
        if (placed.has(ni)) {
          if (!seen.has(ni)) {
            seen.add(ni);
            queue.push(ni);
          }
        } else if (BLOCKS[cells[ni]].solid) {
          anchored = true;
        }
      }
    }
    for (const i of component) placed.get(i).anchored = anchored;
  }

  /** Re-check the components of the placed blocks around an edited generated cell. */
  function checkAround(x, y, z) {
    for (const [dx, dy, dz] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) {
      const nx = x + dx;
      const ny = y + dy;
      const nz = z + dz;
      if (inside(nx, ny, nz)) {
        const ni = indexOf(nx, ny, nz);
        if (placed.has(ni)) checkSupport(ni);
      }
    }
  }

  /**
   * The buoyancy step: every unheld placed block rises one cell. A block that reaches the surface
   * settles there as flotsam and stops. Returns how many blocks rose this tick.
   */
  function settle(dt) {
    state.floatClock += dt;
    if (state.floatClock < RUN.floatInterval) return 0;
    state.floatClock -= RUN.floatInterval;
    let lifted = 0;
    let rafted = 0;
    const risen = [];
    // Snapshot the keys: moving a block deletes and re-adds entries, and iterating the live map
    // would let the same block rise more than one cell in a single step.
    for (const i of [...placed.keys()]) {
      const p = placed.get(i);
      if (p === undefined) continue;
      if (p.anchored || p.floating) continue;
      const x = xOf(i);
      const y = yOf(i);
      const z = zOf(i);
      if (y + 1 >= SEA) {
        p.floating = true;
        state.floating += 1;
        continue;
      }
      if (solid(x, y + 1, z)) continue;
      set(x, y, z, AIR);
      set(x, y + 1, z, p.id);
      placed.delete(i);
      placed.set(indexOf(x, y + 1, z), p);
      p.lift = 0.0001; // the renderer eases the block from its old cell into this one
      lifted += 1;
      risen.push({ x, y: y + 1, z });
      changed(x, y, z);
      changed(x, y + 1, z);
      if (y + 1 >= SEA - 1) {
        p.floating = true;
        rafted += 1;
      }
    }
    state.lifts = lifted;
    state.lastRise = risen;
    state.floating += rafted;
    return lifted;
  }

  /**
   * v4: shove every loose (unanchored, not yet floating) placed block within `radius` of a point up
   * one cell. The leviathan's body does this as it sweeps past a build. Returns the blocks that rose.
   */
  function shoveNear(cx, cy, cz, radius) {
    const r2 = radius * radius;
    const risen = [];
    for (const i of [...placed.keys()]) {
      const p = placed.get(i);
      if (p === undefined || p.anchored || p.floating) continue;
      const x = xOf(i);
      const y = yOf(i);
      const z = zOf(i);
      const dx = x + 0.5 - cx;
      const dy = y + 0.5 - cy;
      const dz = z + 0.5 - cz;
      if (dx * dx + dy * dy + dz * dz > r2) continue;
      if (y + 1 >= SEA || solid(x, y + 1, z)) continue;
      set(x, y, z, AIR);
      set(x, y + 1, z, p.id);
      placed.delete(i);
      placed.set(indexOf(x, y + 1, z), p);
      p.lift = 0.0001;
      risen.push({ x, y: y + 1, z, id: p.id });
      changed(x, y, z);
      changed(x, y + 1, z);
    }
    if (risen.length > 0) {
      state.lastRise = risen;
      state.lifts = risen.length;
    }
    return risen;
  }

  /**
   * v4 TIDE RUSH: one surge lifts every buoyant (unanchored, not yet floating) placed block exactly
   * one cell at the same moment, respecting the cell above and the surface. Returns the blocks that
   * rose, so the run can seed bubbles along the wave.
   */
  function tideRush() {
    const risen = [];
    let rafted = 0;
    for (const i of [...placed.keys()]) {
      const p = placed.get(i);
      if (p === undefined || p.anchored || p.floating) continue;
      const x = xOf(i);
      const y = yOf(i);
      const z = zOf(i);
      if (y + 1 >= SEA) {
        p.floating = true;
        state.floating += 1;
        continue;
      }
      if (solid(x, y + 1, z)) continue;
      set(x, y, z, AIR);
      set(x, y + 1, z, p.id);
      placed.delete(i);
      placed.set(indexOf(x, y + 1, z), p);
      p.lift = 0.0001;
      risen.push({ x, y: y + 1, z, id: p.id });
      changed(x, y, z);
      changed(x, y + 1, z);
      if (y + 1 >= SEA - 1) {
        p.floating = true;
        rafted += 1;
      }
    }
    state.lastRise = risen;
    state.lifts = risen.length;
    state.floating += rafted;
    return risen;
  }

  /**
   * Advance the visual rise of every block lifted by settle(). `lift` runs 0 -> 1; the renderer draws
   * the block between its old and new cell while lift > 0 and the static mesh skips that cell, so the
   * drift is a real sliding cube rather than a one-cell pop.
   */
  function advanceDrift(dt) {
    let rising = 0;
    const finished = [];
    for (const [i, p] of placed) {
      if (!(p.lift > 0)) continue;
      p.lift += dt / RUN.floatRise;
      if (p.lift >= 1) {
        p.lift = 0;
        finished.push(i);
      } else {
        rising += 1;
      }
    }
    // The eased block has arrived: put it back into its chunk's static mesh.
    for (const i of finished) changed(xOf(i), yOf(i), zOf(i));
    state.rising = rising;
    return rising;
  }

  /** -1..0 while a placed block is sliding up into its cell, 0 when it sits still. */
  function driftOffsetAt(x, y, z) {
    const p = placedAt(x, y, z);
    if (!p || !(p.lift > 0)) return 0;
    return p.lift - 1;
  }

  /** Every block currently sliding up, for the renderer's loose-cube pass. */
  function driftBlocks() {
    const out = [];
    for (const [i, p] of placed) {
      if (!(p.lift > 0)) continue;
      out.push({ x: xOf(i), y: yOf(i), z: zOf(i), id: p.id, lift: p.lift, offset: p.lift - 1 });
    }
    return out;
  }

  /** The highest solid block in a column, or -1. */
  function topAt(x, z) {
    for (let y = H - 1; y >= 0; y -= 1) if (solid(x, y, z)) return y;
    return -1;
  }

  /** The placed block at a cell, or null: { id, anchored, floating } (the renderer's twist readout). */
  function placedAt(x, y, z) {
    if (!inside(x, y, z)) return null;
    return placed.get(indexOf(x, y, z)) ?? null;
  }

  /** How many placed blocks the swimmer has in the water, and how many of them are held. */
  function held() {
    let anchored = 0;
    for (const p of placed.values()) if (p.anchored) anchored += 1;
    return { total: placed.size, anchored, drifting: placed.size - anchored };
  }

  /** Every crate's centre and whether it has already been burst open, derived from its live blocks. */
  function crateGroups() {
    const groups = new Map();
    for (const [i, p] of placed) {
      if (p.crate === undefined) continue;
      let g = groups.get(p.crate);
      if (!g) {
        g = { id: p.crate, x: 0, y: 0, z: 0, n: 0 };
        groups.set(p.crate, g);
      }
      g.x += xOf(i) + 0.5;
      g.y += yOf(i) + 0.5;
      g.z += zOf(i) + 0.5;
      g.n += 1;
    }
    const out = [];
    for (const g of groups.values()) {
      if (!g.n) continue;
      const meta = crates.find((c) => c.id === g.id);
      out.push({ id: g.id, x: g.x / g.n, y: g.y / g.n, z: g.z / g.n, looted: Boolean(meta && meta.looted) });
    }
    return out;
  }

  /** Burst a crate's loot once. False when it was already open (or is gone). */
  function lootCrate(id) {
    const meta = crates.find((c) => c.id === id);
    if (!meta || meta.looted) return false;
    meta.looted = true;
    return true;
  }

  /** The share (0..1) of an updraft current at a point, softened toward the column's edges. */
  function updraftAt(x, y, z) {
    let best = 0;
    for (const c of updrafts) {
      if (y < c.base - 0.6 || y > c.top) continue;
      const dx = x - c.x;
      const dz = z - c.z;
      const d2 = dx * dx + dz * dz;
      const rr = c.radius * c.radius;
      if (d2 >= rr) continue;
      const horizontal = 1 - d2 / rr;
      const edge = Math.min(1, Math.max(0, (y - c.base + 0.6) / 2.6)) * Math.min(1, Math.max(0, (c.top - y) / 2.6));
      const strength = Math.min(1, horizontal * 1.4) * edge;
      if (strength > best) best = strength;
    }
    return best;
  }

  /** The clear spawn point: the middle of the lagoon, just under the surface. */
  function spawnPoint() {
    for (let y = SEA - 2; y > 2; y -= 1) {
      if (!solid(W / 2, y, D / 2) && !solid(W / 2, y + 1, D / 2)) return { x: W / 2 + 0.5, y: y + 0.2, z: D / 2 + 0.5 };
    }
    return { x: W / 2 + 0.5, y: SEA - 3, z: D / 2 + 0.5 };
  }

  generate();

  return {
    state,
    placed,
    beacons,
    vents,
    pearls,
    megaPearls,
    updrafts,
    generate,
    onChange,
    get,
    set,
    solid,
    isWater,
    inside,
    indexOf,
    xOf,
    yOf,
    zOf,
    heightAt,
    topAt,
    raycast,
    dig,
    place,
    settle,
    tideRush,
    shoveNear,
    advanceDrift,
    driftOffsetAt,
    driftBlocks,
    checkSupport,
    crateGroups,
    lootCrate,
    updraftAt,
    placedAt,
    held,
    spawnPoint,
    get trench() {
      return trench;
    },
    dims: WORLD,
  };
}
