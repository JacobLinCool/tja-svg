#!/usr/bin/env node
// tja2svg — command-line front end for tja-svg.js
//
//   node tja2svg.mjs song.tja                      -> song.oni.svg
//   node tja2svg.mjs song.tja -c hard -o out.svg
//   node tja2svg.mjs song.tja --all                -> one SVG per course
//   node tja2svg.mjs song.tja --list               -> print courses
//
// Options:
//   -c, --course <name|0-4>   easy | normal | hard | oni | edit   (default: oni)
//   -b, --branch <N|E|M>      branch to draw for branched charts  (default: M)
//   -p, --player <P1|P2>      side for STYLE:Double charts
//   -o, --out <file>          output path ("-" = stdout)
//       --beats <n>           row width in quarter notes           (default: 16)
//       --breaks <1,9,17>     measure numbers that start a new row
//       --no-header           omit title / difficulty
//       --no-cursor           static image without the time layer
//       --all                 render every course
//       --list                list courses and exit

import { readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, join } from 'node:path';
import { decodeTJA, parseTJA, listCourses, renderSVG } from './tja-svg.js';

const args = process.argv.slice(2);
const opts = { header: true, cursor: true };
let input = null, out = null, all = false, list = false;

for (let i = 0; i < args.length; i++) {
  const a = args[i];
  const val = () => {
    if (i + 1 >= args.length) { console.error(`Missing value for ${a}`); process.exit(2); }
    return args[++i];
  };
  switch (a) {
    case '-c': case '--course': opts.course = val(); break;
    case '-b': case '--branch': opts.branch = val(); break;
    case '-p': case '--player': opts.player = val(); break;
    case '-o': case '--out': out = val(); break;
    case '--beats': opts.beatsPerRow = Number(val()); break;
    case '--breaks': opts.rowBreaks = val().split(',').map(Number).filter(Number.isFinite); break;
    case '--no-header': opts.header = false; break;
    case '--no-cursor': opts.cursor = false; break;
    case '--all': all = true; break;
    case '--list': list = true; break;
    case '-h': case '--help':
      console.log(readFileSync(new URL(import.meta.url)).toString().split('\n').filter((l) => l.startsWith('//')).map((l) => l.slice(3)).join('\n'));
      process.exit(0);
      break;
    default:
      if (a.startsWith('-')) { console.error(`Unknown option ${a}`); process.exit(2); }
      input = a;
  }
}
if (!input) { console.error('Usage: node tja2svg.mjs <file.tja> [options]   (--help for details)'); process.exit(2); }

const tja = parseTJA(decodeTJA(readFileSync(input)));
const courses = listCourses(tja);

if (list) {
  for (const c of courses) console.log(`${c.name.padEnd(7)} ★${c.level}  ${c.players.join(', ')}`);
  process.exit(0);
}

const stem = join(dirname(input), basename(input, extname(input)));
const targets = all ? [...new Set(courses.map((c) => c.name))] : [opts.course ?? null];

for (const course of targets) {
  const svg = renderSVG(tja, { ...opts, course });
  const name = course ?? 'oni';
  const file = out && !all ? out : `${stem}.${String(name).toLowerCase()}.svg`;
  if (file === '-') process.stdout.write(svg);
  else {
    writeFileSync(file, svg);
    console.error(`wrote ${file} (${(svg.length / 1024).toFixed(1)} KiB)`);
  }
}
