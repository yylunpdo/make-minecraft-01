// REEFRISE: the run itself. A fixed-step swim through a sunken atoll, six dead beacons, one rule
// that will not bend — a placed block floats up unless a face-connected path of blocks still holds
// it to the seabed, the reef wall or keelstone. Light the beacons with glow before the air or the
// murk wins. Everything here talks to the modules beside it; the renderer only ever reads `view`.
import {
  AIR, BASALT, BLOCKS, CARRY_MAX, CORAL, DARK, GLOW, HOTBAR, PLAYER, REEF, RUN, SAND, STEP, WORLD,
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
  target: null,
  mode: 'title',
};
const cam = view.camera;
let staged = false;
let stageCam = null;

// ---------------------------------------------------------------------------------------------
// A run

function newRun() {
  world = createWorld(createRandom(seed), seed);
  player = createPlayer(world.spawnPoint());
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
    digClock: 0,
    ventClock: 0,
    alertClock: 0,
    driftClock: 0,
    placeMsgClock: 0,
  };
  view.world = world;
  view.beacons = world.beacons;
  view.murk = run.murk;
  view.glow = run.glow;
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
  renderer.burst(hit.x + 0.5, hit.y + 0.5, hit.z + 0.5, def.color, 6, 1.6);
  if (id === GLOW) {
    run.glow = Math.min(RUN.glowMax, run.glow + RUN.glowPickup);
    run.score += RUN.scoreGlow;
    sound.pickup();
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
  renderer.burst(x + 0.5, y + 0.5, z + 0.5, BLOCKS[id].color, 4, 1.2);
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
  run.glow -= RUN.beaconCost;
  beacon.state = 'raised';
  run.lit += 1;
  run.score += RUN.scoreBeacon;
  run.murk = Math.max(0, run.murk - RUN.murkPerBeacon);
  sound.beacon();
  renderer.burst(beacon.x, beacon.y + 0.6, beacon.z, [0.55, 1, 0.82], 26, 3.2);
  hud.toast(`${run.lit} of ${RUN.beaconsToWin} beacons burning`, 'good', 2200);
  if (run.lit >= RUN.beaconsToWin) {
    endRun('win', 'beacons');
  }
}

function echoDrift() {
  if (run.driftClock > 0) return;
  sound.drift();
  run.driftClock = 0.9;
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
  hud.setScreen(kind, {
    lit: run.lit,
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
  hud.toast('Six beacons are dark. Light them all.', 'good', 3400);
}

function restart() {
  newRun();
  sound.unlock();
  run.mode = 'play';
  hud.setScreen('play');
  input.takeLook();
  input.lock();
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
  const probe = player.update(dt, world, input.wish());
  run.time += dt;
  run.deepest = Math.max(run.deepest, player.body.depth);

  // Buoyancy: every unheld build takes one more step up.
  run.driftClock = Math.max(0, run.driftClock - dt);
  run.ventClock = Math.max(0, run.ventClock - dt);
  run.alertClock = Math.max(0, run.alertClock - dt);
  run.digClock = Math.max(0, run.digClock - dt);
  run.placeMsgClock = Math.max(0, run.placeMsgClock - dt);

  const lifted = world.settle(dt);
  if (lifted > 0) {
    const rise = world.state.lastRise?.[0];
    if (rise) renderer.burst(rise.x + 0.5, rise.y + 0.9, rise.z + 0.5, [0.5, 0.9, 0.85], 3, 0.7);
    echoDrift();
  }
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
    run.oxygen -= RUN.oxygenDrain * dt;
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
    hud.toast('Keelstone (5) anchors a build &mdash; everything else drifts up.', 'good', 3600);
  }
}

const hudView = () => ({
  oxygen: run.oxygen,
  glow: run.glow,
  murk: run.murk,
  lit: run.lit,
  score: run.score,
  time: run.time,
  depth: Math.max(0, WORLD.water - cam.y),
  carrying: run.carrying,
  slot: run.slot,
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
  view.murk = run.murk;
  view.glow = run.glow;
  view.mode = run.mode === 'paused' ? 'play' : run.mode;
  view.target = run.mode === 'play' && !staged ? run.target : null;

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

function stageFloat() {
  // A six-block raft placed in open water: no face touches the seabed, so two buoyancy steps lift
  // it clear of the floor. That clean gap is the whole twist in one picture.
  const spot = findSpot((x, floor, z) => floor <= 15 && clearRegion(x - 4, floor + 3, z - 4, x + 6, floor + 12, z + 6));
  const { x, z, floor } = spot;
  const base = floor + 4;
  for (let dx = 0; dx < 3; dx += 1) {
    for (let dz = 0; dz < 2; dz += 1) {
      world.place(x + dx, base, z + dz, (dx + dz) % 2 === 0 ? SAND : CORAL);
    }
  }
  // Loose pieces at different heights, all with nothing beneath them.
  world.place(x - 2, base + 2, z - 1, CORAL);
  world.place(x + 4, base + 3, z + 2, SAND);
  world.place(x + 1, base + 5, z + 3, CORAL);
  for (let lift = 0; lift < 4; lift += 1) world.settle(RUN.floatInterval + 0.02);
  for (let i = 0; i < 5; i += 1) {
    renderer.addBubble(x + Math.random() * 3, base + 0.4 - i * 0.8, z + Math.random() * 2, 4, [0.6, 0.95, 0.9], 0.5);
  }

  const at = { x: x + 1.5, y: base + 4.6, z: z + 0.5 };
  const eye = clearEye({ x: x + 8.4, y: base + 7.6, z: z + 8.4 }, at);
  stageCam = { eye, at };
  player.moveTo(eye.x, eye.y - PLAYER.eye, eye.z, 0, 0);
  Object.assign(run, { oxygen: 61, glow: 64, murk: 23, time: 236, score: 512 });
  hud.toast('No anchor below &mdash; the whole raft drifts up', 'bad', 600000);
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
  Object.assign(run, { oxygen: 78, glow: 58, murk: 14, time: 168, score: 848, deepest: 29 });
  const held = world.held();
  hud.toast(`Keelstone reaches the seabed &middot; ${held.anchored}/${held.total} anchored`, 'good', 600000);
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
    time: 428,
    score: 2210,
    deepest: 33,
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
    score: run.score,
    time: run.time,
    depth: run.deepest,
    line: 'All six beacons burn and the water clears behind you. The atoll keeps its light.',
  });
}

function stageShot(kind) {
  if (kind !== 'title' && kind !== 'float' && kind !== 'anchor' && kind !== 'win') return;
  if (kind === 'title') {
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
