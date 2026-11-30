// REEFRISE: the run itself. A fixed-step swim through a sunken atoll, six dead beacons, one rule
// that will not bend — a placed block floats up unless a face-connected path of blocks still holds
// it to the seabed, the reef wall or keelstone. Light the beacons with glow before the air or the
// murk wins. Everything here talks to the modules beside it; the renderer only ever reads `view`.
import {
  AIR, BASALT, BLOCKS, CARRY_MAX, CORAL, DARK, FRENZY, GLOW, HOTBAR, LEVIATHAN, LIFE, PLAYER, REEF,
  RUN, SAND, STEP, TIDE, TRENCH, WORLD,
} from './config.js';
import { createRandom } from './random.js';
import { createWorld } from './world.js';
import { createPlayer } from './player.js';
import { createRenderer } from './render.js';
import { createInput } from './input.js';
import { createHud } from './hud.js';
import { createSound } from './sound.js';

const canvas = document.getElementById('scene');

function fail(message) {
  const boot = document.getElementById('boot');
  boot.classList.add('show');
  boot.textContent = message;
}

let renderer;
try {
  renderer = createRenderer(canvas);
} catch (error) {
  fail(`REEFRISE needs WebGL, and this browser would not give it.\n${error?.message ?? error}`);
  throw error;
}

const input = createInput(canvas);
const hud = createHud();
const sound = createSound();

const params = new URLSearchParams(location.search);
const seed = Number(params.get('seed') ?? 1337) || 1337;
const shot = params.get('shot');

let world;
let player;
let run;
/** The renderer's whole view of the run. */
const view = {
  world: null,
  camera: { x: 0, y: 0, z: 0, yaw: 0, pitch: 0 },
  murk: 0,
  glow: 0,
  beacons: [],
  pearls: [],
  updrafts: [],
  crates: [],
  guide: null,
  objective: '',
  drift: [],
  target: null,
  mode: 'title',
  // v4: the creature, the deep zone, the frenzy state and the mega pearls.
  leviathan: null,
  inTrench: false,
  frenzy: 0,
  frenzyActive: false,
  megas: [],
  megaTotal: 0,
};
const cam = view.camera;
let staged = false;
let stageCam = null;

// ---------------------------------------------------------------------------------------------
// A run

function newRun() {
  world = createWorld(createRandom(seed), seed);
  player = createPlayer(world.spawnPoint());
  // The golden opening: a loose tower already climbing, a golden pearl in an updraft on the line
  // to the nearest beacon, and the dive pointed at all of it. Built before the run object so the
  // pearl totals and the first objective include it.
  const opening = stageOpening();
  player.body.yaw = opening.yaw;
  player.body.pitch = RUN.openingPitch;
  run = {
    mode: 'title',
    oxygen: RUN.oxygenMax,
    glow: 55,
    murk: 6,
    score: RUN.startScore,
    time: 0,
    lit: 0,
    deepest: 0,
    carrying: { ...RUN.startBlocks },
    slot: input.slot,
    target: null,
    prompt: '',
    promptWarn: false,
    pearls: 0,
    pearlTotal: world.pearls.length,
    golds: 0,
    goldTotal: world.pearls.filter((p) => p.gold).length,
    megas: 0,
    megaTotal: world.megaPearls.length,
    combo: 0,
    comboBest: 0,
    comboClock: 0,
    // v5: crates burst this run and clean close passes survived.
    cratesLooted: 0,
    daredevilPasses: 0,
    // v4: frenzy, the trench, the tide and the leviathan.
    frenzy: 0,
    frenzyActive: false,
    frenzyClock: 0,
    inTrench: false,
    tideClock: TIDE.interval,
    tideRushes: 0,
    tidecaller: false,
    leviathanImmune: 0,
    leviathan: {
      state: 'idle',
      x: 0,
      y: LEVIATHAN.y,
      z: 0,
      dirX: 1,
      dirZ: 0,
      nextAt: LEVIATHAN.firstPass,
      passes: 0,
      pearlsScattered: 0,
      warnAt: 0,
      stateAt: 0,
      t: 0,
      wakeClock: 0,
      passedToast: false,
      // v5 DAREDEVIL: latched for the current pass.
      passClose: false,
      passHit: false,
    },
    opening,
    openingPearl: opening.pearl,
    updraft: 0,
    updraftClock: 0,
    lootClock: 0,
    swift: false,
    guide: null,
    objective: '',
    digClock: 0,
    ventClock: 0,
    alertClock: 0,
    driftClock: 0,
    placeMsgClock: 0,
    trailClock: 0,
    rideClock: 0,
  };
  view.world = world;
  view.beacons = world.beacons;
  view.pearls = world.pearls;
  view.updrafts = world.updrafts;
  view.crates = world.crateGroups();
  view.murk = run.murk;
  view.glow = run.glow;
  view.leviathan = run.leviathan;
  view.megas = world.megaPearls;
  view.megaTotal = run.megaTotal;
  view.inTrench = false;
  view.frenzy = 0;
  view.frenzyActive = false;
  staged = false;
  stageCam = null;
  const c = player.camera();
  cam.x = c.x;
  cam.y = c.y;
  cam.z = c.z;
  cam.yaw = c.yaw;
  cam.pitch = c.pitch;
}

// ---------------------------------------------------------------------------------------------
// Helpers

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

function aimAt(eye, at) {
  const dx = at.x - eye.x;
  const dy = at.y - eye.y;
  const dz = at.z - eye.z;
  const length = Math.hypot(dx, dy, dz) || 1;
  return {
    yaw: Math.atan2(-dx, -dz),
    pitch: Math.asin(clamp(dy / length, -1, 1)),
  };
}

function forwardOf(camera) {
  const cp = Math.cos(camera.pitch);
  return [-Math.sin(camera.yaw) * cp, Math.sin(camera.pitch), -Math.cos(camera.yaw) * cp];
}

function wrapAngle(a) {
  return ((a + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
}

// ---------------------------------------------------------------------------------------------
// v4: the leviathan, frenzy, the trench and the tide

/** Plan one sweep: a new straight line across the atoll on each pass, offset from the lagoon's centre. */
function planLeviathan(lv) {
  const angle = 0.6 + lv.passes * 0.85;
  const dirX = Math.cos(angle);
  const dirZ = Math.sin(angle);
  const ox = -dirZ * LEVIATHAN.offset;
  const oz = dirX * LEVIATHAN.offset;
  const half = WORLD.w * 0.5 + LEVIATHAN.startPad;
  const cx = WORLD.w / 2 + ox;
  const cz = WORLD.d / 2 + oz;
  lv.dirX = dirX;
  lv.dirZ = dirZ;
  lv.sx = cx - dirX * half;
  lv.sz = cz - dirZ * half;
  lv.ex = cx + dirX * half;
  lv.ez = cz + dirZ * half;
  lv.x = lv.sx;
  lv.z = lv.sz;
  lv.y = LEVIATHAN.y;
}

const leviathanDistance = (lv, x, y, z) => Math.hypot(lv.x - x, lv.y - y, lv.z - z);

/**
 * v5: how far a point sits from the leviathan's current pass line (the infinite line it sweeps
 * along, at the sweep's nominal height). Used only to decide whether a clean pass counts as a
 * daredevil near-miss.
 */
function leviathanLineDistance(lv, x, y, z) {
  const dx = lv.ex - lv.sx;
  const dz = lv.ez - lv.sz;
  const len = Math.hypot(dx, dz) || 1;
  const ux = dx / len;
  const uz = dz / len;
  const vx = x - lv.sx;
  const vz = z - lv.sz;
  const along = vx * ux + vz * uz;
  const px = vx - along * ux;
  const pz = vz - along * uz;
  return Math.hypot(px, y - LEVIATHAN.y, pz);
}

/** True while the leviathan is near enough to pay the Tidecaller finale bonus. */
function leviathanNear() {
  const lv = run.leviathan;
  if (lv.state === 'passing' || lv.state === 'warning') return true;
  return leviathanDistance(lv, player.body.x, player.body.y + player.body.height * 0.5, player.body.z) < 25;
}

/** Drop one normal pearl into the creature's wake (combo fuel, never part of the pearl total). */
function scatterWakePearl(lv) {
  const i = lv.pearlsScattered;
  if (i >= LEVIATHAN.pearlScatter) return;
  const back = 5 + i * 1.6;
  const side = Math.sin(i * 1.7 + lv.passes) * 4.5;
  const px = clamp(lv.x - lv.dirX * back - lv.dirZ * side, 2, WORLD.w - 3);
  const pz = clamp(lv.z - lv.dirZ * back + lv.dirX * side, 2, WORLD.d - 3);
  let py = clamp(Math.round(lv.y + Math.sin(i * 2.1) * 3), 8, WORLD.water - 4);
  while (py > 4 && world.solid(Math.floor(px), py, Math.floor(pz))) py -= 1;
  const pearl = { x: px + 0.5, y: py + 0.5, z: pz + 0.5, taken: false, phase: 0.7 + i };
  world.pearls.push(pearl);
  lv.pearlsScattered += 1;
  renderer.burst(pearl.x, pearl.y, pearl.z, [1, 0.94, 0.78], 10, 1.8);
}

/** Idle -> warning -> passing -> gone. The pass is the only part that touches the world. */
function updateLeviathan(dt) {
  const lv = run.leviathan;
  run.leviathanImmune = Math.max(0, run.leviathanImmune - dt);
  if (lv.state === 'idle' || lv.state === 'gone') {
    if (run.time >= lv.nextAt) {
      lv.state = 'warning';
      lv.stateAt = run.time;
      lv.warnAt = run.time;
      planLeviathan(lv);
      sound.leviathanWarn();
      hud.banner('SOMETHING HUGE APPROACHES', 'warn', (LEVIATHAN.warn + 1.2) * 1000);
    }
    return;
  }
  if (lv.state === 'warning') {
    if (run.time - lv.stateAt >= LEVIATHAN.warn) {
      lv.state = 'passing';
      lv.stateAt = run.time;
      lv.pearlsScattered = 0;
      lv.wakeClock = 0;
      lv.passedToast = false;
      lv.passClose = false;
      lv.passHit = false;
    }
    return;
  }
  if (lv.state !== 'passing') return;

  const t = Math.min(1, (run.time - lv.stateAt) / LEVIATHAN.passTime);
  lv.t = t;
  lv.x = lv.sx + (lv.ex - lv.sx) * t;
  lv.z = lv.sz + (lv.ez - lv.sz) * t;
  lv.y = LEVIATHAN.y + Math.sin(t * Math.PI * 2 + lv.passes) * LEVIATHAN.yWobble;

  // Pearls fall into the wake as the body passes.
  while (lv.pearlsScattered < LEVIATHAN.pearlScatter
    && t >= LEVIATHAN.scatterStart + lv.pearlsScattered * LEVIATHAN.scatterStep) {
    scatterWakePearl(lv);
  }
  // Loose builds in the body's path are shoved up one cell.
  for (const rise of world.shoveNear(lv.x, lv.y, lv.z, LEVIATHAN.shoveRadius)) {
    renderer.burst(rise.x + 0.5, rise.y + 0.4, rise.z + 0.5, [0.6, 0.95, 0.9], 5, 1.6);
  }
  // A bubble wake behind the tail.
  lv.wakeClock -= dt;
  if (lv.wakeClock <= 0) {
    lv.wakeClock = 0.075;
    const tailX = lv.x - lv.dirX * 7;
    const tailZ = lv.z - lv.dirZ * 7;
    for (let i = 0; i < 3; i += 1) {
      renderer.addBubble(
        tailX + (Math.random() - 0.5) * 3.2,
        lv.y + (Math.random() - 0.5) * 2.6,
        tailZ + (Math.random() - 0.5) * 3.2,
        3 + Math.random() * 5,
        [0.62, 0.95, 0.9],
        0.5,
      );
    }
  }
  if (!lv.passedToast) {
    lv.passedToast = true;
    sound.leviathanPass();
    hud.toast('It passes &mdash; the water shakes and pearls fall in its wake', 'bad', 3200);
  }

  // Contact: a hard shove, a lungful lost, three seconds of immunity. Never a death.
  const bx = player.body.x;
  const by = player.body.y + player.body.height * 0.5;
  const bz = player.body.z;
  // v5 DAREDEVIL: latch whether the swimmer spent this pass near the line, and whether it hit.
  if (leviathanLineDistance(lv, bx, by, bz) <= RUN.daredevilRange) lv.passClose = true;
  if (run.leviathanImmune <= 0) {
    if (leviathanDistance(lv, bx, by, bz) < LEVIATHAN.hitRadius) {
      lv.passHit = true;
      let ax = bx - lv.x;
      let az = bz - lv.z;
      const len = Math.hypot(ax, az) || 1;
      ax /= len;
      az /= len;
      player.body.vx = ax * LEVIATHAN.knockback;
      player.body.vz = az * LEVIATHAN.knockback;
      player.body.vy = LEVIATHAN.knockUp;
      run.oxygen = Math.max(1, run.oxygen - LEVIATHAN.hitOxygen);
      run.leviathanImmune = LEVIATHAN.immunity;
      sound.leviathanHit();
      hud.toast(`The leviathan strikes &mdash; &minus;${LEVIATHAN.hitOxygen} oxygen, thrown clear`, 'bad', 3000);
      hud.banner('THE LEVIATHAN STRIKES', 'hit', 1500);
      popText(`&minus;${LEVIATHAN.hitOxygen} OXYGEN`, bx, by + 1.1, bz, 'warn');
    }
  }

  if (t >= 1) {
    lv.state = 'gone';
    lv.stateAt = run.time;
    lv.nextAt = run.time + LEVIATHAN.interval;
    lv.passes += 1;
    // v5 DAREDEVIL: a close, untouched pass pays, twice a run at most.
    if (lv.passClose && !lv.passHit && run.daredevilPasses < RUN.daredevilMax) {
      run.daredevilPasses += 1;
      run.score += RUN.daredevilBonus;
      popText(`DAREDEVIL +${RUN.daredevilBonus}`, bx, by + 1.1, bz, 'mega');
      hud.toast(`Daredevil &middot; +${RUN.daredevilBonus} for a close pass, untouched`, 'good', 3200);
    }
    hud.banner('THE WATER STILLS', 'calm', 1500);
  }
}

/** A x5 chain opens FRENZY; the chain keeps it topped up, and it fades when the chain dies. */
function updateFrenzy(dt) {
  if (!run.frenzyActive && run.combo >= FRENZY.triggerCombo) {
    run.frenzyActive = true;
    run.frenzy = FRENZY.duration;
    run.frenzyClock = FRENZY.heartbeat;
    sound.frenzy();
    hud.banner('FRENZY!', 'frenzy', 2200);
    hud.toast(`FRENZY &mdash; x${FRENZY.scoreMult} pearl score and a faster swim`, 'good', 2800);
  }
  if (!run.frenzyActive) return;
  if (run.comboClock > 0) run.frenzy = Math.max(run.frenzy, FRENZY.duration);
  else run.frenzy = Math.max(0, run.frenzy - dt);
  if (run.frenzy <= 0) {
    run.frenzyActive = false;
    return;
  }
  run.frenzyClock = Math.max(0, run.frenzyClock - dt);
  if (run.frenzyClock <= 0) {
    run.frenzyClock = FRENZY.heartbeat;
    sound.heartbeat();
  }
}

/** Every TIDE.interval seconds, every buoyant block in the atoll rises one cell at once. */
function updateTide(dt) {
  run.tideClock -= dt;
  if (run.tideClock > 0) return;
  run.tideClock += TIDE.interval;
  run.tideRushes += 1;
  const risen = world.tideRush();
  sound.tide();
  hud.toast('TIDE RUSH &mdash; the whole reef rises as one', 'good', 3400);
  for (const rise of risen) {
    renderer.burst(rise.x + 0.5, rise.y + 0.4, rise.z + 0.5, [0.62, 0.98, 0.9], 6, 1.8);
  }
  // A wave of bubbles rolls outward across the reef at the same moment.
  for (let i = 0; i < 46; i += 1) {
    const a = (i / 46) * Math.PI * 2;
    const r = 6 + Math.random() * 18;
    renderer.addBubble(
      cam.x + Math.cos(a) * r,
      Math.max(4, Math.min(WORLD.water - 2, cam.y + (Math.random() - 0.5) * 14)),
      cam.z + Math.sin(a) * r,
      2.5 + Math.random() * 4,
      [0.6, 1, 0.92],
      0.45,
    );
  }
}

/** The trench's three mega pearls: the richest find in the atoll, flat and unmultiplied. */
function collectMegas() {
  const body = player.body;
  for (const pearl of world.megaPearls) {
    if (pearl.taken) continue;
    const dx = pearl.x - body.x;
    const dy = pearl.y - (body.y + body.height * 0.5);
    const dz = pearl.z - body.z;
    if (dx * dx + dy * dy + dz * dz > 1.8 * 1.8) continue;
    pearl.taken = true;
    run.megas += 1;
    run.score += TRENCH.megaScore;
    run.oxygen = Math.min(RUN.oxygenMax, run.oxygen + TRENCH.megaOxygen);
    run.glow = Math.min(RUN.glowMax, run.glow + TRENCH.megaGlow);
    sound.mega();
    renderer.burst(pearl.x, pearl.y, pearl.z, [1, 0.78, 0.28], 44, 3.6);
    renderer.burst(pearl.x, pearl.y + 0.4, pearl.z, [1, 0.96, 0.78], 16, 2.0);
    popText(`MEGA PEARL +${TRENCH.megaScore}`, pearl.x, pearl.y + 0.8, pearl.z, 'mega');
    hud.toast(`Mega pearl &middot; +${TRENCH.megaScore} score, +${TRENCH.megaOxygen} air, +${TRENCH.megaGlow} glow`, 'good', 3400);
  }
}

/** The nearest beacon still dark, or null when the atoll is lit. */
function nextBeacon() {
  let best = null;
  let bestDistance = Infinity;
  for (const beacon of world.beacons) {
    if (beacon.state !== 'idle') continue;
    const d = Math.hypot(beacon.x - player.body.x, beacon.z - player.body.z);
    if (d < bestDistance) {
      bestDistance = d;
      best = beacon;
    }
  }
  return best;
}

/** Point the compass at the next beacon and keep the one-line objective current. */
function updateGuide() {
  const beacon = nextBeacon();
  run.guide = null;
  if (!beacon) {
    run.objective = 'All six beacons burn &mdash; the reef is awake';
    return;
  }
  // The first thirty seconds have one job: send the swimmer into the updraft for the golden pearl
  // that hangs above it. The compass still lights the nearest beacon's beam behind the pearl.
  const opening = run.openingPearl;
  if (opening && !opening.taken) {
    const ox = opening.x - player.body.x;
    const oz = opening.z - player.body.z;
    run.guide = {
      beacon,
      dist: Math.hypot(ox, oz),
      angle: wrapAngle(Math.atan2(-ox, -oz) - cam.yaw),
      name: 'GOLDEN PEARL',
    };
    run.objective = 'Ride the updraft &mdash; grab the golden pearl!';
    return;
  }
  // v4: once four beacons burn, the compass turns to the trench and the nearest untaken mega pearl.
  if (run.lit >= TRENCH.minBeacons) {
    let mega = null;
    let megaDist = Infinity;
    for (const pearl of world.megaPearls) {
      if (pearl.taken) continue;
      const d = Math.hypot(pearl.x - player.body.x, pearl.z - player.body.z);
      if (d < megaDist) {
        megaDist = d;
        mega = pearl;
      }
    }
    if (mega) {
      const mx = mega.x - player.body.x;
      const mz = mega.z - player.body.z;
      run.guide = {
        mega,
        dist: megaDist,
        angle: wrapAngle(Math.atan2(-mx, -mz) - cam.yaw),
        name: 'MEGA PEARL',
      };
      run.objective = 'Dive the trench &mdash; a mega pearl waits, and the air runs fast';
      return;
    }
  }
  const dx = beacon.x - player.body.x;
  const dz = beacon.z - player.body.z;
  const dist = Math.hypot(dx, dz);
  const bearing = Math.atan2(-dx, -dz);
  run.guide = {
    beacon,
    dist,
    angle: wrapAngle(bearing - cam.yaw),
    name: `BEACON ${run.lit + 1}`,
  };
  const n = run.lit + 1;
  if (run.glow < RUN.beaconCost) {
    run.objective = `Mine <em>glow coral</em> &mdash; a beacon drinks ${RUN.beaconCost} glow`;
  } else if (dist <= RUN.beaconRadius) {
    run.objective = `Press <em>E</em> to light beacon ${n} / ${RUN.beaconsToWin}`;
  } else {
    run.objective = `Light beacon ${n} / ${RUN.beaconsToWin} &mdash; ${dist.toFixed(0)} m`;
  }
}

/** Where a world point lands on screen, or null when it is behind the eye. */
function projectPoint(x, y, z) {
  const cp = Math.cos(cam.pitch);
  const fwd = [-Math.sin(cam.yaw) * cp, Math.sin(cam.pitch), -Math.cos(cam.yaw) * cp];
  const right = [Math.cos(cam.yaw), 0, -Math.sin(cam.yaw)];
  const up = [
    right[1] * fwd[2] - right[2] * fwd[1],
    right[2] * fwd[0] - right[0] * fwd[2],
    right[0] * fwd[1] - right[1] * fwd[0],
  ];
  const dx = x - cam.x;
  const dy = y - cam.y;
  const dz = z - cam.z;
  const forward = dx * fwd[0] + dy * fwd[1] + dz * fwd[2];
  if (forward < 0.3) return null;
  const side = dx * right[0] + dy * right[1] + dz * right[2];
  const lift = dx * up[0] + dy * up[1] + dz * up[2];
  const f = 1 / Math.tan((72 * Math.PI) / 180 / 2);
  const aspect = canvas.clientWidth / Math.max(1, canvas.clientHeight);
  const ndcX = (side * f) / aspect / forward;
  const ndcY = (lift * f) / forward;
  return {
    x: (ndcX * 0.5 + 0.5) * canvas.clientWidth,
    y: (0.5 - ndcY * 0.5) * canvas.clientHeight,
  };
}

/** A floating score line that rises from a world point. */
function popText(text, x, y, z, tone = '') {
  const point = projectPoint(x, y, z);
  if (point) hud.floatText(text, point.x, point.y, tone);
}

/** An idle beacon within lighting reach of the swimmer, or null. */
function beaconInReach() {
  let best = null;
  let bestDistance = Infinity;
  for (const beacon of world.beacons) {
    if (beacon.state !== 'idle') continue;
    const d = Math.hypot(beacon.x - player.body.x, beacon.z - player.body.z);
    if (d > RUN.beaconRadius || Math.abs(beacon.y - player.eyeY()) > 3.6) continue;
    if (d < bestDistance) {
      bestDistance = d;
      best = beacon;
    }
  }
  return best;
}

/** What the crosshair is over, and what the one-line prompt should say. */
function refreshTarget() {
  const dir = forwardOf(cam);
  run.target = world.raycast(cam.x, cam.y, cam.z, dir[0], dir[1], dir[2], PLAYER.reach);
  run.prompt = '';
  run.promptWarn = false;
  const beacon = beaconInReach();
  if (beacon) {
    const enough = run.glow >= RUN.beaconCost;
    run.prompt = `<kbd>E</kbd>light beacon${enough ? '' : ` &middot; needs ${RUN.beaconCost} glow`}`;
    run.promptWarn = !enough;
  } else if (player.body.nearVent) {
    run.prompt = 'oxygen vent &middot; breathing';
  } else if (player.body.atSurface) {
    run.prompt = 'surface air &middot; refilling';
  } else if (run.target) {
    const def = BLOCKS[run.target.id];
    run.prompt = `<kbd>LMB</kbd>${def.name}${run.target.id === GLOW ? ' &middot; +glow' : ''}`;
  }
  updateGuide();
}

// ---------------------------------------------------------------------------------------------
// Actions

function digBlock() {
  if (!run.target) return;
  const hit = run.target;
  const id = world.dig(hit.x, hit.y, hit.z);
  if (id === AIR || id === DARK) return;
  run.target = null;
  const def = BLOCKS[id];
  if (def.yields) {
    run.carrying[def.yields] = Math.min(CARRY_MAX, (run.carrying[def.yields] ?? 0) + 1);
  }
  run.score += 3;
  sound.dig();
  renderer.burst(hit.x + 0.5, hit.y + 0.9, hit.z + 0.5, def.color, 10, 1.9);
  popText(`+1 ${def.name}`, hit.x + 0.5, hit.y + 1.1, hit.z + 0.5);
  popText('+3', hit.x + 0.5, hit.y + 0.55, hit.z + 0.5);
  if (id === GLOW) {
    run.glow = Math.min(RUN.glowMax, run.glow + RUN.glowPickup);
    run.score += RUN.scoreGlow;
    sound.pickup();
    popText(`+${RUN.glowPickup} glow`, hit.x + 0.5, hit.y + 1.6, hit.z + 0.5, 'big');
    hud.toast(`Glow coral &middot; +${RUN.glowPickup} glow`, 'good', 1500);
  }
  run.digClock = 0.26;
}

function placeBlock() {
  if (!run.target) return;
  const hit = run.target;
  const id = HOTBAR[run.slot];
  const count = run.carrying[id] ?? 0;
  if (count <= 0) {
    hud.toast(`No ${BLOCKS[id].name} left &mdash; dig some`, 'bad', 1600);
    sound.denied();
    return;
  }
  const x = hit.x + hit.nx;
  const y = hit.y + hit.ny;
  const z = hit.z + hit.nz;
  const body = player.body;
  const overlaps =
    x + 1 > body.x - body.radius && x < body.x + body.radius &&
    z + 1 > body.z - body.radius && z < body.z + body.radius &&
    y + 1 > body.y && y < body.y + body.height;
  if (overlaps) {
    hud.toast('You are in the way', 'bad', 1400);
    sound.denied();
    return;
  }
  const beaconThere = world.beacons.some((b) => Math.abs(b.x - (x + 0.5)) < 1 && Math.abs(b.z - (z + 0.5)) < 1 && Math.abs(b.y - (y + 0.5)) < 1.6);
  if (beaconThere) {
    hud.toast('The beacon dais is in the way', 'bad', 1600);
    sound.denied();
    return;
  }
  if (!world.place(x, y, z, id)) {
    hud.toast('Cannot place there', 'bad', 1400);
    sound.denied();
    return;
  }
  run.carrying[id] = count - 1;
  run.score += 4;
  sound.place();
  renderer.burst(x + 0.5, y + 0.6, z + 0.5, BLOCKS[id].color, 6, 1.3);
  popText(`-1 ${BLOCKS[id].name}`, x + 0.5, y + 1.0, z + 0.5);
  const placed = world.placedAt(x, y, z);
  // The twist, said out loud the first time it matters and whenever a build will not hold.
  if (placed && placed.anchored) {
    if (run.placeMsgClock <= 0) {
      hud.toast('Anchor holds &mdash; the block stays', 'good', 1400);
      run.placeMsgClock = 2.4;
    }
  } else if (run.placeMsgClock <= 0) {
    hud.toast('Nothing holds it &mdash; it will drift up', 'bad', 1800);
    echoDrift();
    run.placeMsgClock = 2.2;
  }
}

function tryBeacon() {
  const beacon = beaconInReach();
  if (!beacon) {
    hud.toast('No beacon close enough', 'bad', 1400);
    sound.denied();
    return;
  }
  if (run.glow < RUN.beaconCost) {
    hud.toast(`A beacon drinks ${RUN.beaconCost} glow &mdash; mine glow coral`, 'bad', 2200);
    sound.denied();
    return;
  }
  run.glow = Math.max(0, run.glow - RUN.beaconCost) + RUN.beaconRewardGlow;
  run.glow = Math.min(RUN.glowMax, run.glow);
  beacon.state = 'raised';
  run.lit += 1;
  run.score += RUN.scoreBeacon;
  run.murk = Math.max(0, run.murk - RUN.murkPerBeacon);
  sound.beacon();
  renderer.burst(beacon.x, beacon.y + 0.6, beacon.z, [0.55, 1, 0.82], 34, 3.4);
  renderer.burst(beacon.x, beacon.y + 1.4, beacon.z, [1, 0.94, 0.7], 12, 2.2);
  popText(`BEACON LIT +${RUN.scoreBeacon}`, beacon.x, beacon.y + 2.2, beacon.z, 'big');
  const reward = run.lit >= RUN.beaconsToWin
    ? 'All six beacons burn'
    : `${run.lit} of ${RUN.beaconsToWin} burning &middot; +${RUN.beaconRewardGlow} glow`;
  hud.toast(reward, 'good', 2400);
  // v4 finale: the sixth light struck while the leviathan is near wakes the whole reef.
  if (run.lit >= RUN.beaconsToWin && !run.tidecaller && leviathanNear()) {
    run.tidecaller = true;
    run.score += RUN.tidecallerBonus;
    sound.tidecaller();
    popText(`TIDECALLER +${RUN.tidecallerBonus}`, beacon.x, beacon.y + 3.1, beacon.z, 'mega');
    hud.toast(`TIDECALLER &middot; +${RUN.tidecallerBonus} &mdash; the reef answers the leviathan`, 'good', 4600);
    hud.banner('TIDECALLER', 'frenzy', 2600);
  }
  updateGuide();
  if (run.lit >= RUN.beaconsToWin) {
    endRun('win', 'beacons');
  }
}

function echoDrift() {
  if (run.driftClock > 0) return;
  sound.drift();
  run.driftClock = 0.9;
}

/**
 * Ride the twist: a build that rose under the swimmer carries them up, and one that rises into
 * them shoves them clear. Nothing here can pin the diver inside geometry (player.unstick is the
 * backstop), so a drifting crate is a lift, never a trap.
 */
function rideDrift(lifted) {
  if (!lifted) return;
  const body = player.body;
  for (const rise of world.state.lastRise ?? []) {
    if (body.x < rise.x - 0.5 || body.x > rise.x + 1.5) continue;
    if (body.z < rise.z - 0.5 || body.z > rise.z + 1.5) continue;
    const top = rise.y + 1;
    const riding = body.y >= top - 0.6 && body.y <= top + RUN.liftRange;
    const inside = body.y > rise.y - 0.1 && body.y < top;
    if (!riding && !inside) continue;
    if (inside) {
      player.unstick(world);
    } else {
      player.lift(world, 0.5);
      body.vy = Math.max(body.vy, RUN.liftSpeed);
    }
    if (run.rideClock <= 0) {
      sound.lift();
      hud.toast('Riding the lift &mdash; buoyancy carries you up', 'good', 2400);
      run.rideClock = 6;
    }
  }
}

/**
 * Pearls: a breath of air, a little glow, a little score, and a reason to leave the seabed. A pearl
 * taken within RUN.comboWindow of the last one keeps the chain alive and multiplies its score;
 * golden pearls (deep, dark, rare) pay their own much richer flat bounty.
 */
function collectPearls() {
  const body = player.body;
  for (const pearl of world.pearls) {
    if (pearl.taken) continue;
    const dx = pearl.x - body.x;
    const dy = pearl.y - (body.y + body.height * 0.5);
    const dz = pearl.z - body.z;
    if (dx * dx + dy * dy + dz * dz > 1.5 * 1.5) continue;
    pearl.taken = true;
    run.pearls += 1;
    if (pearl.gold) run.golds += 1;
    if (run.comboClock > 0) run.combo = Math.min(RUN.comboMax, run.combo + 1);
    else run.combo = 1;
    run.comboClock = RUN.comboWindow;
    run.comboBest = Math.max(run.comboBest, run.combo);
    const oxygen = pearl.gold ? RUN.goldOxygen : RUN.pearlOxygen;
    const glow = pearl.gold ? RUN.goldGlow : RUN.pearlGlow;
    const score = pearl.gold ? RUN.goldScore : RUN.scorePearl * run.combo * (run.frenzyActive ? FRENZY.scoreMult : 1);
    run.score += score;
    run.oxygen = Math.min(RUN.oxygenMax, run.oxygen + oxygen);
    run.glow = Math.min(RUN.glowMax, run.glow + glow);
    if (pearl.gold) {
      sound.golden();
      renderer.burst(pearl.x, pearl.y, pearl.z, [1, 0.78, 0.28], 30, 3.1);
      renderer.burst(pearl.x, pearl.y + 0.2, pearl.z, [1, 0.95, 0.7], 10, 1.7);
      popText(`GOLDEN PEARL +${score}`, pearl.x, pearl.y + 0.5, pearl.z, 'gold');
      hud.toast(`Golden pearl &middot; +${score} score, +${oxygen} air, +${glow} glow`, 'good', 3000);
    } else {
      sound.pearl();
      renderer.burst(pearl.x, pearl.y, pearl.z, [1, 0.94, 0.78], 16, 2.2);
      popText(`PEARL +${score}${run.combo > 1 ? ` x${run.combo}` : ''}`, pearl.x, pearl.y + 0.5, pearl.z, run.combo > 2 ? 'gold' : 'big');
      if (run.frenzyActive) popText(`x${FRENZY.scoreMult} FRENZY`, pearl.x, pearl.y + 1.1, pearl.z, 'mega');
      if (run.combo === 1 && run.pearls === 1) hud.toast('A pearl &mdash; air, glow and score', 'good', 2400);
      else if (run.pearls === run.pearlTotal) hud.toast('Every pearl in the atoll is yours', 'good', 2600);
    }
    if (run.combo >= 2) {
      sound.combo(run.combo);
      hud.combo(run.combo);
    }
  }
}

/**
 * Crates: the buoyant rafts left in the lagoon. Touching one while it drifts bursts it open for
 * glow and glow-coral blocks — once. The crate's blocks keep floating up, empty, so the twist stays
 * visible and the v2 lift still works.
 */
function collectCrates() {
  const body = player.body;
  const cy = body.y + body.height * 0.5;
  const range = RUN.crateLootRange * RUN.crateLootRange;
  for (const crate of world.crateGroups()) {
    if (crate.looted) continue;
    const dx = crate.x - body.x;
    const dy = crate.y - cy;
    const dz = crate.z - body.z;
    if (dx * dx + dy * dy + dz * dz > range) continue;
    if (!world.lootCrate(crate.id)) continue;
    run.cratesLooted += 1;
    run.glow = Math.min(RUN.glowMax, run.glow + RUN.crateLootGlow);
    run.carrying[GLOW] = Math.min(CARRY_MAX, (run.carrying[GLOW] ?? 0) + RUN.crateLootBlocks);
    run.score += RUN.crateLootScore;
    sound.loot();
    renderer.burst(crate.x, crate.y, crate.z, [1, 0.8, 0.32], 28, 3.2);
    renderer.burst(crate.x, crate.y + 0.3, crate.z, [0.55, 1, 0.86], 14, 2.1);
    popText(`CRATE +${RUN.crateLootScore}`, crate.x, crate.y + 0.7, crate.z, 'big');
    popText(`+${RUN.crateLootGlow} glow`, crate.x, crate.y + 0.1, crate.z, 'gold');
    hud.toast(`Crate burst &middot; +${RUN.crateLootGlow} glow, +${RUN.crateLootBlocks} glow coral`, 'good', 2600);
    run.lootClock = 1.2;
  }
}

function endRun(kind, reason) {
  if (run.mode !== 'play') return;
  run.score += Math.round(run.deepest * RUN.scoreDepth);
  run.mode = kind;
  const short = RUN.beaconsToWin - run.lit;
  let line;
  if (kind === 'win') {
    line = `All six beacons burn and the water clears behind you. ${Math.round(run.murk)}% murk left of the atoll.`;
    sound.win();
    for (const beacon of world.beacons) {
      renderer.burst(beacon.x, beacon.y + 0.5, beacon.z, [0.6, 1, 0.86], 18, 2.6);
    }
  } else {
    line = reason === 'murk'
      ? `The murk closed over the atoll with ${short} ${short === 1 ? 'beacon' : 'beacons'} still dark.`
      : `Your air ran out ${short} ${short === 1 ? 'beacon' : 'beacons'} short of the six lights.`;
    sound.lose();
  }
  let rank = '';
  if (kind === 'win') {
    run.score += run.pearls * 25;
    run.swift = run.time < RUN.swiftTime;
    if (run.swift) run.score += RUN.swiftBonus;
    // v5: HOARD for bursting every crate, PRISTINE for surfacing with air to spare.
    const hoard = run.cratesLooted >= LIFE.crates;
    if (hoard) {
      run.score += RUN.hoardBonus;
      line += ` Hoard: +${RUN.hoardBonus} with all ${LIFE.crates} crates burst open.`;
    }
    const pristine = run.oxygen >= RUN.pristineOxygen;
    if (pristine) {
      run.score += RUN.pristineBonus;
      line += ` Pristine: +${RUN.pristineBonus} for surfacing with air to spare.`;
    }
    const everyPearl = run.pearls >= run.pearlTotal;
    const everyMega = run.megas >= run.megaTotal;
    if (everyPearl && everyMega && run.swift) rank = 'Tidecaller';
    else if (everyPearl && run.swift) rank = 'Abyssal Ace';
    else if (everyPearl) rank = 'Reefkeeper · every pearl';
    else if (run.pearls >= 5) rank = 'Tidewarden';
    else rank = 'Lamplighter';
    if (run.tidecaller) line += ` Tidecaller: the reef rose with the leviathan, +${RUN.tidecallerBonus}.`;
    if (run.swift) {
      line += ` Swift Tide: +${RUN.swiftBonus} for lighting all six in under ${RUN.swiftTime} seconds.`;
    }
  } else {
    rank = reason === 'murk' ? 'Swallowed by the murk' : 'Out of air';
  }
  hud.setScreen(kind, {
    lit: run.lit,
    pearls: run.pearls,
    pearlTotal: run.pearlTotal,
    golds: run.golds,
    goldTotal: run.goldTotal,
    megas: run.megas,
    megaTotal: run.megaTotal,
    tidecaller: run.tidecaller,
    combo: run.comboBest,
    swift: run.swift,
    rank,
    score: run.score,
    time: run.time,
    depth: run.deepest,
    line,
    reason,
  });
  input.unlock();
}

function start() {
  sound.unlock();
  run.mode = 'play';
  hud.setScreen('play');
  input.takeLook();
  input.lock();
  updateGuide();
  hud.toast('Ride the updraft &mdash; the golden pearl is ahead', 'good', 4200);
}

function restart() {
  newRun();
  sound.unlock();
  run.mode = 'play';
  hud.setScreen('play');
  input.takeLook();
  input.lock();
  updateGuide();
  hud.toast('A fresh dive &mdash; same broken atoll.', 'good', 2600);
}

function togglePause() {
  if (run.mode === 'play') {
    run.mode = 'paused';
    hud.setScreen('pause');
    input.unlock();
  } else if (run.mode === 'paused') {
    run.mode = 'play';
    hud.setScreen('play');
    input.lock();
  }
}

// ---------------------------------------------------------------------------------------------
// The fixed step

function simulate(dt) {
  const swing = input.takeLook();
  player.look(swing.x, swing.y);
  // Eased updraft: the column's share of the lift ramps up and fades out, never snaps.
  const body = player.body;
  const share = world.updraftAt(body.x, body.y + body.height * 0.5, body.z);
  run.updraft += (share - run.updraft) * (1 - Math.exp(-RUN.updraftEase * dt));
  player.applyCurrent(dt, run.updraft, RUN.updraftAccel);
  const probe = player.update(dt, world, input.wish(), run.frenzyActive ? FRENZY.speed : 1);
  run.time += dt;
  run.deepest = Math.max(run.deepest, player.body.depth);

  // v4: the deep zone, the creature, the frenzy and the tide all tick with the run.
  const trench = world.trench;
  run.inTrench = Boolean(trench) && Math.hypot(body.x - trench.x, body.z - trench.z) < trench.radius;
  updateLeviathan(dt);
  updateTide(dt);

  // Buoyancy: every unheld build takes one more step up.
  run.driftClock = Math.max(0, run.driftClock - dt);
  run.ventClock = Math.max(0, run.ventClock - dt);
  run.alertClock = Math.max(0, run.alertClock - dt);
  run.digClock = Math.max(0, run.digClock - dt);
  run.placeMsgClock = Math.max(0, run.placeMsgClock - dt);
  run.trailClock = Math.max(0, run.trailClock - dt);
  run.rideClock = Math.max(0, run.rideClock - dt);
  run.updraftClock = Math.max(0, run.updraftClock - dt);
  run.lootClock = Math.max(0, run.lootClock - dt);

  // The pearl chain dies if too long passes without another pearl.
  if (run.comboClock > 0) {
    run.comboClock = Math.max(0, run.comboClock - dt);
    if (run.comboClock <= 0) run.combo = 0;
  }
  updateFrenzy(dt);

  if (run.updraft > 0.55 && run.updraftClock <= 0) {
    sound.updraft();
    hud.toast('An updraft current &mdash; ride it up', 'good', 2600);
    run.updraftClock = 7;
  }

  const lifted = world.settle(dt);
  world.advanceDrift(dt);
  if (lifted > 0) {
    echoDrift();
    rideDrift(lifted);
    for (const rise of world.state.lastRise ?? []) {
      renderer.burst(rise.x + 0.5, rise.y + 0.85, rise.z + 0.5, [0.5, 0.9, 0.85], 3, 0.7);
    }
  }
  // A subtle bubble trail under every block that is sliding up right now.
  if (run.trailClock <= 0 && world.state.rising > 0) {
    run.trailClock = RUN.driftTrail;
    for (const block of world.driftBlocks()) {
      renderer.addBubble(
        block.x + 0.5 + (Math.random() - 0.5) * 0.5,
        block.y + block.offset + 0.15,
        block.z + 0.5 + (Math.random() - 0.5) * 0.5,
        2 + Math.random() * 2.4,
        [0.6, 0.95, 0.9],
        0.45,
      );
    }
  }
  player.unstick(world);
  collectPearls();
  collectMegas();
  collectCrates();
  for (const beacon of world.beacons) {
    if (beacon.state !== 'raised') continue;
    const target = beacon.baseY + 1.6;
    if (beacon.y < target) beacon.y = Math.min(target, beacon.y + dt * 1.3);
  }

  // Air: the vents and the surface give it back, the water takes it.
  if (probe.nearVent || probe.atSurface) {
    const before = run.oxygen;
    run.oxygen = Math.min(RUN.oxygenMax, run.oxygen + RUN.oxygenRefill * dt);
    if (before < RUN.oxygenMax && run.ventClock <= 0) {
      sound.vent();
      renderer.addBubble(cam.x, cam.y - 0.3, cam.z, 4 + Math.random() * 4, [0.7, 1, 0.95], 0.5);
      run.ventClock = 0.7;
    }
  } else {
    // The trench's darkness costs air: the drain doubles inside the bowl.
    run.oxygen -= RUN.oxygenDrain * (run.inTrench ? TRENCH.oxygenMult : 1) * dt;
  }
  if (run.oxygen < 26 && run.alertClock <= 0) {
    sound.alert();
    run.alertClock = 3.4;
  }

  // Glow: the lamp burns down and the murk drinks it faster. Mining glow coral is the only refill.
  run.glow = Math.max(0, run.glow - (RUN.glowDrain + RUN.glowMurkDrain * (run.murk / RUN.murkMax)) * dt);

  // Murk: grows all run, each lit beacon slows it and clears a mouthful.
  const slow = Math.max(0.34, 1 - run.lit * RUN.murkBeaconSlow);
  const strained = run.glow <= 0 ? 1.55 : 1;
  run.murk = clamp(run.murk + RUN.murkRate * slow * strained * dt, 0, RUN.murkMax);

  // Clicks: dig and place.
  const clicks = input.takeClicks();
  if (clicks.dig || (input.digHeld && run.digClock <= 0)) digBlock();
  if (clicks.place) placeBlock();

  if (run.oxygen <= 0) {
    run.oxygen = 0;
    endRun('lose', 'oxygen');
    return;
  }
  if (run.murk >= RUN.murkMax) {
    run.murk = RUN.murkMax;
    endRun('lose', 'murk');
  }
}

// ---------------------------------------------------------------------------------------------
// The frame

function updateCamera(dt) {
  if (stageCam) {
    cam.x = stageCam.eye.x;
    cam.y = stageCam.eye.y;
    cam.z = stageCam.eye.z;
    const aim = aimAt(cam, stageCam.at);
    cam.yaw = aim.yaw;
    cam.pitch = aim.pitch;
    return;
  }
  if (run.mode === 'title' || run.mode === 'win' || run.mode === 'lose') {
    const t = performance.now() * 0.000042;
    const cx = WORLD.w / 2;
    const cz = WORLD.d / 2;
    cam.x = cx + Math.cos(t) * 34;
    cam.z = cz + Math.sin(t) * 34;
    cam.y = 35 + Math.sin(t * 2.2) * 1.6;
    const aim = aimAt(cam, { x: cx, y: 17, z: cz });
    cam.yaw = aim.yaw;
    cam.pitch = aim.pitch;
    return;
  }
  const c = player.camera();
  cam.x = c.x;
  cam.y = c.y;
  cam.z = c.z;
  cam.yaw = c.yaw;
  cam.pitch = c.pitch;
  // v4 secondary layer: a light screen shake while the leviathan sweeps close. It is a few pixels
  // of camera travel at most, never enough to disorient the swimmer.
  const lv = run.leviathan;
  if (lv && lv.state === 'passing') {
    const d = leviathanDistance(lv, cam.x, cam.y, cam.z);
    if (d < 46) {
      const amp = 0.11 * Math.min(1, Math.max(0, (46 - d) / 30));
      cam.x += Math.sin(run.time * 27) * amp;
      cam.y += Math.sin(run.time * 31 + 1.7) * amp * 0.7;
    }
  }
}

function handleActions() {
  const actions = input.takeActions();
  if (actions.has('mute')) {
    const muted = sound.toggleMute();
    hud.toast(muted ? 'Sound off' : 'Sound on', 'good', 1200);
  }
  if (actions.has('restart') && run.mode !== 'title') {
    restart();
    return;
  }
  if (actions.has('pause') && (run.mode === 'play' || run.mode === 'paused')) {
    togglePause();
  }
  if (actions.has('interact') && run.mode === 'play' && !staged) tryBeacon();
  if (actions.has('hint')) {
    hud.toast('Keelstone (5) anchors a build &mdash; everything else drifts up and can lift you.', 'good', 3600);
  }
}

const hudView = () => ({
  oxygen: run.oxygen,
  glow: run.glow,
  murk: run.murk,
  lit: run.lit,
  pearls: run.pearls,
  pearlTotal: run.pearlTotal,
  objective: run.objective,
  guide: run.mode === 'play' ? run.guide : null,
  score: run.score,
  time: run.time,
  depth: Math.max(0, WORLD.water - cam.y),
  carrying: run.carrying,
  slot: run.slot,
  combo: run.combo,
  comboBest: run.comboBest,
  comboClock: run.comboClock,
  comboWindow: RUN.comboWindow,
  golds: run.golds,
  goldTotal: run.goldTotal,
  megas: run.megas,
  megaTotal: run.megaTotal,
  frenzy: run.frenzy,
  frenzyActive: run.frenzyActive,
  inTrench: run.inTrench,
  leviathan: (() => {
    const lv = run.leviathan;
    if (lv.state !== 'warning' && lv.state !== 'passing') return { state: lv.state };
    const dx = lv.x - player.body.x;
    const dz = lv.z - player.body.z;
    return {
      state: lv.state,
      angle: wrapAngle(Math.atan2(-dx, -dz) - cam.yaw),
      dist: Math.hypot(dx, dz),
    };
  })(),
  prompt: run.prompt,
  promptWarn: run.promptWarn,
  aiming: Boolean(run.target),
});

let accumulator = 0;
let last = performance.now();
let frameCount = 0;
let readyAnnounced = false;

function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
  last = now;

  handleActions();

  const wheel = input.takeWheel();
  if (wheel !== 0) input.slot = (input.slot + wheel + HOTBAR.length) % HOTBAR.length;
  run.slot = input.slot;

  if (run.mode === 'play' && !staged) {
    accumulator += dt;
    let guard = 0;
    while (accumulator >= STEP && guard < 6) {
      simulate(STEP);
      accumulator -= STEP;
      guard += 1;
    }
    if (accumulator > STEP) accumulator = 0;
  } else {
    accumulator = 0;
    input.takeLook();
  }

  updateCamera(dt);
  if (run.mode === 'play' && !staged) refreshTarget();
  else if (run.mode === 'play') updateGuide();
  view.murk = run.murk;
  view.glow = run.glow;
  view.mode = run.mode === 'paused' ? 'play' : run.mode;
  view.target = run.mode === 'play' && !staged ? run.target : null;
  view.pearls = world.pearls;
  view.updrafts = world.updrafts;
  view.crates = world.crateGroups();
  view.guide = run.mode === 'play' ? run.guide : null;
  view.objective = run.objective;
  view.drift = world.driftBlocks();
  view.leviathan = run.leviathan;
  view.inTrench = run.inTrench;
  view.frenzy = run.frenzy;
  view.frenzyActive = run.frenzyActive;
  view.megas = world.megaPearls;
  view.megaTotal = run.megaTotal;

  if (run.mode === 'play' || run.mode === 'paused') hud.update(hudView());

  try {
    renderer.draw(view, dt);
    renderer.updateParticles(dt);
    renderer.emitAmbient(dt, view);
  } catch (error) {
    fail(`The reef could not be drawn.\n${error?.message ?? error}`);
    throw error;
  }

  frameCount += 1;
  if (!readyAnnounced && frameCount > 14) {
    readyAnnounced = true;
    window.__reefrise = {
      ready: true,
      seed,
      get run() { return run; },
      get world() { return world; },
      get player() { return player; },
      get view() { return view; },
    };
  }
}

// ---------------------------------------------------------------------------------------------
// Staged screenshots: a real world, real placed blocks, a real win. Only the camera is composed.

/** True when every cell of the box is water or air. */
function clearRegion(x0, y0, z0, x1, y1, z1) {
  for (let y = y0; y <= y1; y += 1) {
    for (let z = z0; z <= z1; z += 1) {
      for (let x = x0; x <= x1; x += 1) {
        if (world.solid(x, y, z)) return false;
      }
    }
  }
  return true;
}

/** Search the lagoon ring for a seabed column whose water above it is clear. */
function findSpot(fits) {
  const cx = WORLD.w / 2;
  const cz = WORLD.d / 2;
  for (let radius = 7; radius <= 30; radius += 3) {
    for (let step = 0; step < 18; step += 1) {
      const angle = (step / 18) * Math.PI * 2;
      const x = Math.round(cx + Math.cos(angle) * radius);
      const z = Math.round(cz + Math.sin(angle) * radius);
      const floor = world.topAt(x, z);
      if (floor < 3 || floor > 20) continue;
      if (fits(x, floor, z)) return { x, z, floor };
    }
  }
  const x = Math.round(cx);
  const z = Math.round(cz);
  return { x, z, floor: world.topAt(x, z) };
}

/** Pull a composed camera back toward its subject until the eye sits in open water. */
function clearEye(eye, at) {
  const out = { x: eye.x, y: Math.min(eye.y, WORLD.water - 1.4), z: eye.z };
  for (let i = 0; i < 24; i += 1) {
    if (!world.solid(Math.floor(out.x), Math.floor(out.y), Math.floor(out.z))) return out;
    out.x += (at.x - out.x) * 0.12;
    out.z += (at.z - out.z) * 0.12;
    out.y += (at.y - out.y) * 0.06 + 0.4;
  }
  return out;
}

/** Clear a 3x3 water shaft so the opening's loose blocks have nothing beside them to hold to. */
function clearOpeningShaft(x, z, y0, y1) {
  for (let y = y0; y <= y1; y += 1) {
    for (let dz = -1; dz <= 1; dz += 1) {
      for (let dx = -1; dx <= 1; dx += 1) {
        if (world.inside(x + dx, y, z + dz)) world.set(x + dx, y, z + dz, AIR);
      }
    }
  }
}

/**
 * The golden opening. Along the line to the nearest beacon: a golden pearl hanging inside a fresh
 * updraft column, and beside it a six-block tower of unheld coral and sand. The dive starts facing
 * this bearing, so the first thirty seconds show the twist instead of explaining it.
 */
function stageOpening() {
  const body = player.body;
  let beacon = null;
  let best = Infinity;
  for (const b of world.beacons) {
    const d = Math.hypot(b.x - body.x, b.z - body.z);
    if (d < best) {
      best = d;
      beacon = b;
    }
  }
  const yaw = beacon ? Math.atan2(-(beacon.x - body.x), -(beacon.z - body.z)) : Math.PI;
  const ux = -Math.sin(yaw);
  const uz = -Math.cos(yaw);
  const rx = -uz;
  const rz = ux;
  const pearlDist = Math.min(6.2, Math.max(4.8, best * 0.42));
  const cascadeDist = Math.min(10, Math.max(7.2, best * 0.62));

  // The golden pearl, sitting inside a new updraft column that runs from the lagoon floor up.
  const px = Math.floor(body.x + ux * pearlDist);
  const pz = Math.floor(body.z + uz * pearlDist);
  const floor = world.topAt(px, pz);
  const base = Math.max(4, Math.min(WORLD.water - 14, floor + 2));
  clearOpeningShaft(px, pz, base - 1, WORLD.water - 1);
  const updraft = { x: px + 0.5, z: pz + 0.5, base, top: WORLD.water - 2, radius: RUN.updraftRadius, phase: 1.7 };
  world.updrafts.push(updraft);
  const pearl = { x: px + 0.5, y: WORLD.water - RUN.openingPearlDepth, z: pz + 0.5, taken: false, phase: 0.9, gold: true };
  world.pearls.push(pearl);

  // The six-block tower, offset off the pearl's line so both read in one look. Each block is
  // unheld from the start, so buoyancy unwinds the tower top-first over about five seconds.
  const tx = Math.floor(body.x + ux * cascadeDist + rx * 3.4);
  const tz = Math.floor(body.z + uz * cascadeDist + rz * 3.4);
  const towerBase = WORLD.water - RUN.openingCascadeBase;
  clearOpeningShaft(tx, tz, towerBase - 1, WORLD.water - 1);
  const tower = [];
  for (let i = 0; i < RUN.openingCascadeBlocks; i += 1) {
    const y = towerBase + i;
    if (world.place(tx, y, tz, i % 2 === 0 ? CORAL : SAND)) tower.push({ x: tx, y, z: tz });
  }
  return { pearl, updraft, tower, towerBase, beacon, yaw };
}

/** Compose the opening view, advance the cascade a few buoyancy steps, and seed its bubbles. */
function stageOpeningView(lifts) {
  const opening = run.opening;
  for (let lift = 0; lift < lifts; lift += 1) world.settle(RUN.floatInterval + 0.02);
  // Pause the eased rise mid-cell so the still frame shows blocks between cells, not on them.
  world.advanceDrift(RUN.floatRise * 0.5);
  for (const block of world.driftBlocks()) {
    for (let i = 0; i < 5; i += 1) {
      renderer.addBubble(
        block.x + 0.5 + (Math.random() - 0.5) * 0.6,
        block.y + block.offset + 0.1 - i * 0.5,
        block.z + 0.5 + (Math.random() - 0.5) * 0.6,
        3 + Math.random() * 2.6,
        [0.6, 0.95, 0.9],
        0.5,
      );
    }
  }
  const up = opening.updraft;
  for (let i = 0; i < 40; i += 1) {
    const t = i / 40;
    renderer.addBubble(
      up.x + (Math.random() - 0.5) * 2.2,
      up.base + t * (up.top - up.base),
      up.z + (Math.random() - 0.5) * 2.2,
      2 + Math.random() * 3,
      [0.7, 1, 0.94],
      0.45,
    );
  }
  const anchor = opening.tower[0] ?? { x: up.x, y: up.base, z: up.z };
  const at = {
    x: (opening.pearl.x + anchor.x + 0.5) * 0.5,
    y: (opening.pearl.y + (anchor.y + 3)) * 0.5,
    z: (opening.pearl.z + anchor.z + 0.5) * 0.5,
  };
  const eye = player.camera();
  stageCam = { eye: { x: eye.x, y: eye.y + 0.4, z: eye.z }, at };
  return opening;
}

function stageFloat() {
  // The real golden opening, advanced five buoyancy steps: the loose tower is mid-cascade, blocks
  // sliding between cells with bubble trails, the golden pearl burning in the updraft column, and
  // the nearest beacon's beam still behind it. v4 puts the leviathan mid-sweep in the same frame,
  // with its bubble wake, because this is the shot that must sell the creature.
  stageOpeningView(5);
  Object.assign(run, { oxygen: 74, glow: 63, murk: 11, time: 6, score: 240, pearls: 0, combo: 0, comboBest: 0, comboClock: 0 });

  const eye = stageCam.eye;
  const at = stageCam.at;
  let fx = at.x - eye.x;
  let fy = at.y - eye.y;
  let fz = at.z - eye.z;
  const fl = Math.hypot(fx, fy, fz) || 1;
  fx /= fl;
  fy /= fl;
  fz /= fl;
  const lv = run.leviathan;
  lv.state = 'passing';
  // Place the whole animal in the open water well to the right of the opening tower, so the two
  // subjects never overlap on screen. 16 forward / 10.5 aside keeps it big enough to read through
  // the murk while every edge keeps a margin.
  const rx = -fz;
  const rz = fx;
  lv.x = clamp(eye.x + fx * 16 + rx * 10.5, 8, WORLD.w - 8);
  lv.z = clamp(eye.z + fz * 16 + rz * 10.5, 8, WORLD.d - 8);
  lv.y = clamp(eye.y + fy * 16 + 6, 27, 37.5);
  // A three-quarter pose: mostly down the screen-right, turned back toward the lens, so the head,
  // both eyes and the lure face the camera while the tail and fins still read in profile.
  const dx = rx * 0.72 - fx * 0.5;
  const dz = rz * 0.72 - fz * 0.5;
  const dl = Math.hypot(dx, dz) || 1;
  lv.dirX = dx / dl;
  lv.dirZ = dz / dl;
  // Aim straight at the body, then nudge the aim left and down in the creature's own screen plane:
  // the animal lands in the upper-right third with margin on every edge, and the climbing tower
  // stays in the lower-left of the frame.
  const view = aimAt(eye, { x: lv.x, y: lv.y, z: lv.z });
  const vcp = Math.cos(view.pitch);
  const vfx = -Math.sin(view.yaw) * vcp;
  const vfy = Math.sin(view.pitch);
  const vfz = -Math.cos(view.yaw) * vcp;
  const vrx = Math.cos(view.yaw);
  const vrz = -Math.sin(view.yaw);
  const vux = -vrz * vfy;
  const vuy = vrz * vfx - vrx * vfz;
  const vuz = vrx * vfy;
  stageCam.at = {
    x: lv.x - vrx * 3.0 - vux * 1.0,
    y: lv.y - vuy * 1.0,
    z: lv.z - vrz * 3.0 - vuz * 1.0,
  };
  lv.t = 0.5;
  lv.passes = 1;
  lv.pearlsScattered = LEVIATHAN.pearlScatter;
  // A thin wake trailing well behind the tail, kept clear of the body so the shot reads.
  for (let i = 0; i < 46; i += 1) {
    const back = (i / 46) * 16 + 6;
    renderer.addBubble(
      lv.x - lv.dirX * back + (Math.random() - 0.5) * 2.0,
      lv.y + (Math.random() - 0.5) * 2.6 - (i / 46) * 2,
      lv.z - lv.dirZ * back + (Math.random() - 0.5) * 2.0,
      2 + Math.random() * 3,
      [0.72, 1, 0.94],
      0.34,
    );
  }
  hud.toast('Nothing holds the tower &mdash; it climbs block by block', 'bad', 600000);
}

function stageAnchor() {
  // A keelstone column founded on the seabed with reef and coral growing off it: every block has a
  // face-connected path down to rock, so the whole stack holds while loose blocks elsewhere rise.
  const spot = findSpot((x, floor, z) => clearRegion(x - 2, floor + 1, z - 2, x + 2, floor + 5, z + 2));
  const { x, z, floor } = spot;
  world.place(x, floor + 1, z, BASALT);
  world.place(x, floor + 2, z, BASALT);
  world.place(x, floor + 3, z, BASALT);
  world.place(x + 1, floor + 2, z, REEF);
  world.place(x + 1, floor + 3, z, CORAL);
  world.place(x - 1, floor + 3, z, REEF);
  world.place(x, floor + 3, z + 1, REEF);
  world.place(x, floor + 4, z, GLOW);
  world.place(x + 1, floor + 4, z, CORAL);
  world.place(x - 1, floor + 4, z, GLOW);

  const at = { x: x + 0.5, y: floor + 3, z: z + 0.5 };
  const eye = clearEye({ x: x + 6.4, y: floor + 6.4, z: z + 6.4 }, at);
  stageCam = { eye, at };
  player.moveTo(eye.x, eye.y - PLAYER.eye, eye.z, 0, 0);
  Object.assign(run, { oxygen: 78, glow: 58, murk: 14, time: 168, score: 848, deepest: 29, pearls: 4, combo: 4, comboBest: 4, comboClock: 6.1 });
  hud.toast('Keelstone reaches the seabed &middot; this whole build holds', 'good', 600000);
}

function stageWin() {
  for (const beacon of world.beacons) {
    beacon.state = 'raised';
    beacon.y = beacon.baseY + 1.6;
  }
  Object.assign(run, {
    lit: RUN.beaconsToWin,
    murk: 3,
    glow: 41,
    oxygen: 57,
    time: 348,
    score: 2610,
    deepest: 37,
    pearls: run.pearlTotal,
    golds: run.goldTotal,
    combo: 5,
    comboBest: 5,
    comboClock: 0,
    megas: run.megaTotal,
    swift: true,
    mode: 'win',
  });
  const beacon = world.beacons.reduce((best, b) => (b.baseY < best.baseY ? b : best), world.beacons[0]);
  // Aim a little to the left of the beacon so it reads beside the end-screen panel.
  const at = { x: beacon.x - 5, y: beacon.baseY + 2.6, z: beacon.z + 5 };
  const eye = clearEye({ x: beacon.x + 9, y: Math.min(beacon.baseY + 11, WORLD.water - 3), z: beacon.z + 9 }, at);
  stageCam = { eye, at };
  player.moveTo(eye.x, eye.y - PLAYER.eye, eye.z, 0, 0);
  hud.setScreen('win', {
    lit: run.lit,
    pearls: run.pearls,
    pearlTotal: run.pearlTotal,
    golds: run.golds,
    goldTotal: run.goldTotal,
    megas: run.megas,
    megaTotal: run.megaTotal,
    tidecaller: false,
    combo: run.comboBest,
    swift: true,
    rank: 'Tidecaller',
    score: run.score,
    time: run.time,
    depth: run.deepest,
    line: 'All six beacons burn and the water clears behind you. Swift Tide: +300 for lighting all six in under 360 seconds.',
  });
}

function stageShot(kind) {
  if (kind !== 'title' && kind !== 'float' && kind !== 'anchor' && kind !== 'win') return;
  if (kind === 'title') {
    // The title's backdrop is the opening itself: three blocks already climbing, the golden pearl
    // in the updraft and the first beacon's beam, so the twist is on screen before Play is pressed.
    stageOpeningView(3);
    hud.setScreen('title');
    return;
  }
  staged = true;
  run.mode = 'play';
  hud.setScreen('play');
  if (kind === 'float') stageFloat();
  else if (kind === 'anchor') stageAnchor();
  else stageWin();
}

// ---------------------------------------------------------------------------------------------
// Wiring

newRun();
hud.setScreen('title');
input.onLockChange = (locked) => {
  if (!locked && run.mode === 'play' && !staged) {
    // The browser drops the pointer lock on Escape; keep playing with a drag instead.
    hud.toast('Click the water to grab the mouse again', 'good', 2600);
  }
};

document.getElementById('play').addEventListener('click', start);
document.getElementById('again').addEventListener('click', restart);
document.getElementById('resume').addEventListener('click', togglePause);
window.addEventListener('pointerdown', () => sound.unlock(), { once: true });
window.addEventListener('keydown', () => sound.unlock(), { once: true });

if (shot) {
  stageShot(shot);
} else {
  hud.setScreen('title');
}

requestAnimationFrame(frame);
