# tja-svg

Turn any TJA chart into an SVG drawn in the classic chart-image style (grey lanes, 4 measures per row, gogo bands, BPM/HS labels), with a **time cursor you control from outside**: `svg(t)`.

**Live demo: https://jacoblincool.github.io/tja-svg/** (open or drop any `.tja` and its audio)

![Rendered demo chart](samples/demo.oni.svg)

- One file, no dependencies: `tja-svg.js` (ES module, runs in Node and browsers).
- Timing follows TJA rules: `OFFSET`, `BPM`, `#BPMCHANGE` (also mid-measure), `#MEASURE`, `#DELAY`. `#SCROLL` is drawn as an `HS` label and never changes time.
- Optional **hit sounds**: a don / ka on every note, and rolls / balloons drummed as dons in 16th notes at the current BPM, scheduled with Web Audio so they land on the beat. Can be switched on and off while playing.
- The cursor position is exact (checked against an independent implementation: < 1 ns on note times; cursor lands on every note within 0.006 px). Driving it from `<audio>` stays within ~1 ms of `currentTime`.

## Files

| file | what |
| --- | --- |
| `tja-svg.js` | the library: parse → time → layout → SVG string, plus the browser runtime |
| `tja2svg.mjs` | CLI: `.tja` → `.svg` |
| `index.html` | the GitHub Pages player (library + `samples/*.tja` inlined, also works from `file://`) |
| `demo/demo.src.html`, `demo/build.mjs` | source of that page; `node demo/build.mjs` rebuilds `index.html` |
| `test/run.mjs` | timing / parsing tests: `node test/run.mjs` |
| `samples/` | `demo.tja`, an original test chart, and its rendered SVGs |

## On a web page

```html
<div id="host"></div>
<audio id="audio" src="song.ogg" controls></audio>
<script type="module">
  import { renderSVG, attach } from './tja-svg.js';

  const tjaText = await (await fetch('song.tja')).text();   // or decodeTJA(arrayBuffer) for Shift_JIS files
  host.innerHTML = renderSVG(tjaText, { course: 'oni' });
  const svg = host.querySelector('svg');
  const view = attach(svg);

  view.syncToAudio(audio);                // cursor follows the audio every frame

  svg.addEventListener('click', (e) => {  // click anywhere on the chart to seek
    const t = view.timeAtEvent(e);
    if (t != null) audio.currentTime = t;
  });
</script>
```

The SVG must be inline in the page (not `<img src>`) to be controlled.

### Hit sounds

```js
import { createHitSounds } from './tja-svg.js';

const se = createHitSounds({ volume: 0.8 });
playButton.onclick = () => { se.unlock(); audio.play(); };  // browsers only allow audio after a click or key press
view.syncToAudio(audio, { hitSounds: se });                 // or view.syncToClock(clock, { hitSounds: se, isPlaying })

se.enabled = false;   // switch off (pending sounds are cancelled); true to switch on again
se.volume = 0.5;      // 0..1
```

- Every don, ka and purple note plays once (big and small notes use the same sound, bombs are silent).
- Rolls, big rolls and balloons are drummed as dons every 16th note of the current BPM, so a `#BPMCHANGE` inside a roll changes its speed; a balloon stops after its `BALLOON` count, `#DELAY` pauses the drumming, and very fast rolls are thinned to at most 30 hits/s. `renderSVG(tja, { rollDivision: 8 })` drums 32nd notes instead.
- The sounds are synthesized (no files to load) and queued ~0.1 s ahead on the AudioContext's own clock, mapped to the cursor's clock through `getOutputTimestamp()`, so they keep sub-millisecond spacing whatever the frame rate. Seeking, pausing and changing `playbackRate` are followed; the `offset` of `syncToAudio` applies to the sounds too.
- The hit list is `view.hits` (`[time, kind]`, kind 1 = don, 2 = ka). `se.onSchedule = ({ time, kind, when }) => …` reports each sound as it is queued, `se.trigger(kind)` plays one now.

### Three ways to set the time

1. **Runtime, following media**: `view.syncToAudio(audio, { offset })` — runs a `requestAnimationFrame` loop. Browsers update `currentTime` coarsely, so between updates the time is extrapolated with `performance.now()`. `offset` (seconds, default 0) shifts the cursor to compensate output latency. Returns `stop()`.
2. **Runtime, any clock**: `view.syncToClock(() => seconds)` (e.g. Web Audio: `ctx.currentTime - startedAt`), or call `view.setTime(seconds)` yourself whenever you like.
3. **No runtime at all**: the SVG carries a CSS keyframe animation compiled from the timeline, paused and driven by the custom property `--t` (seconds of audio time):

   ```js
   svg.style.setProperty('--t', audio.currentTime);
   ```

   `renderSVG(tja, { time: 12.3 })` bakes an initial `--t` into the SVG, which is a literal `svg(t)`.

Times are always **audio time**: measure 1 begins at `-OFFSET` seconds into the song file.

### Styling

Override on the page:

```css
.tja-chart { --tja-cursor-color: #00b853; --tja-cursor-edge: #fff;
             --tja-played-color: #cccccc; --tja-played-opacity: .6; }
.tja-chart .tja-played { display: none; }   /* no fading of the played part */
```

## API

| function | returns |
| --- | --- |
| `decodeTJA(bytes)` | text; UTF-8 (BOM ok) with Shift_JIS fallback |
| `parseTJA(text)` | `{ meta, courses[] }` raw headers and chart bodies |
| `listCourses(tja)` | `[{ id, name, level, players }]` for a course picker |
| `buildChart(tja, { course, branch, player })` | timed model: measures (start/end, notes, events) and objects (notes, rolls with `end`, balloons with `count`) |
| `renderSVG(tja \| chart, options)` | SVG string |
| `attach(svg, { mode })` | controller `{ setTime, syncToAudio, syncToClock, timeAtEvent, posAt, timeAtPoint, notes, hits, start, end, time, position }` |
| `createHitSounds({ enabled, volume, lookahead, context, onSchedule })` | hit-sound engine `{ unlock, update, stop, trigger, enabled, volume, context, onSchedule }` |
| `timeline(data)` | pure `posAt` / `timeAtPoint` from the embedded JSON (for Node or workers) |

`renderSVG` options:

| option | default | |
| --- | --- | --- |
| `course` | `'oni'` | `easy` `normal` `hard` `oni` `edit`, or 0–4 |
| `branch` | `'M'` | `N` / `E` / `M` for branched charts (one branch is drawn) |
| `player` | – | `P1` / `P2` for `STYLE:Double` |
| `beatsPerRow` | `16` | row width in quarter notes (16 = four 4/4 measures; an 8/4 measure takes half a row) |
| `rowBreaks` | `[]` | measure numbers that must start a new row, e.g. `[9, 26, 28]` |
| `header` | `true` | title and difficulty |
| `cursor` | `true` | include the time layer |
| `time` | – | initial `--t` |
| `id` | hash | id of the `<svg>` and prefix of internal ids (set it if you show the same chart twice) |
| `embedNotes` | `true` | include note times in the metadata (`view.notes`: `[time, code, endTime?]`) |
| `rollDivision` | `4` | roll / balloon hit sounds per quarter note (4 = 16th notes) |

Note codes in `view.notes`: 1 don, 2 ka, 3 big don, 4 big ka, 5 purple, 6 roll, 7 big roll, 8 balloon, 0 bomb.

## CLI

```bash
node tja2svg.mjs song.tja                    # -> song.oni.svg
```

```bash
node tja2svg.mjs song.tja --all              # one SVG per course
```

```bash
node tja2svg.mjs song.tja -c hard -b M --beats 16 --breaks 9,26 -o out.svg
```

`--list` prints the courses, `--no-cursor` gives a static image, `--no-header` drops the title.

## What is supported

- Headers: `TITLE`, `BPM`, `OFFSET`, `COURSE`, `LEVEL`, `BALLOON` (and `BALLOONNOR/EXP/MAS` for branches), `STYLE` with `#START P1/P2`, several courses per file.
- Commands: `#BPMCHANGE`, `#MEASURE`, `#DELAY`, `#SCROLL` (label only), `#GOGOSTART/END`, `#BARLINEOFF/ON`, `#BRANCHSTART/#N/#E/#M/#BRANCHEND`. Ignored: `#SECTION`, `#LEVELHOLD`, `#LYRIC`, `#BMSCROLL`, `#HBSCROLL`, `#NEXTSONG`.
- Notes: `1`–`9`, `A`/`B` (big hand notes, drawn as big don/ka), `C` bomb, `F` ADLib (hidden), `G` purple, `D`/`H`/`I` drawn as balloon / big roll / roll.
- Measures that span several lines, commands in the middle of a measure, empty measures, measures wider than a row (they get a row of their own), rolls that cross rows.

## License

[MIT](LICENSE)
