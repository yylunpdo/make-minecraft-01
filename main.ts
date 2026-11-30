// REEFRISE entry point: hand the playable reef to make.fun.
//
// The scorer runs this file with the process working directory at "/" , so every path here is
// anchored to this module instead: import.meta.dirname. The output directory is a mounted root,
// which cannot be removed or re-created (EACCES would reject the run), so we only ever create
// nested directories and overwrite individual files inside it.
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildDossier } from './vendor/makefun-game.ts';

const here = import.meta.dirname;
const outDir = process.env.MAKEFUN_OUTPUT_DIR || join(here, 'out');

/** Everything the entry hands in: one page, nine modules, four renders. */
const SHOTS = ['1-title', '2-float', '3-anchor', '4-win'];
const MODULES = ['config', 'random', 'world', 'render', 'player', 'input', 'hud', 'sound', 'game'];
const HANDOFF = [
  'game/index.html',
  ...MODULES.map((module) => `game/src/${module}.js`),
  ...SHOTS.map((shot) => `screenshots/${shot}.jpg`),
];

/** Byte limits the make.fun gate enforces; keep each render well under 256 KiB. */
const DOSSIER_CAPS = {
  text_max_bytes: 160 * 1024,
  screenshots: { max: 4, max_bytes: 256 * 1024 },
  game_max_files: 993,
  game_max_bytes: 48 * 1024 * 1024,
  game_path_max_bytes: 1000,
};

for (const relative of HANDOFF) {
  const source = join(here, relative);
  if (!existsSync(source)) {
    throw new Error(`REEFRISE: missing entry file ${relative} (looked in ${here})`);
  }
  const target = join(outDir, relative);
  // recursive mkdir is a no-op when the folder already exists, so the mount root is never touched.
  mkdirSync(join(target, '..'), { recursive: true });
  copyFileSync(source, target);
}

const dossier = buildDossier(outDir, DOSSIER_CAPS);
writeFileSync(join(outDir, 'dossier.json'), dossier);

console.log(
  `REEFRISE: ${HANDOFF.length} files staged in ${outDir}; dossier.json ${dossier.byteLength} bytes`,
);
