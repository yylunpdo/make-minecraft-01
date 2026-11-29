// Headless playtest for REEFRISE v3's new features. It drives the live page through the same
// debug handle the game already exposes (window.__reefrise: run/world/player/view) plus the real
// Play button and the real E key, so every number below comes from the game's own simulation.
// Usage: node tools/playtest.mjs [a] [b] [c] [d] [e]
import { chromium } from '/home/hatch/workspace/makefun/node_modules/playwright-core/index.mjs';

const SHELL = '/home/hatch/.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell';
const BASE = process.env.REEF_URL ?? 'http://127.0.0.1:8080';
const wanted = process.argv.slice(2);
const should = (name) => wanted.length === 0 || wanted.includes(name);

const browser = await chromium.launch({
  executablePath: SHELL,
  args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});

const problems = [];

async function openRun() {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  page.setDefaultTimeout(120000);
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`));
  page.on('console', (message) => { if (message.type() === 'error') problems.push(`console: ${message.text()}`); });
  await page.goto(`${BASE}/?seed=1337`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__reefrise?.ready === true, null, { timeout: 120000 });
  await page.evaluate(() => { try { document.getElementById('play').click(); } catch {} });
  await page.waitForFunction(() => window.__reefrise.run.mode === 'play', null, { timeout: 30000 });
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
  await page.waitForFunction(() => window.__reefrise.run.opening.pearl.taken === true, null, { timeout: 60000, polling: 'raf' });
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
    await page.waitForFunction((n) => window.__reefrise.run.pearls >= n, before.pearls + 1, { timeout: 90000, polling: 'raf' });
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
  await page.waitForFunction((n) => window.__reefrise.run.golds >= n, before.golds + 1, { timeout: 90000, polling: 'raf' });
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
  }, first.score + 45, { timeout: 90000, polling: 'raf' });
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

// (e) Collect every pearl, light all six beacons, reach the win screen; check Swift Tide + rank.
if (should('e')) {
  const page = await openRun();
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
    await page.waitForFunction((target) => window.__reefrise.run.pearls > target, n, { timeout: 60000, polling: 'raf' });
  }
  const afterPearls = await state(page);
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
    await page.waitForFunction((target) => window.__reefrise.run.lit > target || window.__reefrise.run.mode === 'win', before.lit, { timeout: 60000, polling: 'raf' });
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
  out('e', {
    afterPearls: { pearls: afterPearls.pearls, pearlTotal: afterPearls.pearlTotal, golds: afterPearls.golds, goldTotal: afterPearls.goldTotal, comboBest: afterPearls.comboBest, score: afterPearls.score, typesAt: afterPearls.time },
    litSteps,
    finalRun: await state(page),
    end,
  });
  await page.close();
}

console.log(problems.length ? `PAGE PROBLEMS:\n${problems.join('\n')}` : 'no page errors');
await browser.close();
