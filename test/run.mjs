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

console.log(`\n${passed} tests passed`);
