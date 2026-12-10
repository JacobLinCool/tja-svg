/*!
 * tja-svg — render a TJA chart as a time-controllable SVG.
 * https://github.com/JacobLinCool/tja-svg · MIT License
 *
 * No dependencies. Works in Node (string output) and in browsers.
 *
 *   import { renderSVG, attach } from './tja-svg.js';
 *   const svgText = renderSVG(tjaText, { course: 'oni' });   // string
 *   host.innerHTML = svgText;
 *   const view = attach(host.querySelector('svg'));
 *   view.setTime(12.345);                 // seconds of AUDIO time
 *   view.syncToAudio(audioElement);       // follow an <audio> element
 *
 * Without JS logic, the SVG reacts to the CSS custom property --t
 * (seconds of audio time) on the <svg> element or any ancestor:
 *   svg.style.setProperty('--t', audio.currentTime)
 */

// ---------------------------------------------------------------- constants

const PX_PER_BEAT = 48;          // one quarter note = 48px, so a 4/4 measure is 192px
const MARGIN = 24;               // lane padding before the first / after the last measure
const ROW_PITCH = 64;            // vertical distance between lanes
const LANE_HALF = 16;            // lane is 32px tall
const BAND_TOP = 34;             // gogo band / barlines start this far above the lane centre

const COLORS = {
  bg: '#cccccc',
  don: '#ff4242',
  ka: '#43c8ff',
  roll: '#ffef43',
  balloon: '#ffbf43',
  purple: '#c45cff',
  bomb: '#5a5a5a',
  gogo: '#ffc0c0',
  bpm: '#0000ff',
  scroll: '#ff0000',
  delay: '#008000',
  measureNo: '#000000',
};

const COURSE_IDS = { easy: 0, normal: 1, hard: 2, oni: 3, edit: 4, ura: 4, tower: 5, dan: 6 };
const COURSE_EN = ['Easy', 'Normal', 'Hard', 'Oni', 'Edit', 'Tower', 'Dan'];
const COURSE_JA = ['かんたん', 'ふつう', 'むずかしい', 'おに', 'おに（裏）', 'タワー', '段位'];

// 4x5 pixel font (5x5 for M, Y) used for measure numbers and event labels.
const FONT = {
  '0': ['.##.', '#..#', '#..#', '#..#', '.##.'],
  '1': ['.#.', '##.', '.#.', '.#.', '###'],
  '2': ['###.', '...#', '.##.', '#...', '####'],
  '3': ['###.', '...#', '.##.', '...#', '###.'],
  '4': ['#..#', '#..#', '####', '...#', '...#'],
  '5': ['####', '#...', '###.', '...#', '###.'],
  '6': ['.##.', '#...', '###.', '#..#', '.##.'],
  '7': ['####', '...#', '..#.', '.#..', '.#..'],
  '8': ['.##.', '#..#', '.##.', '#..#', '.##.'],
  '9': ['.##.', '#..#', '.###', '...#', '.##.'],
  '.': ['.', '.', '.', '.', '#'],
  '-': ['...', '...', '###', '...', '...'],
  '/': ['...#', '..#.', '.#..', '#...', '....'],
  'A': ['.##.', '#..#', '####', '#..#', '#..#'],
  'B': ['###.', '#..#', '###.', '#..#', '###.'],
  'D': ['###.', '#..#', '#..#', '#..#', '###.'],
  'E': ['####', '#...', '###.', '#...', '####'],
  'H': ['#..#', '#..#', '####', '#..#', '#..#'],
  'L': ['#...', '#...', '#...', '#...', '####'],
  'M': ['#...#', '##.##', '#.#.#', '#...#', '#...#'],
  'P': ['###.', '#..#', '###.', '#...', '#...'],
  'S': ['.###', '#...', '.##.', '...#', '###.'],
  'Y': ['#...#', '.#.#.', '..#..', '..#..', '..#..'],
};

// ------------------------------------------------------------------ helpers

const num = (v, d = NaN) => {
  const n = parseFloat(v);
  return Number.isFinite(n) ? n : d;
};

const r2 = (n) => {
  const v = Math.round(n * 100) / 100;
  return Object.is(v, -0) ? '0' : String(v);
};

const esc = (s) => String(s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function hash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

function fmtValue(v) {
  // 124 -> "124", 0.903226 -> "0.903", 197.5 -> "197.5"
  return String(Math.round(v * 1000) / 1000);
}

function parseMeter(arg) {
  const m = String(arg).match(/(-?[\d.]+)\s*\/\s*([\d.]+)/);
  if (!m) return null;
  const n = parseFloat(m[1]), d = parseFloat(m[2]);
  return n > 0 && d > 0 ? [n, d] : null;
}

function parseScroll(arg) {
  // TJAPlayer3 allows complex scrolls like "1+2i"; only the real part matters here.
  const m = String(arg).trim().match(/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?/i);
  return m ? parseFloat(m[0]) : null;
}

function courseId(v) {
  const s = String(v ?? '').trim().toLowerCase();
  if (s in COURSE_IDS) return COURSE_IDS[s];
  const n = parseInt(s, 10);
  return Number.isFinite(n) ? n : 3;
}

// ------------------------------------------------------------------ decoding

/** Decode TJA bytes (ArrayBuffer / Uint8Array / Buffer). UTF-8 first, Shift_JIS fallback. */
export function decodeTJA(input) {
  if (typeof input === 'string') return input.replace(/^﻿/, '');
  const u8 = input instanceof ArrayBuffer ? new Uint8Array(input)
    : new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(u8).replace(/^﻿/, '');
  } catch {
    return new TextDecoder('shift_jis').decode(u8);
  }
}

// ------------------------------------------------------------------- parsing

/**
 * Split a TJA file into global headers and courses.
 * @returns {{ meta: Object, courses: Array<{id:number, name:string, level:number, headers:Object, bodies:Array<{player:string, lines:string[]}>}> }}
 */
export function parseTJA(text) {
  text = decodeTJA(text);
  const meta = {};
  const courses = [];
  let cur = null;
  let body = null;

  for (const raw of text.split(/\r\n|\r|\n/)) {
    const line = raw.replace(/\/\/.*$/, '').trim();
    if (!line) continue;
    if (body) {
      if (/^#END\b/i.test(line)) body = null;
      else body.lines.push(line);
      continue;
    }
    if (/^#START\b/i.test(line)) {
      if (!cur) { cur = { headers: {}, bodies: [] }; courses.push(cur); }
      body = { player: line.slice(6).trim().toUpperCase(), lines: [] };
      cur.bodies.push(body);
      continue;
    }
    const m = line.match(/^([A-Za-z0-9_]+)\s*:(.*)$/);
    if (!m) continue;
    const key = m[1].toUpperCase();
    const val = m[2].trim();
    if (key === 'COURSE') {
      if (!cur || cur.bodies.length || cur.headers.COURSE !== undefined) {
        cur = { headers: {}, bodies: [] };
        courses.push(cur);
      }
      cur.headers.COURSE = val;
    } else if (cur) {
      // A course header block that already has a chart: a new key starts the next block.
      if (cur.bodies.length) { cur = { headers: {}, bodies: [] }; courses.push(cur); }
      cur.headers[key] = val;
    } else {
      meta[key] = val;
    }
  }

  for (const c of courses) {
    const h = { ...meta, ...c.headers };
    c.id = courseId(h.COURSE ?? 'oni');
    c.name = COURSE_EN[c.id] ?? String(h.COURSE);
    c.level = Math.max(0, Math.round(num(h.LEVEL, 0)));
  }
  return { meta, courses: courses.filter((c) => c.bodies.length) };
}

function tokenize(lines) {
  const out = [];
  for (const line of lines) {
    if (line[0] === '#') {
      const sp = line.search(/\s/);
      const name = (sp < 0 ? line : line.slice(0, sp)).slice(1).toUpperCase();
      out.push({ cmd: name, arg: sp < 0 ? '' : line.slice(sp + 1).trim() });
      continue;
    }
    if (/^[A-Za-z0-9_]+\s*:/.test(line) && !/^[0-9A-Za-z]*,?$/.test(line)) continue; // stray header
    for (const ch of line) {
      if (ch === ',') out.push({ comma: true });
      else if (/[0-9A-Za-z]/.test(ch)) out.push({ note: ch.toUpperCase() });
    }
  }
  return out;
}

/** Keep only one branch (N / E / M) of every #BRANCHSTART block. */
function resolveBranches(tokens, want) {
  const out = [];
  let hasBranches = false;
  for (let i = 0; i < tokens.length;) {
    const t = tokens[i];
    if (t.cmd === 'BRANCHSTART') {
      hasBranches = true;
      const block = { pre: [], N: [], E: [], M: [] };
      let sec = 'pre';
      i++;
      while (i < tokens.length && tokens[i].cmd !== 'BRANCHEND' && tokens[i].cmd !== 'BRANCHSTART') {
        const c = tokens[i].cmd;
        if (c === 'N' || c === 'E' || c === 'M') sec = c;
        else block[sec].push(tokens[i]);
        i++;
      }
      if (tokens[i]?.cmd === 'BRANCHEND') i++;
      const pick = block[want].length ? block[want]
        : block.M.length ? block.M : block.E.length ? block.E : block.N;
      out.push(...block.pre, ...pick);
      continue;
    }
    if (!['N', 'E', 'M', 'BRANCHEND', 'SECTION', 'LEVELHOLD'].includes(t.cmd)) out.push(t);
    i++;
  }
  return { tokens: out, hasBranches };
}

function pickCourse(tja, want) {
  const list = tja.courses;
  if (!list.length) throw new Error('No #START…#END chart found in this TJA.');
  if (want == null || want === '') {
    return list.find((c) => c.id === 3) ?? list.find((c) => c.id === 4) ?? list[list.length - 1];
  }
  const id = courseId(want);
  const found = list.find((c) => c.id === id);
  if (!found) {
    throw new Error(`Course "${want}" not found. Available: ${list.map((c) => c.name).join(', ')}`);
  }
  return found;
}

/** List the courses of a TJA (for building a course picker). */
export function listCourses(tja) {
  if (typeof tja === 'string' || tja instanceof ArrayBuffer || ArrayBuffer.isView(tja)) tja = parseTJA(tja);
  return tja.courses.map((c) => ({ id: c.id, name: c.name, level: c.level, players: c.bodies.map((b) => b.player || 'single') }));
}

// ------------------------------------------------------------------- timing

/**
 * Build the timed chart model for one course.
 * Times are seconds of AUDIO time: measure 1 starts at -OFFSET.
 * @param {string|object} tja  TJA text or the result of parseTJA()
 * @param {{course?:string|number, branch?:'N'|'E'|'M', player?:string}} [opts]
 */
export function buildChart(tja, opts = {}) {
  if (typeof tja === 'string' || tja instanceof ArrayBuffer || ArrayBuffer.isView(tja)) tja = parseTJA(tja);
  const course = pickCourse(tja, opts.course);
  const H = { ...tja.meta, ...course.headers };
  const wantPlayer = String(opts.player ?? '').toUpperCase();
  const body = course.bodies.find((b) => b.player === wantPlayer)
    ?? course.bodies.find((b) => b.player === '' || b.player === 'P1')
    ?? course.bodies[0];
  const branch = String(opts.branch ?? 'M').toUpperCase()[0];
  const { tokens, hasBranches } = resolveBranches(tokenize(body.lines), 'NEM'.includes(branch) ? branch : 'M');

  const initialBpm = num(H.BPM, 120) > 0 ? num(H.BPM, 120) : 120;
  const offset = num(H.OFFSET, 0);
  let t = -offset || 0;   // avoid -0
  let bpm = initialBpm;
  let meter = [4, 4];
  let nextMeter = null;
  let nextBarline = null;
  let scroll = 1;
  let gogo = false;
  let barline = true;
  const measures = [];
  let raw = { chars: [], cmds: [] };

  const flush = () => {
    const at = new Map();
    for (const c of raw.cmds) {
      if (!at.has(c.idx)) at.set(c.idx, []);
      at.get(c.idx).push(c);
    }
    if (nextMeter) { meter = nextMeter; nextMeter = null; }
    if (nextBarline !== null) { barline = nextBarline; nextBarline = null; }
    for (const c of at.get(0) ?? []) {
      if (c.cmd === 'MEASURE') meter = parseMeter(c.arg) ?? meter;
      else if (c.cmd === 'BARLINEOFF') barline = false;
      else if (c.cmd === 'BARLINEON') barline = true;
    }
    const beats = 4 * meter[0] / meter[1];
    const n = raw.chars.length;
    const m = {
      index: measures.length, num: meter[0], den: meter[1], beats, barline,
      start: t, end: t, bpm, notes: [], events: [], points: [{ pos: 0, time: t }],
    };
    for (let k = 0; k <= n; k++) {
      const pos = n ? k / n : 0;
      for (const c of at.get(k) ?? []) {
        switch (c.cmd) {
          case 'BPMCHANGE': {
            const v = num(c.arg);
            if (v > 0 && v !== bpm) {
              bpm = v;
              m.points.push({ pos, time: t });
              m.events.push({ pos, time: t, kind: 'bpm', value: v });
            }
            break;
          }
          case 'SCROLL': {
            const v = parseScroll(c.arg);
            if (v !== null && v !== scroll) {
              scroll = v;
              m.events.push({ pos, time: t, kind: 'scroll', value: v });
            }
            break;
          }
          case 'DELAY': {
            const d = num(c.arg, 0);
            if (d) {
              m.points.push({ pos, time: t });
              m.events.push({ pos, time: t, kind: 'delay', value: d });
              t += d;
              m.points.push({ pos, time: t });
            }
            break;
          }
          case 'GOGOSTART':
            if (!gogo) { gogo = true; m.events.push({ pos, time: t, kind: 'gogo', value: true }); }
            break;
          case 'GOGOEND':
            if (gogo) { gogo = false; m.events.push({ pos, time: t, kind: 'gogo', value: false }); }
            break;
          case 'MEASURE':
            if (k > 0) nextMeter = parseMeter(c.arg) ?? nextMeter;
            break;
          case 'BARLINEOFF':
            if (k > 0) nextBarline = false;
            break;
          case 'BARLINEON':
            if (k > 0) nextBarline = true;
            break;
          default:
        }
      }
      if (k < n) {
        const ch = raw.chars[k];
        if (ch !== '0') m.notes.push({ pos: k / n, time: t, ch });
        t += (beats / n) * 60 / bpm;
      }
    }
    if (n === 0) t += beats * 60 / bpm;
    m.points.push({ pos: 1, time: t });
    m.end = t;
    measures.push(m);
    raw = { chars: [], cmds: [] };
  };

  for (const tok of tokens) {
    if (tok.comma) flush();
    else if (tok.note) raw.chars.push(tok.note);
    else raw.cmds.push({ idx: raw.chars.length, cmd: tok.cmd, arg: tok.arg });
  }
  if (raw.chars.length) flush(); // last measure without a trailing comma

  if (!measures.length) throw new Error('The chart has no measures.');

  // ---- notes -> drawable objects
  const balloonKey = hasBranches ? { N: 'BALLOONNOR', E: 'BALLOONEXP', M: 'BALLOONMAS' }[branch] : null;
  const balloonList = String((balloonKey && H[balloonKey]) || H.BALLOON || '')
    .split(/[,\s]+/).filter(Boolean).map((s) => parseInt(s, 10));
  let balloonIdx = 0;
  const objects = [];
  let open = null;
  const close = (at) => { open.end = at; open = null; };

  for (const m of measures) {
    for (const nt of m.notes) {
      const at = { mi: m.index, pos: nt.pos, time: nt.time };
      const ch = nt.ch;
      if (ch === '8') { if (open) close(at); continue; }
      if (ch === 'F') continue; // ADLib: invisible
      if (open) close(at);
      const add = (o) => { const obj = { ...at, ...o }; objects.push(obj); return obj; };
      switch (ch) {
        case '1': add({ type: 'don', big: false, code: 1 }); break;
        case '2': add({ type: 'ka', big: false, code: 2 }); break;
        case '3': case 'A': add({ type: 'don', big: true, code: 3 }); break;
        case '4': case 'B': add({ type: 'ka', big: true, code: 4 }); break;
        case 'C': add({ type: 'bomb', big: false, code: 0 }); break;
        case 'G': add({ type: 'purple', big: true, code: 5 }); break;
        case '5': case 'I': open = add({ type: 'roll', big: false, code: 6 }); break;
        case '6': case 'H': open = add({ type: 'roll', big: true, code: 7 }); break;
        case '7': case '9': case 'D': {
          const count = balloonList[balloonIdx++];
          open = add({ type: 'balloon', big: ch === '9', code: 8, count: Number.isFinite(count) ? count : null });
          break;
        }
        default:
      }
    }
  }
  const last = measures[measures.length - 1];
  if (open) close({ mi: last.index, pos: 1, time: last.end });

  const hits = buildHits(measures, objects, opts);

  return {
    title: H.TITLE ?? '',
    subtitle: (H.SUBTITLE ?? '').replace(/^(--|\+\+)/, ''),
    course: course.name,
    courseId: course.id,
    level: course.level,
    branch: hasBranches ? branch : null,
    bpm: initialBpm,
    offset,
    start: -offset || 0,
    end: last.end,
    measures,
    objects,
    hits,
  };
}

/**
 * Sound events for auto-play hit sounds: [time, kind] sorted by time, kind 1 = don, 2 = ka.
 * Rolls, big rolls and balloons are drummed as dons every 1/rollDivision of a quarter note
 * (default 4: sixteenth notes) at the BPM in force, following BPM changes and #DELAY inside the roll.
 * A balloon stops once its BALLOON count is reached. Ticks closer than 1/30 s are thinned out.
 */
function buildHits(measures, objects, opts = {}) {
  const div = opts.rollDivision > 0 ? opts.rollDivision : 4;
  const minGap = 1 / 30;
  let beat = 0;
  for (const m of measures) { m.beat0 = beat; beat += m.beats; }
  const total = beat;
  const beatOf = (mi, pos) => measures[mi].beat0 + pos * measures[mi].beats;
  const timeAtBeat = (b) => {
    if (b >= total) return measures[measures.length - 1].end;
    let lo = 0, hi = measures.length - 1;
    while (lo < hi) { // last measure with beat0 <= b
      const mid = (lo + hi + 1) >> 1;
      if (measures[mid].beat0 <= b) lo = mid; else hi = mid - 1;
    }
    const m = measures[lo];
    const pos = m.beats ? (b - m.beat0) / m.beats : 0;
    const pts = m.points;
    let i = 0;
    while (i + 1 < pts.length && pts[i + 1].pos <= pos) i++; // last point at or before pos (after a delay)
    const a = pts[i], c = pts[i + 1];
    if (!c || c.pos <= a.pos) return a.time;
    return a.time + (c.time - a.time) * ((pos - a.pos) / (c.pos - a.pos));
  };

  const hits = [];
  for (const o of objects) {
    if (o.type === 'don' || o.type === 'purple') hits.push([o.time, 1]);
    else if (o.type === 'ka') hits.push([o.time, 2]);
    else if (o.end) {
      const b0 = beatOf(o.mi, o.pos);
      const b1 = beatOf(o.end.mi, o.end.pos);
      const limit = o.type === 'balloon' && o.count > 0 ? o.count : Infinity;
      let n = 0, lastT = -Infinity;
      for (let k = 0; n < limit; k++) {
        const b = b0 + k / div;
        if (b >= b1 - 1e-9) break;
        const t = timeAtBeat(b);
        if (t - lastT < minGap) continue;
        hits.push([t, 1]);
        lastT = t; n++;
      }
    }
  }
  hits.sort((p, q) => p[0] - q[0]);
  return hits;
}

// -------------------------------------------------------------------- layout

function layout(chart, o) {
  const maxW = o.beatsPerRow * PX_PER_BEAT;
  const breaks = new Set((o.rowBreaks ?? []).map(Number));
  const rows = [];
  let row = null;
  for (const m of chart.measures) {
    const w = m.beats * PX_PER_BEAT;
    if (!row || breaks.has(m.index + 1) || (row.measures.length && row.w + w > maxW + 1e-6)) {
      row = { index: rows.length, measures: [], w: 0 };
      rows.push(row);
    }
    m.row = row.index;
    m.x = MARGIN + row.w;
    m.w = w;
    row.w += w;
    row.measures.push(m);
  }
  const top = o.header ? 96 : 40;
  for (const r of rows) {
    r.y = top + r.index * ROW_PITCH;
    r.laneEnd = MARGIN + r.w + MARGIN;
    r.startPos = r.measures[0].index;
    r.endPos = r.measures[r.measures.length - 1].index + 1;
  }
  const width = Math.max(...rows.map((r) => r.laneEnd), MARGIN * 2 + maxW);
  const height = rows[rows.length - 1].y + LANE_HALF + 8;
  return { rows, width, height, top };
}

const xOf = (chart, mi, pos) => {
  const m = chart.measures[mi];
  return m.x + pos * m.w;
};

// ------------------------------------------------------------------ drawing

function pixelText(str, x, y) {
  let d = '';
  let cx = Math.round(x);
  y = Math.round(y);
  for (const ch of String(str).toUpperCase()) {
    const g = FONT[ch];
    if (!g) { cx += 3; continue; }
    g.forEach((rowBits, ry) => {
      for (let c = 0; c < rowBits.length;) {
        if (rowBits[c] !== '#') { c++; continue; }
        let len = 0;
        while (rowBits[c + len] === '#') len++;
        d += `M${cx + c} ${y + ry}h${len}v1h${-len}z`;
        c += len;
      }
    });
    cx += g[0].length + 1;
  }
  return { d, width: Math.max(0, cx - Math.round(x) - 1) };
}

function textWidth(str) {
  let w = 0;
  for (const ch of String(str).toUpperCase()) w += (FONT[ch] ? FONT[ch][0].length : 2) + 1;
  return Math.max(0, w - 1);
}

/** Stadium (rounded bar) path from x0 to x1 (outer edges), centre cy, radius r. */
function barPath(x0, x1, cy, r, roundL, roundR) {
  const a = roundL ? x0 + r : x0;
  const b = roundR ? x1 - r : x1;
  let d = `M${r2(a)} ${r2(cy - r)}H${r2(Math.max(a, b))}`;
  d += roundR ? `A${r} ${r} 0 0 1 ${r2(Math.max(a, b))} ${r2(cy + r)}` : `V${r2(cy + r)}`;
  d += `H${r2(a)}`;
  d += roundL ? `A${r} ${r} 0 0 1 ${r2(a)} ${r2(cy - r)}` : `V${r2(cy - r)}`;
  return `${d}Z`;
}

const NOTE_LAYERS = {
  small: [[9, 'url(#OUT)'], [8, '#b4b4b4'], [7, null]],
  big: [[12, 'url(#OUT)'], [11, '#b4b4b4'], [10, '#fbfbfb'], [9, null]],
};

function noteDef(id, color, big) {
  const layers = big ? NOTE_LAYERS.big : NOTE_LAYERS.small;
  return `<g id="${id}">${layers.map(([r, f]) => `<circle r="${r}" fill="${f ?? color}"/>`).join('')}</g>`;
}

function rollSegments(chart, L, obj) {
  // A roll may span several rows: one segment per row.
  const segs = [];
  const s = { mi: obj.mi, pos: obj.pos };
  const e = obj.end;
  const sRow = chart.measures[s.mi].row;
  // the end can sit exactly at the start of a measure on the next row: keep it on the previous row
  let eRow = chart.measures[e.mi].row;
  let ex = xOf(chart, e.mi, e.pos);
  if (e.pos === 0 && e.mi > s.mi) {
    const prev = chart.measures[e.mi - 1];
    if (prev.row !== eRow) { eRow = prev.row; ex = prev.x + prev.w; }
  }
  for (let r = sRow; r <= eRow; r++) {
    const row = L.rows[r];
    segs.push({
      row,
      x0: r === sRow ? xOf(chart, s.mi, s.pos) : 0,
      x1: r === eRow ? ex : row.laneEnd,
      head: r === sRow,
      tail: r === eRow,
    });
  }
  return segs;
}

function drawRoll(chart, L, obj, P) {
  const big = obj.big;
  const R = obj.type === 'balloon' ? 9 : big ? 12 : 9;
  const color = obj.type === 'balloon' ? COLORS.balloon : COLORS.roll;
  const layers = R === 12 ? NOTE_LAYERS.big : NOTE_LAYERS.small;
  let out = '';
  for (const s of rollSegments(chart, L, obj)) {
    const cy = s.row.y;
    const left = s.head ? s.x0 - R : s.x0;
    // the reference style ends every roll body 8px past the end note, whatever its size
    const right = s.tail ? Math.max(s.x1 + 8, left + 2 * R) : s.x1;
    for (const [r, fill] of layers) {
      const inset = R - r;
      out += `<path d="${barPath(s.head ? left + inset : left, s.tail ? right - inset : right, cy, r, s.head, s.tail)}" fill="${fill ? fill.replace('OUT', `${P}-out`) : color}"/>`;
    }
    if (obj.type === 'balloon' && s.head) {
      const hr = big ? 13 : 10;
      const cx = s.x0;
      out += `<g transform="translate(${r2(cx)} ${cy})">`;
      out += `<path d="M${-hr - 4} -4L${-hr + 3} -2V2L${-hr - 4} 4Z" fill="#ff9c00" stroke="#4a3000" stroke-width=".8" stroke-opacity=".6"/>`;
      out += `<circle r="${hr}" fill="url(#${P}-out)"/><circle r="${hr - 1}" fill="url(#${P}-bal)"/>`;
      if (obj.count != null) {
        const label = String(obj.count);
        const w = textWidth(label);
        out += `<path d="${pixelText(label, -w / 2, -2.5).d}" fill="#000"/>`;
      }
      out += '</g>';
    }
  }
  return out;
}

// ------------------------------------------------------------------- render

/**
 * Render a TJA (text / parsed / built chart) to an SVG string.
 * @param {string|object} input  TJA text, parseTJA() result or buildChart() result
 * @param {object} [opts]
 * @param {string|number} [opts.course]   'easy'|'normal'|'hard'|'oni'|'edit' or 0-4 (default oni)
 * @param {'N'|'E'|'M'} [opts.branch]     branch to draw when the chart has branches (default M)
 * @param {string} [opts.player]          'P1' / 'P2' for STYLE:Double charts
 * @param {number} [opts.beatsPerRow=16]  row width in quarter notes (16 = four 4/4 measures)
 * @param {number[]} [opts.rowBreaks]     measure numbers (1-based) that must start a new row
 * @param {boolean} [opts.header=true]    draw title + difficulty
 * @param {boolean} [opts.cursor=true]    include the time cursor and played-area veil
 * @param {number} [opts.time]            initial time (seconds) written as --t
 * @param {string} [opts.id]              id of the <svg> (also prefixes internal ids)
 */
export function renderSVG(input, opts = {}) {
  const chart = input && input.measures ? input : buildChart(input, opts);
  const o = { beatsPerRow: 16, rowBreaks: [], header: true, cursor: true, ...opts };
  const L = layout(chart, o);
  const P = o.id ?? `tja-${hash(`${chart.title}|${chart.course}|${chart.measures.length}|${chart.objects.length}|${chart.end}`)}`;
  const { rows, width, height } = L;
  const out = [];
  const push = (s) => out.push(s);

  // ---- timeline points [time, x, y]
  const pts = [];
  for (const m of chart.measures) {
    const y = rows[m.row].y;
    for (const p of m.points) {
      const x = m.x + p.pos * m.w;
      const prev = pts[pts.length - 1];
      if (prev && prev[0] === p.time && prev[1] === x && prev[2] === y) continue;
      pts.push([p.time, x, y]);
    }
  }
  const t0 = Math.min(0, pts[0][0]);
  if (pts[0][0] > t0) pts.unshift([t0, pts[0][1], pts[0][2]]);

  // ---- header + defs
  push(`<svg xmlns="http://www.w3.org/2000/svg" id="${P}" class="tja-chart" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"`
    + `${o.time != null ? ` style="--t:${o.time}"` : ''} data-start="${chart.start}" data-end="${chart.end}">`);
  push(`<title>${esc(chart.title)} — ${esc(chart.course)} ★${chart.level}</title>`);

  if (o.cursor) {
    // keyframe offsets must be strictly increasing: a row jump (two points at the same
    // time) is spread over 0.1 ms, far below what a frame can show.
    const kt = [];
    for (const [t] of pts) kt.push(Math.max(t, kt.length ? kt[kt.length - 1] + 1e-4 : -Infinity));
    const kdur = Math.max(kt[kt.length - 1] - t0, 0.001);
    const kf = pts.map(([, x, y], i) => {
      const pct = ((kt[i] - t0) / kdur) * 100;
      return `${pct.toFixed(8).replace(/\.?0+$/, '')}%{transform:translate(${r2(x)}px,${r2(y)}px)}`;
    });
    push('<style>'
      + `#${P}-cursor{animation:${P}-move ${kdur.toFixed(6)}s linear both paused;`
      + `animation-delay:calc((${t0} - var(--t, 0)) * 1s);will-change:transform}`
      + `@keyframes ${P}-move{${kf.join('')}}`
      + `#${P} .tja-played{fill:var(--tja-played-color,#cccccc);fill-opacity:var(--tja-played-opacity,.6)}`
      + `#${P} .tja-cursor-line{fill:var(--tja-cursor-color,#00b853)}`
      + `#${P} .tja-cursor-edge{fill:var(--tja-cursor-edge,#ffffff)}`
      + '</style>');
  }

  push('<defs>');
  push(`<radialGradient id="${P}-out"><stop offset="0" stop-color="#000" stop-opacity=".64"/><stop offset="1" stop-color="#000" stop-opacity=".64"/></radialGradient>`);
  push(`<radialGradient id="${P}-bal" cx=".62" cy=".45" r=".7"><stop offset="0" stop-color="#ffe29a"/><stop offset=".55" stop-color="#ffbf43"/><stop offset="1" stop-color="#f08a00"/></radialGradient>`);
  const fixOut = (s) => s.replace(/url\(#OUT\)/g, `url(#${P}-out)`);
  push(fixOut(noteDef(`${P}-d`, COLORS.don, false)));
  push(fixOut(noteDef(`${P}-k`, COLORS.ka, false)));
  push(fixOut(noteDef(`${P}-D`, COLORS.don, true)));
  push(fixOut(noteDef(`${P}-K`, COLORS.ka, true)));
  push(fixOut(noteDef(`${P}-G`, COLORS.purple, true)));
  push(fixOut(noteDef(`${P}-x`, COLORS.bomb, false)));
  if (o.cursor) {
    push(`<clipPath id="${P}-clip"><rect x="0" y="${rows[0].y - BAND_TOP - 10}" width="${width}" height="${height}"/></clipPath>`);
  }
  push('</defs>');

  push(`<rect width="${width}" height="${height}" fill="${COLORS.bg}"/>`);

  if (o.header) {
    const level = chart.level;
    const stars = '★'.repeat(level) + '☆'.repeat(Math.max(0, 10 - level));
    const courseLabel = COURSE_JA[chart.courseId] ?? chart.course;
    const branchLabel = chart.branch ? `  [${{ N: '普通', E: '玄人', M: '達人' }[chart.branch]}譜面]` : '';
    push(`<g font-family="'Hiragino Kaku Gothic ProN','Hiragino Sans','Noto Sans JP','Noto Sans CJK JP','Yu Gothic',Meiryo,sans-serif" fill="#000">`);
    push(`<text x="13" y="27" font-size="20">${esc(chart.title)}</text>`);
    push(`<text x="9" y="54" font-size="17">${esc(courseLabel)} ${stars}${esc(branchLabel)}</text>`);
    push('</g>');
  }

  // ---- gogo intervals in "global position" (measure index + fraction)
  const gogo = [];
  let gStart = null;
  for (const m of chart.measures) {
    for (const e of m.events) {
      if (e.kind !== 'gogo') continue;
      if (e.value) gStart = m.index + e.pos;
      else if (gStart !== null) { gogo.push([gStart, m.index + e.pos]); gStart = null; }
    }
  }
  if (gStart !== null) gogo.push([gStart, chart.measures.length]);
  const xOfGlobal = (g) => {
    const mi = Math.min(Math.floor(g), chart.measures.length - 1);
    return xOf(chart, mi, g - mi);
  };

  // ---- rows: gogo band, lane, grid, barlines, numbers, labels
  let barPathD = '';
  let gridHalf = '';
  let gridBeat = '';
  let numbers = '';
  const labels = { bpm: '', scroll: '', delay: '' };
  push('<g shape-rendering="crispEdges">');
  for (const row of rows) {
    const c = row.y;
    for (const [a, b] of gogo) {
      if (!(a < row.endPos && b > row.startPos)) continue;
      const xa = a <= row.startPos ? 0 : xOfGlobal(a);
      const xb = b >= row.endPos ? row.laneEnd : xOfGlobal(b);
      if (xb > xa) push(`<rect x="${r2(xa)}" y="${c - BAND_TOP}" width="${r2(xb - xa)}" height="${BAND_TOP - LANE_HALF}" fill="${COLORS.gogo}"/>`);
    }
    const W = row.laneEnd;
    push(`<rect x="0" y="${c - 16}" width="${W}" height="32" fill="#000"/>`
      + `<rect x="0" y="${c - 14}" width="${W}" height="28" fill="#fff"/>`
      + `<rect x="0" y="${c - 12}" width="${W}" height="24" fill="#d4d4d4"/>`
      + `<rect x="0" y="${c - 11}" width="${W}" height="22" fill="#aaaaaa"/>`
      + `<rect x="0" y="${c - 10}" width="${W}" height="20" fill="#808080"/>`);

    // grid lines every 8th note, stronger on beats
    for (const m of row.measures) {
      const halves = Math.ceil(m.beats * 2 - 1e-9);
      for (let k = m.barline ? 1 : 0; k < halves; k++) {
        const x = m.x + k * (PX_PER_BEAT / 2);
        const d = `M${r2(x - 1)} ${c - 16}h2v32h-2z`;
        if (k % 2 === 0) gridBeat += d; else gridHalf += d;
      }
      if (m.barline) barPathD += `M${r2(m.x - 1)} ${c - BAND_TOP}h2v${BAND_TOP + LANE_HALF}h-2z`;
      numbers += pixelText(String(m.index + 1), m.x + 2, c - 21).d;
    }
    const lastM = row.measures[row.measures.length - 1];
    const next = chart.measures[lastM.index + 1];
    if (!next || next.barline) {
      barPathD += `M${r2(lastM.x + lastM.w - 1)} ${c - BAND_TOP}h2v${BAND_TOP + LANE_HALF}h-2z`;
    }

    // labels: BPM / HS / DELAY, pushed right so they never overlap
    const evs = [];
    for (const m of row.measures) {
      if (m.index === 0 && !m.events.some((e) => e.kind === 'bpm' && e.pos === 0)) {
        evs.push({ x: m.x, kind: 'bpm', text: `BPM${fmtValue(chart.bpm)}` });
      }
      for (const e of m.events) {
        if (e.kind === 'bpm') evs.push({ x: m.x + e.pos * m.w, kind: 'bpm', text: `BPM${fmtValue(e.value)}` });
        else if (e.kind === 'scroll') evs.push({ x: m.x + e.pos * m.w, kind: 'scroll', text: `HS${fmtValue(e.value)}` });
        else if (e.kind === 'delay') evs.push({ x: m.x + e.pos * m.w, kind: 'delay', text: `DELAY${fmtValue(e.value)}` });
      }
    }
    evs.sort((p, q) => p.x - q.x);
    let cursorX = -Infinity;
    for (const e of evs) {
      const x = Math.max(Math.round(e.x + 2), cursorX + 3);
      const { d, width: w } = pixelText(e.text, x, c - 28);
      labels[e.kind] += d;
      cursorX = x + w;
    }
  }
  push(`<path d="${gridHalf}" fill="#fff" fill-opacity=".25"/>`);
  push(`<path d="${gridBeat}" fill="#fff" fill-opacity=".5"/>`);
  push(`<path d="${barPathD}" fill="#fff"/>`);
  push(`<path d="${numbers}" fill="${COLORS.measureNo}"/>`);
  for (const k of ['bpm', 'scroll', 'delay']) if (labels[k]) push(`<path class="tja-label-${k}" d="${labels[k]}" fill="${COLORS[k]}"/>`);
  push('</g>');

  // ---- notes: later notes first so earlier ones sit on top (as in the game)
  push('<g class="tja-notes">');
  const ref = { don: ['d', 'D'], ka: ['k', 'K'], purple: ['G', 'G'], bomb: ['x', 'x'] };
  for (let i = chart.objects.length - 1; i >= 0; i--) {
    const obj = chart.objects[i];
    if (obj.type === 'roll' || obj.type === 'balloon') {
      push(drawRoll(chart, L, obj, P));
    } else {
      const m = chart.measures[obj.mi];
      const id = ref[obj.type][obj.big ? 1 : 0];
      push(`<use href="#${P}-${id}" x="${r2(m.x + obj.pos * m.w)}" y="${rows[m.row].y}"/>`);
    }
  }
  push('</g>');

  // ---- time layer: one translated group = cursor + "played" veil
  if (o.cursor) {
    const big = 100000;
    push(`<g clip-path="url(#${P}-clip)" pointer-events="none">`);
    push(`<g id="${P}-cursor" class="tja-cursor" transform="translate(${r2(pts[0][1])} ${r2(pts[0][2])})">`);
    // veil over finished rows (everything above this row's band) and over the played part of this row
    push(`<rect class="tja-played" x="${-big}" y="${-big}" width="${2 * big}" height="${big - BAND_TOP - 2}"/>`);
    push(`<rect class="tja-played" x="${-big}" y="${-BAND_TOP - 2}" width="${big}" height="${BAND_TOP + 2 + LANE_HALF + 8}"/>`);
    push(`<rect class="tja-cursor-edge" x="-2.5" y="${-BAND_TOP - 2}" width="5" height="${BAND_TOP + LANE_HALF + 6}" fill-opacity=".85"/>`);
    push(`<rect class="tja-cursor-line" x="-1.5" y="${-BAND_TOP - 1}" width="3" height="${BAND_TOP + LANE_HALF + 4}"/>`);
    push(`<path class="tja-cursor-line" d="M-6 ${-BAND_TOP - 9}h12l-6 8z"/>`);
    push('</g></g>');
  }

  // ---- machine-readable timeline for the runtime (attach())
  const data = {
    v: 1,
    t0,
    start: chart.start,
    end: chart.end,
    // times keep full precision so a note exactly on a row jump resolves to the new row
    pts,
    rows: rows.map((r) => [r.y, r.laneEnd]),
    measures: chart.measures.map((m) => [m.start, m.end, m.row, m.x, m.w]),
    notes: o.embedNotes === false ? [] : chart.objects.map((n) => (n.end ? [n.time, n.code, n.end.time] : [n.time, n.code])),
    // sound events for hit sounds: [time, 1 = don | 2 = ka]; rolls already expanded
    hits: o.embedNotes === false ? [] : (chart.hits ?? buildHits(chart.measures, chart.objects, o)),
  };
  push(`<metadata class="tja-data">${esc(JSON.stringify(data))}</metadata>`);
  push('</svg>');
  return out.join('');
}

// ------------------------------------------------------------------ runtime

/** Read the embedded timeline of a rendered SVG and return pure time<->position helpers. */
export function timeline(data) {
  const pts = data.pts;
  const rows = data.rows;
  /** Position of the cursor at audio time t (seconds). */
  const posAt = (t) => {
    let lo = 0, hi = pts.length - 1;
    if (!(t >= pts[0][0])) return { x: pts[0][1], y: pts[0][2], row: rowIndex(pts[0][2]) };
    while (lo < hi) {                // last point with time <= t
      const mid = (lo + hi + 1) >> 1;
      if (pts[mid][0] <= t) lo = mid; else hi = mid - 1;
    }
    const a = pts[lo], b = pts[lo + 1];
    let x = a[1];
    if (b && b[2] === a[2] && b[0] > a[0]) x = a[1] + (b[1] - a[1]) * ((t - a[0]) / (b[0] - a[0]));
    return { x, y: a[2], row: rowIndex(a[2]) };
  };
  const rowIndex = (y) => {
    let lo = 0, hi = rows.length - 1;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (rows[mid][0] < y) lo = mid + 1; else hi = mid; }
    return lo;
  };
  /** Audio time at a point of the chart (SVG user units), or null outside the lanes. */
  const timeAtPoint = (x, y) => {
    let best = null;
    for (let r = 0; r < rows.length; r++) {
      if (Math.abs(rows[r][0] - y) <= ROW_PITCH / 2) { best = r; break; }
    }
    if (best === null) return null;
    const ry = rows[best][0];
    let first = null, lastSeg = null;
    for (let i = 0; i + 1 < pts.length; i++) {
      const a = pts[i], b = pts[i + 1];
      if (a[2] !== ry || b[2] !== ry || b[1] <= a[1]) continue;
      if (!first) first = a;
      lastSeg = b;
      if (x >= a[1] && x <= b[1]) return a[0] + (b[0] - a[0]) * ((x - a[1]) / (b[1] - a[1]));
    }
    if (first && x < first[1]) return first[0];
    if (lastSeg && x > lastSeg[1]) return lastSeg[0];
    return null;
  };
  return { posAt, timeAtPoint, start: data.start, end: data.end, t0: data.t0, notes: data.notes, hits: data.hits ?? [], rows };
}

/**
 * Bind to a rendered SVG element (inline in the page).
 * @param {SVGSVGElement} svg
 * @param {{mode?:'js'|'css'}} [opts]  'js' (default) sets the transform directly each call;
 *        'css' only writes --t and lets the embedded CSS animation place the cursor.
 */
export function attach(svg, opts = {}) {
  const meta = svg.querySelector('metadata.tja-data');
  if (!meta) throw new Error('This SVG was not produced by tja-svg (no timeline metadata).');
  const data = JSON.parse(meta.textContent);
  const tl = timeline(data);
  const cursor = svg.querySelector('.tja-cursor');
  const mode = opts.mode ?? 'js';
  if (cursor && mode === 'js') cursor.style.animation = 'none';
  let current = NaN;
  let lastPos = tl.posAt(data.start);

  /** Move the cursor to audio time t (seconds). Returns {x, y, row}. */
  const setTime = (t) => {
    current = t;
    if (mode === 'css') {
      svg.style.setProperty('--t', String(t));
      lastPos = tl.posAt(t);
      return lastPos;
    }
    lastPos = tl.posAt(t);
    if (cursor) cursor.style.transform = `translate(${lastPos.x}px,${lastPos.y}px)`;
    return lastPos;
  };

  /** Convert a mouse/pointer event to SVG user coordinates. */
  const clientToSvg = (evt) => {
    const pt = svg.createSVGPoint();
    pt.x = evt.clientX; pt.y = evt.clientY;
    const p = pt.matrixTransform(svg.getScreenCTM().inverse());
    return { x: p.x, y: p.y };
  };

  /** Audio time under a pointer event, or null. */
  const timeAtEvent = (evt) => {
    const p = clientToSvg(evt);
    return tl.timeAtPoint(p.x, p.y);
  };

  /**
   * Drive the cursor from any clock: fn(now) must return the current audio time in seconds
   * (now = performance.now() of this frame). Returns a stop() function.
   * @param {Function} fn
   * @param {{onFrame?:Function, hitSounds?:object, isPlaying?:()=>boolean, rate?:()=>number}} [o]
   *        hitSounds: an engine from createHitSounds(), fed the same time as the cursor.
   */
  const syncToClock = (fn, { onFrame, hitSounds, isPlaying, rate } = {}) => {
    let raf = 0;
    const loop = () => {
      const wall = performance.now();
      const t = fn(wall);
      const pos = setTime(t);
      if (hitSounds) {
        hitSounds.update(tl.hits, t, { playing: isPlaying ? isPlaying() : true, rate: rate ? rate() : 1, wall });
      }
      if (onFrame) onFrame(t, pos);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => { cancelAnimationFrame(raf); if (hitSounds) hitSounds.stop(); };
  };

  /**
   * Follow an HTMLMediaElement. audio.currentTime is updated coarsely by some browsers,
   * so between updates the time is extrapolated with performance.now().
   * @param {HTMLMediaElement} media
   * @param {{offset?:number, onFrame?:Function, hitSounds?:object}} [o] offset: seconds added to the
   *        media time (positive = cursor and hit sounds earlier), to compensate output latency.
   */
  const syncToAudio = (media, { offset = 0, onFrame, hitSounds } = {}) => {
    let anchorMedia = media.currentTime;
    let anchorWall = performance.now();
    let running = 0; // currentTime updates in a row that advanced at the playback rate (2 = running)
    const clock = (now) => {
      const ct = media.currentTime;
      if (media.paused || media.seeking) {
        running = 0; anchorMedia = ct; anchorWall = now;
        return ct + offset;
      }
      if (ct !== anchorMedia) {
        // right after play() the media clock stands still, then creeps, until output has started
        const speed = (ct - anchorMedia) / ((now - anchorWall) / 1000) / (media.playbackRate || 1);
        if (running < 2) running = speed > 0.6 && speed < 1.6 ? running + 1 : 0;
        anchorMedia = ct; anchorWall = now;
        return ct + offset;
      }
      if (running < 2) return ct + offset; // do not run ahead of a clock that is not running yet
      const predicted = anchorMedia + ((now - anchorWall) / 1000) * media.playbackRate;
      return Math.min(predicted, ct + 0.25) + offset; // never drift far if the media stalls
    };
    return syncToClock(clock, {
      onFrame,
      hitSounds,
      isPlaying: () => running >= 2 && !media.paused && !media.seeking && !media.ended && media.readyState >= 3,
      rate: () => media.playbackRate,
    });
  };

  return {
    svg, data, setTime, clientToSvg, timeAtEvent, syncToClock, syncToAudio,
    posAt: tl.posAt, timeAtPoint: tl.timeAtPoint,
    get time() { return current; },
    get position() { return lastPos; },
    start: tl.start, end: tl.end, notes: tl.notes, hits: tl.hits,
  };
}

// --------------------------------------------------------------- hit sounds

function synthBuffer(ctx, seconds, fill) {
  const sr = ctx.sampleRate;
  const buf = ctx.createBuffer(1, Math.floor(sr * seconds), sr);
  const d = buf.getChannelData(0);
  let seed = 22222;
  const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 2147483648 - 1; };
  fill(d, sr, rnd);
  let peak = 0;
  for (let i = 0; i < d.length; i++) peak = Math.max(peak, Math.abs(d[i]));
  if (peak) for (let i = 0; i < d.length; i++) d[i] *= 0.9 / peak;
  return buf;
}

/** "Don": a low drum-head thump with a falling pitch. */
function synthDon(ctx) {
  return synthBuffer(ctx, 0.3, (d, sr, rnd) => {
    let ph = 0, lp = 0;
    for (let i = 0; i < d.length; i++) {
      const t = i / sr;
      ph += (2 * Math.PI * (62 + 118 * Math.exp(-t * 34))) / sr;
      lp += (rnd() - lp) * 0.18;
      const body = Math.sin(ph) * Math.exp(-t * 11) + 0.3 * Math.sin(2.31 * ph) * Math.exp(-t * 32);
      d[i] = (body + lp * 0.9 * Math.exp(-t * 85)) * (1 - Math.exp(-t * 2500));
    }
  });
}

/** "Ka": a short, bright rim click. */
function synthKa(ctx) {
  return synthBuffer(ctx, 0.1, (d, sr, rnd) => {
    let hp = 0, prev = 0;
    for (let i = 0; i < d.length; i++) {
      const t = i / sr;
      const n = rnd();
      hp = 0.72 * (hp + n - prev); prev = n;
      const w = 2 * Math.PI * t;
      const tone = (Math.sin(w * 1650) + 0.6 * Math.sin(w * 2650) + 0.3 * Math.sin(w * 4300)) * Math.exp(-t * 62);
      d[i] = (0.8 * tone + 0.9 * hp * Math.exp(-t * 95)) * (1 - Math.exp(-t * 5000));
    }
  });
}

/**
 * Auto-play hit sounds ("don" / "ka", rolls drummed as dons) scheduled with Web Audio so they land
 * on the beat, not on the next animation frame. Feed it from syncToAudio / syncToClock:
 *
 *   const se = createHitSounds();
 *   playButton.onclick = () => { se.unlock(); audio.play(); };   // unlock needs a user gesture
 *   view.syncToAudio(audio, { hitSounds: se });
 *   se.enabled = false;                                          // switch off at any time
 *
 * @param {{enabled?:boolean, volume?:number, context?:AudioContext, lookahead?:number,
 *          onSchedule?:(e:{time:number, kind:number, when:number})=>void}} [opts]
 *        onSchedule is called for every hit queued: chart time, kind (1 don / 2 ka), AudioContext time.
 */
export function createHitSounds(opts = {}) {
  let ctx = opts.context ?? null;
  let master = null;
  let buffers = null;
  let enabled = opts.enabled ?? true;
  let volume = opts.volume ?? 0.8;
  const lookahead = opts.lookahead ?? 0.12;
  let voices = [];
  let next = null;       // index of the next unscheduled hit, null = not scheduling
  let lastHits = null;
  let kRef = null;       // smoothed: context time = kRef + chartTime / rate
  let kPrev = null;      // raw value of the previous frame
  let steady = 0;        // consecutive frames with a steady clock mapping
  let lastRate = 1;

  const ensure = () => {
    if (!ctx) {
      const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
      if (!AC) return null;
      ctx = new AC({ latencyHint: 'interactive' });
    }
    if (!buffers) {
      buffers = { 1: synthDon(ctx), 2: synthKa(ctx) };
      master = ctx.createGain();
      master.gain.value = volume;
      master.connect(ctx.destination);
    }
    return ctx;
  };

  // context time of the sample being heard at performance.now() == wall
  const heardAt = (wall) => {
    const ts = typeof ctx.getOutputTimestamp === 'function' ? ctx.getOutputTimestamp() : null;
    if (ts && ts.contextTime > 0 && ts.performanceTime > 0) return ts.contextTime + (wall - ts.performanceTime) / 1000;
    return ctx.currentTime - (ctx.outputLatency || 0) - (ctx.baseLatency || 0) + (wall - performance.now()) / 1000;
  };

  const play = (kind, when) => {
    const src = ctx.createBufferSource();
    src.buffer = buffers[kind === 2 ? 2 : 1];
    src.connect(master);
    src.start(Math.max(when, ctx.currentTime));
    const v = { src, when };
    voices.push(v);
    src.onended = () => { voices = voices.filter((x) => x !== v); };
  };

  /** Cancel every sound that has not started yet. */
  const stop = () => {
    if (ctx) {
      const now = ctx.currentTime;
      for (const v of voices) if (v.when > now + 0.001) { try { v.src.stop(); } catch { /* already stopped */ } }
      voices = voices.filter((v) => v.when <= now + 0.001);
    }
    next = null;
    kRef = kPrev = null;
    steady = 0;
  };

  /**
   * Schedule the hits due soon. Call every frame with the same time the cursor shows.
   * @param {Array} hits   [time, kind] sorted (view.hits)
   * @param {number} t     current chart/audio time in seconds
   * @param {{playing?:boolean, rate?:number, wall?:number}} [o]
   */
  const update = (hits, t, { playing = true, rate = 1, wall = performance.now() } = {}) => {
    if (hits !== lastHits) { stop(); lastHits = hits; }
    if (!enabled || !playing || !ctx || ctx.state !== 'running' || !buffers || !hits || !hits.length || !(rate > 0)) {
      if (next !== null || kRef !== null) stop();
      return;
    }
    const k = heardAt(wall) - t / rate;
    // a seek, a stall, a rate change or a jump of the clock: drop what is queued and start again
    if (kRef === null || Math.abs(k - kRef) > 0.025 || rate !== lastRate) stop();
    lastRate = rate;
    if (next === null) {
      // wait until the mapping holds still for a few frames (a media element that has just been
      // told to play, or a fresh AudioContext, reports a moving or stale clock at first)
      steady = kPrev !== null && Math.abs(k - kPrev) < 0.004 ? steady + 1 : 0;
      kPrev = k; kRef = k;
      if (steady < 3) return;
      let lo = 0, hi = hits.length;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (hits[mid][0] < t - 0.005) lo = mid + 1; else hi = mid; }
      next = lo;
    } else {
      kPrev = k;
      kRef += (k - kRef) * 0.1; // smooth out timestamp jitter, follow slow drift
    }
    const latency = Math.max(0, ctx.currentTime - heardAt(wall));
    const horizon = t + (lookahead + latency) * rate;
    while (next < hits.length && hits[next][0] < horizon) {
      const [h, kind] = hits[next++];
      const when = kRef + h / rate;
      if (when < ctx.currentTime - 0.03) continue; // too late to be useful
      play(kind, when);
      if (api.onSchedule) api.onSchedule({ time: h, kind, when });
    }
  };

  const api = {
    /** Called for every hit queued: {time (chart s), kind (1 don, 2 ka), when (AudioContext s)}. */
    onSchedule: opts.onSchedule ?? null,
    /** Create / resume the AudioContext. Call it from a click or key handler once. */
    async unlock() {
      const c = ensure();
      if (c && c.state !== 'running') { try { await c.resume(); } catch { /* blocked */ } }
      return c;
    },
    update,
    stop,
    /** Play one sound now (kind 1 = don, 2 = ka). */
    trigger(kind = 1) { if (ensure()) play(kind, ctx.currentTime); },
    get context() { return ctx; },
    get enabled() { return enabled; },
    set enabled(v) { enabled = !!v; if (!enabled) stop(); },
    get volume() { return volume; },
    set volume(v) {
      volume = Math.max(0, Math.min(1, Number(v) || 0));
      if (master) master.gain.setTargetAtTime(volume, ctx.currentTime, 0.01);
    },
  };
  return api;
}

export default { decodeTJA, parseTJA, listCourses, buildChart, renderSVG, timeline, attach, createHitSounds };
