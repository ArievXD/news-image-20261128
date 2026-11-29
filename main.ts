// news-image-20261128 — renders a 1024x1024 newspaper infographic (entry.png)
// with Node 22 stdlib only. Deterministic: no clock, no random, no network.
// Usage: MAKEFUN_OUTPUT_DIR=out node main.ts   (writes entry.png there,
//        or ./entry.png when the variable is unset).
//
// ARCHITECTURE (new for this entry):
//  - FONT: glyphs are pen strokes in a tiny path DSL ("M x y", "L x y",
//    "Q cx cy x y" = quadratic Bezier). Each stroke is flattened into line
//    segments and drawn by stamping a circular pen along the path — a
//    calligraphic look, nothing like the span tables (27th), polygon
//    outlines (26th), dot matrix (25th), string strokes (24th) or the
//    em-grid define() engine (23rd).
//  - CANVAS: a single RGBA Uint8ClampedArray, painted opaquely.
//  - PNG: RGB, every scanline tries all five filters (None/Sub/Up/Average/
//    Paeth) and keeps the one with the smallest absolute-value sum, zlib
//    level 9, hand-rolled CRC32.
//  - TEXT: ragged-right greedy word wrap, per-glyph advances, centred
//    headlines, inline red kickers.

const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");

// ---------------------------------------------------------------- colours
const PAPER = [246, 241, 229];
const INK = [25, 25, 25];
const RED = [176, 36, 24];
const NAVY = [29, 48, 86];
const NAVY_LINE = [120, 140, 180];
const WHITE = [248, 246, 240];

// ------------------------------------------------------------------- font
// Grid: 12 units wide, 16 tall. Baseline y=12, cap top y=0, x-height top
// y=4, descender bottom y=16. Entry: [advance, [stroke, ...]].
// A stroke is a space-separated path: M x y | L x y | Q cx cy x y.
const FONT = {
  " ": [5, []],
  A: [11, ["M1 12 L6 0 L11 12", "M3.5 8 L8.5 8"]],
  B: [11, ["M2 0 L2 12 L7 12 Q11 12 11 8.5 Q11 6 8 6", "M2 6 L7 6 Q10 6 10 3 Q10 0 7 0 L2 0"]],
  C: [11, ["M10 2 Q8 0 5 0 Q1 0 1 6 Q1 12 5 12 Q8 12 10 10"]],
  D: [11, ["M2 0 L2 12 L7 12 Q11 12 11 6 Q11 0 7 0 L2 0"]],
  E: [10, ["M10 0 L2 0 L2 12 L10 12", "M2 6 L8 6"]],
  F: [10, ["M2 0 L2 12", "M2 0 L10 0", "M2 6 L8 6"]],
  G: [11, ["M10 3 Q8 0 5 0 Q1 0 1 6 Q1 12 5 12 Q10 12 10 7 L10 6 L6 6"]],
  H: [11, ["M2 0 L2 12", "M10 0 L10 12", "M2 6 L10 6"]],
  I: [5, ["M2.5 0 L2.5 12", "M0 0 L5 0", "M0 12 L5 12"]],
  J: [9, ["M7 0 L7 10 Q7 12 4 12 Q1 12 1 9"]],
  K: [11, ["M2 0 L2 12", "M10 0 L2 6", "M4 4 L10 12"]],
  L: [10, ["M2 0 L2 12 L10 12"]],
  M: [13, ["M1 12 L1 0 L6.5 5 L12 0 L12 12"]],
  N: [11, ["M2 12 L2 0 L10 12 L10 0"]],
  O: [11, ["M6 0 Q11 0 11 6 Q11 12 6 12 Q1 12 1 6 Q1 0 6 0"]],
  P: [11, ["M2 12 L2 0 L7 0 Q11 0 11 3 Q11 6 7 6 L2 6"]],
  Q: [11, ["M6 0 Q11 0 11 6 Q11 12 6 12 Q1 12 1 6 Q1 0 6 0", "M8 9 L11 13"]],
  R: [11, ["M2 12 L2 0 L7 0 Q11 0 11 3 Q11 6 7 6 L2 6", "M7 6 L11 12"]],
  S: [11, ["M10 2 Q9 0 6 0 Q2 0 2 3 Q2 6 6 6 Q10 6 10 9 Q10 12 6 12 Q3 12 2 10"]],
  T: [11, ["M1 0 L11 0", "M6 0 L6 12"]],
  U: [11, ["M2 0 L2 9 Q2 12 6 12 Q10 12 10 9 L10 0"]],
  V: [11, ["M1 0 L6 12 L11 0"]],
  W: [13, ["M1 0 L3.5 12 L6.5 4 L9.5 12 L12 0"]],
  X: [11, ["M1 0 L11 12", "M11 0 L1 12"]],
  Y: [11, ["M1 0 L6 6 L11 0", "M6 6 L6 12"]],
  Z: [11, ["M1 0 L11 0 L1 12 L11 12"]],
  a: [9, ["M8 4 L8 12", "M8 5 Q6 4 4 4 Q2 4 2 8 Q2 12 5 12 Q8 12 8 9"]],
  b: [9, ["M2 0 L2 12", "M2 8 Q2 4 6 4 Q9 4 9 8 Q9 12 6 12 L2 12"]],
  c: [9, ["M8 6 Q7 4 5 4 Q2 4 2 8 Q2 12 5 12 Q7 12 8 10"]],
  d: [9, ["M8 0 L8 12", "M8 8 Q8 4 5 4 Q2 4 2 8 Q2 12 5 12 L8 12"]],
  e: [9, ["M8 8 Q8 4 5 4 Q2 4 2 8 Q2 12 5 12 Q8 12 8 10", "M2 8 L8 8"]],
  f: [6, ["M4 12 L4 3 Q4 0 2 0 Q1 0 1 2", "M1 7 L6 7"]],
  g: [9, ["M8 8 Q8 4 5 4 Q2 4 2 8 Q2 12 5 12 L8 12", "M8 12 Q8 16 5 16 Q2 16 2 13"]],
  h: [9, ["M1 0 L1 12", "M1 7 Q1 4 4 4 Q7 4 7 7 L7 12"]],
  i: [5, ["M2.5 5 L2.5 12", "M1.5 2 L2.5 1 L3.5 2 L2.5 3"]],
  j: [5, ["M3 4 L3 13 Q3 16 1 16 Q0 16 0 14", "M2 2 L3 1 L4 2 L3 3"]],
  k: [9, ["M1 0 L1 12", "M8 4 L1 8", "M3 6 L8 12"]],
  l: [5, ["M2.5 0 L2.5 12"]],
  m: [13, ["M1 12 L1 5 Q1 4 2 4 L3 4 Q5 4 5 6 L5 12", "M5 6 Q5 4 7 4 L8 4 Q10 4 10 6 L10 12"]],
  n: [9, ["M1 12 L1 4", "M1 7 Q1 4 4 4 Q7 4 7 7 L7 12"]],
  o: [9, ["M5 4 Q8 4 8 8 Q8 12 5 12 Q2 12 2 8 Q2 4 5 4"]],
  p: [9, ["M1 4 L1 16", "M1 8 Q1 4 5 4 Q8 4 8 8 Q8 12 5 12 L1 12"]],
  q: [9, ["M8 4 L8 16", "M8 8 Q8 4 5 4 Q2 4 2 8 Q2 12 5 12 L8 12"]],
  r: [7, ["M1 12 L1 4", "M1 7 Q1 4 3 4 Q5 4 6 6"]],
  s: [9, ["M8 5 Q7 4 5 4 Q2 4 2 6 Q2 8 5 8 Q8 8 8 10 Q8 12 5 12 Q3 12 2 11"]],
  t: [6, ["M3 1 L3 12 Q3 13 5 13", "M1 5 L6 5"]],
  u: [9, ["M1 4 L1 9 Q1 12 4 12 Q7 12 7 9 L7 4"]],
  v: [9, ["M1 4 L4.5 12 L8 4"]],
  w: [13, ["M1 4 L3 12 L6 6 L9 12 L12 4"]],
  x: [9, ["M1 4 L8 12", "M8 4 L1 12"]],
  y: [9, ["M1 4 L4 11 L7 4", "M4 11 Q4 16 1 14"]],
  z: [9, ["M1 4 L8 4 L1 12 L8 12"]],
  "0": [10, ["M5 0 Q9 0 9 6 Q9 12 5 12 Q1 12 1 6 Q1 0 5 0"]],
  "1": [10, ["M5 0 L5 12", "M2.5 3 L5 0", "M2 12 L8 12"]],
  "2": [10, ["M1.5 2 Q1.5 0 4.5 0 Q8.5 0 8.5 3 Q8.5 6 5 8 L1.5 12 L9 12"]],
  "3": [10, ["M1.5 1 Q1.5 0 4.5 0 Q8.5 0 8.5 3 Q8.5 6 5.5 6", "M5.5 6 Q8.5 6 8.5 9 Q8.5 12 4.5 12 Q1.5 12 1.5 11"]],
  "4": [10, ["M7 0 L7 12", "M1 8 L8.5 8", "M7 0 L1.5 8"]],
  "5": [10, ["M9 0 L1.5 0 L1.5 5 Q1.5 6 3.5 6 L6 6 Q9 6 9 9 Q9 12 5 12 Q2 12 1.5 10"]],
  "6": [10, ["M8.5 2 Q7 0 4.5 0 Q1 0 1 6 Q1 12 5 12 Q9 12 9 8 Q9 4 5 4 Q2 4 2 8"]],
  "7": [10, ["M1 0 L9 0 L4.5 12"]],
  "8": [10, ["M5 0 Q9 0 9 3 Q9 6 5 6 Q1 6 1 3 Q1 0 5 0", "M5 6 Q9.5 6 9.5 9 Q9.5 12 5 12 Q0.5 12 0.5 9 Q0.5 6 5 6"]],
  "9": [10, ["M5 0 Q9 0 9 4 Q9 8 5 8 Q1 8 1 4 Q1 0 5 0", "M9 4 L9 12"]],
  ".": [5, ["M2 11 L3 10 L4 11 L3 12"]],
  ":": [5, ["M2 6 L3 5 L4 6 L3 7", "M2 11 L3 10 L4 11 L3 12"]],
  ";": [5, ["M2 6 L3 5 L4 6 L3 7", "M2.5 11 L3.5 10 L4.5 11 L3.5 12", "M3.5 12 Q3.5 14 2 15"]],
  ",": [5, ["M2.5 11 L3.5 10 L4.5 11 L3.5 12", "M3.5 12 Q3.5 14 2 15"]],
  "'": [5, ["M3.5 0 L2 5"]],
  "-": [7, ["M1 8 L6 8"]],
  "—": [12, ["M0 8 L12 8"]],
  $: [10, ["M9 2 Q8 0 5 0 Q1 0 1 3 Q1 6 5 6 Q9 6 9 9 Q9 12 5 12 Q2 12 1 10", "M5 -1 L5 13"]],
  "€": [10, ["M9 2 Q7 0 4.5 0 Q1 0 1 6 Q1 12 4.5 12 Q7 12 9 10", "M1 5 L7 5", "M1 8 L7 8"]],
};

// ------------------------------------------------------------------ canvas
const W = 1024;
const H = 1024;
const px = new Uint8ClampedArray(W * H * 4);

function fillCanvas(color) {
  for (let i = 0; i < W * H; i++) {
    px[i * 4] = color[0];
    px[i * 4 + 1] = color[1];
    px[i * 4 + 2] = color[2];
    px[i * 4 + 3] = 255;
  }
}

function setPixel(x, y, color) {
  const ix = Math.round(x);
  const iy = Math.round(y);
  if (ix < 0 || iy < 0 || ix >= W || iy >= H) return;
  const o = (iy * W + ix) * 4;
  px[o] = color[0];
  px[o + 1] = color[1];
  px[o + 2] = color[2];
  px[o + 3] = 255;
}

function fillRect(x, y, w, h, color) {
  const x0 = Math.max(0, Math.round(x));
  const y0 = Math.max(0, Math.round(y));
  const x1 = Math.min(W, Math.round(x + w));
  const y1 = Math.min(H, Math.round(y + h));
  for (let yy = y0; yy < y1; yy++) {
    for (let xx = x0; xx < x1; xx++) {
      const o = (yy * W + xx) * 4;
      px[o] = color[0];
      px[o + 1] = color[1];
      px[o + 2] = color[2];
      px[o + 3] = 255;
    }
  }
}

// Stamp a filled disc — the pen nib.
function disc(cx, cy, r, color) {
  const x0 = Math.floor(cx - r);
  const x1 = Math.ceil(cx + r);
  const y0 = Math.floor(cy - r);
  const y1 = Math.ceil(cy + r);
  const rr = r * r;
  for (let yy = y0; yy <= y1; yy++) {
    for (let xx = x0; xx <= x1; xx++) {
      const dx = xx + 0.5 - cx;
      const dy = yy + 0.5 - cy;
      if (dx * dx + dy * dy <= rr) setPixel(xx, yy, color);
    }
  }
}

function strokeSegment(x0, y0, x1, y1, r, color) {
  const len = Math.hypot(x1 - x0, y1 - y0);
  const steps = Math.max(1, Math.ceil(len / 0.5));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    disc(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, r, color);
  }
}

function strokeQuad(x0, y0, cx, cy, x1, y1, r, color) {
  const N = 8;
  let px0 = x0;
  let py0 = y0;
  for (let i = 1; i <= N; i++) {
    const t = i / N;
    const mt = 1 - t;
    const x = mt * mt * x0 + 2 * mt * t * cx + t * t * x1;
    const y = mt * mt * y0 + 2 * mt * t * cy + t * t * y1;
    strokeSegment(px0, py0, x, y, r, color);
    px0 = x;
    py0 = y;
  }
}

// Parse one path string and stroke it. Coordinates are in glyph units;
// ox/oy is the glyph origin in pixels, s is the scale.
function strokePath(d, ox, oy, s, r, color) {
  // Tokenise letters and numbers separately ("M1 0" -> M, 1, 0).
  const toks = d.match(/[MLQ]|-?\d*\.?\d+/g) || [];
  let i = 0;
  let cx = 0;
  let cy = 0;
  while (i < toks.length) {
    const cmd = toks[i++];
    if (cmd === "M") {
      cx = parseFloat(toks[i++]);
      cy = parseFloat(toks[i++]);
    } else if (cmd === "L") {
      const x = parseFloat(toks[i++]);
      const y = parseFloat(toks[i++]);
      strokeSegment(ox + cx * s, oy + cy * s, ox + x * s, oy + y * s, r, color);
      cx = x;
      cy = y;
    } else if (cmd === "Q") {
      const qx = parseFloat(toks[i++]);
      const qy = parseFloat(toks[i++]);
      const x = parseFloat(toks[i++]);
      const y = parseFloat(toks[i++]);
      strokeQuad(ox + cx * s, oy + cy * s, ox + qx * s, oy + qy * s, ox + x * s, oy + y * s, r, color);
      cx = x;
      cy = y;
    } else {
      throw new Error(`bad path token ${cmd} in "${d}"`);
    }
  }
}

// -------------------------------------------------------------------- text
function glyphOf(ch) {
  const g = FONT[ch];
  if (!g) throw new Error(`no glyph for ${JSON.stringify(ch)}`);
  return g;
}

function measure(text, s) {
  let w = 0;
  for (const ch of text) w += glyphOf(ch)[0] * s;
  return w;
}

// Draw one glyph; returns the advance in pixels.
function drawChar(ch, x, yTop, s, color) {
  const [adv, strokes] = glyphOf(ch);
  const r = 0.85 * s;
  const oy = yTop + 2 * s; // 2 units of headroom above the cap top
  for (const d of strokes) strokePath(d, x, oy, s, r, color);
  return adv * s;
}

// Draw a string left-aligned at (x, yTop). Returns the x after the text.
function drawString(text, x, yTop, s, color) {
  let cx = x;
  for (const ch of text) cx += drawChar(ch, cx, yTop, s, color);
  return cx;
}

function drawCentered(text, cx, yTop, s, color) {
  drawString(text, cx - measure(text, s) / 2, yTop, s, color);
}

function drawRight(text, rightX, yTop, s, color) {
  drawString(text, rightX - measure(text, s), yTop, s, color);
}

// Greedy ragged-right wrap. Returns an array of lines.
function wrap(text, s, maxW) {
  const words = text.split(" ");
  const lines = [];
  let cur = "";
  for (const w of words) {
    const trial = cur ? cur + " " + w : w;
    if (measure(trial, s) <= maxW || !cur) {
      cur = trial;
    } else {
      lines.push(cur);
      cur = w;
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

// --------------------------------------------------------------------- png
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, "ascii");
  data.copy(out, 8);
  out.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type, "ascii"), data])), 8 + data.length);
  return out;
}

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

// Encode the RGBA canvas as RGB PNG, choosing the best filter per row.
function encodePng() {
  const raw = Buffer.alloc(W * H * 3);
  for (let i = 0; i < W * H; i++) {
    raw[i * 3] = px[i * 4];
    raw[i * 3 + 1] = px[i * 4 + 1];
    raw[i * 3 + 2] = px[i * 4 + 2];
  }
  const stride = W * 3;
  const rows = [];
  const prev = Buffer.alloc(stride);
  for (let y = 0; y < H; y++) {
    const row = raw.subarray(y * stride, (y + 1) * stride);
    let best = null;
    let bestScore = Infinity;
    for (let f = 0; f <= 4; f++) {
      const out = Buffer.alloc(stride);
      let score = 0;
      for (let i = 0; i < stride; i++) {
        const a = i >= 3 ? row[i - 3] : 0;
        const b = prev[i];
        const c = i >= 3 ? prev[i - 3] : 0;
        let v;
        if (f === 0) v = row[i];
        else if (f === 1) v = row[i] - a;
        else if (f === 2) v = row[i] - b;
        else if (f === 3) v = row[i] - ((a + b) >> 1);
        else v = row[i] - paeth(a, b, c);
        out[i] = v & 0xff;
        const sv = out[i] >= 128 ? out[i] - 256 : out[i];
        score += Math.abs(sv);
      }
      if (score < bestScore) {
        bestScore = score;
        best = Buffer.concat([Buffer.from([f]), out]);
      }
    }
    rows.push(best);
    row.copy(prev);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0);
  ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const idat = zlib.deflateSync(Buffer.concat(rows), { level: 9 });
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", idat),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// ------------------------------------------------------------------ layout
const MARGIN = 42;
const CW = W - MARGIN * 2; // 940

function compose() {
  fillCanvas(PAPER);
  let y = 24;

  // top double rule
  fillRect(MARGIN, y, CW, 3, INK);
  y += 7;
  fillRect(MARGIN, y, CW, 1, INK);
  y += 8;

  // masthead
  drawCentered("THE WORLD IN ONE DAY", W / 2, y, 3.9, INK);
  y += 70;

  // sub-masthead line
  drawString("VOL. I — No. 334", MARGIN, y, 1.45, INK);
  drawCentered("SATURDAY, 28 NOVEMBER 2026", W / 2, y, 1.45, INK);
  drawRight("ONE DAY, ONE PAGE", W - MARGIN, y, 1.45, INK);
  y += 26;

  fillRect(MARGIN, y, CW, 2, INK);
  y += 10;

  // kicker
  drawCentered("SAUDI ARABIA — REFINERY HIT, ONE KILLED", W / 2, y, 2.0, RED);
  y += 36;

  // headline (centred, wrapped)
  const hl = wrap("HOUTHI BLAMED AS STRIKE HITS SAUDI REFINERY", 3.2, CW);
  for (const line of hl) {
    drawCentered(line, W / 2, y, 3.2, INK);
    y += 58;
  }
  y += 4;

  // deck
  const deck = wrap(
    "A projectile struck Aramco's Jazan refinery on Thursday, killing a Nepali worker and halting some operations. Riyadh blames the Houthis.",
    1.6,
    CW
  );
  for (const line of deck) {
    drawString(line, MARGIN, y, 1.6, INK);
    y += 29;
  }
  y += 8;

  // stat band
  fillRect(MARGIN, y, CW, 60, NAVY);
  const stats = [
    ["1", "KILLED"],
    ["110", "DRONES DOWNED"],
    ["€45BN", "LOAN STALLED"],
    ["12,021", "EBOLA CASES"],
  ];
  for (let i = 0; i < 4; i++) {
    const cx = MARGIN + i * (CW / 4) + CW / 8;
    drawCentered(stats[i][0], cx, y + 0, 2.2, WHITE);
    drawCentered(stats[i][1], cx, y + 38, 1.2, WHITE);
    if (i < 3) fillRect(MARGIN + (i + 1) * (CW / 4) - 1, y + 8, 1, 44, NAVY_LINE);
  }
  y += 60;
  y += 12;

  // support stories
  const supports = [
    {
      kick: "EUROPE — ",
      head: "EU SUMMIT ENDS WITH NO BUDGET DEAL",
      body: "After 14 hours of talks, EU leaders failed to agree on the 2028-2034 budget or a €45bn loan for Ukraine. Next try: Dec. 17-18.",
    },
    {
      kick: "UKRAINE — ",
      head: "155 DRONES IN ONE NIGHT",
      body: "Russia launched 155 drones overnight, 83 of them jet-powered. Air defences downed 110, but 27 sites were hit and six regions lost power.",
    },
    {
      kick: "HORMUZ — ",
      head: "TANKERS HIT MINES AS BRENT TOPS $97",
      body: "At least two tankers hit mines in the Strait of Hormuz. Brent rose to $97.71 a barrel on Friday, its highest since Nov. 6.",
    },
    {
      kick: "NEW ZEALAND — ",
      head: "COALITION ONE SEAT SHORT",
      body: "Final results leave Luxon's coalition with 65 of 130 seats. The newcomer Opportunity Party, with 7 seats, holds the balance of power.",
    },
  ];
  for (const s of supports) {
    const kx = drawString(s.kick, MARGIN, y, 1.85, RED);
    drawString(s.head, kx, y, 1.85, INK);
    y += 34;
    const lines = wrap(s.body, 1.4, CW);
    if (lines.length > 2) throw new Error(`support body wrapped to ${lines.length} lines: ${s.body}`);
    for (const line of lines) {
      drawString(line, MARGIN, y, 1.4, INK);
      y += 26;
    }
    y += 10;
  }

  // also today
  drawString("ALSO TODAY", MARGIN, y, 1.7, RED);
  y += 31;
  const also = [
    ["GAZA — ", "Strikes kill 10 in Gaza, including Hamas official Khaled Abu Nada."],
    ["EBOLA — ", "Congo Ebola cases pass 12,000, with 5,904 dead."],
    ["CHESS — ", "Game 4 ends in a 34-move draw; match level 2-2."],
  ];
  for (const [kick, text] of also) {
    const kx = drawString(kick, MARGIN, y, 1.45, RED);
    drawString(text, kx, y, 1.45, INK);
    y += 26;
  }
  y += 6;

  // footer
  fillRect(MARGIN, y, CW, 2, INK);
  y += 8;
  drawCentered("THE WORLD IN ONE DAY — SATURDAY, 28 NOVEMBER 2026", W / 2, y, 1.25, INK);
  y += 23;

  if (y > H) throw new Error(`layout overflow: final y ${y} > ${H}`);
  return y;
}

// -------------------------------------------------------------------- main
function main() {
  const finalY = compose();
  const png = encodePng();
  const outDir = process.env.MAKEFUN_OUTPUT_DIR || ".";
  fs.mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, "entry.png");
  fs.writeFileSync(outPath, png);
  console.log(`wrote ${outPath} (${png.length} bytes), final y ${finalY}`);
}

main();
