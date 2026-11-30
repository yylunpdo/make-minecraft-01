// Headless playtest for REEFRISE v4. It drives the live page through the same debug handle the game
// already exposes (window.__reefrise: run/world/player/view) plus the real Play button and the real
// E key, so every number below comes from the game's own simulation.
// Usage: node tools/playtest.mjs [o] [a] [b] [c] [d] [e] [f] [g] [h] [i] [j]
import { chromium } from '/home/hatch/workspace/makefun/node_modules/playwright-core/index.mjs';

const SHELL = '/home/hatch/.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell';
const BASE = process.env.REEF_URL ?? 'http://127.0.0.1:8080';
const wanted = process.argv.slice(2);
const should = (name) => wanted.length === 0 || wanted.includes(name);
// Generous per-wait budget: the full sweep performs dozens of teleports through SwiftShader, and a
// tight timeout here shows up as a false failure rather than a slow machine.
const T = 300000;

const browser = await chromium.launch({
  executablePath: SHELL,
  args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});

const problems = [];

async function openRun() {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  page.setDefaultTimeout(T);
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`));
  page.on('console', (message) => { if (message.type() === 'error') problems.push(`console: ${message.text()}`); });
  await page.goto(`${BASE}/?seed=1337`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__reefrise?.ready === true, null, { timeout: T });
  await page.evaluate(() => { try { document.getElementById('play').click(); } catch {} });
  await page.waitForFunction(() => window.__reefrise.run.mode === 'play', null, { timeout: T });
  return page;
}

const state = (page) => page.evaluate(() => {
  const r = window.__reefrise.run;
  const b = window.__reefrise.player.body;
  const w = window.__reefrise.world;
  return {
    mode: r.mode,
    score: Math.round(r.score),
    oxygen: +r.oxygen.toFixed(2),
    glow: +r.glow.toFixed(2),
    murk: +r.murk.toFixed(2),
    time: +r.time.toFixed(2),
    pearls: r.pearls, pearlTotal: r.pearlTotal,
    golds: r.golds, goldTotal: r.goldTotal,
    combo: r.combo, comboBest: r.comboBest, comboClock: +r.comboClock.toFixed(2),
    lit: r.lit,
    cratesLooted: r.cratesLooted, daredevilPasses: r.daredevilPasses,
    megas: r.megas, megaTotal: r.megaTotal,
    carryingGlow: r.carrying[6] ?? 0,
    swift: r.swift,
    body: { x: +b.x.toFixed(2), y: +b.y.toFixed(2), z: +b.z.toFixed(2) },
    updraft: +r.updraft.toFixed(3),
    crates: w.crateGroups().map((c) => ({ id: c.id, x: +c.x.toFixed(2), y: +c.y.toFixed(2), z: +c.z.toFixed(2), looted: c.looted })),
  };
});

const out = (name, data) => console.log(`RESULT ${name} ${JSON.stringify(data)}`);
const waitGame = (page, seconds) => page.evaluate(async (s) => {
  const r = window.__reefrise.run;
  const target = r.time + s;
  await new Promise((resolve) => {
    const tick = () => (r.time >= target ? resolve() : requestAnimationFrame(tick));
    tick();
  });
}, seconds);

// (o) The golden opening: the six-block tower climbs block by block, the first objective points at
// the opening golden pearl in its updraft, the column lifts, and the pearl pays the gold bounty.
if (should('o')) {
  const page = await openRun();
  const info = await page.evaluate(() => {
    const r = window.__reefrise;
    const run = r.run;
    const b = r.player.body;
    const op = run.opening;
    const beacon = run.guide?.beacon;
    return {
      spawn: { x: +b.x.toFixed(2), y: +b.y.toFixed(2), z: +b.z.toFixed(2) },
      startYaw: +b.yaw.toFixed(3), startPitch: +b.pitch.toFixed(3),
      pearl: op.pearl, pearlDistance: +Math.hypot(op.pearl.x - b.x, op.pearl.y - (b.y + b.height * 0.5), op.pearl.z - b.z).toFixed(2),
      pearlHorizDistance: +Math.hypot(op.pearl.x - b.x, op.pearl.z - b.z).toFixed(2),
      tower: op.tower, towerBase: op.towerBase,
      updraft: op.updraft,
      objective: run.objective, guideName: run.guide?.name,
      beaconDistance: beacon ? +Math.hypot(beacon.x - b.x, beacon.z - b.z).toFixed(2) : null,
      pearlTotal: run.pearlTotal, goldTotal: run.goldTotal,
    };
  });
  // Record every buoyancy step: how many blocks rose and where the tower's cells sit afterwards.
  await page.evaluate(() => {
    const r = window.__reefrise;
    const tx = r.run.opening.tower[0]?.x;
    const tz = r.run.opening.tower[0]?.z;
    const ysAt = () => {
      const out = [];
      for (const [i] of r.world.placed) {
        const x = r.world.xOf(i);
        const y = r.world.yOf(i);
        const z = r.world.zOf(i);
        if (Math.abs(x - tx) <= 1 && Math.abs(z - tz) <= 1) out.push(y);
      }
      return out.sort((a, b) => a - b);
    };
    window.__cascade = [];
    let last = -1;
    const tick = () => {
      if (r.run.mode !== 'play') return;
      if (r.world.state.lifts !== last) {
        last = r.world.state.lifts;
        window.__cascade.push({ time: +r.run.time.toFixed(2), lifts: last, ys: ysAt() });
      }
      requestAnimationFrame(tick);
    };
    tick();
  });
  await waitGame(page, 6.0);
  const cascade = await page.evaluate(() => window.__cascade);
  const afterCascade = await state(page);
  // The opening column lifts an idle swimmer.
  const up0 = await page.evaluate(() => {
    const r = window.__reefrise;
    const up = r.run.opening.updraft;
    r.player.moveTo(up.x, up.base + 2, up.z);
    return { y: r.player.body.y, time: r.run.time };
  });
  await waitGame(page, 1.2);
  const up1 = await page.evaluate(() => {
    const r = window.__reefrise;
    return { y: r.player.body.y, time: r.run.time, updraft: +r.run.updraft.toFixed(3) };
  });
  // Then take the opening golden pearl and measure its bounty.
  const before = await page.evaluate(() => {
    const r = window.__reefrise;
    const p = r.run.opening.pearl;
    r.player.moveTo(p.x, p.y - r.player.body.height * 0.5, p.z);
    r.run.oxygen = 50;
    r.run.glow = 20;
    return {
      score: Math.round(r.run.score), oxygen: r.run.oxygen, glow: r.run.glow, time: +r.run.time.toFixed(3),
      objective: r.run.objective, guideName: r.run.guide?.name,
    };
  });
  await page.waitForFunction(() => window.__reefrise.run.opening.pearl.taken === true, null, { timeout: T, polling: 'raf' });
  const after = await state(page);
  const afterObjective = await page.evaluate(() => ({ objective: window.__reefrise.run.objective, guideName: window.__reefrise.run.guide?.name }));
  const dt = after.time - before.time;
  out('o', {
    info,
    cascade,
    afterCascade: { time: afterCascade.time, score: afterCascade.score, objective: afterCascade.objective },
    openingUpdraft: { y0: +up0.y.toFixed(2), y1: +up1.y.toFixed(2), rise: +(up1.y - up0.y).toFixed(2), seconds: +(up1.time - up0.time).toFixed(2), updraftAmount: up1.updraft },
    openingGold: {
      before, after: { score: after.score, oxygen: after.oxygen, glow: after.glow, time: after.time, golds: after.golds },
      deltaScore: after.score - before.score,
      deltaOxygenRaw: +(after.oxygen - before.oxygen).toFixed(3),
      oxygenBonusCorrected: +((after.oxygen - before.oxygen) + 1.05 * dt).toFixed(3),
      deltaGlowRaw: +(after.glow - before.glow).toFixed(3),
      glowBonusCorrected: +((after.glow - before.glow) + 0.55 * dt).toFixed(3),
      objectiveAfter: afterObjective,
    },
  });
  await page.close();
}

// (a) Chained pearls inside the 8s window multiply the score.
if (should('a')) {
  const page = await openRun();
  const pair = await page.evaluate(() => {
    const P = window.__reefrise.world.pearls.filter((p) => !p.taken && !p.gold);
    for (let i = 0; i < P.length; i += 1) {
      for (let j = i + 1; j < P.length; j += 1) {
        const a = P[i];
        const b = P[j];
        if (Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) < 8) continue;
        const near = (q) => P.some((o) => o !== q && Math.hypot(o.x - q.x, o.y - q.y, o.z - q.z) < 3.5);
        if (near(a) || near(b)) continue;
        return [a, b].map((p) => ({ x: p.x, y: p.y, z: p.z }));
      }
    }
    return null;
  });
  if (!pair) throw new Error('no well-separated pearl pair found');
  const snaps = [];
  let prev = await state(page);
  for (let k = 0; k < 2; k += 1) {
    const p = pair[k];
    const before = await page.evaluate(({ x, y, z }) => {
      const r = window.__reefrise;
      r.player.moveTo(x, y - r.player.body.height * 0.5, z);
      return { score: Math.round(r.run.score), pearls: r.run.pearls, combo: r.run.combo, time: +r.run.time.toFixed(2) };
    }, p);
    await page.waitForFunction((n) => window.__reefrise.run.pearls >= n, before.pearls + 1, { timeout: T, polling: 'raf' });
    const after = await state(page);
    snaps.push({ before, after: { score: after.score, combo: after.combo, comboBest: after.comboBest, comboClock: after.comboClock, time: after.time }, deltaScore: after.score - before.score });
    prev = after;
  }
  out('a', { pearlCount: snaps.length, snaps, final: { combo: prev.combo, comboBest: prev.comboBest, score: prev.score } });
  await page.close();
}

// (b) A golden pearl pays +150 score, +25 oxygen, +20 glow (flat, no multiplier).
if (should('b')) {
  const page = await openRun();
  const gold = await page.evaluate(() => {
    const p = window.__reefrise.world.pearls.find((q) => q.gold && !q.taken);
    return p ? { x: p.x, y: p.y, z: p.z } : null;
  });
  if (!gold) throw new Error('no golden pearl found');
  const before = await page.evaluate(({ x, y, z }) => {
    const r = window.__reefrise;
    r.player.moveTo(x, y - r.player.body.height * 0.5, z);
    r.run.oxygen = 50; // below the 100 cap so the +25 is measurable
    r.run.glow = 20;   // below the 100 cap so the +20 is measurable
    return {
      score: Math.round(r.run.score), oxygen: r.run.oxygen, glow: r.run.glow,
      time: +r.run.time.toFixed(3), golds: r.run.golds, murk: r.run.murk,
    };
  }, gold);
  await page.waitForFunction((n) => window.__reefrise.run.golds >= n, before.golds + 1, { timeout: T, polling: 'raf' });
  const after = await state(page);
  const dt = after.time - before.time;
  const oxygenDrain = 1.05 * dt; // passive underwater drain, known tuning constant
  const glowDrain = 0.55 * dt;   // glow drains 0.55/s from a low murk value
  out('b', {
    before, after: { score: after.score, oxygen: after.oxygen, glow: after.glow, time: after.time, golds: after.golds, murk: after.murk },
    deltaScore: after.score - before.score,
    deltaOxygenRaw: +(after.oxygen - before.oxygen).toFixed(3),
    oxygenBonusCorrected: +((after.oxygen - before.oxygen) + oxygenDrain).toFixed(3),
    deltaGlowRaw: +(after.glow - before.glow).toFixed(3),
    glowBonusCorrected: +((after.glow - before.glow) + glowDrain).toFixed(3),
    elapsedGameSeconds: +dt.toFixed(3),
  });
  await page.close();
}

// (c) Updraft lifts the swimmer: compare open-water rise with in-column rise, same game duration.
if (should('c')) {
  const page = await openRun();
  const col = await page.evaluate(() => {
    const c = [...window.__reefrise.world.updrafts].sort((a, b) => a.base - b.base)[0];
    return c ? { x: c.x, z: c.z, base: c.base, top: c.top } : null;
  });
  if (!col) throw new Error('no updraft found');
  const startY = async () => page.evaluate(() => window.__reefrise.player.body.y);
  const waitGame = async (seconds) => page.evaluate(async (s) => {
    const r = window.__reefrise.run;
    const target = r.time + s;
    await new Promise((resolve) => {
      const tick = () => (r.time >= target ? resolve() : requestAnimationFrame(tick));
      tick();
    });
  }, seconds);

  const control0 = await startY();
  const controlT0 = await page.evaluate(() => window.__reefrise.run.time);
  await waitGame(1.2);
  const control1 = await startY();
  const controlT1 = await page.evaluate(() => window.__reefrise.run.time);

  const up0 = await page.evaluate(({ x, z, base }) => {
    const r = window.__reefrise;
    r.player.moveTo(x, base + 2, z);
    return { y: r.player.body.y, time: r.run.time };
  }, col);
  await waitGame(1.2);
  const up1 = await page.evaluate(() => {
    const r = window.__reefrise;
    return { y: r.player.body.y, time: r.run.time, updraft: +r.run.updraft.toFixed(3), vy: +r.player.body.vy.toFixed(3) };
  });
  out('c', {
    column: col,
    control: { y0: +control0.toFixed(2), y1: +control1.toFixed(2), rise: +(control1 - control0).toFixed(2), seconds: +(controlT1 - controlT0).toFixed(2) },
    updraft: { y0: +up0.y.toFixed(2), y1: +up1.y.toFixed(2), rise: +(up1.y - up0.y).toFixed(2), seconds: +(up1.time - up0.time).toFixed(2), updraftAmount: up1.updraft, vy: up1.vy },
  });
  await page.close();
}

// (d) A crate bursts once: first contact pays loot, a second contact pays nothing.
if (should('d')) {
  const page = await openRun();
  const crate = await page.evaluate(() => {
    const c = window.__reefrise.world.crateGroups()[0];
    return c ? { id: c.id, x: c.x, y: c.y, z: c.z } : null;
  });
  if (!crate) throw new Error('no crate found');
  const first = await page.evaluate(({ x, y, z }) => {
    const r = window.__reefrise;
    r.player.moveTo(x, y - r.player.body.height * 0.5, z);
    return { score: Math.round(r.run.score), glow: +r.run.glow.toFixed(2), carryingGlow: r.run.carrying[6] ?? 0, time: +r.run.time.toFixed(2), golds: r.run.golds };
  }, crate);
  await page.waitForFunction((target) => {
    const r = window.__reefrise.run;
    return r.score >= target || window.__reefrise.world.crateGroups().some((c) => c.looted);
  }, first.score + 80, { timeout: T, polling: 'raf' });
  const afterFirst = await state(page);
  // Move far away, then return to the crate's current (still drifting) centre.
  await page.evaluate(() => window.__reefrise.player.moveTo(48, 20, 48));
  await page.evaluate(async () => {
    const r = window.__reefrise.run;
    const target = r.time + 0.6;
    await new Promise((resolve) => { const tick = () => (r.time >= target ? resolve() : requestAnimationFrame(tick)); tick(); });
  });
  const revisit = await page.evaluate((id) => {
    const c = window.__reefrise.world.crateGroups().find((q) => q.id === id);
    const r = window.__reefrise;
    r.player.moveTo(c.x, c.y - r.player.body.height * 0.5, c.z);
    return { score: Math.round(r.run.score), glow: +r.run.glow.toFixed(2), carryingGlow: r.run.carrying[6] ?? 0, time: +r.run.time.toFixed(2), looted: c.looted, dist: +Math.hypot(c.x - r.player.body.x, c.y - (r.player.body.y + r.player.body.height * 0.5), c.z - r.player.body.z).toFixed(2) };
  }, crate.id);
  await page.evaluate(async () => {
    const r = window.__reefrise.run;
    const target = r.time + 1.2;
    await new Promise((resolve) => { const tick = () => (r.time >= target ? resolve() : requestAnimationFrame(tick)); tick(); });
  });
  const afterSecond = await state(page);
  out('d', {
    crate,
    first,
    afterFirst: { score: afterFirst.score, glow: afterFirst.glow, carryingGlow: afterFirst.carryingGlow, time: afterFirst.time, looted: afterFirst.crates.find((c) => c.id === crate.id)?.looted },
    firstLoot: { deltaScore: afterFirst.score - first.score, deltaGlow: +(afterFirst.glow - first.glow).toFixed(2), deltaCarryingGlow: afterFirst.carryingGlow - first.carryingGlow },
    revisit,
    afterSecond: { score: afterSecond.score, glow: afterSecond.glow, carryingGlow: afterSecond.carryingGlow, time: afterSecond.time, looted: afterSecond.crates.find((c) => c.id === crate.id)?.looted },
    secondLoot: { deltaScore: afterSecond.score - revisit.score, deltaGlow: +(afterSecond.glow - revisit.glow).toFixed(2), deltaCarryingGlow: afterSecond.carryingGlow - revisit.carryingGlow },
  });
  await page.close();
}

// (f) The leviathan: first pass on schedule, warning then passing, six wake pearls, a completed
// sweep inside 30s of game time, and one contact that costs 15 oxygen and never a death.
if (should('f')) {
  const page = await openRun();
  const schedule = await page.evaluate(() => {
    const r = window.__reefrise.run;
    return { nextAt: +r.leviathan.nextAt.toFixed(2), time: +r.time.toFixed(2), state: r.leviathan.state };
  });
  const beforeTrigger = await page.evaluate(() => {
    const r = window.__reefrise.run;
    const pearls = window.__reefrise.world.pearls.length;
    r.leviathan.nextAt = r.time + 0.5;
    return { pearls, time: +r.time.toFixed(2) };
  });
  await page.waitForFunction(() => window.__reefrise.run.leviathan.state === 'warning', null, { timeout: T, polling: 'raf' });
  const warn = await page.evaluate(() => ({ time: +window.__reefrise.run.time.toFixed(2), pearls: window.__reefrise.world.pearls.length }));
  // Plant one loose block on the planned line, 55% of the way across, and freeze ordinary
  // buoyancy so the creature's shove is the only thing that can move it.
  const planted = await page.evaluate(() => {
    const r = window.__reefrise;
    const w = r.world;
    const lv = r.run.leviathan;
    if (lv.sx === undefined || lv.ex === undefined) return null;
    const x = Math.round(lv.sx + (lv.ex - lv.sx) * 0.55);
    const z = Math.round(lv.sz + (lv.ez - lv.sz) * 0.55);
    let y = Math.round(Math.max(10, Math.min(36, lv.y)));
    const clear = (yy) => !w.solid(x, yy, z) && !w.solid(x, yy + 1, z) && !w.solid(x, yy + 2, z);
    for (let tries = 0; tries < 10 && y > 8 && !clear(y); tries += 1) y -= 1;
    if (!clear(y)) return null;
    w.state.floatClock = -1e9;
    if (!w.place(x, y, z, 2)) return null;
    return { x, y, z, anchored: Boolean(w.placedAt(x, y, z)?.anchored) };
  });
  if (!planted) throw new Error('could not plant a loose block on the leviathan path');
  await page.waitForFunction(() => window.__reefrise.run.leviathan.state === 'passing', null, { timeout: T, polling: 'raf' });
  const passStart = await page.evaluate(() => {
    const r = window.__reefrise.run;
    return { time: +r.time.toFixed(2), pearls: window.__reefrise.world.pearls.length, x: +r.leviathan.x.toFixed(2), y: +r.leviathan.y.toFixed(2), z: +r.leviathan.z.toFixed(2) };
  });
  // Contact: put the swimmer exactly on the body once the sweep is inside the atoll, and watch
  // one hit land. (At t=0 the body is still outside the world's bounds, where collision zeroes the
  // knockback velocity, so wait for the pass to be underway first.)
  await page.waitForFunction(() => window.__reefrise.run.leviathan.t > 0.2, null, { timeout: T, polling: 'raf' });
  const hitBefore = await page.evaluate(() => {
    const r = window.__reefrise;
    const lv = r.run.leviathan;
    r.run.oxygen = 90;
    r.player.moveTo(lv.x, lv.y - r.player.body.height * 0.5, lv.z);
    return { oxygen: r.run.oxygen, time: +r.run.time.toFixed(3), mode: r.run.mode };
  });
  await page.waitForFunction(() => window.__reefrise.run.leviathanImmune > 0, null, { timeout: T, polling: 'raf' });
  const hitAfter = await page.evaluate(() => {
    const r = window.__reefrise;
    const b = r.player.body;
    return {
      oxygen: +r.run.oxygen.toFixed(2), time: +r.run.time.toFixed(3), mode: r.run.mode,
      immune: +r.run.leviathanImmune.toFixed(2),
      knockback: +Math.hypot(b.vx, b.vy, b.vz).toFixed(2),
    };
  });
  await page.evaluate(() => { window.__reefrise.run.oxygen = 100; });
  // The sweep reaches 55% of its line partway through the pass: wait for the planted block to be
  // shoved out of its cell (bounded by the pass ending), then read exactly how far it rose.
  await page.waitForFunction((cell) => {
    const w = window.__reefrise.world;
    const lv = window.__reefrise.run.leviathan;
    return !w.placedAt(cell.x, cell.y, cell.z) || lv.state === 'gone';
  }, planted, { timeout: T, polling: 'raf' });
  const shoved = await page.evaluate((cell) => {
    const w = window.__reefrise.world;
    let riseCells = 0;
    for (let k = 1; k <= 8; k += 1) if (w.placedAt(cell.x, cell.y + k, cell.z)) riseCells = k;
    return { oldEmpty: !w.placedAt(cell.x, cell.y, cell.z), riseCells };
  }, planted);
  await page.waitForFunction(() => window.__reefrise.run.leviathan.state === 'gone', null, { timeout: T, polling: 'raf' });
  const end = await page.evaluate(() => {
    const r = window.__reefrise.run;
    return {
      state: r.leviathan.state, time: +r.time.toFixed(2), pearls: window.__reefrise.world.pearls.length,
      scattered: r.leviathan.pearlsScattered, passes: r.leviathan.passes, nextAt: +r.leviathan.nextAt.toFixed(2),
    };
  });
  const dtHit = hitAfter.time - hitBefore.time;
  const expectedNextAt = +(end.time + 90).toFixed(2);
  if (Math.abs(schedule.nextAt - 15) > 1.5) throw new Error(`first pass is at ${schedule.nextAt}s, expected ~15`);
  if (end.pearls - beforeTrigger.pearls !== 6) throw new Error(`scattered ${end.pearls - beforeTrigger.pearls} wake pearls, expected 6`);
  if (end.time - passStart.time > 30) throw new Error(`leviathan pass took ${(end.time - passStart.time).toFixed(2)}s, expected under 30s`);
  if (hitBefore.oxygen - hitAfter.oxygen < 14.5 || hitBefore.oxygen - hitAfter.oxygen > 16.5) throw new Error(`leviathan hit cost ${(hitBefore.oxygen - hitAfter.oxygen).toFixed(2)} oxygen, expected ~15`);
  if (hitAfter.mode !== 'play') throw new Error(`leviathan contact ended the run (mode=${hitAfter.mode})`);
  if (hitAfter.immune <= 0) throw new Error(`no immunity after the leviathan hit (immunity=${hitAfter.immune})`);
  if (!shoved.oldEmpty || shoved.riseCells < 1) {
    throw new Error(`leviathan did not shove the planted block: oldEmpty=${shoved.oldEmpty}, rose=${shoved.riseCells} cells`);
  }
  if (Math.abs(end.nextAt - expectedNextAt) > 2) {
    throw new Error(`next pass at ${end.nextAt}s, expected ~90s after this pass end (${expectedNextAt})`);
  }
  // Second sweep: move the test clock to the scheduled warning instead of waiting 90 wall-clock
  // seconds, then prove the plan is a genuinely new line and the pass counter advanced.
  const firstPath = await page.evaluate(() => {
    const lv = window.__reefrise.run.leviathan;
    return { sx: +lv.sx.toFixed(2), sz: +lv.sz.toFixed(2), ex: +lv.ex.toFixed(2), ez: +lv.ez.toFixed(2) };
  });
  await page.evaluate(() => {
    const r = window.__reefrise.run;
    r.oxygen = 100;
    r.time = r.leviathan.nextAt + 0.05;
  });
  await page.waitForFunction(() => window.__reefrise.run.leviathan.state === 'warning', null, { timeout: T, polling: 'raf' });
  const secondPlan = await page.evaluate(() => {
    const lv = window.__reefrise.run.leviathan;
    return {
      sx: +lv.sx.toFixed(2), sz: +lv.sz.toFixed(2), ex: +lv.ex.toFixed(2), ez: +lv.ez.toFixed(2),
      dirX: +lv.dirX.toFixed(3), dirZ: +lv.dirZ.toFixed(3), passes: lv.passes,
    };
  });
  await page.evaluate(() => { window.__reefrise.run.oxygen = 100; });
  await page.waitForFunction(() => window.__reefrise.run.leviathan.state === 'passing', null, { timeout: T, polling: 'raf' });
  const secondPass = await page.evaluate(() => ({ time: +window.__reefrise.run.time.toFixed(2) }));
  const pathShift = Math.max(
    Math.abs(secondPlan.sx - firstPath.sx), Math.abs(secondPlan.sz - firstPath.sz),
    Math.abs(secondPlan.ex - firstPath.ex), Math.abs(secondPlan.ez - firstPath.ez),
  );
  if (secondPlan.passes !== end.passes) throw new Error(`second planned pass counter ${secondPlan.passes}, expected ${end.passes}`);
  if (pathShift < 5) throw new Error(`second pass reused the first line (max endpoint shift ${pathShift.toFixed(2)}, expected >= 5)`);
  if (secondPass.time <= end.time) throw new Error(`second pass began at ${secondPass.time}s, not after the first pass ended at ${end.time}s`);

  // v5 DAREDEVIL: survive the second pass at a safe offset from the sweep line (8-15 blocks out,
  // outside the 5.2 hit radius) and prove a clean close pass pays +200 and is recorded.
  const daredevilSpot = await page.evaluate(() => {
    const w = window.__reefrise.world;
    const lv = window.__reefrise.run.leviathan;
    const dx = lv.ex - lv.sx;
    const dz = lv.ez - lv.sz;
    const len = Math.hypot(dx, dz) || 1;
    const ux = dx / len;
    const uz = dz / len;
    const px = -uz;
    const pz = ux;
    for (const t of [0.5, 0.4, 0.6, 0.3, 0.7]) {
      for (const off of [10, 12, 8, 14, 15, -10, -12]) {
        const x = Math.round(lv.sx + dx * t + px * off);
        const z = Math.round(lv.sz + dz * t + pz * off);
        const y = Math.round(lv.y);
        if (x < 3 || z < 3 || x > 92 || z > 92) continue;
        if (w.solid(x, y, z) || w.solid(x, y + 1, z)) continue;
        return { x: x + 0.5, y, z: z + 0.5, offset: off, along: t };
      }
    }
    return null;
  });
  if (!daredevilSpot) throw new Error('no safe daredevil spot found beside the pass line');
  const daredevilBefore = await page.evaluate((spot) => {
    const r = window.__reefrise;
    r.run.oxygen = 100;
    r.player.moveTo(spot.x, spot.y, spot.z);
    return { score: Math.round(r.run.score), passes: r.run.daredevilPasses, time: +r.run.time.toFixed(2) };
  }, daredevilSpot);
  // Park the swimmer at the safe offset for the whole pass, re-anchoring each frame so no drift or
  // knockback moves it into the body. No hit is possible from here.
  await page.evaluate((spot) => {
    const r = window.__reefrise;
    const tick = () => {
      if (r.run.mode !== 'play') return;
      if (r.run.leviathan.state === 'passing') {
        r.player.moveTo(spot.x, spot.y, spot.z);
        r.run.oxygen = 100;
      }
      if (r.run.leviathan.state === 'passing' || r.run.leviathan.state === 'warning') requestAnimationFrame(tick);
    };
    tick();
  }, daredevilSpot);
  await page.waitForFunction(() => window.__reefrise.run.leviathan.state === 'gone', null, { timeout: T, polling: 'raf' });
  const daredevilAfter = await page.evaluate(() => {
    const r = window.__reefrise.run;
    const b = window.__reefrise.player.body;
    return {
      score: Math.round(r.score), passes: r.daredevilPasses,
      hit: r.leviathan.passHit, close: r.leviathan.passClose,
      time: +r.time.toFixed(2),
      body: { x: +b.x.toFixed(2), y: +b.y.toFixed(2), z: +b.z.toFixed(2) },
    };
  });
  const daredevilDelta = daredevilAfter.score - daredevilBefore.score;
  if (daredevilAfter.hit) throw new Error('the parked daredevil pass registered a hit');
  if (!daredevilAfter.close) throw new Error('daredevil pass was not within range of the pass line');
  if (daredevilAfter.passes < daredevilBefore.passes + 1) {
    throw new Error(`daredevil bonus not awarded on a clean close pass (passes ${daredevilBefore.passes} -> ${daredevilAfter.passes})`);
  }
  if (daredevilDelta < 200) throw new Error(`daredevil score delta ${daredevilDelta}, expected >= 200`);

  out('f', {
    schedule,
    beforeTrigger,
    warning: warn,
    planted,
    shoved,
    passStart,
    hit: {
      beforeOxygen: hitBefore.oxygen, afterOxygen: hitAfter.oxygen, mode: hitAfter.mode,
      immune: hitAfter.immune, knockback: hitAfter.knockback,
      oxygenLostRaw: +(hitBefore.oxygen - hitAfter.oxygen).toFixed(3),
      oxygenLostCorrected: +(hitBefore.oxygen - hitAfter.oxygen - 1.05 * dtHit).toFixed(3),
    },
    end: { ...end, passSeconds: +(end.time - passStart.time).toFixed(2), pearlsScattered: end.pearls - beforeTrigger.pearls },
    secondPass: { firstPath, secondPlan, beginsAt: secondPass.time, pathShift: +pathShift.toFixed(2) },
    daredevil: {
      spot: daredevilSpot, before: daredevilBefore, after: daredevilAfter,
      deltaScore: daredevilDelta, bonus: 200,
    },
  });
  await page.close();
}

// (g) Frenzy: a x5 chain opens it; the swim is faster and the next plain pearl scores exactly 2x.
if (should('g')) {
  const page = await openRun();
  const probe = await page.evaluate(() => {
    const r = window.__reefrise;
    const w = r.world;
    const x = 48.5;
    const z = 48.5;
    let y = 20;
    while (y > 6 && (w.solid(48, y, 48) || w.solid(48, y + 1, 48))) y -= 1;
    const clearAt = (yaw) => {
      const fx = -Math.sin(yaw);
      const fz = -Math.cos(yaw);
      for (let d = 0; d < 9; d += 0.5) {
        if (w.solid(Math.floor(x + fx * d), Math.floor(y), Math.floor(z + fz * d))) return false;
      }
      return true;
    };
    let yaw = 0;
    for (let i = 0; i < 8; i += 1) {
      if (clearAt(i * Math.PI / 4)) { yaw = i * Math.PI / 4; break; }
    }
    return { x, y, z, yaw };
  });
  const measureSpeed = async () => {
    await page.evaluate(({ x, y, z, yaw }) => {
      const r = window.__reefrise;
      r.player.moveTo(x, y, z, yaw, 0);
      r.run.oxygen = 100;
    }, probe);
    const t0 = await page.evaluate(() => ({ time: window.__reefrise.run.time, x: window.__reefrise.player.body.x, z: window.__reefrise.player.body.z }));
    await page.keyboard.down('w');
    await waitGame(page, 1.0);
    const speed = await page.evaluate(() => window.__reefrise.player.body.speed);
    await page.keyboard.up('w');
    const t1 = await page.evaluate(() => ({ time: window.__reefrise.run.time, x: window.__reefrise.player.body.x, z: window.__reefrise.player.body.z }));
    return {
      speed: +speed.toFixed(2),
      displacement: +Math.hypot(t1.x - t0.x, t1.z - t0.z).toFixed(2),
      seconds: +(t1.time - t0.time).toFixed(2),
    };
  };
  const baseline = await measureSpeed();

  // Chain five plain pearls fast (each teleport lands within the 8s combo window).
  const plain = await page.evaluate(() => window.__reefrise.world.pearls
    .filter((p) => !p.gold && !p.mega)
    .map((p) => ({ x: p.x, y: p.y, z: p.z })));
  let comboBefore = 0;
  let taken = 0;
  for (const p of plain) {
    if (taken >= 5) break;
    const n = await page.evaluate(({ x, y, z }) => {
      const r = window.__reefrise;
      r.run.oxygen = 100;
      r.player.moveTo(x, y - r.player.body.height * 0.5, z);
      return r.run.pearls;
    }, p);
    await page.waitForFunction((target) => window.__reefrise.run.pearls > target, n, { timeout: T, polling: 'raf' });
    comboBefore = await page.evaluate(() => window.__reefrise.run.combo);
    taken += 1;
  }
  const frenzyState = await page.evaluate(() => {
    const r = window.__reefrise.run;
    return { combo: r.combo, comboBest: r.comboBest, frenzyActive: r.frenzyActive, frenzy: +r.frenzy.toFixed(2), view: window.__reefrise.view.frenzyActive };
  });
  // The surge is refreshed while the chain lives, and only fades once the chain dies.
  await page.evaluate(() => {
    const r = window.__reefrise.run;
    r.frenzy = 2.0;
    r.comboClock = 6;
  });
  await waitGame(page, 1.0);
  const extended = await page.evaluate(() => {
    const r = window.__reefrise.run;
    return { comboClock: +r.comboClock.toFixed(2), frenzy: +r.frenzy.toFixed(2), active: r.frenzyActive };
  });
  await page.evaluate(() => {
    const r = window.__reefrise.run;
    r.combo = 0;
    r.comboClock = 0;
    r.frenzy = 0.6;
  });
  await waitGame(page, 1.6);
  const faded = await page.evaluate(() => {
    const r = window.__reefrise.run;
    return { comboClock: +r.comboClock.toFixed(2), frenzy: +r.frenzy.toFixed(2), active: r.frenzyActive };
  });
  if (!extended.active || extended.frenzy < 9.0) {
    throw new Error(`frenzy did not refresh while comboClock lived: frenzy=${extended.frenzy}, comboClock=${extended.comboClock}, active=${extended.active}`);
  }
  if (faded.active || faded.frenzy > 0.05) {
    throw new Error(`frenzy did not fade after the chain died: frenzy=${faded.frenzy}, active=${faded.active}`);
  }
  await page.evaluate(() => {
    const r = window.__reefrise.run;
    r.comboClock = 8;
    r.frenzy = 10;
    r.frenzyActive = true;
  });
  const frenzied = await measureSpeed();

  // The next plain pearl scores 60 x combo x 2.
  const next = await page.evaluate(() => {
    const r = window.__reefrise;
    const p = r.world.pearls.find((q) => !q.taken && !q.gold && !q.mega);
    if (!p) return null;
    r.run.oxygen = 100;
    r.run.comboClock = 8;
    r.player.moveTo(p.x, p.y - r.player.body.height * 0.5, p.z);
    return { score: Math.round(r.run.score), pearls: r.run.pearls, combo: r.run.combo, frenzy: r.run.frenzyActive };
  });
  let pearlDelta = null;
  if (next) {
    await page.waitForFunction((n) => window.__reefrise.run.pearls > n, next.pearls, { timeout: T, polling: 'raf' });
    const afterPearl = await page.evaluate(() => ({ score: Math.round(window.__reefrise.run.score), combo: window.__reefrise.run.combo, frenzy: window.__reefrise.run.frenzyActive }));
    pearlDelta = {
      before: next, after: afterPearl, deltaScore: afterPearl.score - next.score,
      expected: 60 * Math.min(12, next.combo + 1) * 3,
    };
  }
  if (!frenzyState.frenzyActive || !frenzyState.view) {
    throw new Error(`frenzy did not activate at x4: combo=${frenzyState.combo}, active=${frenzyState.frenzyActive}, view=${frenzyState.view}`);
  }
  if (frenzied.speed / baseline.speed < 1.15) {
    throw new Error(`frenzy speed ratio ${(frenzied.speed / baseline.speed).toFixed(2)} (${baseline.speed} -> ${frenzied.speed}), expected >= 1.15`);
  }
  if (!pearlDelta || pearlDelta.deltaScore !== pearlDelta.expected) throw new Error(`frenzy pearl scored ${pearlDelta?.deltaScore}, expected ${pearlDelta?.expected}`);
  out('g', {
    speed: { baseline, frenzied, ratio: +(frenzied.speed / baseline.speed).toFixed(2) },
    frenzy: frenzyState,
    refreshedWhileChained: extended,
    fadedAfterChain: faded,
    pearlsChained: taken,
    lastPearl: pearlDelta,
  });
  await page.close();
}

// (h) The trench: a mega pearl pays +300/+40, and the trench drains oxygen about twice as fast.
if (should('h')) {
  const page = await openRun();
  const trench = await page.evaluate(() => {
    const t = window.__reefrise.world.trench;
    return { x: +t.x.toFixed(2), z: +t.z.toFixed(2), radius: t.radius };
  });
  const mega = await page.evaluate(() => {
    const p = window.__reefrise.world.megaPearls.find((q) => !q.taken);
    return p ? { x: p.x, y: p.y, z: p.z } : null;
  });
  if (!mega) throw new Error('no mega pearl found');
  const before = await page.evaluate(({ x, y, z }) => {
    const r = window.__reefrise;
    r.run.oxygen = 50;
    r.run.glow = 20;
    r.player.moveTo(x, y - r.player.body.height * 0.5, z);
    return { score: Math.round(r.run.score), oxygen: r.run.oxygen, glow: +r.run.glow.toFixed(2), megas: r.run.megas, time: +r.run.time.toFixed(3) };
  }, mega);
  await page.waitForFunction((n) => window.__reefrise.run.megas > n, before.megas, { timeout: T, polling: 'raf' });
  const after = await page.evaluate(() => {
    const r = window.__reefrise.run;
    return { score: Math.round(r.score), oxygen: +r.oxygen.toFixed(2), glow: +r.glow.toFixed(2), megas: r.megas, time: +r.time.toFixed(3), inTrench: r.inTrench };
  });
  const dtMega = after.time - before.time;

  // Drain rate: 3 game-seconds inside the trench vs 3 outside, at quiet points.
  const findQuiet = (inside) => page.evaluate((wantInside) => {
    const r = window.__reefrise;
    const w = r.world;
    const t = w.trench;
    const pearls = w.pearls.concat(w.megaPearls);
    const candidates = [];
    for (let dz = -9; dz <= 9; dz += 3) {
      for (let dx = -9; dx <= 9; dx += 3) {
        const x = Math.round((wantInside ? t.x : 48) + dx);
        const z = Math.round((wantInside ? t.z : 48) + dz);
        for (let y = 8; y <= 24; y += 4) {
          if (w.solid(x, y, z) || w.solid(x, y + 1, z)) continue;
          const inT = Math.hypot(x - t.x, z - t.z) < t.radius;
          if (inT !== wantInside) continue;
          if (Math.hypot(x - t.x, z - t.z) > t.radius - 2 && wantInside) continue;
          if (w.vents.some((v) => Math.hypot(v.x - x, v.z - z) < 6 && Math.abs(v.y - y) < 8)) continue;
          if (w.updrafts.some((u) => Math.hypot(u.x - x, u.z - z) < u.radius + 2 && y > u.base - 2 && y < u.top + 2)) continue;
          if (pearls.some((p) => !p.taken && Math.hypot(p.x - x, p.y - y, p.z - z) < 5)) continue;
          candidates.push({ x: x + 0.5, y, z: z + 0.5 });
        }
      }
    }
    return candidates[0] ?? null;
  }, inside);
  const drainAt = async (point) => {
    const start = await page.evaluate(({ x, y, z }) => {
      const r = window.__reefrise;
      r.run.oxygen = 90;
      r.run.glow = 60;
      r.player.moveTo(x, y, z);
      return { oxygen: window.__reefrise.run.oxygen, time: +window.__reefrise.run.time.toFixed(3) };
    }, point);
    await waitGame(page, 3.0);
    const end = await page.evaluate(() => ({
      oxygen: +window.__reefrise.run.oxygen.toFixed(2), time: +window.__reefrise.run.time.toFixed(3),
      inTrench: window.__reefrise.run.inTrench, mode: window.__reefrise.run.mode,
    }));
    const dt = end.time - start.time;
    return { point, dt: +dt.toFixed(2), inTrench: end.inTrench, mode: end.mode, rate: +((start.oxygen - end.oxygen) / dt).toFixed(3) };
  };
  const insidePoint = await findQuiet(true);
  const outsidePoint = await findQuiet(false);
  if (!insidePoint || !outsidePoint) throw new Error('no quiet drain probe point found');
  const outside = await drainAt(outsidePoint);
  const inside = await drainAt(insidePoint);
  if (after.score - before.score !== 400) throw new Error(`mega pearl paid ${after.score - before.score}, not 400`);
  if (Math.abs((after.oxygen - before.oxygen) + 2.1 * dtMega - 40) > 2) throw new Error('mega pearl did not pay ~+40 oxygen');
  if (!after.inTrench) throw new Error('mega pearl was not collected inside the trench');
  if (inside.rate / outside.rate < 1.7 || inside.rate / outside.rate > 2.3) throw new Error(`trench drain ratio ${(inside.rate / outside.rate).toFixed(2)}, not ~2`);
  out('h', {
    trench,
    mega: {
      before, after, deltaScore: after.score - before.score,
      deltaOxygenRaw: +(after.oxygen - before.oxygen).toFixed(3),
      oxygenBonusCorrected: +((after.oxygen - before.oxygen) + 2.1 * dtMega).toFixed(3),
      deltaGlowRaw: +(after.glow - before.glow).toFixed(3),
      glowBonusCorrected: +((after.glow - before.glow) + 0.55 * dtMega).toFixed(3),
      inTrench: after.inTrench,
    },
    drain: { outside, inside, ratio: +(inside.rate / outside.rate).toFixed(2) },
  });
  await page.close();
}

// (i) Tide Rush: one surge lifts every loose block it can reach — assert at least two blocks rise
// exactly one cell together, not just a single planted block.
if (should('i')) {
  const page = await openRun();
  const placed = await page.evaluate(() => {
    const r = window.__reefrise;
    const w = r.world;
    const b = r.player.body;
    const spots = [];
    const offsets = [[3, 3], [5, 1], [1, 5], [-3, 4], [4, -3], [-4, -3]];
    // Hold ordinary buoyancy back so the surge is the only thing that moves these blocks.
    w.state.floatClock = -1e9;
    for (const [dx, dz] of offsets) {
      if (spots.length >= 2) break;
      const x = Math.floor(b.x) + dx;
      const z = Math.floor(b.z) + dz;
      for (let y = Math.min(38, Math.floor(b.y) - 2); y >= 7; y -= 1) {
        if (w.solid(x, y, z) || w.solid(x, y + 1, z) || w.solid(x, y + 2, z)) continue;
        if (spots.some((s) => s.x === x && s.z === z)) break;
        if (w.place(x, y, z, 2)) {
          const block = w.placedAt(x, y, z);
          spots.push({ x, y, z, anchored: Boolean(block?.anchored), floating: Boolean(block?.floating) });
        }
        break;
      }
    }
    if (spots.length < 2) return null;
    return { spots, tideRushes: r.run.tideRushes };
  });
  if (!placed) throw new Error('could not place two loose blocks for the tide rush');
  await page.evaluate(() => { window.__reefrise.run.tideClock = 1; });
  await page.waitForFunction((n) => window.__reefrise.run.tideRushes > n, placed.tideRushes, { timeout: T, polling: 'raf' });
  const after = await page.evaluate(({ spots }) => {
    const r = window.__reefrise;
    const w = r.world;
    return {
      tideRushes: r.run.tideRushes,
      clock: +r.run.tideClock.toFixed(2),
      time: +r.run.time.toFixed(2),
      blocks: spots.map((s) => ({
        cell: s,
        oldCell: Boolean(w.placedAt(s.x, s.y, s.z)),
        risen: Boolean(w.placedAt(s.x, s.y + 1, s.z)),
        above: Boolean(w.placedAt(s.x, s.y + 2, s.z)),
      })),
    };
  }, placed);
  const rose = after.blocks.filter((b) => !b.oldCell && b.risen && !b.above).length;
  if (rose < 2) throw new Error(`tide rush lifted ${rose} of ${after.blocks.length} loose blocks exactly one cell, expected at least 2`);
  if (after.tideRushes !== placed.tideRushes + 1) {
    throw new Error(`tide rush count ${after.tideRushes}, expected ${placed.tideRushes + 1}`);
  }
  out('i', {
    placed: placed.spots,
    after: { tideRushes: after.tideRushes, clock: after.clock, time: after.time },
    liftedTogether: rose,
    blocks: after.blocks,
  });
  await page.close();
}

// (j) Tidecaller finale: the sixth beacon lit while the leviathan is passing pays +500 immediately.
if (should('j')) {
  const page = await openRun();
  await page.evaluate(() => {
    const r = window.__reefrise;
    // Five beacons already burn; the sixth is the one under test.
    r.world.beacons.slice(0, 5).forEach((b) => { b.state = 'raised'; b.y = b.baseY + 1.6; });
    r.run.lit = 5;
    r.run.pearls = 0;
    r.run.deepest = 0;
    r.run.murk = 5;
    r.run.leviathan.nextAt = r.run.time + 0.5;
  });
  await page.waitForFunction(() => window.__reefrise.run.leviathan.state === 'passing', null, { timeout: T, polling: 'raf' });
  const before = await page.evaluate(() => {
    const r = window.__reefrise;
    const b = r.world.beacons.find((q) => q.state !== 'raised');
    r.run.oxygen = 100;
    r.run.glow = 100;
    r.player.moveTo(b.x, b.y - 1, b.z);
    return {
      score: Math.round(r.run.score), pearls: r.run.pearls, lit: r.run.lit,
      leviathan: r.run.leviathan.state, beacon: { x: b.x, y: b.y, z: b.z },
    };
  });
  await page.keyboard.press('e');
  await page.waitForFunction(() => window.__reefrise.run.mode === 'win', null, { timeout: T, polling: 'raf' });
  const after = await page.evaluate(() => {
    const r = window.__reefrise.run;
    return {
      score: Math.round(r.score), mode: r.mode, lit: r.lit, tidecaller: r.tidecaller,
      pearls: r.pearls, deepest: +r.deepest.toFixed(2), time: +r.time.toFixed(2), swift: r.swift,
      oxygen: +r.oxygen.toFixed(2),
      endRank: document.getElementById('end-rank')?.textContent ?? null,
    };
  });
  // v5: a win at full-ish air also pays PRISTINE (+400), so it is part of the expected delta.
  const expected = 150 + 500 + after.pearls * 25 + (after.swift ? 300 : 0) + Math.round(after.deepest * 2)
    + (after.oxygen >= 90 ? 400 : 0);
  const delta = after.score - before.score;
  if (after.mode !== 'win' || after.tidecaller !== true) throw new Error('tidecaller finale did not fire');
  if (delta !== expected) throw new Error(`tidecaller delta ${delta} != expected ${expected}`);
  out('j', {
    before, after: { ...after },
    deltaScore: delta, expected, bonus: 500,
  });
  await page.close();
}

// (e) v5 full run: every pearl, all FIVE mega pearls and all four crates, then all six beacons;
// check Swift Tide, the Hoard + Pristine bonuses, Tidecaller rank and a score above v4's 8705.
if (should('e')) {
  const page = await openRun();
  // Isolate the deterministic win path from the creature's timing; f and j test the leviathan.
  await page.evaluate(() => { window.__reefrise.run.leviathan.nextAt = 1e9; });
  const pearlTotal = await page.evaluate(() => window.__reefrise.world.pearls.length);
  const beacons = await page.evaluate(() => window.__reefrise.world.beacons.map((b) => ({ id: b.id, x: b.x, y: b.y, z: b.z })));
  for (let i = 0; i < pearlTotal; i += 1) {
    const p = await page.evaluate(() => {
      const q = window.__reefrise.world.pearls.find((pp) => !pp.taken);
      return q ? { x: q.x, y: q.y, z: q.z } : null;
    });
    if (!p) break;
    const n = await page.evaluate(({ x, y, z }) => {
      const r = window.__reefrise;
      r.run.oxygen = 100;
      r.player.moveTo(x, y - r.player.body.height * 0.5, z);
      return r.run.pearls;
    }, p);
    await page.waitForFunction((target) => window.__reefrise.run.pearls > target, n, { timeout: T, polling: 'raf' });
  }
  const afterPearls = await state(page);
  // v4: the three mega pearls in the trench.
  const megaTotal = await page.evaluate(() => window.__reefrise.world.megaPearls.length);
  for (let i = 0; i < megaTotal; i += 1) {
    const m = await page.evaluate(() => {
      const q = window.__reefrise.world.megaPearls.find((pp) => !pp.taken);
      return q ? { x: q.x, y: q.y, z: q.z } : null;
    });
    if (!m) break;
    const n = await page.evaluate(({ x, y, z }) => {
      const r = window.__reefrise;
      r.run.oxygen = 100;
      r.player.moveTo(x, y - r.player.body.height * 0.5, z);
      return r.run.megas;
    }, m);
    await page.waitForFunction((target) => window.__reefrise.run.megas > target, n, { timeout: T, polling: 'raf' });
  }
  const afterMegas = await state(page);
  if (afterMegas.megas !== afterMegas.megaTotal || afterMegas.megas !== 5) {
    throw new Error(`v5 mega run collected ${afterMegas.megas} / ${afterMegas.megaTotal}, expected 5 / 5`);
  }
  // v5: burst all four crates so the HOARD bonus is really earned by the full run.
  const crateTotal = await page.evaluate(() => window.__reefrise.world.crateGroups().length);
  for (let i = 0; i < crateTotal; i += 1) {
    const c = await page.evaluate(() => {
      const q = window.__reefrise.world.crateGroups().find((g) => !g.looted);
      return q ? { id: q.id, x: q.x, y: q.y, z: q.z } : null;
    });
    if (!c) break;
    await page.evaluate(({ x, y, z }) => {
      const r = window.__reefrise;
      r.run.oxygen = 100;
      r.player.moveTo(x, y - r.player.body.height * 0.5, z);
    }, c);
    await page.waitForFunction((id) => {
      const g = window.__reefrise.world.crateGroups().find((q) => q.id === id);
      return !g || g.looted;
    }, c.id, { timeout: T, polling: 'raf' });
  }
  const afterCrates = await state(page);
  if (afterCrates.cratesLooted !== 4) {
    throw new Error(`looted ${afterCrates.cratesLooted} of ${crateTotal} crates, expected all 4`);
  }
  const litSteps = [];
  for (const b of beacons) {
    const before = await page.evaluate(({ x, y, z }) => {
      const r = window.__reefrise;
      r.run.oxygen = 100;
      r.run.glow = 100;
      r.player.moveTo(x, y - 1, z);
      return { lit: r.run.lit, glow: +r.run.glow.toFixed(1), eyeDiff: +Math.abs(y - r.player.eyeY()).toFixed(2) };
    }, b);
    await page.keyboard.press('e');
    await page.waitForFunction((target) => window.__reefrise.run.lit > target || window.__reefrise.run.mode === 'win', before.lit, { timeout: T, polling: 'raf' });
    const after = await state(page);
    litSteps.push({ beacon: b.id, litBefore: before.lit, litAfter: after.lit, glowBeforePress: before.glow, eyeDiff: before.eyeDiff, score: after.score, mode: after.mode });
  }
  const end = await page.evaluate(() => {
    const text = (id) => document.getElementById(id)?.textContent ?? null;
    return {
      mode: window.__reefrise.run.mode,
      endVisible: !document.getElementById('screen-end').classList.contains('hidden'),
      endTitle: text('end-title'), endKicker: text('end-kicker'), endLine: text('end-line'),
      endRank: text('end-rank'), endScore: text('end-score'), endTime: text('end-time'),
      endPearls: text('end-pearls'), endBeacons: text('end-beacons'), endCombo: text('end-combo'),
      hudOff: document.getElementById('hud').classList.contains('off'),
    };
  });
  const finalRun = await state(page);
  if (end.mode !== 'win') throw new Error('v5 win path did not finish');
  if (!/Tidecaller/.test(end.endRank ?? '')) throw new Error(`rank is not Tidecaller: ${end.endRank}`);
  if (Number(end.endScore) <= 8705) throw new Error(`v5 score ${end.endScore} is not above the v4 score 8705`);
  if (!/Hoard/.test(end.endLine ?? '')) throw new Error(`end line does not mention the Hoard bonus: ${end.endLine}`);
  if (!/Pristine/.test(end.endLine ?? '')) throw new Error(`end line does not mention the Pristine bonus: ${end.endLine}`);
  out('e', {
    afterPearls: { pearls: afterPearls.pearls, pearlTotal: afterPearls.pearlTotal, golds: afterPearls.golds, goldTotal: afterPearls.goldTotal, comboBest: afterPearls.comboBest, score: afterPearls.score, typesAt: afterPearls.time },
    afterMegas: { megas: afterMegas.megas, megaTotal: afterMegas.megaTotal, score: afterMegas.score, oxygen: afterMegas.oxygen },
    afterCrates: { cratesLooted: afterCrates.cratesLooted, crateTotal, score: afterCrates.score },
    litSteps,
    finalRun,
    end,
    bonuses: {
      pearlBonus: finalRun.pearls * 25,
      depth: Math.round(finalRun.deepest * 2),
      megas: afterMegas.megas * 400,
      crateLoot: afterCrates.cratesLooted * 80,
      hoard: afterCrates.cratesLooted >= 4 ? 400 : 0,
      pristine: finalRun.oxygen >= 90 ? 400 : 0,
      swift: finalRun.swift ? 300 : 0,
      beacons: finalRun.lit * 150,
    },
    versusV4: { v4: 8705, v5: Number(end.endScore), delta: Number(end.endScore) - 8705 },
    rank: end.endRank,
  });
  await page.close();
}

console.log(problems.length ? `PAGE PROBLEMS:\n${problems.join('\n')}` : 'no page errors');
await browser.close();
