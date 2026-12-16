# seekreel — a skill file for agents

What this is: the operating manual for driving seekreel without reading the
homepage's argument or the README's prose. Fetch the latest copy at any time:

```sh
curl -fsSL https://seekreel.vercel.app/SKILLS.md
```

(or `https://raw.githubusercontent.com/highnet/seekreel/main/SKILLS.md`)

If you are a person, the README is friendlier and
[seekreel.vercel.app](https://seekreel.vercel.app) is friendlier still.

## In one paragraph

seekreel turns a website into video. You build a page that shows the product off
— the site's own components, brand and fonts — and seekreel renders it by
seeking: the page draws the frame belonging to a timestamp, seekreel loads it
once per frame, screenshots each one, and ffmpeg stitches the frames into every
variant the config asks for. Frame N is the same picture on any machine and on
any run, because it is derived from a number rather than captured from a clock.
That is what makes the job safe to hand to you: render, probe one frame, fix
that bit, rebuild, with nobody checking over your shoulder. The cost is a page
load and a screenshot per frame — about a second each, so a 43-second film is
roughly twenty minutes.

Use it for a video that is cut once and then edited in pieces: a launch video, a
feature reel, a social post, a loop for a store page. The common job is showing
a website off in the feed. Do not use it for anything
interactive, and do not reach for it when a screen recording of a real product
session is what was actually asked for.

## Install

There is no npm registry package. seekreel is distributed by git:

```sh
curl -fsSL https://raw.githubusercontent.com/highnet/seekreel/main/install.sh | sh
```

That clones to `~/.seekreel`, installs `playwright-core`, and links the CLI into
`~/.local/bin`. `SEEKREEL_HOME`, `SEEKREEL_BIN` and `SEEKREEL_REF` override
where and what. The normal install includes `family/`, the seekreel family sample pack
(characters, props, sets, React components, music and a sample movie — see
`family/GUIDE.md`); append
`sh -s -- --minimal` to the pipe, or set `SEEKREEL_MINIMAL=1`, to leave it out. To work from a checkout instead, with no install at all:

```sh
git clone https://github.com/highnet/seekreel && cd seekreel
npm install --omit=dev
node bin/seekreel.ts doctor
```

`bin/seekreel.ts` is TypeScript and Node runs it as it is — there is no build
step, no `dist/`, and nothing to compile before using the repository.

## Requirements

- Node 22.18+. The tool is TypeScript run through Node's own type stripping,
  which stopped needing a flag in 22.18.
- A Chromium. seekreel finds one from a `playwright` install, or takes
  `CHROMIUM=/path/to/chrome`.
- ffmpeg with libx264. `ffmpeg-static` is an optional dependency and is used if
  present; `FFMPEG=/path/to/ffmpeg` overrides.
- python3, for the `cues` audio engine and for `seekreel dialogue` (which also
  needs ffmpeg). The `strudel` engine does not need it. `seekreel faces` is
  optional and needs `opencv-python` (`pip install opencv-python`).

Run `seekreel doctor` before a long render. It reports all of the above and
which formats are encodable.

## The contract

A stage is any HTML file that does three things:

1. Reads `t`, in seconds, from the query string.
2. Draws the frame for that timestamp, synchronously.
3. Sets `data-seekreel-ready` on `<html>` when the frame is final.

```html
<div id="box"></div>
<script>
  const t = parseFloat(new URLSearchParams(location.search).get("t") || "0");
  const span = (a, b) => Math.min(1, Math.max(0, (t - a) / (b - a)));

  box.style.opacity = span(0, 1);
  box.style.transform = `translateY(${40 * (1 - span(0, 1))}px)`;

  document.documentElement.setAttribute("data-seekreel-ready", "1");
</script>
```

There is no library to import and no seekreel API on the page. A canvas draw, a
charting library or a paused GSAP timeline seeked with `tl.time(t)` all satisfy
the contract equally.

## 3D and WebGL

Set `"webgl": true` in the config for a three.js or raw-WebGL stage. It launches
Chromium with ANGLE on SwiftShader — software rendering, so the scene shades the
same on every machine rather than picking up whatever driver is present. Two
renders of one timestamp in two processes give the same PNG byte for byte.

The contract is unchanged; what changes is that the renderer is asked for one
frame instead of being driven by `requestAnimationFrame`:

```js
import * as THREE from "./three.module.js";     // stages are served, so this works

const t = parseFloat(new URLSearchParams(location.search).get("t") || "0");
const angle = (t / DURATION) * Math.PI * 2;      // never `+= 0.01`
camera.position.set(Math.sin(angle) * 11.5, 4.4, Math.cos(angle) * 11.5);
camera.lookAt(0, 1.1, 0);

renderer.render(scene, camera);
document.documentElement.setAttribute("data-seekreel-ready", "1");
```

- three.js ships as an ES module. That works because seekreel serves the project
  directory on a loopback port for the length of the render rather than opening
  the stage from `file://`, where a module import is a cross-origin request.
  `fetch` of a file beside the stage works for the same reason.
- Fetch three.js into the project (`examples/three-orbit/fetch-three.sh` does);
  the module build needs **both** `three.module.js` and `three.core.js`, and
  missing the second shows up only as a 404 at render time.
- An `AnimationMixer` is driven with `mixer.setTime(t)`, never
  `mixer.update(delta)`.
- `"webgl": true` applies to the browser, not to one shot: every frame gets
  slower, DOM ones included — about a fifth of a second to about a third, on
  this repo's promo. Frames that actually draw a scene cost much more: that
  promo's 3D shot is around two and a half seconds a frame. Budget accordingly,
  and import three.js inside the window that needs it if only part of the film
  is 3D.

## Lottie

lottie-web never plays in a stage; it is seeked to the frame for `t`:

```js
const t = parseFloat(new URLSearchParams(location.search).get("t") || "0");
const animationData = await (await fetch("./logo.json")).json();   // edit colours/text here, before loading
const anim = lottie.loadAnimation({ container, renderer: "svg", autoplay: false, loop: false, animationData });
anim.addEventListener("DOMLoaded", () => {
  const frame = Math.min(Math.max(t * animationData.fr, 0), anim.totalFrames - 1);  // the animation's own fr
  anim.goToAndStop(frame, true);   // true = frames; without it the first argument is milliseconds
  document.documentElement.setAttribute("data-seekreel-ready", "1");
});
```

- `goToAndStop(frame, true)` — without `true` the first argument is milliseconds.
- Convert seconds with the animation's own `animationData.fr`, not the film's
  `fps`, and clamp to `totalFrames - 1`.
- `autoplay: false`; never `play()`, `setSpeed()` or `loop`. Seek only after
  `DOMLoaded` (or `data_ready`).
- Use `renderer: "svg"`: no `"webgl"` flag needed, frames byte-identical.
- Change colours or text by editing `animationData` before `loadAnimation`
  (fills are `c.k = [r,g,b,a]` in 0–1; text is `t.d.k[0].s.t`).
- `.lottie` is a zip: unzip it to the JSON, or use `@lottiefiles/dotlottie-web`.
- Images and fonts the animation references must be served from the stage folder.
- Fetch lottie-web into the project (`examples/lottie-reveal/fetch-lottie.sh`).

## React

The contract is unchanged; one detail is mandatory.

```js
import { createRoot } from "./vendor/react-dom-client.js";
import { flushSync } from "./vendor/react-dom.js";
import { time, renderReact } from "/_seekreel/stage.js";

renderReact({ root: createRoot(document.getElementById("stage")), flushSync },
            html`<${Film} t=${time()} />`);
```

- **`flushSync` or the frame is blank.** React 19 schedules rendering, so
  `root.render()` returns before the commit. Marking ready on the next line
  screenshots an empty document, silently, on every frame.
- **`/_seekreel/stage.js` is served with every render** — `time`, `span`,
  `frame`, `markReady`, `markReadyWhenLoaded`, `renderReact`. Nothing to install
  or vendor. Types in `src/stage/stage.d.ts`.
- **Pure props only.** No state that survives a page load, no `useEffect` (it
  runs after the commit), no suspense fallback where the real content should be.
  Await data, then render, then mark ready.
- **JSX needs a bundler; React does not.** `examples/react-stage` uses htm
  tagged templates and browser modules to avoid a build step. With a bundler,
  point `stage` at the HTML it writes.

## Footage (screen recordings, editing)

- A config `footage` section is an edit list of clips: `{ src | still | color, from, to, speed, hold, duration, transition, label }`.
  `transition` is `"cut"` or an ffmpeg xfade name (`fade`, `fadeblack`, `wipeleft`, `slideup`, `circleopen`, `zoomin`, …), or `{ type, duration }`.
- `footage.dialogue` is the conformed source WAV (default `audio/dialogue.wav`). `footage.faces` is the optional face track (default `<out>/face-track.json`). Paths are relative to the config file.
- `seekreel footage` writes `<out>/frames/NNNNN.jpg` (one per film frame) and `<out>/footage.json` (each clip's `start`/`end` in film time, plus the transition overlap). `build` runs it first.
- `seekreel dialogue` (`--out` optional) reads `footage.clips` (`src`/`from`/`to`/`speed`/`hold`) and `footage.json` (film-time `start`, transition duration per label). Per video clip: `atrim` → `atempo` (chain factors when speed is outside 0.5–2) → `apad` for `hold` → stereo 48 kHz, with a soft fade on each edge (across the transition when clips overlap). Placed at `clip.start`, peak-limited to ~0.9, written as a stereo WAV the length of the film. Prints one line per placed clip and a summary. Needs python3 and ffmpeg. `build` runs it after footage when any clip is video. A clip with no audio stream is skipped; if none have audio, it writes nothing and exits 0.
- Mix `audio/dialogue.wav` under the bed yourself (a cue-sheet `tracks` entry at `0`, or the project mixer). seekreel does not auto-duck for source dialogue. Ducking stays on the cue sheet, for voiceover you placed by hand.
- `seekreel faces` (`--out` optional; `--step` overrides sampling) is not part of `build`. Needs `opencv-python`; if it is missing the command tells you to `pip install opencv-python`. Downloads YuNet once to `src/models/face_detection_yunet_2023mar.onnx` (that directory is gitignored) from the opencv zoo. Walks `frames/NNNNN.jpg`, every 2nd frame when fps ≥ 20, else every frame. Keeps the largest face. Writes `{ fps, width, height, step, count, points:[{i,t,x,y,w,h,area,score,label}] }`. `label` is the footage clip containing `t` (the arriving clip during a transition). `doctor` reports opencv `available` or `not installed` (optional) and does not fail the run for it.
- `"duration": "footage"` takes the film's length from the cut.
- In the stage: `const film = await loadFootage("footage")`, then `await film.image(t)` for the frame, `film.byLabel(label)` / `film.clip(t)` / `film.toFilm(label, sourceSeconds)` for timing, `punchIn(points, { scale })` for zooms, `shown(a, b, fade)` for overlays, `captionAt(cues, t)` for captions.
- `onTwos(t, fps=12)` is `Math.floor(t * fps + 1e-6) / fps` — cel timing, plate stays full film fps. `boil(t, seed=0, fps=12)` → `{x,y,rot,fat}` from a 4-frame table quantized with `onTwos`. `plateJitter(t, seed, amount=1, fps)` → CSS `translate(...) rotate(...)`.
- `punchIn` per-point overrides: `scale`, `lead`, `hold`, `ease`. `follow(t) → {x,y}` on the options or the point aims the active punch (max envelope `k`, same as before) at `follow(t)` — a moving face — instead of the frozen click. `loadFaceTrack(url="footage/face-track.json")` → `{ points, at(t), ...json }`. `faceAt(points, t)` linearly interpolates nearest centres (`x`,`y` are centres).
- Clip-relative captions: `captionWindow(film, cap)` → `{start,end}`. No label: the cue's `{start,end}`. `{label, src0, src1}` → film time via `(src - from) / speed` from the clip start. `{label, rel0, rel1, afterArrive?}` → offsets from the clip start, or after `transition.duration` when `afterArrive`. `captionOpacity(film, cap, fade=0.2, t)` is `shown` on that window. `captionAt(cues, t, film?)` resolves clip-relative cues when `film` is passed.
- `layoutGlyphs(font, text, fontSize)` accepts an opentype.js Font (`charToGlyph` / `getPath` / `toPathData`) and returns `{ glyphs:[{ch,d,x,width}], width, height, baseline }`. Paths only. Do not bundle opentype, and do not invent a look for the paths.
- Do not put a `<video>` on the stage and seek it: headless Chromium paints the wrong frame some of the time, and cannot decode H.264. Use footage.
- Voiceover: cue sheet `tracks: [{ at, file }]` (WAV) plus `duck: { gain }` lowers the bed under it. That duck does not apply to `dialogue.wav`; place the WAV yourself if you want it in the mix.
- Example: `examples/screen-demo`.

```js
const faces = await loadFaceTrack();
img.style.transform = punchIn(
  [{ t: film.toFilm("signup", 6.1), x: 1210, y: 640, scale: 1.4, hold: 1.6 }],
  { follow: (now) => faces.at(now) },
);
const cue = captionAt(
  [{ label: "signup", src0: 2, src1: 5.5, text: "In source time" }],
  t, film,
);
if (cue) caption.style.opacity = captionOpacity(film, cue);
ink.style.transform = plateJitter(onTwos(t), 1);
```

## Commands

| Command | What it does |
|---|---|
| `seekreel init [dir]` | scaffold a project from the starter template |
| `seekreel doctor` | check Chromium, ffmpeg, python, formats, and whether opencv is installed (optional; a missing opencv does not fail doctor) |
| `seekreel probe <t,t,...>` | render only those timestamps into `probe/` |
| `seekreel render [a] [b]` | render every frame, or only frames a..b, in place |
| `seekreel footage` | cut the footage edit list into frames and `footage.json` |
| `seekreel dialogue` | conform source-clip audio onto that cut (python3 + ffmpeg); `--out` optional |
| `seekreel faces` | optional YuNet face track (python3 + opencv); `--out` optional; not part of build |
| `seekreel audio` | render the soundtrack to a WAV |
| `seekreel encode` | cut every variant from the frames already on disk |
| `seekreel build` | footage, dialogue when the cut has video, audio, render, then encode |

`-c, --config <path>` points any command at a config elsewhere; every path
inside a config resolves against the config file, not the working directory.

**Work in this order.** `probe` a few timestamps and look at the PNGs before
rendering anything. After a full render, `encode` alone re-cuts every variant in
seconds, and `render a b` redraws one shot in place. Re-running `build` because
one number changed costs twenty minutes for no reason.

## Config

```json
{
  "name": "reel",
  "stage": "stage.html",
  "duration": 16,
  "fps": 24,
  "width": 1080,
  "height": 1080,
  "background": "#ffffff",
  "poster": 14.8,
  "audio": { "engine": "strudel", "pattern": "music.strudel.js", "cps": 0.625 },
  "webgl": false,
  "variants": [
    { "name": "" },
    { "name": "4x5",      "ratio": "4:5" },
    { "name": "vertical", "ratio": "9:16" },
    { "name": "loop",     "format": "gif", "fps": 12 },
    { "name": "silent",   "audio": false }
  ]
}
```

- `width`/`height` must both be even. H.264 cannot encode an odd dimension.
- A variant's `ratio` keeps the picture and changes the canvas, padding with
  `background`. `"fit": "cover"` crops instead. `size` names pixels directly.
- A variant's `fps` may be lower than the render's, never higher: frames that
  were never drawn cannot be invented.
- `poster` is a timestamp; it writes `<name>-poster.png` next to the videos.
- Formats: `mp4` (H.264+AAC), `webm` (VP9+Opus), `gif` (palette-mapped),
  `mov` (ProRes 422 HQ).

## Sound

Two engines. Pick by what the soundtrack is for.

**`cues`** — a JSON sheet of synthesized one-off sounds placed by timestamp,
over an optional looping bed. Right when the sound exists to land on cuts.
Needs python3 and its standard library, nothing else.

```json
{ "duration": 16,
  "cues": [ { "at": 3.2, "sound": "stamp" }, { "at": 12.8, "sound": "chime" } ] }
```

**`strudel`** — a pattern in the [Strudel](https://strudel.cc) language, which
is TidalCycles' language in JavaScript. Right when you want music with a grid of
its own. seekreel queries the pattern once for the whole film and renders it
through an `OfflineAudioContext` in the same Chromium that shoots the frames, so
it needs no python and no realtime playback.

```js
setcps(0.625) // a cycle is 1.6s, so a 16s film is exactly ten of them

stack(
  note("c1").s("sine").struct("x ~ ~ ~ x ~ ~ ~").decay(.26).sustain(0),
  s("white").struct("x*8").decay(.03).hpf(7200).gain("[.3 .14]*4"),
  note("<c2 ab1 eb2 bb1>").s("sawtooth").lpf(sine.range(420, 1500).slow(4))
)
```

Rules that bite:

- The file's last statement must **be** the pattern. An assignment evaluates to
  nothing and the render fails with exactly that message.
- Strudel is not bundled. Fetch it into the project and point `audio.bundle` at
  it (default `strudel.mjs` beside the config):
  `curl -fsSL -o strudel.mjs https://cdn.jsdelivr.net/npm/@strudel/web@1.3.0/dist/index.mjs`
- Sample-based sounds (`s("bd")`, drum banks, soundfonts) fetch packs over the
  network. Synth voices — `sine`, `sawtooth`, `triangle`, `square`, `white`,
  `pink`, `brown` — render offline. Prefer them unless the project has already
  vendored samples.
- **Each render is its own take.** Oscillator voices come out byte-identical;
  noise and reverb do not, because they are generated in an AudioWorklet with
  its own random. `audio.seed` pins the rest. Expected, and fine — the frames
  are what has to match. `seekreel audio` writes the WAV once and every later
  step reads that file, so keep it when you want a specific take.
- `cps` is the only number tying the pattern's grid to the film's seconds. Pick
  one where a cycle divides the duration, then put the picture's cuts on the
  same boundaries: that is what makes a cut land on a downbeat instead of near
  one.

## Failure modes

These produce a file that is technically valid and visibly wrong, which is worse
than an error.

- **A CSS animation or transition.** It has a clock of its own and will be
  caught at a different phase on every machine. Set the property from `t`.
- **`requestAnimationFrame`, `Date.now()`, unseeded `Math.random()`.** Same
  problem: state that does not come from `t` cannot survive one page load per
  frame. Seed your randomness from the frame index if you want grain.
- **Marking ready too early.** `data-seekreel-ready` promises the picture is
  final. seekreel waits for `document.fonts.ready` itself; an image, a fetch or a
  worker is yours to await first.
- **Fonts that arrive some other way** than `@font-face` — wait for them
  yourself before stamping ready.
- **Assuming a ratio crops.** It pads. Say `"fit": "cover"` if you meant crop.
- **Re-rendering to fix an encode.** `encode` re-cuts from frames on disk.
- **Reaching for `npm i -g seekreel`.** There is no registry package. Install
  with the curl line or a clone; both are above.
- **Adding a build step.** The source is TypeScript in erasable syntax only —
  no enums, no parameter properties, no decorators — so Node can run it
  untouched. `npm run typecheck` is `tsc --noEmit` and emits nothing by design.
- **Claiming things about the tool that are not true.** It is not on npm; it has
  no adoption numbers; rendering really does cost about a second per frame. If
  you are writing marketing copy with it, say that.

## The seekreel family sample pack

`family/` is a complete, generic film kit: a 3D cast, sets, React overlay
components, a Strudel soundtrack, sample photos and a 48-second sample movie
("The Blob Family"). Reach for it when someone wants a character-driven film
— a birthday, an anniversary, a family recap, a playful product story — and
start from the sample movie rather than an empty stage. `family/GUIDE.md` is
the person-facing walkthrough; this section is the operating summary.

It ships with the normal install and is absent after `install.sh --minimal`.
If `family/` is missing, re-run the installer without the flag.

```sh
sh family/setup.sh                              # vendor/: three.js, Motion, React+htm, Strudel, font
seekreel probe 2,14,31,46 -c family/movie.config.json
seekreel build -c family/movie.config.json      # deliver/family.mp4, -vertical.mp4, -loop.gif, -poster.png
```

Layout, and what each file is for:

| Path | Use it for |
|---|---|
| `movie/stage.html` + `movie.config.json` | the sample movie — copy the folder and edit this to make a new film |
| `scenes/{cast,picnic,getaway,gallery}.html` | each set alone (6–12s), with its own config |
| `kit/actors.js` | 3D builders: `blob`, `cap`, `glasses`, `hairBun`, `bow`, `sprout`, `curl`, `pacifier`, `medal`, `dog`, props (`fryBox`, `melonSlice`, `plane`, …) and sets (`island`, `beach`, `building`, `gallery`, …) |
| `kit/sets.js` | `picnic(world, s)`, `getaway(world, s)`, `await gallery(world, s, { art })` — `s` is seconds since the set began |
| `kit/ui.js` | React components: `Sky`, `Vignette`, `Captions`, `Bubble`, `ChapterCard`, `Photo`, `Credit` |
| `kit/react.js` | `html`, `<World world>` (mounts the canvas), `film(element)` (renders and marks ready) |
| `kit/world.js` | `createWorld()` → renderer, camera, lights, kit, `toScreen`, `above(actor)` |
| `kit/timing.js` | `t`, `span`, `springAt`, `popInOut`, `blink`, `hop`, `track`, `shot`, `splice`, `rng` |
| `music/bossa.strudel.js` | the soundtrack; edit `BARS` and the `bars([a, b])` ranges |

A stage has three steps, always in this order:

```js
const world = createWorld();
const cast = picnic(world, t - 8);                  // 1. build the 3D world for this t
film(html`<div class="frame">                       // 3. render once
  <${Sky} now=${t} /><${World} world=${world} />    // 2. describe the frame in React
  <${Bubble} text="hey!" at=${12.8} to=${14.2} xy=${world.above(cast.me)} now=${t} />
  <${Captions} lines=${LINES} now=${t} />
</div>`);
```

Rules that bite:

- **Builders are pure.** Pass the pose in (`blob({ open: blink(0), squash: h.squash })`);
  never animate inside them with a clock. Randomness goes through `rng(seed)`.
- **Components take `now`.** Captions, bubbles, cards and photos draw whatever
  time they are given, which is how a spliced scene runs on its own clock.
- **Position the camera before projecting.** `world.above()` / `toScreen()`
  read the camera; set it first, or labels and bubbles land in the wrong place.
- **Await what the frame shows.** `gallery()` is async: it loads textures and
  `document.fonts.load(...)` before building. Anything else loaded (a photo
  texture) must be awaited before `film()`; `<Photo>` images are awaited by
  `film()` itself.
- **Cut on bar lines.** `cps 0.5` makes a bar two seconds; put scene changes
  and cards on even seconds so they land on the downbeat. Keep `duration` and
  `BARS` in step (`duration = BARS × 2`).
- **Strudel reads double quotes as patterns.** Plain JS strings in the music
  file's setup code use single quotes; the last statement is `stack(...)`.
- **Inserting a scene into a finished film:** `splice([{ at, len, story }])`
  returns the story time for everything already written, plus the insert's
  own clock — no renumbering.
- **Real photos are personal.** When a person supplies photos of themselves or
  their family, keep them (and any stage that names them) out of git — put
  them under an ignored path or a `*.private.*` copy — and ask before
  publishing anything that identifies them.

Budget: the sample movie is 1,152 frames at roughly a second each with WebGL.
Probe first, split `render a b` across cores, and re-render only the frames
you changed.

## Worked examples

- `examples/linkedin-promo` — sixteen seconds, plain JavaScript, a Strudel
  soundtrack, five deliverables from one render. Its `POST.md` is the post copy
  that ships with the video.
- `examples/three-orbit` — eight seconds of three.js: `"webgl": true`, a camera
  angle computed from `t`, and frames that match byte for byte across processes.
- `examples/lottie-reveal` — three seconds of Lottie: a hand-written shape
  animation seeked with `goToAndStop(frame, true)`, SVG renderer, no webgl.
- `examples/react-stage` — six seconds of React with no build step: browser
  modules, htm templates, `flushSync`, `renderReact`.
- `examples/collection-dex` — forty-three seconds, a paused GSAP timeline, a
  JSON cue sheet lined up with a shot table.
- `templates/starter` — what `seekreel init` writes: the contract in ninety
  lines with no dependencies.
- `family/` — the seekreel family sample pack: a 48-second React + three.js
  film with a cast, three sets, captions, bubbles, cards, photos and a Strudel
  soundtrack, built to be copied. See the section above and `family/GUIDE.md`.

## If you are making something for a person to publish

Render the variants their platform actually takes, give them the poster frame
for a thumbnail, and write the copy in a file next to the video rather than in
chat where it will be lost. Do not invent numbers, testimonials or benchmarks to
fill a caption — the honest cost of the tool is part of what makes the claim
credible.
