// node test/run.mjs — timing and parsing checks (no dependencies)
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { decodeTJA, parseTJA, buildChart, renderSVG, timeline, listCourses } from '../tja-svg.js';

const SAMPLES = readdirSync(new URL('../samples/', import.meta.url)).filter((f) => f.endsWith('.tja')).map((f) => `samples/${f}`);
const readSample = (f) => decodeTJA(readFileSync(new URL(`../${f}`, import.meta.url)));
let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log(`ok  ${name}`); };
const near = (a, b, eps = 1e-9, msg = '') => assert.ok(Math.abs(a - b) <= eps, `${msg} ${a} != ${b}`);
const dataOf = (svg) => JSON.parse(svg.match(/<metadata class="tja-data">(.*?)<\/metadata>/)[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&'));
const times = (chart) => chart.objects.map((o) => o.time);

test('OFFSET puts measure 1 at -OFFSET', () => {
  const c = buildChart('BPM:120\nOFFSET:-1.5\n#START\n1,\n#END');
  near(c.measures[0].start, 1.5);
  near(buildChart('BPM:120\nOFFSET:0.25\n#START\n1,\n#END').measures[0].start, -0.25);
});

test('4/4 at 120 BPM = 2 s per measure, notes evenly spaced', () => {
  const c = buildChart('BPM:120\nOFFSET:0\n#START\n1111,\n1,\n#END');
  assert.deepEqual(times(c), [0, 0.5, 1, 1.5, 2]);
});

test('#BPMCHANGE in the middle of a measure', () => {
  const c = buildChart('BPM:120\nOFFSET:0\n#START\n11\n#BPMCHANGE 240\n11,\n1,\n#END');
  // two quarter notes at 120 (0.5 s each), then two at 240 (0.25 s each)
  assert.deepEqual(times(c), [0, 0.5, 1, 1.25, 1.5]);
});

test('#SCROLL never changes time', () => {
  const a = buildChart('BPM:150\nOFFSET:-0.3\n#START\n1010,\n#SCROLL 3\n1111,\n#SCROLL 0.2\n2,\n#END');
  const b = buildChart('BPM:150\nOFFSET:-0.3\n#START\n1010,\n1111,\n2,\n#END');
  assert.deepEqual(times(a), times(b));
});

test('#MEASURE changes length; mid-measure #MEASURE applies to the next one', () => {
  const c = buildChart('BPM:60\nOFFSET:0\n#START\n#MEASURE 3/4\n1,\n1\n#MEASURE 7/8\n1,\n1,\n#END');
  assert.deepEqual(times(c), [0, 3, 4.5, 6]);   // measure 2 is "11" in 3/4, measure 3 is 7/8
  near(c.measures[2].end, 6 + 3.5);
});

test('#DELAY adds time without moving position', () => {
  const c = buildChart('BPM:120\nOFFSET:0\n#START\n11\n#DELAY 0.75\n11,\n#END');
  assert.deepEqual(times(c), [0, 0.5, 1.75, 2.25]);
  const tl = timeline(dataOf(renderSVG(c)));
  const x1 = tl.posAt(1.0).x, x2 = tl.posAt(1.5).x;
  near(x1, x2, 1e-9, 'cursor holds during delay');
  near(tl.posAt(1.75).x, 24 + 96, 1e-9);
});

test('empty measures and trailing commands', () => {
  const c = buildChart('BPM:240\nOFFSET:0\n#START\n,\n,\n1,\n#GOGOEND\n#END');
  assert.deepEqual(times(c), [2]);
  assert.equal(c.measures.length, 3);
});

test('rolls and balloons get their ends and counts', () => {
  const c = buildChart('BPM:120\nOFFSET:0\nBALLOON:7,12\n#START\n5000,0080,\n7008,9008,\n#END');
  const [r, b1, b2] = c.objects;
  assert.equal(r.type, 'roll'); near(r.end.time, 3);
  assert.equal(b1.count, 7); assert.equal(b2.count, 12); assert.equal(b2.big, true);
});

test('branches: picks N / E / M', () => {
  const src = 'BPM:120\nOFFSET:0\n#START\n1,\n#BRANCHSTART p,50,80\n#N\n1,\n#E\n11,\n#M\n1111,\n#BRANCHEND\n2,\n#END';
  assert.equal(buildChart(src, { branch: 'N' }).objects.length, 3);
  assert.equal(buildChart(src, { branch: 'E' }).objects.length, 4);
  assert.equal(buildChart(src).objects.length, 6);
  assert.equal(buildChart(src).branch, 'M');
});

test('courses, double play and missing COURSE', () => {
  const src = 'TITLE:x\nBPM:100\nCOURSE:Hard\nLEVEL:6\n#START\n1,\n#END\nCOURSE:Edit\nLEVEL:10\nSTYLE:Double\n#START P1\n1,\n#END\n#START P2\n22,\n#END';
  assert.deepEqual(listCourses(src).map((c) => c.name), ['Hard', 'Edit']);
  assert.equal(buildChart(src, { course: 'edit', player: 'P2' }).objects.length, 2);
  assert.equal(buildChart('BPM:100\n#START\n1,\n#END').course, 'Oni');
  assert.throws(() => buildChart(src, { course: 'easy' }), /not found/);
});

test('Shift_JIS files decode', () => {
  const sjis = new Uint8Array([0x54, 0x49, 0x54, 0x4c, 0x45, 0x3a, 0x93, 0xfa, 0x96, 0x7b]); // "TITLE:日本"
  assert.equal(parseTJA(decodeTJA(sjis)).meta.TITLE, '日本');
});

test('cursor sits exactly on every note at its time (sample charts)', () => {
  assert.ok(SAMPLES.length, 'no sample charts');
  for (const f of SAMPLES) for (const course of listCourses(readSample(f)).map((c) => c.name)) {
    const chart = buildChart(readSample(f), { course });
    const svg = renderSVG(chart);
    const tl = timeline(dataOf(svg));
    const uses = [...svg.matchAll(/<use href="#[^"]+-[dkDKGx]" x="([\d.]+)" y="([\d.]+)"\/>/g)].reverse();
    const hits = chart.objects.filter((o) => !o.end);
    assert.equal(uses.length, hits.length);
    hits.forEach((n, i) => {
      const p = tl.posAt(n.time);
      near(p.x, +uses[i][1], 0.006, `${f} note ${i}`);
      assert.equal(p.y, +uses[i][2]);
    });
  }
});

test('click-to-seek inverts the cursor (wherever the cursor is moving)', () => {
  let checked = 0;
  for (const f of SAMPLES) {
    const chart = buildChart(readSample(f));
    const tl = timeline(dataOf(renderSVG(chart)));
    for (let t = chart.start + 0.01; t < chart.end; t += 0.37) {
      const p = tl.posAt(t);
      const still = tl.posAt(t - 1e-3).x === p.x || tl.posAt(t + 1e-3).x === p.x;
      if (still) continue; // during #DELAY the cursor stands still: one x, many times
      near(tl.timeAtPoint(p.x, p.y), t, 1e-6, `${f} t=${t}`);
      checked++;
    }
  }
  assert.ok(checked > 50);
});

test('a measure wider than a row gets its own wider row', () => {
  const c = buildChart('BPM:120\nOFFSET:0\n#START\n1,\n#MEASURE 20/4\n1,\n#MEASURE 4/4\n1,\n#END');
  const svg = renderSVG(c);
  assert.match(svg, /width="1008"/);    // 24 + 20*48 + 24
});

test('hit sounds: one per note, don for don/purple, ka for ka, none for bombs', () => {
  const c = buildChart('BPM:120\nOFFSET:0\n#START\n1234,\nGC00,\n#END');
  assert.deepEqual(c.hits, [[0, 1], [0.5, 2], [1, 1], [1.5, 2], [2, 1]]);
});

test('hit sounds: rolls drum 16th notes at the current BPM, following a BPM change', () => {
  const c = buildChart('BPM:120\nOFFSET:0\n#START\n50000000\n#BPMCHANGE 240\n00000008,\n#END');
  const want = [];
  for (let k = 0; k < 15; k++) { const b = k / 4; want.push(b < 2 ? b * 0.5 : 1 + (b - 2) * 0.25); }
  assert.equal(c.hits.length, 15);
  c.hits.forEach(([t, kind], i) => { near(t, want[i], 1e-9, `tick ${i}`); assert.equal(kind, 1); });
});

test('hit sounds: balloon stops at its count, big roll drums too, #DELAY pauses the roll', () => {
  const b = buildChart('BPM:120\nOFFSET:0\nBALLOON:5\n#START\n7000000000000008,\n#END');
  assert.equal(b.hits.length, 5);
  const r = buildChart('BPM:120\nOFFSET:0\n#START\n6000\n#DELAY 1\n0008,\n#END');
  // one 8-slot measure: roll from beat 0 to beat 3.5, 1 s delay at beat 2 (16ths = 0.125 s)
  assert.deepEqual(r.hits.map((h) => h[0]), [0, 0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875, 2, 2.125, 2.25, 2.375, 2.5, 2.625]);
});

test('hit sounds: very fast rolls are thinned to at most ~30 hits/s', () => {
  const c = buildChart('BPM:600\nOFFSET:0\n#START\n5000000000000008,\n#END');
  const gaps = c.hits.slice(1).map((h, i) => h[0] - c.hits[i][0]);
  assert.ok(Math.min(...gaps) >= 1 / 30 - 1e-9, `min gap ${Math.min(...gaps)}`);
  near(gaps[0], 0.05, 1e-9);
});

test('hits are embedded in the SVG and match the chart', () => {
  const chart = buildChart(readSample(SAMPLES[0]));
  assert.deepEqual(timeline(dataOf(renderSVG(chart))).hits, chart.hits);
});

console.log(`\n${passed} tests passed`);
