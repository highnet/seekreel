/**
 * The stage helpers, served to every render at /_seekreel/stage.js.
 *
 * Nothing here is required — a stage that reads `t` itself and stamps the
 * attribute itself is a complete stage, and that stays true. These exist
 * because three lines of boilerplate written slightly differently in every
 * project is how a contract quietly stops being one, and because React needs
 * one thing done exactly right (see `renderReact`).
 *
 * This file is JavaScript rather than TypeScript, unlike the rest of the tool:
 * it runs in the browser, and the browser is the one thing in this pipeline
 * that cannot strip types. Its types are in stage.d.ts next door.
 */

/** The timestamp this frame belongs to, in seconds. */
export function time() {
  return parseFloat(new URLSearchParams(location.search).get("t") || "0");
}

/** Progress through [a, b], clamped. The only timing primitive most films need. */
export function span(a, b, t = time()) {
  return Math.min(1, Math.max(0, (t - a) / (b - a)));
}

/** The frame index this timestamp sits on, given a frame rate. */
export function frame(fps, t = time()) {
  return Math.round(t * fps);
}

/**
 * Say the picture is final. Everything drawn has to be drawn before this runs:
 * seekreel takes the screenshot the moment it appears.
 */
export function markReady() {
  document.documentElement.setAttribute("data-seekreel-ready", "1");
}

/**
 * Render a React element once, synchronously, and mark the frame ready.
 *
 * React 19 schedules work rather than doing it: `root.render(element)` returns
 * before anything is on the page, so a stage that marks itself ready on the
 * next line is screenshotting an empty document. `flushSync` is the whole fix —
 * it commits before it returns — which is why it is a required argument rather
 * than something this helper tries to import for you.
 *
 *   import { createRoot } from "./vendor/react-dom-client.js";
 *   import { flushSync } from "./vendor/react-dom.js";
 *   import { renderReact } from "/_seekreel/stage.js";
 *
 *   renderReact({ root: createRoot(document.getElementById("stage")), flushSync },
 *               html`<${Film} t=${time()} />`);
 *
 * A stage is one frame of a film, so the component tree has to be a pure
 * function of its props: no state that survives a page load, no effects that
 * arrive after the commit, no data fetched unless you await it first and render
 * after.
 */
export function renderReact({ root, flushSync }, element, { ready = true } = {}) {
  if (!root || typeof flushSync !== "function") {
    throw new Error("renderReact needs { root, flushSync } — see /_seekreel/stage.js");
  }
  flushSync(() => root.render(element));
  if (ready) markReady();
}

/**
 * Mark ready once the fonts and images already in the document have arrived.
 *
 * seekreel waits for `document.fonts.ready` itself, so this is for the other
 * half: an <img> that has not decoded yet will screenshot as a blank box.
 */
export async function markReadyWhenLoaded() {
  const images = [...document.images].filter((image) => !image.complete);
  await Promise.all([
    document.fonts?.ready,
    ...images.map((image) => image.decode().catch(() => undefined)),
  ]);
  markReady();
}

/* ------------------------------------------------------------------ editing */

/** Smooth in and out, the curve most cuts and moves want. */
export function ease(k) {
  return k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
}

/**
 * 0 → 1 → 0 across [a, b], easing in and out over `fade` seconds at each end.
 * The shape of anything that appears for a while: a lower third, a caption,
 * a chip, a title card.
 */
export function shown(a, b, fade = 0.4, t = time()) {
  return Math.min(ease(span(a, a + fade, t)), 1 - ease(span(b - fade, b, t)));
}

/**
 * Recorded footage, as cut by `seekreel footage`.
 *
 *   const film = await loadFootage("footage");
 *   stage.append(await film.image());          // this frame, decoded
 *   const clip = film.clip();                  // which clip t is in
 *   const at = film.toFilm("compare", 12.4);   // source second → film second
 *
 * The frame is an <img> of a JPEG on disk rather than a seeked <video>:
 * exact on every frame, where a <video> is exact most of the time.
 */
export async function loadFootage(dir = "footage") {
  const base = dir.replace(/\/$/, "");
  const response = await fetch(`${base}/footage.json`);
  if (!response.ok) throw new Error(`No ${base}/footage.json — run \`seekreel footage\` first`);
  const index = await response.json();

  const frameAt = (t = time()) => Math.max(0, Math.min(index.frames - 1, Math.round(t * index.fps)));
  return {
    ...index,
    frameAt,
    url: (t = time()) => `${base}/frames/${String(frameAt(t)).padStart(5, "0")}.jpg`,
    /** An <img> of this moment, decoded so the screenshot cannot catch it blank. */
    async image(t = time()) {
      const img = new Image(index.width, index.height);
      img.src = this.url(t);
      await img.decode().catch(() => undefined);
      return img;
    },
    /** The clip on screen at t; during a transition, the one arriving. */
    clip(t = time()) {
      let found = index.clips[0];
      for (const clip of index.clips) if (t >= clip.start) found = clip;
      return found;
    },
    byLabel: (label) => index.clips.find((clip) => clip.label === label),
    /** Where a moment of a clip's source lands in the film. */
    toFilm(label, sourceSeconds) {
      const clip = index.clips.find((c) => c.label === label);
      if (!clip) return null;
      return clip.start + (sourceSeconds - clip.from) / clip.speed;
    },
  };
}

/**
 * The cel clock. A drawn overlay holds this long while the plate — the footage
 * JPEG — stays at the film's own frame rate.
 *
 *   const cel = onTwos(t);          // 12fps by default
 *   ink.style.transform = plateJitter(cel, 1);
 *
 * `Math.floor(t * fps + 1e-6) / fps`: the extra millionth keeps a timestamp
 * that landed a float under the boundary from slipping back a whole cel.
 */
export function onTwos(t = time(), fps = 12) {
  return Math.floor(t * fps + 1e-6) / fps;
}

/**
 * A punch-in: scale toward a point and back, the editor's way of saying "look
 * here". Returns a CSS transform for an element whose transform-origin is its
 * top left corner (`transform-origin: 0 0`).
 *
 *   img.style.transform = punchIn(clicks.filter(c => c.zoom), { scale: 1.2 });
 *
 * Each point is { t, x, y } in the element's own pixels; the move starts
 * `lead` seconds before t and lets go `hold` seconds after. A point may
 * override `scale`, `lead`, `hold` and `ease`. The punch on screen is whichever
 * point's envelope is strongest — the same rule as before.
 *
 * `follow(t) → { x, y }`, on the options or on a point, aims the active punch
 * at a moving target (a face from `loadFaceTrack`) instead of the pixel that
 * was clicked. It is only asked while that punch is actually up.
 */
export function punchIn(points, { scale = 1.2, lead = 0.9, hold = 0.8, ease: inOut = 0.7, follow = null, t = time() } = {}) {
  let best = { k: 0, x: 0, y: 0, scale };
  for (const p of points) {
    const pLead = p.lead ?? lead;
    const pHold = p.hold ?? hold;
    const pEase = p.ease ?? inOut;
    const pScale = p.scale ?? scale;
    const k = Math.min(
      ease(span(p.t - pLead, p.t - pLead + pEase, t)),
      1 - ease(span(p.t + pHold, p.t + pHold + pEase, t)),
    );
    if (k > best.k) {
      const fn = p.follow ?? follow;
      let x = p.x;
      let y = p.y;
      if (typeof fn === "function") {
        const aim = fn(t);
        if (aim && Number.isFinite(aim.x) && Number.isFinite(aim.y)) {
          x = aim.x;
          y = aim.y;
        }
      }
      best = { k, x, y, scale: pScale };
    }
  }
  const s = 1 + (best.scale - 1) * best.k;
  return `translate(${-best.x * (s - 1)}px, ${-best.y * (s - 1)}px) scale(${s})`;
}

/**
 * Four tracings of the same drawing, never quite on the pegs. Quantized with
 * `onTwos`, so a 24fps plate still holds each one for two film frames at 12.
 * `seed` picks which drawing you are on, so two layers do not boil in step.
 * `fat` is there for a line that should breathe; nothing here applies it.
 */
const BOIL = [
  { x: 0, y: 0, rot: 0, fat: 1 },
  { x: 0.65, y: -0.4, rot: 0.18, fat: 1.012 },
  { x: -0.5, y: 0.45, rot: -0.15, fat: 0.988 },
  { x: 0.28, y: 0.22, rot: 0.07, fat: 1.006 },
];

function mod(n, m) {
  return ((n % m) + m) % m;
}

export function boil(t = time(), seed = 0, fps = 12) {
  const step = Math.floor(onTwos(t, fps) * fps + 1e-6);
  const row = BOIL[mod(step + Math.trunc(seed), BOIL.length)];
  return { x: row.x, y: row.y, rot: row.rot, fat: row.fat };
}

/** `boil` as a CSS transform: translate and rotate, scaled by `amount`. */
export function plateJitter(t = time(), seed = 0, amount = 1, fps = 12) {
  const b = boil(t, seed, fps);
  const n = (v) => Math.round(v * amount * 1000) / 1000;
  return `translate(${n(b.x)}px, ${n(b.y)}px) rotate(${n(b.rot)}deg)`;
}

/**
 * A caption's window in film seconds.
 *
 * No label: the cue's own `{ start, end }`. `{ label, src0, src1 }` is a span
 * of the source recording, mapped the same way `toFilm` maps one moment:
 * `(src - from) / speed`, added to the clip's start. `{ label, rel0, rel1 }`
 * is an offset from that start, or from the end of the arrival transition
 * when `afterArrive` is set — so a line can wait out the dissolve.
 */
export function captionWindow(film, cap) {
  if (cap.label == null || cap.label === "") return { start: cap.start, end: cap.end };
  const clip = typeof film?.byLabel === "function"
    ? film.byLabel(cap.label)
    : film?.clips?.find((c) => c.label === cap.label);
  if (!clip) throw new Error(`captionWindow: no footage clip labelled "${cap.label}"`);
  if (cap.src0 != null || cap.src1 != null) {
    const speed = clip.speed || 1;
    const toFilm = (src) => clip.start + (src - clip.from) / speed;
    return {
      start: cap.src0 != null ? toFilm(cap.src0) : clip.start,
      end: cap.src1 != null ? toFilm(cap.src1) : clip.end,
    };
  }
  if (cap.rel0 != null || cap.rel1 != null) {
    const origin = clip.start + (cap.afterArrive ? (clip.transition?.duration || 0) : 0);
    return {
      start: origin + (cap.rel0 ?? 0),
      end: cap.rel1 != null ? origin + cap.rel1 : clip.end,
    };
  }
  return { start: cap.start, end: cap.end };
}

/**
 * `shown` across a caption's window. `fade` defaults shorter than `shown`'s
 * own, because a caption is usually a line and not a title card.
 */
export function captionOpacity(film, cap, fade = 0.2, t = time()) {
  const { start, end } = captionWindow(film, cap);
  return shown(start, end, fade, t);
}

/**
 * The caption on screen at t, from a list of cues.
 *
 * Without `film`, a cue is `{ start, end, text }` in film seconds, as before.
 * With `film`, a cue may instead name a clip: `{ label, src0, src1 }` or
 * `{ label, rel0, rel1, afterArrive }`. See `captionWindow`.
 * Captions are data; how they look is the stage's business.
 */
export function captionAt(cues, t = time(), film = null) {
  for (const cue of cues) {
    const win = film ? captionWindow(film, cue) : cue;
    if (t >= win.start && t < win.end) return cue;
  }
  return null;
}

/**
 * The centre of the face nearest `t`, linearly between the samples on either
 * side. `points` is the `points` array of a face track, in time order.
 * `x` and `y` are the centre, not the box's corner — `punchIn`'s `follow`
 * can take the result as it is.
 */
export function faceAt(points, t = time()) {
  if (!points?.length) return null;
  // The file is written in time order. A hand-built list might not be.
  let ordered = points;
  for (let i = 1; i < points.length; i++) {
    if (points[i].t < points[i - 1].t) {
      ordered = [...points].sort((a, b) => a.t - b.t);
      break;
    }
  }
  let prev = null;
  let next = null;
  for (const p of ordered) {
    if (p.t <= t) prev = p;
    else { next = p; break; }
  }
  const center = (p) => {
    const w = p.w ?? 0;
    const h = p.h ?? 0;
    return { x: p.x + w / 2, y: p.y + h / 2, w, h, label: p.label ?? null };
  };
  if (!prev) return center(next);
  if (!next || next.t === prev.t) return center(prev);
  const k = (t - prev.t) / (next.t - prev.t);
  const a = center(prev);
  const b = center(next);
  return {
    x: a.x + (b.x - a.x) * k,
    y: a.y + (b.y - a.y) * k,
    w: a.w + (b.w - a.w) * k,
    h: a.h + (b.h - a.h) * k,
    label: k < 0.5 ? a.label : b.label,
  };
}

/**
 * The face track written by `seekreel faces`.
 *
 *   const faces = await loadFaceTrack();
 *   img.style.transform = punchIn(clicks, { follow: (now) => faces.at(now) });
 */
export async function loadFaceTrack(url = "footage/face-track.json") {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`No ${url} — run \`seekreel faces\` first`);
  const track = await response.json();
  const points = track.points ?? [];
  return {
    ...track,
    points,
    at(t = time()) {
      return faceAt(points, t);
    },
  };
}

/**
 * Lay out a line with an opentype.js Font. Not bundled: pass the Font you
 * loaded. The result is paths and advances, nothing drawn and no particular
 * look — the stage decides how a path gets ink.
 *
 * Each glyph's `d` is in opentype's coordinates, baseline at y = 0 (y grows
 * downward, so ascenders are negative). `baseline` is how far to translate
 * the paths so the em box starts at y = 0; `height` is that box.
 */
export function layoutGlyphs(font, text, fontSize) {
  if (!font || typeof font.charToGlyph !== "function") {
    throw new Error("layoutGlyphs expects an opentype.js Font (charToGlyph, getPath)");
  }
  const units = font.unitsPerEm;
  if (!(units > 0) || !(fontSize > 0)) {
    throw new Error("layoutGlyphs needs a font with unitsPerEm and a positive fontSize");
  }
  const scale = fontSize / units;
  const glyphs = [];
  let pen = 0;
  let prev = null;
  for (const ch of String(text)) {
    const glyph = font.charToGlyph(ch);
    if (prev && typeof font.getKerningValue === "function") {
      pen += (font.getKerningValue(prev, glyph) || 0) * scale;
    }
    const width = (glyph.advanceWidth ?? 0) * scale;
    const path = glyph.getPath(pen, 0, fontSize);
    if (!path || typeof path.toPathData !== "function") {
      throw new Error("layoutGlyphs expects glyph.getPath() to return a path with toPathData");
    }
    glyphs.push({ ch, d: path.toPathData(2), x: pen, width });
    pen += width;
    prev = glyph;
  }
  const ascender = (font.ascender ?? units * 0.8) * scale;
  const descender = (font.descender ?? units * -0.2) * scale;
  return { glyphs, width: pen, height: ascender - descender, baseline: ascender };
}
