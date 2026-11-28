// Stages the REEFRISE entry for make.fun: copies the static game and its screenshots into the
// output directory, then writes out/dossier.json with vendor/makefun-game.ts.
//
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
//
// No installs and no build step: Node runs this TypeScript file as-is, importing the vendored
// dossier builder with its .ts extension.

import { cpSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DossierError, buildDossier } from './vendor/makefun-game.ts';

/** The entry directory: the one holding game/, screenshots/ and this file. */
const ENTRY_DIR = import.meta.dirname;

/** Where the staged entry goes; relative paths are read from the entry directory. */
const OUTPUT_DIR = resolve(ENTRY_DIR, process.env.MAKEFUN_OUTPUT_DIR ?? 'out');

/**
 * How much source text the dossier may hold. The whole game fits well inside this (index.html
 * plus nine modules), so nothing is cut; the cap only keeps a runaway file from bloating it.
 */
const TEXT_MAX_BYTES = 256 * 1024;

/** The directories staged verbatim into the output directory, under the same names. */
const STAGED_DIRS = ['game', 'screenshots'] as const;

/**
 * Replace `to` with a copy of `from`. The old copy is removed first so a file deleted from the
 * entry never lingers in the output, and each entry is copied on its own so `to` stays the copy
 * of the directory rather than gaining a directory inside it.
 */
function replaceDirectory(from: string, to: string): void {
  rmSync(to, { recursive: true, force: true });
  mkdirSync(to, { recursive: true });
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    cpSync(join(from, entry.name), join(to, entry.name), { recursive: entry.isDirectory() });
  }
}

function main(): void {
  mkdirSync(OUTPUT_DIR, { recursive: true });
  for (const dir of STAGED_DIRS) replaceDirectory(join(ENTRY_DIR, dir), join(OUTPUT_DIR, dir));

  const dossier = buildDossier(ENTRY_DIR, { text_max_bytes: TEXT_MAX_BYTES });
  writeFileSync(join(OUTPUT_DIR, 'dossier.json'), dossier);
  console.log(`staged ${STAGED_DIRS.join(' and ')} and wrote ${join(OUTPUT_DIR, 'dossier.json')} (${dossier.length} bytes)`);
}

try {
  main();
} catch (err) {
  if (err instanceof DossierError) {
    console.error(`the entry cannot be staged: ${err.message}`);
    process.exitCode = 1;
  } else {
    throw err;
  }
}
