#!/usr/bin/env node
import { execSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { build } from 'esbuild';

const outDir = resolve(process.cwd(), 'dist-desktop');
mkdirSync(outDir, { recursive: true });

// 1. Ensure icons exist
execSync('node scripts/generate-icon.mjs', { stdio: 'inherit' });

// 2. Build React/Vite frontend into dist/
execSync('npm run build', { stdio: 'inherit' });

// 3. Bundle Electron main process (CJS) with embedded Express server
await build({
  entryPoints: ['electron/main.ts'],
  outfile: 'dist-desktop/main.cjs',
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  external: ['electron', 'node:sqlite'],
  sourcemap: false,
  minify: false,
  logLevel: 'info',
});

// 4. Bundle Electron preload bridge (CJS)
await build({
  entryPoints: ['electron/preload.ts'],
  outfile: 'dist-desktop/preload.cjs',
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  external: ['electron'],
  sourcemap: false,
  minify: true,
  logLevel: 'info',
});

console.log('Desktop bundle ready in dist/ and dist-desktop/');
