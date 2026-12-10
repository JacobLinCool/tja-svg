// Build index.html (the GitHub Pages site): one self-contained page, library + sample charts inlined.
//   node demo/build.mjs [--no-samples]
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, basename } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const lib = readFileSync(join(root, 'tja-svg.js'), 'utf8')
  .replace(/^export default .*$/m, '')
  .replace(/^export /gm, '');
const api = 'const TJA = { decodeTJA, parseTJA, listCourses, buildChart, renderSVG, timeline, attach, createHitSounds };';

const samples = {};
if (!process.argv.includes('--no-samples')) {
  for (const f of readdirSync(join(root, 'samples')).filter((n) => n.endsWith('.tja')).sort()) {
    samples[basename(f, '.tja')] = readFileSync(join(root, 'samples', f), 'utf8').replace(/^﻿/, '');
  }
}
const json = JSON.stringify(samples).replace(/</g, '\\u003c');

const html = readFileSync(join(here, 'demo.src.html'), 'utf8')
  .replace('/*__LIB__*/', () => `${lib}\n${api}`)
  .replace('/*__SAMPLES__*/{}', () => json);
writeFileSync(join(root, 'index.html'), html);
console.log(`wrote index.html (${(html.length / 1024).toFixed(1)} KiB, ${Object.keys(samples).length} samples)`);
