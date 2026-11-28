// Seeded randomness and value noise. One mulberry32 stream drives the whole world, so a seed always
// gives back the same atoll, the same beacons and the same crystal outcrops.

/** A small, fast, seedable PRNG returning floats in [0, 1). */
export function createRandom(seed) {
  let a = seed >>> 0;
  return function random() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Pick a float in [lo, hi). */
export function range(random, lo, hi) {
  return lo + (hi - lo) * random();
}

/** Pick an integer in [lo, hi]. */
export function pick(random, lo, hi) {
  return lo + Math.floor(random() * (hi - lo + 1));
}

/** A stable 2D hash in [0, 1), for terrain noise that does not use the main stream. */
function hash2(ix, iz, seed) {
  let h = Math.imul(ix, 0x27d4eb2d) ^ Math.imul(iz, 0x165667b1) ^ Math.imul(seed, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const smooth = (t) => t * t * (3 - 2 * t);

/** Smooth value noise on a 2D lattice, in [0, 1). */
export function noise2(x, z, seed) {
  const x0 = Math.floor(x);
  const z0 = Math.floor(z);
  const fx = smooth(x - x0);
  const fz = smooth(z - z0);
  const a = hash2(x0, z0, seed);
  const b = hash2(x0 + 1, z0, seed);
  const c = hash2(x0, z0 + 1, seed);
  const d = hash2(x0 + 1, z0 + 1, seed);
  return (a + (b - a) * fx) * (1 - fz) + (c + (d - c) * fx) * fz;
}

/** Three octaves of value noise, still in [0, 1). */
export function fbm2(x, z, seed, octaves = 3) {
  let value = 0;
  let amp = 0.55;
  let norm = 0;
  let scale = 1;
  for (let i = 0; i < octaves; i += 1) {
    value += noise2(x * scale, z * scale, seed + i * 1013) * amp;
    norm += amp;
    amp *= 0.5;
    scale *= 2.03;
  }
  return value / norm;
}
