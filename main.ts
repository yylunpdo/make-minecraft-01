// Build the submission staging directory: copy the playable game/ and its screenshots/ into the
// output directory, then write out/dossier.json with the same buildDossier and the same caps the
// bounty's scorer uses. Every source path is anchored to this file via import.meta.dirname, never
// the working directory: the grader runs `node main.ts` from `/`.
import { cpSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { buildDossier } from './vendor/makefun-game.ts';

const here = import.meta.dirname;
const output = process.env.MAKEFUN_OUTPUT_DIR
  ? resolve(here, process.env.MAKEFUN_OUTPUT_DIR)
  : join(here, 'out');

mkdirSync(output, { recursive: true });

for (const name of ['game', 'screenshots']) {
  const source = join(here, name);
  const target = join(output, name);
  rmSync(target, { recursive: true, force: true });
  cpSync(source, target, { recursive: true });
}

const caps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
} as const;

const dossier = buildDossier(output, caps);
if (!(dossier instanceof Uint8Array) || dossier.length === 0) {
  throw new Error('buildDossier produced no dossier bytes');
}
writeFileSync(join(output, 'dossier.json'), dossier);

function countFiles(dir: string): number {
  let total = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    total += entry.isDirectory() ? countFiles(join(dir, entry.name)) : 1;
  }
  return total;
}

const staged = ['game', 'screenshots'].flatMap((name) => {
  const dir = join(output, name);
  return readdirSync(dir, { recursive: true })
    .map((entry) => join(dir, String(entry)))
    .filter((path) => statSync(path).isFile());
});

console.log(`REEFRISE v3 staged to ${output}`);
console.log(`  game/: ${countFiles(join(output, 'game'))} files`);
console.log(`  screenshots/: ${countFiles(join(output, 'screenshots'))} files`);
console.log(`  dossier.json: ${dossier.length} bytes`);
console.log(`  staged files: ${staged.length}`);
