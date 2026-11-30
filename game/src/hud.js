// The HUD: three meters (oxygen, glow, murk), the six beacon pips, score, clock and depth, the
// aim prompt, a one-line toast and the block palette. All of it is plain DOM the game writes to
// once a frame, plus the screen switch between the title, the dive, the pause and the two endings.
import { BLOCKS, FRENZY, HOTBAR, RUN } from './config.js';

const $ = (id) => document.getElementById(id);
const clamp01 = (v) => Math.max(0, Math.min(1, v));

export function createHud() {
  const els = {
    hud: $('hud'),
    vignette: $('vignette'),
    frenzyVignette: $('frenzy-vignette'),
    banner: $('banner'),
    leviathanMarker: $('leviathan-marker'),
    oxyMeter: $('oxy-meter'),
    oxyFill: $('oxy-fill'),
    oxyValue: $('oxy-value'),
    glowMeter: $('glow-meter'),
    glowFill: $('glow-fill'),
    glowValue: $('glow-value'),
    murkMeter: $('murk-meter'),
    murkFill: $('murk-fill'),
    murkValue: $('murk-value'),
    combo: $('combo'),
    comboFill: $('combo-fill'),
    comboValue: $('combo-value'),
    comboClock: $('combo-clock'),
    golds: $('golds'),
    megas: $('megas'),
    objectiveText: $('objective-text'),
    compass: $('compass'),
    compassNeedle: $('compass-needle'),
    compassDist: $('compass-dist'),
    floaters: $('floaters'),
    pearls: $('pearls'),
    beaconRow: $('beacon-row'),
    beaconCount: $('beacon-count'),
    score: $('score'),
    time: $('time'),
    depth: $('depth'),
    crosshair: $('crosshair'),
    prompt: $('prompt'),
    toast: $('toast'),
    hotbar: $('hotbar'),
    title: $('screen-title'),
    end: $('screen-end'),
    pause: $('screen-pause'),
    endWrap: $('end-wrap'),
    endKicker: $('end-kicker'),
    endTitle: $('end-title'),
    endLine: $('end-line'),
    endBeacons: $('end-beacons'),
    endPearls: $('end-pearls'),
    endRank: $('end-rank'),
    endScore: $('end-score'),
    endTime: $('end-time'),
    endDepth: $('end-depth'),
    endCombo: $('end-combo'),
    endMegas: $('end-megas'),
  };

  // Six beacon pips, built once.
  const pips = [];
  for (let i = 0; i < RUN.beaconsToWin; i += 1) {
    const pip = document.createElement('i');
    pip.className = 'pip';
    els.beaconRow.appendChild(pip);
    pips.push(pip);
  }

  // The hotbar, built once from the palette.
  const slots = HOTBAR.map((id, index) => {
    const slot = document.createElement('div');
    slot.className = 'slot';
    const swatch = document.createElement('div');
    swatch.className = 'swatch';
    const [r, g, b] = BLOCKS[id].color;
    swatch.style.background = `linear-gradient(160deg, rgb(${(r * 255) | 0},${(g * 255) | 0},${(b * 255) | 0}), rgb(${(r * 190) | 0},${(g * 190) | 0},${(b * 190) | 0}))`;
    const name = document.createElement('div');
    name.className = 'name';
    name.textContent = BLOCKS[id].name;
    const count = document.createElement('div');
    count.className = 'count';
    count.textContent = '0';
    slot.append(swatch, name, count);
    slot.title = `${BLOCKS[id].name} · key ${index + 1}`;
    els.hotbar.appendChild(slot);
    return { slot, count };
  });

  let toastTimer = 0;
  let bannerTimer = 0;
  let comboPopTimer = 0;
  let lastSlot = -1;
  let lastPrompt = null;
  let lastPips = -1;
  let lastObjective = null;

  const formatTime = (seconds) => {
    const s = Math.max(0, Math.floor(seconds));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  };

  return {
    /** 'title' | 'play' | 'pause' | 'win' | 'lose'. */
    setScreen(name, data = null) {
      els.title.classList.toggle('hidden', name !== 'title');
      els.end.classList.toggle('hidden', name !== 'win' && name !== 'lose');
      els.pause.classList.toggle('hidden', name !== 'pause');
      els.hud.classList.toggle('off', name !== 'play' && name !== 'pause');
      if (name === 'win' || name === 'lose') {
        const won = name === 'win';
        els.endWrap.classList.toggle('won', won);
        els.endWrap.classList.toggle('lost', !won);
        els.endKicker.textContent = won
          ? (data?.swift ? 'swift tide · the reef answers' : 'the reef answers')
          : 'dive over';
        els.endTitle.textContent = won ? 'Six lights burning' : (data?.reason === 'murk' ? 'The murk took it' : 'Your air ran out');
        els.endLine.textContent = data?.line ?? '';
        els.endBeacons.textContent = `${data?.lit ?? 0} / ${RUN.beaconsToWin}`;
        els.endPearls.textContent = `${data?.pearls ?? 0} / ${data?.pearlTotal ?? 0}`;
        els.endMegas.textContent = `${data?.megas ?? 0} / ${data?.megaTotal ?? 0}`;
        els.endRank.textContent = data?.rank ? `rank · ${data.rank}` : '';
        els.endScore.textContent = String(data?.score ?? 0);
        els.endTime.textContent = formatTime(data?.time ?? 0);
        els.endDepth.textContent = `${(data?.depth ?? 0).toFixed(0)} m`;
        els.endCombo.textContent = data?.combo > 0 ? `${data.combo}x` : '—';
      }
    },

    /** Write the run's numbers and pointers into the HUD. */
    update(view) {
      const oxy = clamp01(view.oxygen / RUN.oxygenMax);
      const glow = clamp01(view.glow / RUN.glowMax);
      const murk = clamp01(view.murk / RUN.murkMax);
      els.oxyFill.style.width = `${oxy * 100}%`;
      els.oxyFill.classList.toggle('low', oxy < 0.3);
      els.oxyValue.textContent = String(Math.max(0, Math.round(view.oxygen)));
      els.glowFill.style.width = `${glow * 100}%`;
      els.glowValue.textContent = String(Math.max(0, Math.round(view.glow)));
      els.murkFill.style.width = `${murk * 100}%`;
      els.murkValue.textContent = String(Math.max(0, Math.round(view.murk)));
      els.oxyMeter.classList.toggle('warn', oxy < 0.22);
      els.oxyMeter.classList.toggle('low', oxy < 0.32);
      els.murkMeter.classList.toggle('warn', murk > 0.78);

      const danger = Math.max((1 - oxy / 0.35) * 0.9, Math.max(0, (murk - 0.55) / 0.45) * 0.85, 0);
      els.vignette.style.opacity = String(clamp01(danger));
      els.vignette.classList.toggle('hot', danger > 0.05);

      els.beaconCount.textContent = `${view.lit} / ${RUN.beaconsToWin}`;
      if (view.lit !== lastPips) {
        lastPips = view.lit;
        pips.forEach((pip, index) => pip.classList.toggle('lit', index < view.lit));
        if (view.lit > 0) this.pulseBeacon(view.lit - 1);
      }
      els.pearls.textContent = `${view.pearls ?? 0} / ${view.pearlTotal ?? 0}`;
      els.golds.textContent = `${view.golds ?? 0} / ${view.goldTotal ?? 0}`;
      els.megas.textContent = `${view.megas ?? 0} / ${view.megaTotal ?? 0}`;

      // v4 FRENZY: the edge pulse and the combo panel's glow ride the same state. v5 adds a
      // heartbeat on the combo panel itself, one eased beat per FRENZY.heartbeat (never linear).
      const frenzy = Boolean(view.frenzyActive);
      els.hud.classList.toggle('frenzy', frenzy);
      els.frenzyVignette.classList.toggle('on', frenzy);
      if (frenzy && (view.combo ?? 0) >= 2) {
        const phase = ((performance.now() * 0.001) % FRENZY.heartbeat) / FRENZY.heartbeat;
        const beat = Math.pow(Math.max(0, Math.sin(phase * Math.PI * 2)), 3);
        els.combo.style.transform = `scale(${1 + beat * 0.055})`;
        els.combo.style.boxShadow = `0 0 ${18 + beat * 16}px rgba(255,180,80,${0.14 + beat * 0.2})`;
      } else if (els.combo.style.transform) {
        els.combo.style.transform = '';
        els.combo.style.boxShadow = '';
      }

      // v4 leviathan: a compass marker on its bearing while it warns and passes.
      const lv = view.leviathan;
      const lvOn = Boolean(lv) && (lv.state === 'warning' || lv.state === 'passing');
      els.leviathanMarker.classList.toggle('on', lvOn);
      if (lvOn && typeof lv.angle === 'number') {
        const t = Math.max(-1, Math.min(1, lv.angle / (Math.PI * 0.5)));
        els.leviathanMarker.style.left = `${50 + t * 40}%`;
      }

      // The combo chain: shown once it multiplies, with its countdown draining beside it.
      const combo = view.combo ?? 0;
      const span = view.comboWindow || RUN.comboWindow;
      const left = Math.max(0, view.comboClock ?? 0);
      els.combo.classList.toggle('on', combo >= 2 && left > 0);
      els.comboValue.textContent = `x${Math.max(1, combo)}`;
      els.comboClock.textContent = `${Math.ceil(left)}s`;
      els.comboFill.style.width = `${clamp01(left / span) * 100}%`;

      // The objective line and the compass marker, both pointing at the same beacon.
      if (view.objective && view.objective !== lastObjective) {
        lastObjective = view.objective;
        els.objectiveText.innerHTML = view.objective;
      }
      const guide = view.guide;
      els.compass.classList.toggle('on', Boolean(guide));
      if (guide) {
        const t = Math.max(-1, Math.min(1, guide.angle / (Math.PI * 0.5)));
        els.compassNeedle.style.left = `${50 + t * 40}%`;
        els.compassNeedle.classList.toggle('hot', Math.abs(guide.angle) > 1.9);
        els.compassDist.textContent = `${guide.name} · ${guide.dist.toFixed(0)} m`;
      }
      els.score.textContent = String(Math.round(view.score));
      els.time.textContent = formatTime(view.time);
      els.depth.textContent = `${Math.max(0, view.depth).toFixed(0)} m`;

      if (view.slot !== lastSlot) {
        lastSlot = view.slot;
        slots.forEach((entry, index) => entry.slot.classList.toggle('active', index === view.slot));
      }
      HOTBAR.forEach((id, index) => {
        const count = view.carrying[id] ?? 0;
        slots[index].count.textContent = String(count);
        slots[index].slot.classList.toggle('empty', count === 0);
      });

      if (view.prompt !== lastPrompt) {
        lastPrompt = view.prompt;
        els.prompt.innerHTML = view.prompt ?? '';
        els.prompt.classList.toggle('on', Boolean(view.prompt));
      }
      els.prompt.classList.toggle('warn', Boolean(view.promptWarn));
      els.crosshair.classList.toggle('aim', Boolean(view.aiming));
    },

    /** A short-lived number that rises from a point on screen (mining, placing, pearls, beacons). */
    floatText(text, x, y, tone = '') {
      const el = document.createElement('div');
      el.className = `floater ${tone}`.trim();
      el.textContent = text;
      el.style.left = `${x}px`;
      el.style.top = `${y}px`;
      els.floaters.appendChild(el);
      el.addEventListener('animationend', () => el.remove(), { once: true });
    },

    /** Pop the combo multiplier (ease-out-back) the moment a chain extends. */
    combo() {
      els.combo.classList.remove('pop');
      void els.combo.offsetWidth;
      els.combo.classList.add('pop');
      clearTimeout(comboPopTimer);
      comboPopTimer = setTimeout(() => els.combo.classList.remove('pop'), 460);
    },

    /** Make one beacon pip jump, and the counter with it. */
    pulseBeacon(index) {
      const pip = pips[index];
      if (pip) {
        pip.classList.remove('bump');
        void pip.offsetWidth;
        pip.classList.add('bump');
      }
      els.beaconCount.classList.remove('pop');
      void els.beaconCount.offsetWidth;
      els.beaconCount.classList.add('pop');
    },

    /**
     * v4: a top-centre banner for the leviathan warning, the strike, FRENZY and TIDECALLER. It enters
     * with the motion personality of its tone (ease-in-out for the calm warning, ease-out-back for the
     * playful ones) and never travels more than a few pixels of the screen.
     */
    banner(text, tone = 'warn', ms = 2400) {
      els.banner.textContent = text;
      els.banner.className = `banner ${tone}`;
      void els.banner.offsetWidth;
      els.banner.classList.add('on');
      clearTimeout(bannerTimer);
      bannerTimer = setTimeout(() => els.banner.classList.remove('on'), ms);
    },

    /** A one-line message above the hotbar. `ms` can be long for staged screenshots. */
    toast(text, tone = 'good', ms = 2600) {
      els.toast.innerHTML = text;
      els.toast.classList.remove('good', 'bad');
      els.toast.classList.add('on', tone);
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => els.toast.classList.remove('on'), ms);
    },
  };
}
