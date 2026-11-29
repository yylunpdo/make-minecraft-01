// Every tuning value of REEFRISE in one place: the sunken atoll's size, the block palette and its
// buoyancy rules, the swimmer's body, the five resources (oxygen, glow, murk, beacons, score) and
// the palette the whole look is built from. One unit is one block, one second is one second.

/** Fixed simulation step, seconds. */
export const STEP = 1 / 60;
/** The atoll, in blocks: width (x), height (y), depth (z). The sea's surface is plane y = WATER_LEVEL. */
export const WORLD = { w: 96, h: 56, d: 96, water: 44 };
/** Vertical chunk size used for meshing; chunks are square in x and z. */
export const CHUNK = 16;

/** Palette: deep water, sunlit water, coral, glow. Used by the renderer and the HUD alike. */
export const PALETTE = {
  abyss: '#04161c',
  deep: '#072b34',
  water: '#0d4a55',
  sunlit: '#3fb8ad',
  foam: '#bdf4e4',
  coral: '#ff7a5c',
  coralDim: '#a8443a',
  glow: '#7dffe1',
  sand: '#d9c48f',
  ink: '#02090c',
};

// ---------------------------------------------------------------------------------------------
// Blocks. `anchor` blocks never drift; every other placed block floats up unless a face-connected
// path of placed blocks reaches the seabed, a wall, or a keel (anchor) block. This is the twist.

export const AIR = 0;
export const REEF = 1;
export const SAND = 2;
export const CORAL = 3;
export const KELP = 4;
export const BASALT = 5;
export const GLOW = 6;
export const SHELL = 7;
export const DARK = 8;

/**
 * id, name, colour, solid, anchor, emissive, yields: how many of the block the swimmer carries away.
 * Colours are the faces' base colours; the renderer shades every face by its normal.
 */
export const BLOCKS = [
  { name: 'Water', color: [0, 0, 0], solid: false, anchor: false, emissive: 0 },
  { name: 'Reefrock', color: [0.20, 0.34, 0.34], solid: true, anchor: true, emissive: 0, yields: REEF },
  { name: 'Sand', color: [0.78, 0.70, 0.49], solid: true, anchor: true, emissive: 0, yields: SAND },
  { name: 'Coral', color: [0.86, 0.34, 0.30], solid: true, anchor: true, emissive: 0.04, yields: CORAL },
  { name: 'Kelp', color: [0.30, 0.56, 0.24], solid: true, anchor: true, emissive: 0.02, yields: KELP },
  { name: 'Keelstone', color: [0.24, 0.27, 0.34], solid: true, anchor: true, emissive: 0, yields: BASALT },
  { name: 'Glow Coral', color: [0.35, 0.98, 0.84], solid: true, anchor: true, emissive: 1.0, yields: GLOW },
  { name: 'Shell', color: [0.88, 0.80, 0.68], solid: true, anchor: true, emissive: 0.0, yields: SHELL },
  { name: 'Basalt', color: [0.13, 0.17, 0.20], solid: true, anchor: true, emissive: 0, yields: BASALT },
];

/** The player's palette, in hotbar order. */
export const HOTBAR = [REEF, SAND, CORAL, KELP, BASALT, GLOW];
export const HOTBAR_KEYS = ['1', '2', '3', '4', '5', '6'];

/** Carry limits per resource so the hotbar reads clearly and mining never overflows silently. */
export const CARRY_MAX = 99;

// ---------------------------------------------------------------------------------------------
// The run.

export const PLAYER = {
  radius: 0.34,
  height: 1.68,
  eye: 1.52,
  accel: 30,
  maxSpeed: 5.6,
  drag: 4.2,
  lookSpeed: 0.0021,
  reach: 6.2,
};

export const RUN = {
  oxygenMax: 100,
  oxygenDrain: 1.05, // per second, under water
  oxygenRefill: 34, // per second, at a vent or the surface
  glowMax: 100,
  glowDrain: 0.55, // per second, always
  glowMurkDrain: 1.25, // extra per second at full murk
  glowPickup: 34,
  beaconCost: 26,
  beaconRadius: 2.8, // how near a dais the swimmer must be to light it
  murkMax: 100,
  murkRate: 0.20, // per second, before the beacons push it back (about 8 minutes of clean water)
  murkPerBeacon: 13, // cleared the moment a beacon lights
  murkBeaconSlow: 0.12, // each lit beacon takes this share off the murk's growth
  ventRadius: 5.2,
  startScore: 0,
  startBlocks: { 1: 10, 2: 6, 3: 4, 4: 3, 5: 3, 6: 3 }, // reefrock, sand, coral, kelp, keelstone, glow coral
  scoreBeacon: 150,
  scoreGlow: 20,
  scorePearl: 60,
  scoreDepth: 2, // per metre of the deepest point of the run
  beaconsToWin: 6,
  beaconRewardGlow: 10, // a lit beacon gives a little of its light back
  floatInterval: 0.78, // how often a drifting structure tries to rise one block
  floatRise: 0.62, // seconds a block takes to slide up one cell (the renderer eases it)
  driftTrail: 0.12, // seconds between trail bubbles under a rising block
  pearlOxygen: 12,
  pearlGlow: 10,
  liftSpeed: 3.2, // upward shove the swimmer gets from a rising build
  liftRange: 2.2,
  // v3: pearl combo chain. A pearl taken inside the window keeps the chain alive.
  comboWindow: 8,
  comboMax: 9,
  // v3: golden pearls, hidden near the dark seabed. Flat bonuses, richer than a plain pearl.
  goldScore: 150,
  goldOxygen: 25,
  goldGlow: 20,
  // v3: updraft currents. The column's lift ramps in and out (eased) instead of snapping on.
  updraftAccel: 36,
  updraftEase: 5.5, // how fast the column's share of the lift approaches full
  updraftRadius: 1.75,
  // v3: a floating crate bursts into loot on first contact.
  crateLootGlow: 22,
  crateLootScore: 45,
  crateLootBlocks: 2,
  crateLootRange: 2.15,
  // v3: beating the atoll under this many seconds pays the Swift Tide bonus.
  swiftTime: 360,
  swiftBonus: 300,
  // v3 "golden opening": a six-block loose tower climbs into view in the first five seconds, and
  // a golden pearl sits in an updraft column on the line to the first beacon.
  openingCascadeBlocks: 6,
  openingCascadeBase: 12, // blocks below the surface where the tower's bottom block starts
  openingPearlDepth: 7, // blocks below the surface where the opening golden pearl hangs
  openingPitch: -0.38, // the dive starts looking down into the opening, not at the horizon
};

/** How many oxygen vents, glow-crystal outcrops, pearls, crates, updrafts and beacons a world hides. */
export const LIFE = {
  vents: 9, crystals: 26, beacons: 6, pearls: 10, goldenPearls: 3, crates: 4, updrafts: 3,
};
