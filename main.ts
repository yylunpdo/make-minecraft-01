// Entry point for the make.fun submission: stage the playable entry into the output directory and
// build the dossier the judge reads. Standard library only; the only import beyond fs and path is
// the vendor's dossier builder, so `node main.ts` needs no install step.
//
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts

import { cpSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { buildDossier } from './vendor/makefun-game.ts';

/** Directories copied verbatim from the repo into the staged entry, in this order. */
const STAGED = ['game', 'screenshots'] as const;

/** The dossier's text budget, as the platform expects. */
const TEXT_MAX_BYTES = 256 * 1024;

const projectDir = import.meta.dirname;
const outDir = resolve(projectDir, process.env.MAKEFUN_OUTPUT_DIR ?? 'out');

mkdirSync(outDir, { recursive: true });

// Clear the old staged copies first: a file deleted from game/ must not linger in out/.
for (const name of STAGED) {
  rmSync(join(outDir, name), { recursive: true, force: true });
}

// Copy the sources of truth verbatim.
for (const name of STAGED) {
  cpSync(join(projectDir, name), join(outDir, name), { recursive: true });
}

/** Every regular file under `dir`, POSIX-style relative paths, sorted for stable output. */
function walk(dir: string, base = dir): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full, base));
    else if (entry.isFile()) out.push(full.slice(base.length + 1));
  }
  return out.sort();
}

let stagedBytes = 0;
let stagedFiles = 0;
for (const name of STAGED) {
  for (const file of walk(join(outDir, name))) {
    stagedBytes += statSync(join(outDir, name, file)).size;
    stagedFiles += 1;
  }
}

// The dossier is built from the staged tree, never from the working tree, so what ships is what
// was measured.
const dossier = buildDossier(outDir, { text_max_bytes: TEXT_MAX_BYTES });
writeFileSync(join(outDir, 'dossier.json'), dossier);

console.log(
  `staged ${stagedFiles} files, ${stagedBytes} bytes from ${STAGED.join('/ and ')}/ -> ${outDir}`,
);
console.log(`dossier ${join(outDir, 'dossier.json')} (${dossier.byteLength} bytes)`);
