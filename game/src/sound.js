// Sound, made from scratch: the browser's own oscillators and a noise buffer, no audio files and no
// requests. The context is created on the first click (browsers refuse it earlier), a quiet
// underwater drone runs underneath, and every action gets a short, soft, reef-coloured cue.
export function createSound() {
  let ctx = null;
  let master = null;
  let noise = null;
  let ambient = null;
  let muted = false;

  function ensure() {
    if (ctx) return ctx;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = muted ? 0 : 0.5;
    master.connect(ctx.destination);
    // A brown-ish noise bed, two seconds long, reused by every noise cue.
    const length = Math.floor(ctx.sampleRate * 2);
    noise = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = noise.getChannelData(0);
    let last = 0;
    for (let i = 0; i < length; i += 1) {
      const white = Math.random() * 2 - 1;
      last = last * 0.972 + white * 0.028;
      data[i] = last * 3.1;
    }
    return ctx;
  }

  function now() {
    return ctx.currentTime;
  }

  /** A short tone with an optional pitch glide. */
  function tone(freq, dur, { type = 'sine', gain = 0.18, to = null, delay = 0, attack = 0.012 } = {}) {
    if (!ctx || muted) return;
    const t = now() + delay;
    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    if (to) osc.frequency.exponentialRampToValueAtTime(Math.max(20, to), t + dur);
    env.gain.setValueAtTime(0.0001, t);
    env.gain.exponentialRampToValueAtTime(gain, t + attack);
    env.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(env).connect(master);
    osc.start(t);
    osc.stop(t + dur + 0.05);
  }

  /** A filtered noise burst: bubbles, grit, water. */
  function hiss(dur, { gain = 0.14, freq = 700, q = 1.1, delay = 0, type = 'bandpass', glide = null } = {}) {
    if (!ctx || muted) return;
    const t = now() + delay;
    const src = ctx.createBufferSource();
    src.buffer = noise;
    src.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.setValueAtTime(freq, t);
    if (glide) filter.frequency.exponentialRampToValueAtTime(Math.max(60, glide), t + dur);
    filter.Q.value = q;
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t);
    env.gain.exponentialRampToValueAtTime(gain, t + 0.015);
    env.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(filter).connect(env).connect(master);
    src.start(t);
    src.stop(t + dur + 0.05);
  }

  /** The permanent bed: two drifting low sines and a slow current of noise. */
  function startAmbient() {
    if (!ctx || ambient) return;
    const bed = ctx.createGain();
    bed.gain.value = 0.0;
    bed.gain.setTargetAtTime(0.075, now(), 2.4);
    bed.connect(master);
    const low = ctx.createOscillator();
    low.type = 'sine';
    low.frequency.value = 46;
    const fifth = ctx.createOscillator();
    fifth.type = 'sine';
    fifth.frequency.value = 69;
    const lfo = ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.value = 0.07;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 0.03;
    low.connect(bed);
    fifth.connect(bed);
    lfo.connect(lfoGain).connect(bed.gain);
    const current = ctx.createBufferSource();
    current.buffer = noise;
    current.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 340;
    const currentGain = ctx.createGain();
    currentGain.gain.value = 0.05;
    current.connect(filter).connect(currentGain).connect(bed);
    low.start();
    fifth.start();
    lfo.start();
    current.start();
    ambient = bed;
  }

  const api = {
    /** Call from the first real gesture. Safe to call again. */
    unlock() {
      if (!ensure()) return false;
      if (ctx.state === 'suspended') ctx.resume();
      startAmbient();
      return true;
    },
    get muted() {
      return muted;
    },
    toggleMute() {
      muted = !muted;
      if (ctx) master.gain.setTargetAtTime(muted ? 0 : 0.5, now(), 0.04);
      return muted;
    },
    dig() {
      hiss(0.13, { gain: 0.16, freq: 1100, glide: 420, q: 0.8 });
      tone(96, 0.12, { type: 'square', gain: 0.07, to: 62 });
    },
    place() {
      hiss(0.07, { gain: 0.09, freq: 480, q: 1.4 });
      tone(300, 0.1, { type: 'triangle', gain: 0.09, to: 210 });
    },
    pickup() {
      tone(660, 0.16, { type: 'triangle', gain: 0.1 });
      tone(990, 0.22, { type: 'sine', gain: 0.08, delay: 0.07 });
    },
    /** A pearl taken: a small bright arpeggio, brighter than plain coral. */
    pearl() {
      [784, 1046.5, 1568].forEach((f, i) => tone(f, 0.4, { type: 'sine', gain: 0.09, delay: i * 0.06 }));
      hiss(0.25, { gain: 0.05, freq: 2400, glide: 4200, q: 0.9 });
    },
    /** A pearl extending the chain: the arpeggio climbs with the multiplier. */
    combo(n) {
      const base = 523.25 * Math.pow(2, Math.min(6, Math.max(0, n - 2)) / 12);
      [1, 1.25, 1.5].forEach((step, i) => tone(base * step, 0.3, { type: 'triangle', gain: 0.075, delay: i * 0.055 }));
      hiss(0.2, { gain: 0.04, freq: 2600, glide: 4400, q: 0.9 });
    },
    /** A golden pearl: a warm, low arpeggio with a bright sparkle on top. */
    golden() {
      [392, 587.33, 783.99, 1174.66].forEach((f, i) => {
        tone(f, 0.55, { type: 'triangle', gain: 0.1, delay: i * 0.08 });
        tone(f * 2, 0.3, { type: 'sine', gain: 0.035, delay: i * 0.08 + 0.02 });
      });
      tone(196, 0.9, { type: 'sine', gain: 0.08, attack: 0.08 });
      hiss(0.6, { gain: 0.05, freq: 3200, glide: 6200, q: 0.8 });
    },
    /** A crate bursting open: a woody knock, then pieces and a coin. */
    loot() {
      hiss(0.16, { gain: 0.14, freq: 900, glide: 260, q: 0.7 });
      tone(140, 0.18, { type: 'square', gain: 0.06, to: 80 });
      [880, 1174.66, 1567.98].forEach((f, i) => tone(f, 0.22, { type: 'triangle', gain: 0.06, delay: 0.1 + i * 0.05 }));
    },
    /** Entering an updraft: a soft, rising current under the water. */
    updraft() {
      hiss(0.9, { gain: 0.06, freq: 300, glide: 900, q: 0.5, type: 'lowpass' });
      tone(110, 0.8, { type: 'sine', gain: 0.05, to: 210, attack: 0.12 });
    },
    /** A build lifting the diver: a rising water whoosh. */
    lift() {
      hiss(0.5, { gain: 0.09, freq: 420, glide: 1500, q: 0.7 });
      tone(180, 0.45, { type: 'sine', gain: 0.06, to: 420 });
    },
    /** A block broke free and is drifting up. */
    drift() {
      tone(180, 0.5, { type: 'sine', gain: 0.05, to: 420 });
      hiss(0.4, { gain: 0.05, freq: 900, glide: 2200, q: 0.6 });
    },
    beacon() {
      [392, 523.25, 659.25, 783.99].forEach((f, i) => {
        tone(f, 0.7, { type: 'triangle', gain: 0.11, delay: i * 0.11 });
      });
      tone(130.81, 1.6, { type: 'sine', gain: 0.09, delay: 0.12, attack: 0.22 });
      hiss(0.9, { gain: 0.06, freq: 1400, glide: 3200, q: 0.7 });
    },
    win() {
      [523.25, 659.25, 783.99, 1046.5, 1318.5].forEach((f, i) => {
        tone(f, 1.1, { type: 'triangle', gain: 0.1, delay: i * 0.14 });
      });
      tone(65.41, 2.6, { type: 'sine', gain: 0.12, attack: 0.3 });
      hiss(1.4, { gain: 0.05, freq: 800, glide: 3400, q: 0.5 });
    },
    lose() {
      tone(196, 1.8, { type: 'sine', gain: 0.13, to: 62, attack: 0.05 });
      tone(98, 2.2, { type: 'triangle', gain: 0.07, to: 48 });
      hiss(1.6, { gain: 0.09, freq: 500, glide: 110, q: 0.7, type: 'lowpass' });
    },
    vent() {
      hiss(0.55, { gain: 0.07, freq: 500, glide: 1600, q: 0.8 });
      tone(240, 0.2, { type: 'sine', gain: 0.04, to: 320 });
    },
    alert() {
      tone(440, 0.18, { type: 'square', gain: 0.035 });
      tone(330, 0.24, { type: 'square', gain: 0.035, delay: 0.2 });
    },
    denied() {
      tone(150, 0.14, { type: 'square', gain: 0.05 });
    },
    /** v4: the leviathan warning — a low, queasy rumble that arrives before the body does. */
    leviathanWarn() {
      tone(41, 2.4, { type: 'sine', gain: 0.12, attack: 0.12 });
      tone(61.5, 2.0, { type: 'sine', gain: 0.05, attack: 0.2 });
      hiss(1.8, { gain: 0.08, freq: 220, glide: 90, q: 0.6, type: 'lowpass' });
    },
    /** The sweep itself: a long press of water moving past. */
    leviathanPass() {
      hiss(2.4, { gain: 0.10, freq: 180, glide: 60, q: 0.5, type: 'lowpass' });
      tone(55, 2.2, { type: 'triangle', gain: 0.06, to: 38, attack: 0.15 });
    },
    /** Contact: a body-check, not a death. */
    leviathanHit() {
      hiss(0.5, { gain: 0.2, freq: 340, glide: 80, q: 0.6, type: 'lowpass' });
      tone(72, 0.6, { type: 'square', gain: 0.1, to: 38 });
      tone(120, 0.3, { type: 'triangle', gain: 0.08, to: 54 });
    },
    /** FRENZY: a bright, upward flare over the heartbeat. */
    frenzy() {
      [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => tone(f, 0.35, { type: 'triangle', gain: 0.08, delay: i * 0.05 }));
      hiss(0.5, { gain: 0.05, freq: 1800, glide: 4200, q: 0.8 });
    },
    /** The frenzy's heartbeat, one soft double thump. */
    heartbeat() {
      tone(58, 0.14, { type: 'sine', gain: 0.09 });
      tone(52, 0.12, { type: 'sine', gain: 0.07, delay: 0.18 });
    },
    /** TIDE RUSH: the whole reef rising at once. */
    tide() {
      hiss(1.6, { gain: 0.12, freq: 240, glide: 1100, q: 0.5, type: 'lowpass' });
      tone(98, 1.2, { type: 'sine', gain: 0.07, to: 196, attack: 0.1 });
    },
    /** A mega pearl: the richest arpeggio in the atoll. */
    mega() {
      [261.63, 392, 523.25, 783.99, 1046.5].forEach((f, i) => {
        tone(f, 0.7, { type: 'triangle', gain: 0.1, delay: i * 0.07 });
        tone(f * 2, 0.4, { type: 'sine', gain: 0.03, delay: i * 0.07 + 0.02 });
      });
      tone(130.81, 1.4, { type: 'sine', gain: 0.09, attack: 0.1 });
    },
    /** The Tidecaller finale: a fanfare for the reef answering back. */
    tidecaller() {
      [392, 523.25, 659.25, 783.99, 1046.5, 1318.5].forEach((f, i) => tone(f, 1.0, { type: 'triangle', gain: 0.1, delay: i * 0.1 }));
      tone(65.41, 2.4, { type: 'sine', gain: 0.11, attack: 0.2 });
      hiss(1.3, { gain: 0.05, freq: 900, glide: 3600, q: 0.5 });
    },
    splash() {
      hiss(0.35, { gain: 0.11, freq: 1600, glide: 500, q: 0.7 });
    },
    wake() {
      if (!ensure()) return;
      if (ctx.state === 'suspended') ctx.resume();
      startAmbient();
    },
  };

  return api;
}
