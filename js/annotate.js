(function () {
'use strict';
// Annotations: fingerings, comments, highlights, added notes and an eraser, drawn over the music.
//
// Everything is stored in PAGE units (the same units as the layout), per stored file, so markings stay
// put when you zoom, hide headers, or the screens are re-packed. The original file is never changed.
//
// Items (all have id and p = page number):
//   { t:'fing',  x, y, s, d }              fingering text s, centred at x,y; d = staff spacing it was sized from
//   { t:'cmt',   x, y, s, d }              comment: one line of free text s (up to 80 characters), centred at x,y; d = staff spacing it was sized from
//   { t:'hl',    x0, y0, x1, y1, c, gid }  translucent highlight rectangle (one per page it crosses; gid ties them)
//   { t:'note',  x, y, d, a?, n? }         notehead, centred at x,y; n = '2' | '1' (an open half / whole head; none = solid; no stems); a = 's' | 'f' | 'n' draws a sharp, flat or natural sign instead
//   { t:'erase', pts:[[x,y]], r, rows, rh, ln, sm }   a notehead or accidental rubbed out: its exact pixels as row runs (page units, rh tall), plus the staff/ledger-line pieces and stem to put back (older files: strokes of stamps, or a hull)
//
// The Move tool can drag, nudge and delete every kind of item. Moving an erase stroke moves the patch (not the music under it); deleting it brings the erased music back.
//
// Layers are drawn in a fixed order (erase, highlights, notes, fingerings and comments) whatever order they were made in,
// so erasing a note under a highlight leaves the highlight intact.

const COLORS = [['Yellow', '#ffe14d'], ['Green', '#7be08a'], ['Pink', '#ff8fc2'], ['Blue', '#7cc4ff'], ['Orange', '#ffb259']];
const TOOL_KEYS = { f: 'fing', h: 'hl', n: 'note', e: 'erase', c: 'cmt', m: 'move' };
const FING_COLOR = '#1d4ed8';
const CMT_COLOR = '#9a3412', CMT_SIZE = 1.8, CMT_MAX = 80;   // comments: italic text, 1.8 staff spaces tall, at most 80 characters
const FING_SIZE = 1.8;                      // font size, in staff spaces
const NOTE = { rx: 0.65, ry: 0.53, grow: 0 };   // notehead half-axes in staff spaces, tilt in radians; grow = extra page units on each radius (2 more across)
const ACC = { s: '\u266F', f: '\u266D', n: '\u266E' };    // accidental signs
const ACC_TITLES = { o: 'Note', s: 'Sharp', f: 'Flat', n: 'Natural' };
const DURS = [['4', 'Solid note (quarter, eighth, sixteenth)'], ['2', 'Half note (open)'], ['1', 'Whole note (open)']];      // the note menu, nearest the palette first
const ACC_KINDS = ['s', 'f', 'n'];
const DUR_SHORT = { '4': 'Solid', '2': 'Half', '1': 'Whole' };
const noteRx = d => NOTE.rx * d + NOTE.grow, noteRy = d => NOTE.ry * d + NOTE.grow;
// The eraser is one size: that of the selected note's head (mean of its half-width and half-height; the em is 4 staff spaces, so
// (width + height in 1/1000 em) x d / 1000). Quarter and half notes share a head; the whole note's is a little larger.
const HEAD_WH = { '4': [325, 265], '2': [325, 265], '1': [373, 270] };
const HEAD_OUT = { '4': 'M0 42C0 85 31 133 112 133C216 133 325 48 325 -40C325 -99 275 -132 213 -132C116 -132 0 -50 0 42Z', '2': null,
  '1': 'M187 -136C49 -136 0 -66 0 -1C0 64 49 134 187 134C325 134 373 64 373 -1C373 -66 325 -136 187 -136Z' };   // outer outline of each notehead
HEAD_OUT['2'] = HEAD_OUT['4'];
const headPath = k => HEAD_OUT[k] ? (HEAD_OUT[k + '#'] || (HEAD_OUT[k + '#'] = new Path2D(HEAD_OUT[k]))) : null;
const eraserR = (d, dur) => { const [w, h] = HEAD_WH[dur] || HEAD_WH['4']; return (w + h) * d / 1000; };
const uid = () => crypto.randomUUID();
// The noteheads and accidentals are characters of the Leland music font (SMuFL; SIL Open Font License; vendor/leland/), the font MuseScore uses, so
// they match printed music. The font's em is 4 staff spaces. For each: c = the character, w = its width and cy = its vertical centre (both in 1/1000
// em, y down, 0 = the note's pitch line), used to centre it on a click and in a button; p = the same outline as an SVG path, which is drawn
// instead whenever the font is not available (still loading, or not cached on a device), so a mark is never blank.
const LEL = {
  '4': { c: '\uE0A4', w: 325, cy: 0, p: 'M0 42C0 85 31 133 112 133C216 133 325 48 325 -40C325 -99 275 -132 213 -132C116 -132 0 -50 0 42Z' },        // solid notehead
  '2': { c: '\uE0A3', w: 325, cy: 0, p: 'M75 86C42 86 35 59 35 50C35 1 203 -85 250 -85C274 -85 290 -71 290 -49C290 1 121 86 75 86ZM213 -132C116 -132 0 -51 0 42C0 85 31 133 112 133C216 133 325 48 325 -40C325 -99 275 -132 213 -132Z' },        // open half-note head
  '1': { c: '\uE0A2', w: 373, cy: 0, p: 'M195 102C167 102 148 94 135 69C122 44 104 -20 103 -47C101 -74 111 -90 135 -98C147 -102 163 -104 178 -104C206 -104 224 -98 238 -71C252 -44 270 20 270 45C270 94 236 102 195 102ZM187 -136C49 -136 0 -66 0 -1C0 64 49 134 187 134C325 134 373 64 373 -1C373 -66 325 -136 187 -136Z' },        // open whole-note head
  s: { c: '\uE262', w: 244, cy: 0, p: 'M78 -74 167 -92V73L78 92ZM233 -105C239 -106 244 -113 244 -119V-178C244 -186 238 -192 230 -192H228L195 -185V-334H167V-179L78 -161V-302H50V-155L11 -147C5 -146 0 -139 0 -133V-75C0 -67 6 -61 14 -61H17L50 -68V97L11 105C5 106 0 113 0 119V177C0 185 6 191 14 191H17L50 184V333H78V178L167 160V301H195V154L233 147C239 146 244 139 244 133V74C244 66 238 60 230 60H228L195 67V-98Z' },        // sharp
  f: { c: '\uE260', w: 203, cy: -139, p: 'M132 -40C132 39 91 81 33 127L36 -68C38 -77 53 -106 93 -106C129 -106 132 -72 132 -51ZM120 -155C70 -155 41 -124 36 -118L40 -439C40 -447 34 -453 26 -453H14C6 -453 0 -447 0 -439L5 162C5 170 11 176 19 176C21 176 25 175 27 174C113 131 203 49 203 -54C203 -106 179 -155 120 -155Z' },        // flat
  n: { c: '\uE261', w: 171, cy: -1, p: 'M28 97V-67L144 -100V65ZM166 -183C164 -185 161 -186 158 -186C157 -186 155 -185 154 -185L28 -150V-325H0V170C0 178 6 183 14 183H18L144 148V323H171V-172C171 -176 169 -181 166 -183Z' },        // natural
};
const LELP = {};
let lelReady = false;                                        // the font file has loaded
// The font is added from here (not only from the stylesheet) so a stale cached stylesheet can't leave it out; marks repaint once it is there.
const LELAND_READY = (() => {
  try {
    if (!window.FontFace || !document.fonts) return Promise.resolve();
    const ff = new FontFace('Leland', "url(vendor/leland/Leland.woff2) format('woff2')", { display: 'block' });
    document.fonts.add(ff);
    return ff.load().then(() => { lelReady = true; }).catch(() => {});
  } catch { return Promise.resolve(); }
})();
// Draws shape k centred across x, with its pitch line at y, in c's fill colour; sc = page pixels per 1/1000 em (staff spacing / 250).
function drawLel(c, k, x, y, sc) {
  const g = LEL[k];
  if (lelReady) { c.font = `${1000 * sc}px Leland`; c.textAlign = 'left'; c.textBaseline = 'alphabetic'; c.fillText(g.c, x - g.w * sc / 2, y); return; }
  c.save(); c.translate(x - g.w * sc / 2, y); c.scale(sc, sc);
  c.fill(LELP[k] || (LELP[k] = new Path2D(g.p)), 'evenodd'); c.restore();
}
// A notehead (dur '4' solid, '2' open half, '1' open whole; no stems), centred on the origin of `c`; dS = the staff spacing in pixels.
function noteGlyph(c, dur, dS) { drawLel(c, dur, 0, 0, dS / 250); }

// ---------- staff helpers ----------
const stavesOn = (layout, p) => (layout.staves || []).filter(s => s.p === p);

function typicalD(layout, p) {
  const on = stavesOn(layout, p);
  const all = on.length ? on : (layout.staves || []);
  if (!all.length) return (layout.pages[p - 1]?.h || 800) / 90;
  const ds = all.map(s => s.d).sort((a, b) => a - b);
  return ds[ds.length >> 1];
}

// The staff nearest to y on page p (within a few staff spaces), or null.
function staffAt(layout, p, y) {
  let best = null, bd = Infinity;
  for (const s of stavesOn(layout, p)) {
    const bottom = s.top + (s.n - 1) * s.d;
    const dist = y < s.top ? s.top - y : (y > bottom ? y - bottom : 0);
    if (dist < bd) { bd = dist; best = s; }
  }
  return best && bd <= 4 * best.d ? best : null;
}

const dAt = (layout, p, y) => (staffAt(layout, p, y) || { d: typicalD(layout, p) }).d;

// Snap y to the nearest line or space of its staff (half-spaces), so an added note sits on the staff.
function snapNote(layout, p, y) {
  const s = staffAt(layout, p, y);
  if (!s) return { y, d: typicalD(layout, p) };
  return { y: s.top + Math.round((y - s.top) / (s.d / 2)) * (s.d / 2), d: s.d };
}

// ---------- picture helpers for the eraser ----------
let headCtx = null, fatCtx = null;
const ERASER_SIDE = 1.3;                                      // the eraser is a square this many staff spaces wide: just covers a quarter note
// Connected pieces of a 0/1 picture: { lab: Int32Array (piece number or -1), list: [{ idx, x0, x1, y0, y1 }] }
function components(src, w, h, eight) {
  const lab = new Int32Array(w * h).fill(-1), list = [];
  for (let i0 = 0; i0 < w * h; i0++) {
    if (!src[i0] || lab[i0] >= 0) continue;
    const id = list.length, idx = [], stack = [i0];
    lab[i0] = id;
    let x0 = w, x1 = 0, y0 = h, y1 = 0;
    while (stack.length) {
      const i = stack.pop(), x = i % w, y = (i / w) | 0;
      idx.push(i); if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        if ((!dx && !dy) || (!eight && dx && dy)) continue;
        const xx = x + dx, yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
        const j = yy * w + xx;
        if (src[j] && lab[j] < 0) { lab[j] = id; stack.push(j); }
      }
    }
    list.push({ idx, x0, x1, y0, y1 });
  }
  return { lab, list };
}
// What is left of an ink picture when everything thinner than a notehead (staff lines, stems, barlines, flags) is taken away; small
// enclosed pockets are filled first so open heads count as solid.
function headMask(ink, w, h, ds) {
  const seen = new Uint8Array(w * h), fill = new Uint8Array(w * h), maxHole = 0.9 * ds * ds;
  for (let i0 = 0; i0 < w * h; i0++) {
    if (ink[i0] || seen[i0]) continue;
    const comp = [i0], stack = [i0]; seen[i0] = 1;
    let edge = false;
    while (stack.length) {
      const i = stack.pop(), x = i % w, y = (i / w) | 0;
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) edge = true;
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1]) if (j >= 0 && !ink[j] && !seen[j]) { seen[j] = 1; stack.push(j); comp.push(j); }
    }
    if (!edge && comp.length <= maxHole) for (const j of comp) fill[j] = 1;
  }
  let img = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) img[i] = ink[i] || fill[i] ? 1 : 0;
  const re = Math.max(1, Math.round(0.2 * ds));
  const pass = (src, horiz, min) => {
    const out = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let v = min ? 1 : 0;
      for (let k = -re; k <= re; k++) {
        const xx = horiz ? x + k : x, yy = horiz ? y : y + k;
        const q = xx < 0 || yy < 0 || xx >= w || yy >= h ? 0 : src[yy * w + xx];
        if (min) { if (!q) { v = 0; break; } } else if (q) { v = 1; break; }
      }
      out[y * w + x] = v;
    }
    return out;
  };
  return pass(pass(pass(pass(img, true, true), false, true), true, false), false, false);
}

function fingBox(it) {
  const fs = FING_SIZE * it.d;
  const w = Math.max(it.s.length * 0.62 * fs, fs * 0.8) + 0.3 * fs, h = fs * 1.1;
  return { x0: it.x - w / 2, x1: it.x + w / 2, y0: it.y - h / 2, y1: it.y + h / 2 };
}
// A comment's text is measured (the width depends on the letters), so its box is the real size of what is drawn.
const cmtFont = fs => `italic 600 ${fs}px ui-sans-serif, system-ui, Arial, sans-serif`;
let cmtCtx = null;
function cmtBox(it) {
  cmtCtx = cmtCtx || document.createElement('canvas').getContext('2d');
  const fs = CMT_SIZE * it.d;
  cmtCtx.font = cmtFont(100);
  const w = cmtCtx.measureText(it.s || 'n').width * fs / 100 + 0.6 * fs, h = fs * 1.3;
  return { x0: it.x - w / 2, x1: it.x + w / 2, y0: it.y - h / 2, y1: it.y + h / 2 };
}
const textBox = it => it.t === 'cmt' ? cmtBox(it) : fingBox(it);       // the box of a fingering or a comment
const isText = it => it.t === 'fing' || it.t === 'cmt';
const circleHitsBox = (px, py, r, b) => {
  const cx = Math.min(Math.max(px, b.x0), b.x1), cy = Math.min(Math.max(py, b.y0), b.y1);
  return (px - cx) ** 2 + (py - cy) ** 2 <= r * r;
};

// ---------- drawing ----------
// Staff lines back where whiteout boxes (segs, device px) crossed them: each copied from a clean column of the same line just outside the boxes.
function restoreStaff(ctx, segs, S, X, Y, staves, base) {
  let ux0 = 1e9, ux1 = -1e9;
  for (const sg of segs) { ux0 = Math.min(ux0, sg.x0); ux1 = Math.max(ux1, sg.x1); }
  for (const st of staves) for (let k = 0; k < st.n; k++) {
    const yc = Y(st.top + k * st.d), t1 = Math.max(st.th * S, 1), thd = t1 + 3, top = Math.floor(yc - thd / 2), hh = Math.ceil(thd);
    const hit = segs.filter(sg => sg.y1 >= yc - thd && sg.y0 <= yc + thd);
    if (!hit.length) continue;
    let src = -1;                                                      // a clean column of the line just outside what was swept
    if (base) {
      const xa = Math.max(0, Math.floor(ux0) - 60), xb = Math.min(base.width, Math.ceil(ux1) + 60), wd = xb - xa;
      if (wd > 4 && top - 2 >= 0 && top + hh + 2 <= base.height) {
        let d; try { d = base.getContext('2d').getImageData(xa, top - 2, wd, hh + 4).data; } catch { d = null; }
        if (d) {
          const lum = (x, r) => { const o = (r * wd + x) * 4; return d[o + 3] > 40 ? d[o] * 0.299 + d[o + 1] * 0.587 + d[o + 2] * 0.114 : 255; };
          const ok = x => { for (const r of [0, 1, hh + 2, hh + 3]) if (lum(x, r) < 235) return false; let dark = 0; for (let r = 2; r < hh + 2; r++) if (lum(x, r) < 140) dark++; return dark >= Math.max(1, Math.floor(t1 * 0.7)); };
          for (let o = 0; o < 60 && src < 0; o++) {
            const l = Math.floor(ux0) - xa - 1 - o, r = Math.ceil(ux1) - xa + o;
            if (l >= 0 && l < wd && ok(l)) src = xa + l; else if (r >= 0 && r < wd && ok(r)) src = xa + r;
          }
        }
      }
    }
    const xl = X(st.x0), xr = X(st.x1);
    ctx.save(); ctx.globalCompositeOperation = 'darken'; ctx.fillStyle = '#000';
    for (const sg of hit) {
      const a = Math.max(sg.x0, xl), c = Math.min(sg.x1, xr);
      if (c <= a) continue;
      if (src >= 0) ctx.drawImage(base, src, top, 1, hh, a, top, c - a, hh); else ctx.fillRect(a, yc - t1 / 2, c - a, t1);
    }
    ctx.restore();
  }
}
// A drag of the eraser is one item: the path of the pointer (`pts`) and the brush radius (`sw`, page units). Everything the round brush swept over
// goes white; the staff lines it crossed are copied back from a clean bit of the same line (barlines, clef and key come back in draw()).
// A drag-erase block is a trail of round dabs (`pts`, radius `sw`; a null starts another stroke) and/or ⌘-dragged rectangles ([cx, cy, halfW, halfH]; a lone one is stored as `rect` with its centre in pts[0]).
const eraseDabs = it => (it.sw ? it.pts : []);
const eraseRects = it => it.rects || (it.rect ? [[it.pts[0][0], it.pts[0][1], it.rect[0], it.rect[1]]] : []);
function drawSweep(ctx, it, b, S, X, Y, staves, base) {
  const h = (it.sw || 0) * S, pts = eraseDabs(it), segs = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    if (!a) continue;                                                  // (a null starts a separate stroke: merged drags)
    const c = pts[i + 1] || a;
    segs.push({ a: [X(a[0]), Y(a[1])], c: [X(c[0]), Y(c[1])], x0: Math.min(X(a[0]), X(c[0])) - h, x1: Math.max(X(a[0]), X(c[0])) + h, y0: Math.min(Y(a[1]), Y(c[1])) - h, y1: Math.max(Y(a[1]), Y(c[1])) + h });
  }
  ctx.save(); ctx.fillStyle = '#fff'; ctx.strokeStyle = '#fff'; ctx.lineWidth = 2 * h; ctx.lineCap = 'round';   // a round brush: a disc at each point, joined by a stroke
  for (const sg of segs) {
    ctx.beginPath(); ctx.arc(sg.a[0], sg.a[1], h, 0, 7); ctx.fill();
    if (sg.a[0] !== sg.c[0] || sg.a[1] !== sg.c[1]) { ctx.beginPath(); ctx.moveTo(sg.a[0], sg.a[1]); ctx.lineTo(sg.c[0], sg.c[1]); ctx.stroke(); }
  }
  ctx.restore();
  const rs = eraseRects(it).map(([cx, cy, hw, hh]) => ({ x0: X(cx - hw), x1: X(cx + hw), y0: Y(cy - hh), y1: Y(cy + hh) }));
  ctx.fillStyle = '#fff';
  for (const q of rs) ctx.fillRect(q.x0, q.y0, q.x1 - q.x0, q.y1 - q.y0);
  restoreStaff(ctx, segs.concat(rs), S, X, Y, staves, base);
}
// geom = { blocks:[{ p, y0, y1, top, h }], x0, S, dpr }; top/h are device pixels on the canvas, S = device px per page unit.
function draw(ctx, geom, items, layout, base) {
  if (!items.length) return;
  const S = geom.S;
  const X = x => (x - geom.x0) * S;
  // pass 1: erase strokes and highlights, clipped to their own block
  for (const b of geom.blocks) {
    const mine = items.filter(i => i.p === b.p && (i.t === 'erase' || i.t === 'hl'));
    if (!mine.length) continue;
    const Y = y => b.top + (y - b.y0) * S;
    ctx.save();
    ctx.beginPath(); ctx.rect(0, b.top, ctx.canvas.width, b.h); ctx.clip();
    const staves = stavesOn(layout, b.p);
    for (const it of mine) if (it.t === 'erase') {
      if (it.sw || it.rects || it.rect) { drawSweep(ctx, it, b, S, X, Y, staves, base); continue; }
      for (const [px, py] of it.pts) {
        ctx.fillStyle = '#fff';
        if (it.rows) {                                                    // the exact pixels of a notehead or accidental that was rubbed out
          ctx.fillStyle = '#fff'; ctx.beginPath();
          const rhh = it.rh * S + 0.3;
          for (const [ry, xa, xb] of it.rows) ctx.rect(X(xa), Y(ry), (xb - xa) * S, rhh);
          ctx.fill();
          ctx.fillStyle = '#000';
          for (const [ly, xa, xb, th, sx] of it.ln || []) {                // staff and ledger lines back, copied from a clean bit beside the gap
            const t1 = Math.max(th * S, 1), thd = t1 + 3, yc = Y(ly), top = Math.floor(yc - thd / 2), hh2 = Math.ceil(thd);
            if (base && sx != null) {
              ctx.save(); ctx.globalCompositeOperation = 'darken';           // (so the line's white margins never lighten a head next to the gap)
              ctx.drawImage(base, Math.round(X(sx)), top, 1, hh2, X(xa), top, (xb - xa) * S, hh2);
              ctx.restore();
            }
            else ctx.fillRect(X(xa), yc - t1 / 2, (xb - xa) * S, t1);
          }
          if (base) for (const [xa, xb, ya, yb, yr] of it.sm || []) {     // the stem back: a clean row of it, from just beyond the gap, stretched across
            const sx = Math.floor(X(xa)), sw = Math.max(1, Math.ceil(X(xb)) - sx), sy = Math.floor(Y(ya)), sh = Math.ceil(Y(yb)) - sy;
            if (sh <= 0) continue;
            ctx.save(); ctx.globalCompositeOperation = 'darken';            // (so its faint edge pixels don't lighten a staff line crossing it)
            ctx.drawImage(base, sx, Math.floor(Y(yr)), sw, 1, sx, sy, sw, sh);
            ctx.restore();
          }
          continue;
        }
        if (it.hull) {                                                    // the exact outline of a notehead that was rubbed out (offsets from the point)
          ctx.beginPath();
          it.hull.forEach(([ox, oy], i) => (i ? ctx.lineTo(X(px + ox), Y(py + oy)) : ctx.moveTo(X(px + ox), Y(py + oy))));
          ctx.closePath(); ctx.fill();
          ctx.fillStyle = '#000';
          for (const st of staves) for (let k = 0; k < st.n; k++) {         // staff lines back where the outline covered them
            const dy = st.top + k * st.d - py;
            let lo = Infinity, hi = -Infinity;
            for (let i = 0; i < it.hull.length; i++) {
              const [ax, ay] = it.hull[i], [bx, by] = it.hull[(i + 1) % it.hull.length];
              if ((ay - dy) * (by - dy) > 0 || ay === by) continue;
              const x = ax + (bx - ax) * (dy - ay) / (by - ay);
              if (x < lo) lo = x; if (x > hi) hi = x;
            }
            const xa = Math.max(px + lo, st.x0), xb = Math.min(px + hi, st.x1);
            if (xb <= xa) continue;
            const th = Math.max(st.th * S, 2) + 3, yc = Y(st.top + k * st.d), x0d = X(xa), sx = Math.floor(x0d) - 3;
            if (base && sx >= 0) ctx.drawImage(base, sx, Math.floor(yc - th / 2), 1, Math.ceil(th), x0d, Math.floor(yc - th / 2), (xb - xa) * S, Math.ceil(th));   // the line itself, stretched across from just outside
            else ctx.fillRect(x0d, yc - 0.5, (xb - xa) * S, 1);
          }
          continue;
        }
        const hp = headPath(it.k), [hw, hh] = HEAD_WH[it.k] || [0, 0];
        const hd = hp ? it.r * 1000 / (hw + hh) : 0;                      // staff spacing the head was sized from
        if (hp) {                                                         // a notehead-shaped stamp, centred on the point
          const sc = hd * S / 250, hx = hw / 2;
          ctx.save(); ctx.translate(X(px) - hx * sc, Y(py)); ctx.scale(sc, sc); ctx.fill(hp); ctx.restore();
        } else { ctx.beginPath(); ctx.arc(X(px), Y(py), it.r * S, 0, Math.PI * 2); ctx.fill(); }
        const rx = hp ? hw * 2 * hd / 1000 : it.r, ry = hp ? hh * 2 * hd / 1000 : it.r;   // ellipse standing in for the stamp's outline
        ctx.fillStyle = '#000';                       // put back the staff lines the stamp covered
        for (const st of staves) for (let k = 0; k < st.n; k++) {
          const ly = st.top + k * st.d, dy = ly - py;
          if (Math.abs(dy) >= ry) continue;
          const half = rx * Math.sqrt(1 - (dy / ry) * (dy / ry));
          const xa = Math.max(px - half, st.x0), xb = Math.min(px + half, st.x1);
          if (xb > xa) { const th = Math.max(st.th * S, 1); ctx.fillRect(X(xa), Y(ly) - th / 2, (xb - xa) * S, th); }
        }
      }
    }
    if (base && mine.some(i => i.t === 'erase')) {   // the eraser takes notes only: put barlines and the clef/key/time signature back
      ctx.beginPath();
      for (const st of staves) {
        const d = st.d;
        for (const [bx0, bx1, by1] of st.bars || []) ctx.rect(X(bx0 - 0.2 * d), Y(st.top - 0.15 * d), (bx1 - bx0 + 0.4 * d) * S, (by1 - st.top + 0.3 * d) * S);
        if (st.prefix != null) ctx.rect(X(st.x0), Y(st.top - 3.5 * d), (st.prefix - st.x0) * S, (st.n * d + 7 * d) * S);
      }
      ctx.save(); ctx.clip(); ctx.drawImage(base, 0, 0); ctx.restore();
    }
    ctx.globalCompositeOperation = 'multiply';       // like a real highlighter: music stays black
    for (const it of mine) if (it.t === 'hl') {
      ctx.globalAlpha = 0.8; ctx.fillStyle = it.c;
      ctx.fillRect(X(it.x0), Y(it.y0), (it.x1 - it.x0) * S, (it.y1 - it.y0) * S);
    }
    ctx.restore();
  }
  // pass 2: notes and fingerings, not clipped, so one sitting right at the boundary between two systems is drawn whole
  const ownBlock = it => {                                   // each item is drawn once, in the block it sits in (or the nearest one)
    let best = null, bd = Infinity;
    for (const b of geom.blocks) {
      if (b.p !== it.p) continue;
      const d = it.y < b.y0 ? b.y0 - it.y : (it.y > b.y1 ? it.y - b.y1 : 0);
      if (d < bd) { bd = d; best = b; }
    }
    return best;
  };
  for (const b of geom.blocks) {
    const mine = items.filter(i => (i.t === 'note' || isText(i)) && i.p === b.p && ownBlock(i) === b);
    if (!mine.length) continue;
    const Y = y => b.top + (y - b.y0) * S;
    ctx.fillStyle = '#000';
    for (const it of mine) if (it.t === 'note') {
      if (it.a && LEL[it.a]) { drawLel(ctx, it.a, X(it.x), Y(it.y), it.d * S / 250); continue; }
      ctx.save(); ctx.translate(X(it.x), Y(it.y)); ctx.strokeStyle = '#000';
      noteGlyph(ctx, it.n || '4', it.d * S);
      ctx.restore();
    }
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
    for (const it of mine) if (it.t === 'fing') {
      const fs = FING_SIZE * it.d * S;
      ctx.font = `700 ${fs}px ui-sans-serif, system-ui, Arial, sans-serif`;
      ctx.lineWidth = fs * 0.24; ctx.strokeStyle = '#fff';
      ctx.strokeText(it.s, X(it.x), Y(it.y));        // white halo keeps it legible over staff lines
      ctx.fillStyle = FING_COLOR; ctx.fillText(it.s, X(it.x), Y(it.y));
    }
    for (const it of mine) if (it.t === 'cmt') {
      const fs = CMT_SIZE * it.d * S;
      ctx.font = cmtFont(fs);
      ctx.lineWidth = fs * 0.24; ctx.strokeStyle = '#fff';
      ctx.strokeText(it.s, X(it.x), Y(it.y));
      ctx.fillStyle = CMT_COLOR; ctx.fillText(it.s, X(it.x), Y(it.y));
    }
  }
  ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;
}

// ---------- the store for one file ----------
class Annotations {
  constructor(layout) { this.layout = layout; this.items = []; this.undoStack = []; this.redoStack = []; this.fileId = null; this.timer = null; }

  async load(fileId) {
    this.fileId = fileId;
    const saved = await MB.getAnnotations(fileId);
    this.items = saved?.items || [];
    this.undoStack = []; this.redoStack = [];
  }

  // op = { add:[items], del:[items] }; applied by the caller, recorded here for undo and saving
  commit(op) {
    if (!op.add.length && !op.del.length) return;
    this.undoStack.push(op); this.redoStack.length = 0;                  // anything new ends the chance to redo
    this._schedule();
  }

  undo() {
    const op = this.undoStack.pop();
    if (!op) return false;
    const gone = new Set(op.add.map(i => i.id));
    this.items = this.items.filter(i => !gone.has(i.id)).concat(op.del);
    this.redoStack.push(op);
    this._schedule();
    return true;
  }

  redo() {
    const op = this.redoStack.pop();
    if (!op) return false;
    const gone = new Set(op.del.map(i => i.id));
    this.items = this.items.filter(i => !gone.has(i.id)).concat(op.add);
    this.undoStack.push(op);
    this._schedule();
    return true;
  }

  _schedule() { clearTimeout(this.timer); this.timer = setTimeout(() => this.flush(), 400); }

  async flush() {
    clearTimeout(this.timer); this.timer = null;
    if (!this.fileId) return;
    try { await MB.putAnnotations(this.fileId, { v: 1, items: this.items }); } catch (e) { console.warn('Could not save annotations', e); }
  }
}

// ---------- the tools and their UI ----------
// Toolbar icons: 24x24, drawn in the button's text colour. The bar carries no text; explanations live in tooltips.
const ICON = (body) => `<svg class="ic" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
const ICONS = {
  fing: ICON('<path d="M9.5 3.5 7.5 20.5M16.5 3.5 14.5 20.5M4 9h16.5M3.5 15.5H20" stroke-width="2.1"/>'),
  cmt: ICON('<path d="M4 4.5h16a1.5 1.5 0 0 1 1.5 1.5v9a1.5 1.5 0 0 1-1.5 1.5H11l-4.5 4v-4H4A1.5 1.5 0 0 1 2.5 15V6A1.5 1.5 0 0 1 4 4.5z"/><path d="M7 9h10M7 12.5h6.5"/>'),
  hl: ICON('<rect x="3.5" y="3.5" width="17" height="17" rx="2.5" fill="currentColor" fill-opacity=".32"/>'),
  note: ICON('<path d="M1 4h22M1 8.5h22M1 13h22M1 17.5h22M1 22h22" stroke-width="1.1" opacity=".6"/><ellipse cx="12" cy="15.2" rx="6.6" ry="4.9" transform="rotate(-22 12 15.2)" fill="currentColor" stroke="none"/>'),
  erase: ICON('<path d="m9 20-5.2-5.2a1.6 1.6 0 0 1 0-2.3L13 3.3a1.6 1.6 0 0 1 2.3 0l5.4 5.4a1.6 1.6 0 0 1 0 2.3L12.5 19.2" /><path d="M7 11.5 13.5 18" /><path d="M9 20h11" />'),
  move: ICON('<path d="M22 14a8 8 0 0 1-8 8"/><path d="M18 11v-1a2 2 0 0 0-2-2a2 2 0 0 0-2 2"/><path d="M14 10V9a2 2 0 0 0-2-2a2 2 0 0 0-2 2v1"/><path d="M10 9.5V4a2 2 0 0 0-2-2a2 2 0 0 0-2 2v10"/><path d="M18 11a2 2 0 1 1 4 0v3a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15"/>'),
  close: ICON('<circle cx="12" cy="12" r="9"/><path d="m9 9 6 6M15 9l-6 6"/>'),
  undo: ICON('<path d="M9 14 4 9l5-5" /><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />'),
  redo: ICON('<path d="m15 14 5-5-5-5" /><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13" />'),
  done: ICON('<path d="m5 12.5 4.5 4.5L19 7.5" />'),
  del: ICON('<path d="M4 7h16M10 11v6M14 11v6" /><path d="M6 7l1 12.5a1.5 1.5 0 0 0 1.5 1.4h7a1.5 1.5 0 0 0 1.5-1.4L18 7" /><path d="M9 7V4.5h6V7" />'),
  pencil: ICON('<path d="M4 20l1-4.6L16.2 4.2a2.1 2.1 0 0 1 3 0l.6.6a2.1 2.1 0 0 1 0 3L8.6 19z"/><path d="m14 6.5 3.5 3.5M4 20l4.6-1"/>'),
  expand: ICON('<path d="M8.5 5.5v13l8-6.5z" fill="currentColor" stroke-width="1.2"/>'),      /* a plain triangle: points right to expand, flips to point left to collapse */
  left: ICON('<path d="M15 5 8 12l7 7"/>'), right: ICON('<path d="m9 5 7 7-7 7"/>'), up: ICON('<path d="m5 15 7-7 7 7"/>'), down: ICON('<path d="m5 9 7 7 7-7"/>'),
};
// Button icons use the same outlines, centred in the 24-unit icon box.
const lelIcon = (k, sc) => { const g = LEL[k];
  return ICON(`<path transform="translate(12 12) scale(${sc}) translate(${-g.w / 2} ${-g.cy})" d="${g.p}" fill="currentColor" fill-rule="evenodd" stroke="none"/>`); };
const DUR_ICONS = { '4': lelIcon('4', 0.056), '2': lelIcon('2', 0.056), '1': lelIcon('1', 0.056) };
const ACC_BTN = { o: ICON('<ellipse cx="12" cy="12" rx="5.6" ry="4.2" transform="rotate(-22 12 12)" fill="currentColor" stroke="none"/>'), s: lelIcon('s', 0.032), f: lelIcon('f', 0.032), n: lelIcon('n', 0.032) };   // note tool: notehead or accidental
// Where the bar is docked: a screen with a thick bar on the docked edge.
// Edges keep their own orientation (top and bottom horizontal, left and right vertical). A corner can be either: 'top-left' is
// horizontal, 'top-left-v' vertical.
const DOCKS = ['top-left', 'top', 'top-right', 'left', 'right', 'bottom-left', 'bottom', 'bottom-right', 'top-left-v', 'top-right-v', 'bottom-left-v', 'bottom-right-v'];
const DOCK_GRID = [['top-left', 'top', 'top-right'], ['left', 'center', 'right'], ['bottom-left', 'bottom', 'bottom-right']];     // the position menu is laid out like the screen
const dockPos = d => d.replace(/-v$/, '');
const isVert = d => d === 'left' || d === 'right' || d.endsWith('-v');
const isCorner = d => d.includes('-');
const dockAt = (pos, vertical) => (isCorner(pos) && vertical ? pos + '-v' : pos);       // the dock for a menu position, keeping the current orientation at a corner
const DOCK_BAR = { bottom: 'x="6" y="15" width="12" height="3.2"', top: 'x="6" y="5.8" width="12" height="3.2"', left: 'x="5.8" y="6.5" width="3.2" height="11"', right: 'x="15" y="6.5" width="3.2" height="11"',
  'top-left': 'x="5.8" y="5.8" width="7" height="3.2"', 'top-right': 'x="11.2" y="5.8" width="7" height="3.2"', 'bottom-left': 'x="5.8" y="15" width="7" height="3.2"', 'bottom-right': 'x="11.2" y="15" width="7" height="3.2"',
  'top-left-v': 'x="5.8" y="5.8" width="3.2" height="7"', 'top-right-v': 'x="15" y="5.8" width="3.2" height="7"', 'bottom-left-v': 'x="5.8" y="11" width="3.2" height="7"', 'bottom-right-v': 'x="15" y="11" width="3.2" height="7"' };
const DOCK_NAMES = { bottom: 'Bottom edge', left: 'Left edge', top: 'Top edge', right: 'Right edge', 'top-left': 'Top left corner', 'top-right': 'Top right corner', 'bottom-left': 'Bottom left corner', 'bottom-right': 'Bottom right corner',
  'top-left-v': 'Top left corner, vertical', 'top-right-v': 'Top right corner, vertical', 'bottom-left-v': 'Bottom left corner, vertical', 'bottom-right-v': 'Bottom right corner, vertical' };
const ROTATE_ICON = ICON('<path d="M20 11a8 8 0 0 0-14.5-3.5L4 9M4 4v5h5M4 13a8 8 0 0 0 14.5 3.5L20 15M20 20v-5h-5"/>');
const LBL = t => `<span class="lbl">${t}</span>`;
const LBLK = t => `<span class="lbl"><span class="key">${t[0]}</span>${t.slice(1)}</span>`;      // (the first letter is the tool's key; it is underlined where there is a keyboard)
const dockIcon = (d) => ICON(`<rect x="3" y="3.5" width="18" height="17" rx="2.5"/><rect ${DOCK_BAR[d]} rx="1" fill="currentColor" stroke="none"/>`);

class Annotator {
  constructor(viewer) {
    LELAND_READY.then(() => this._paintSoon());
    this.v = viewer;
    this.on = false;
    this.tool = 'fing';
    this.color = COLORS[0][1];
    this.acc = 'o';                                        // note tool: 'o' notehead, or s / f / n
    this.dur = '4'; this.accKind = 's';                    // the note value and the accidental the two palette buttons stand for
    try {                                                  // the toolbar re-opens just as it was left: tool, colour, eraser size
      const s = JSON.parse(localStorage.getItem('mb-ann-state') || '{}');
      if (Object.values(TOOL_KEYS).includes(s.tool)) this.tool = s.tool;
      if (COLORS.some(c => c[1] === s.color)) this.color = s.color;
      if (['o', 's', 'f', 'n'].includes(s.acc)) this.acc = s.acc;
      if (DURS.some(d => d[0] === s.dur)) this.dur = s.dur;
      if (ACC_KINDS.includes(s.accKind)) this.accKind = s.accKind; else if (ACC_KINDS.includes(this.acc)) this.accKind = this.acc;
    } catch {}
    this.anns = null;
    try { if (localStorage.getItem('mb-kbd') === '1') document.documentElement.classList.add('kbd'); } catch {}
    window.addEventListener('keydown', e => {                // a key pressed anywhere but in a text field comes from a real keyboard (a touch keyboard only types into fields)
      const k = document.documentElement;
      if (k.classList.contains('kbd') || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName || '') || e.key.length > 1 && !e.key.startsWith('Arrow')) return;
      k.classList.add('kbd'); try { localStorage.setItem('mb-kbd', '1'); } catch {}
    }, true);
    this.st = null;                  // gesture in progress
    this.pending = null;             // fingering being typed
    this.cpending = null;            // comment being typed
    this.sel = null;                 // Move tool: selected items (a highlight that spans pages = several)
    this.nudgeOp = null;             // undo entry that consecutive nudges of one selection share
    this.hold = null;                // auto-repeat timers for the nudge buttons
    this._build();
  }

  get items() { return this.anns.items; }

  _build() {
    const root = this.v.root;
    const el = (html) => { const t = document.createElement('div'); t.innerHTML = html.trim(); return t.firstChild; };
    this.layer = el('<div class="ann-layer" hidden><canvas></canvas></div>');
    this.hint = this.layer.firstChild;
    this.bar = el(`<div class="ann-bar mode-collapsed" hidden>
      <div class="ann-group ann-closeg">
        <button type="button" class="ann-close" title="Close the toolbar and stop annotating ( a / Esc )" aria-label="Close">${ICONS.close}${LBL('Close')}</button>
      </div>
      <div class="ann-group ann-tools">
        <button type="button" data-tool="fing" title="(F) Fingering: tap, then type 1–5, / or -" aria-label="Fingering">${ICONS.fing}${LBLK('Fingering')}</button>
        <button type="button" data-tool="hl" title="(H) Highlight: drag a box (tap a highlight to remove it)" aria-label="Highlight">${ICONS.hl}${LBLK('Highlight')}</button>
        <div class="ann-sub ann-colors">${COLORS.map(([n, c]) => `<button type="button" class="sw" data-color="${c}" title="${n}" style="background:${c}"></button>`).join('')}</div>
        <button type="button" data-tool="note" title="(N) Add a note: tap on the staff" aria-label="Note">${ICONS.note}${LBLK('Note')}</button>
        <div class="ann-sub ann-notes" hidden>
          <button type="button" class="ann-durbtn" title="Note shape: tap to choose" aria-label="Note shape" aria-haspopup="menu"></button>
          <button type="button" class="ann-accbtn" title="Accidental: tap to choose, then tap on the staff" aria-label="Accidental" aria-haspopup="menu"></button>
        </div>
        <button type="button" data-tool="erase" title="(E) Erase: drag over music (staff lines are kept)" aria-label="Erase">${ICONS.erase}${LBLK('Erase')}</button>
        <button type="button" data-tool="cmt" title="(C) Comment: tap, then type a note to yourself" aria-label="Comment">${ICONS.cmt}${LBLK('Comment')}</button>
        <button type="button" data-tool="move" title="(M) Move: drag an annotation, or tap to select it (then arrow keys or the arrows nudge it, Delete removes it; drag the handles of a selected highlight to resize it)" aria-label="Move">${ICONS.move}${LBLK('Move')}</button>
      </div>
      <div class="ann-group ann-nudge" hidden>
        <button type="button" class="ann-edit" title="Edit" aria-label="Edit" hidden>${ICONS.pencil}${LBL('Edit')}</button>
        <button type="button" class="ann-del" title="Delete ( Delete )" aria-label="Delete">${ICONS.del}${LBL('Delete')}</button>
      </div>
      <div class="ann-group">
        <button type="button" class="ann-move" aria-label="Toolbar position" aria-haspopup="menu"></button>
        <button type="button" class="ann-undo" title="Undo ( ⌘Z )" aria-label="Undo">${ICONS.undo}${LBL('Undo')}</button>
        <button type="button" class="ann-redo" title="Redo ( ⇧⌘Z / Ctrl+Y )" aria-label="Redo" disabled>${ICONS.redo}${LBL('Redo')}</button>
      </div>
      <div class="ann-group ann-pencil"><button type="button" class="ann-pencil-btn" aria-label="Annotate"><span class="pen">${ICONS.pencil}</span><span class="tri">${ICONS.expand}</span></button></div>
    </div>`);
    this.pop = el(`<div class="ann-pop" hidden>
      <input type="text" inputmode="none" maxlength="8" autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="Fingering">
      ${['1', '2', '3', '4', '5', '/', '-'].map(k => `<button type="button" data-key="${k}">${k}</button>`).join('')}
      <button type="button" class="back" title="Delete the last digit" aria-label="Delete the last digit">⌫</button>
      <button type="button" class="del" title="Delete this fingering" aria-label="Delete this fingering" hidden>${ICONS.del}</button>
      <button type="button" class="ok" title="Add (Enter)">✓</button>
      <button type="button" class="no" title="Cancel (Esc)">✕</button>
    </div>`);
    this.cpop = el(`<div class="ann-pop ann-cpop" hidden>
      <input type="text" maxlength="${CMT_MAX}" autocomplete="off" autocapitalize="sentences" spellcheck="true" enterkeyhint="done" placeholder="Comment" aria-label="Comment">
      <button type="button" class="del" title="Delete this comment" aria-label="Delete this comment" hidden>${ICONS.del}</button>
      <button type="button" class="ok" title="Add (Enter)">✓</button>
      <button type="button" class="no" title="Cancel (Esc)">✕</button>
    </div>`);
    this.menu = el('<div class="ann-dockmenu" role="menu" hidden></div>');
    this.nudgers = el(`<div class="ann-nudgers" hidden>${[['0,-1', 'up', 'Nudge up ( ↑ )'], ['0,1', 'down', 'Nudge down ( ↓ )'], ['-1,0', 'left', 'Nudge left ( ← )'], ['1,0', 'right', 'Nudge right ( → )']]
      .map(([d, k, t]) => `<button type="button" data-nudge="${d}" title="${t}" aria-label="${t}">${ICONS[k]}</button>`).join('')}</div>`);
    this.sub = el('<div class="ann-submenu" role="menu" hidden></div>');
    this.nomore = el('<div class="ann-nomore" hidden>no<br>more</div>');
    root.append(this.layer, this.bar, this.pop, this.cpop, this.menu, this.sub, this.nudgers, this.nomore);
    this.input = this.pop.querySelector('input');
    this.cinput = this.cpop.querySelector('input');

    try { const d = localStorage.getItem('mb-ann-dock'); this.dock = DOCKS.includes(d) ? d : 'bottom'; } catch { this.dock = 'bottom'; }
    this._setDock(this.dock);
    this.bar.addEventListener('click', e => {
      const b = e.target.closest('button');
      if (!b) return;
      e.stopPropagation();
      if (b.classList.contains('ann-durbtn')) this._noteButton('note');
      else if (b.classList.contains('ann-accbtn')) this._noteButton('acc');
      else if (b.dataset.tool) this._selectTool(b.dataset.tool);
      else if (b.dataset.nudge) { if (e.detail === 0) this._nudgeBy(b.dataset.nudge, e.shiftKey); }
      else if (b.classList.contains('ann-edit')) this._editSel();
      else if (b.classList.contains('ann-del')) this._deleteSel();
      else if (b.dataset.color) { this.color = b.dataset.color; this._saveState(); }
      else if (b.classList.contains('ann-move')) this._toggleMenu();
      else if (b.classList.contains('ann-pencil-btn')) this._cyclePencil();
      else if (b.classList.contains('ann-close')) this.setOn(false);
      else if (b.classList.contains('ann-undo')) this.undo();
      else if (b.classList.contains('ann-redo')) this.redo();
      this._refresh();
    });
    this.bar.addEventListener('pointerdown', e => {
      e.stopPropagation();
      const b = e.target.closest('[data-nudge]');
      if (!b || e.button > 0) return;
      this._stopHold();
      this._nudgeBy(b.dataset.nudge, e.shiftKey);                       // press once...
      this.hold = { t: setTimeout(() => { this.hold.i = setInterval(() => this._nudgeBy(b.dataset.nudge, e.shiftKey), 60); }, 380) };   // ...hold to repeat
    });
    const down = e => {
      e.stopPropagation();
      const b = e.target.closest('[data-nudge]');
      if (!b || e.button > 0) return;
      this._stopHold();
      this._nudgeBy(b.dataset.nudge, e.shiftKey);                       // press once...
      this.hold = { t: setTimeout(() => { this.hold.i = setInterval(() => this._nudgeBy(b.dataset.nudge, e.shiftKey), 60); }, 380) };   // ...hold to repeat
    };
    this.nudgers.addEventListener('pointerdown', down);
    this.sub.addEventListener('click', e => { const b = e.target.closest('[data-v]'); e.stopPropagation(); if (b) this._pickSub(b.dataset.v); });
    this.nudgers.addEventListener('click', e => { const b = e.target.closest('[data-nudge]'); e.stopPropagation(); if (b && e.detail === 0) this._nudgeBy(b.dataset.nudge, e.shiftKey); });
    for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) { this.bar.addEventListener(ev, () => this._stopHold()); this.nudgers.addEventListener(ev, () => this._stopHold()); }

    this.menu.addEventListener('pointerdown', e => e.stopPropagation());
    this.menu.addEventListener('click', e => {
      const b = e.target.closest('[data-dock]');
      e.stopPropagation();
      if (b) { this._setDock(b.dataset.dock); this._closeMenu(); }
    });
    try { const m = localStorage.getItem('mb-ann-mode'); this.lastOpen = m === 'icons' ? 'icons' : 'words'; } catch { this.lastOpen = 'words'; }

    this.pop.addEventListener('mousedown', e => { if (e.target !== this.input) e.preventDefault(); });   // keep the field focused
    this.pop.addEventListener('click', e => {
      const b = e.target.closest('button');
      if (!b) return;
      e.stopPropagation();
      if (b.dataset.key) { this.input.value = (this.input.value + b.dataset.key).slice(0, 8); this.input.focus(); }
      else if (b.classList.contains('back')) { this.input.value = this.input.value.slice(0, -1); this.input.focus(); }
      else if (b.classList.contains('del')) { this.input.value = ''; this._commitPending(); }          // nothing left to add: an existing fingering is removed
      else if (b.classList.contains('ok')) this._commitPending();
      else if (b.classList.contains('no')) this._closePop();
    });
    this.input.addEventListener('input', () => { this.input.value = this.input.value.replace(/[^0-9/\-]/g, ''); });
    this.input.addEventListener('keydown', e => {
      e.stopPropagation();
      if (e.key === 'Enter') { e.preventDefault(); this._commitPending(); }
      else if (e.key === 'Escape') { e.preventDefault(); this._closePop(); }
    });

    this.cpop.addEventListener('mousedown', e => { if (e.target !== this.cinput) e.preventDefault(); });
    this.cpop.addEventListener('click', e => {
      const b = e.target.closest('button');
      if (!b) return;
      e.stopPropagation();
      if (b.classList.contains('del')) { this.cinput.value = ''; this._commitCmt(); }
      else if (b.classList.contains('ok')) this._commitCmt();
      else if (b.classList.contains('no')) this._closeCmt();
    });
    this.cinput.addEventListener('input', () => this._clearHint());               // (the preview on the music follows what is typed)
    this.cinput.addEventListener('keydown', e => {
      e.stopPropagation();                                                        // (letters are text here, not tool keys)
      if (e.key === 'Enter') { e.preventDefault(); this._commitCmt(); }
      else if (e.key === 'Escape') { e.preventDefault(); this._closeCmt(); }
    });

    const L = this.layer;
    L.addEventListener('pointerdown', e => this._down(e));
    L.addEventListener('pointermove', e => this._move(e));
    L.addEventListener('pointerup', e => this._up(e));
    L.addEventListener('pointercancel', e => this._cancel(e));
    L.addEventListener('pointerleave', () => { if (!this.st) this._clearHint(); });
    window.addEventListener('resize', () => this._sizeHint());
  }

  // ----- lifecycle -----
  async attach(fileId, layout) {
    this.detach();
    this.anns = new Annotations(layout);
    this.layout = layout;
    await this.anns.load(fileId);
    this.rescue();
    this.bar.hidden = false;                               // the (collapsed) pencil is available whenever a piece is open
    this.v.root.classList.add('ann-avail');
  }

  // Sync brought in changes to the markings of the open file: take them up (unless something here is still unsaved).
  async reloadFrom(fileId) {
    if (!this.anns || this.anns.fileId !== fileId || this.anns.timer || this.st) return;
    await this.anns.load(fileId);
    this.sel = null; this.nudgeOp = null;
    this._paintSoon();
  }

  detach() {
    this.sel = null; this.nudgeOp = null;
    this.setOn(false);
    if (this.anns) this.anns.flush();
    this.anns = null;
    this.bar.hidden = true;
    this.v.root.classList.remove('ann-avail');
  }

  setOn(on, mode) {
    on = !!on && !!this.anns && !!this.v.geom;
    if (!on) { this._closePop(); this._closeCmt(); this._cancel(); if (this.on && this.tool === 'erase') this._mergeErases(); this.sel = null; this.nudgeOp = null; }
    this.on = on;
    this.layer.hidden = !on;
    if (!on) this.nudgers.hidden = true;
    this.v.root.classList.toggle('annotating', on);
    this._applyMode(on ? (mode || this.lastOpen || 'words') : 'collapsed');
    if (on) { this._sizeHint(); this._refresh(); }
    this._clearHint();
    this.v.onAnnotate?.();
  }

  // Esc: close the fingering box, else leave annotating. Returns true if it did something.
  escape() {
    if (!this.pop.hidden) { this._closePop(); return true; }
    if (!this.cpop.hidden) { this._closeCmt(); return true; }
    if (!this.sub.hidden) { this._closeSub(); return true; }
    if (!this.menu.hidden) { this._closeMenu(); return true; }
    if (this.sel) { this.sel = null; this._refresh(); this._clearHint(); return true; }
    if (this.on) { this.setOn(false); return true; }
    return false;
  }

  undo() {
    this.nudgeOp = null;
    if (!this.anns || !this.anns.undo()) return;
    this._refresh(); this.v.paint();
  }
  redo() {
    this.nudgeOp = null;
    if (!this.anns || !this.anns.redo()) return;
    this._refresh(); this.v.paint();
  }

  // Dock the toolbar at any edge or corner (remembered between visits).
  _setDock(d) {
    this.dock = d;
    this._closeSub();
    for (const k of DOCKS) this.bar.classList.toggle(k, k === d);
    this.bar.classList.toggle('vert', isVert(d));                   // laid out as a column (left and right edges, and vertical corners)
    this.bar.classList.toggle('side-l', isVert(d) && d.includes('left'));
    this.bar.classList.toggle('side-r', isVert(d) && d.includes('right'));
    this.bar.dataset.subdir = this._subDir();                      // the way the note menu opens: the little triangles beside the note buttons point that way
    // Where Close (X) and the expand triangle sit. At a corner the bar grows away from the corner, so the X goes at the corner end (where the
    // pencil was) and the triangle at the far end; along an edge the X is at the bottom (a column) or the right (a row) and the triangle at the other end.
    const xFirst = isCorner(d) && (isVert(d) ? d.startsWith('top') : d.includes('left'));
    this.bar.classList.toggle('x-first', xFirst);
    const cg = this.bar.querySelector('.ann-closeg'), pg = this.bar.querySelector('.ann-pencil');
    if (xFirst) { this.bar.prepend(cg); this.bar.append(pg); } else { this.bar.prepend(pg); this.bar.append(cg); }
    const btn = this.bar.querySelector('.ann-move');
    btn.innerHTML = dockIcon(d) + LBL('Toolbar');
    btn.title = `Toolbar position: now at the ${DOCK_NAMES[d].toLowerCase()}. Click to choose another edge or corner.`;
    for (const k of DOCKS) this.v.root.classList.toggle('ann-dock-' + k, k === d);
    try { localStorage.setItem('mb-ann-dock', d); } catch {}
    this.v.onAnnotate?.();
  }

  _selectTool(t) {
    this._commitPending();
    if (this.tool === 'erase' && t !== 'erase') this._mergeErases();
    this._commitCmt();                                     // (a comment being typed is kept)
    this.tool = t; this.sel = null; this.nudgeOp = null;
    this._closeSub();
    this._clearHint();                                     // (wipes the selection outline Move drew)
    this._saveState();
    this._refresh();
  }
  _saveState() {
    try { localStorage.setItem('mb-ann-state', JSON.stringify({ tool: this.tool, color: this.color, acc: this.acc, dur: this.dur, accKind: this.accKind })); } catch {}
    this.v.onAnnotate?.();
  }

  // The toolbar's look (tool, colour, eraser size, edge, names or icons), for keeping across reloads where localStorage isn't available.
  snapshot() { return { tool: this.tool, color: this.color, acc: this.acc, dur: this.dur, accKind: this.accKind, dock: this.dock, mode: this.lastOpen }; }
  applySnapshot(s) {
    if (!s) return;
    if (Object.values(TOOL_KEYS).includes(s.tool)) this.tool = s.tool;
    if (COLORS.some(c => c[1] === s.color)) this.color = s.color;
    if (['o', 's', 'f', 'n'].includes(s.acc)) this.acc = s.acc;
    if (DURS.some(d => d[0] === s.dur)) this.dur = s.dur;
    if (ACC_KINDS.includes(s.accKind)) this.accKind = s.accKind; else if (ACC_KINDS.includes(this.acc)) this.accKind = this.acc;
    if (s.mode === 'icons' || s.mode === 'words') this.lastOpen = s.mode;
    if (DOCKS.includes(s.dock)) this._setDock(s.dock);
    this._refresh();
  }

  _toggleMenu() {
    if (!this.menu.hidden) { this._closeMenu(); return; }
    this._fillMenu();
    this.bar.querySelector('.ann-move').setAttribute('aria-expanded', 'true');
    this._menuOut = e => {                                  // a click elsewhere only closes the menu (it doesn't also act on the music)
      if (this.menu.contains(e.target) || e.target.closest('.ann-move')) return;
      this._closeMenu();
      if (!this.bar.contains(e.target)) { e.stopPropagation(); e.preventDefault(); }
    };
    document.addEventListener('pointerdown', this._menuOut, true);
  }
  // (Re)build the position picker for the current dock and place it beside the toolbar button; it stays open while the toolbar is moved.
  _fillMenu() {
    // Corners keep the toolbar's current orientation (so from a left or right edge they leave it vertical, from the top or bottom
    // horizontal). At a corner the middle button turns it: vertical <-> horizontal on the same corner.
    const here = this.dock, vertical = isVert(here);
    this.menu.innerHTML = DOCK_GRID.flat().map(pos => {
      if (pos === 'center') {
        if (!isCorner(here)) return '<span></span>';
        const to = dockAt(dockPos(here), !vertical), label = vertical ? 'Make it horizontal' : 'Make it vertical';
        return `<button type="button" role="menuitem" data-dock="${to}" title="${label}" aria-label="${label}">${ROTATE_ICON}</button>`;
      }
      const d = dockAt(pos, vertical);
      return `<button type="button" role="menuitem" data-dock="${d}" title="${DOCK_NAMES[d]}" aria-label="${DOCK_NAMES[d]}"${d === here ? ' disabled' : ''}>${dockIcon(d)}</button>`;
    }).join('');
    this.menu.hidden = false;
    const rr = this.v.root.getBoundingClientRect(), br = this.bar.querySelector('.ann-move').getBoundingClientRect();
    const mw = this.menu.offsetWidth, mh = this.menu.offsetHeight, gap = 8;
    let l = br.left - rr.left + br.width / 2 - mw / 2, t = br.top - rr.top + br.height / 2 - mh / 2;
    if (isVert(this.dock)) l = this.dock.includes('left') ? br.right - rr.left + gap : br.left - rr.left - mw - gap;       // beside a column
    else t = this.dock.startsWith('bottom') ? br.top - rr.top - mh - gap : br.bottom - rr.top + gap;                   // above or below a row
    this.menu.style.left = Math.max(4, Math.min(l, rr.width - mw - 4)) + 'px';
    this.menu.style.top = Math.max(4, Math.min(t, rr.height - mh - 4)) + 'px';
  }
  // The note / accidental buttons: the first tap picks the tool and opens a menu of values beside the button; a tap on a value picks it.
  _noteButton(kind) {
    const btn = this.bar.querySelector(kind === 'acc' ? '.ann-accbtn' : '.ann-durbtn');
    const same = !this.sub.hidden && this._subKind === kind;
    if (this.tool !== 'note') this._selectTool('note');
    this.acc = kind === 'acc' ? this.accKind : 'o';
    this._saveState(); this._refresh();
    this._closeMenu(); this._closeSub();
    if (!same) this._openSub(kind, btn);
  }
  _subDir() { return isVert(this.dock) ? (this.dock.includes('left') ? 'right' : 'left') : (this.dock.startsWith('bottom') ? 'up' : 'down'); }
  _openSub(kind, btn) {
    this._subKind = kind;
    const items = kind === 'acc' ? ACC_KINDS.map(k => [k, ACC_TITLES[k], ACC_BTN[k]]) : DURS.map(([k, t]) => [k, t, DUR_ICONS[k]]);
    const cur = kind === 'acc' ? this.accKind : this.dur;
    this.sub.innerHTML = items.map(([k, t, ic]) => `<button type="button" role="menuitem" data-v="${k}" title="${t}" aria-label="${t}" aria-pressed="${k === cur}">${ic}</button>`).join('');
    this.sub.hidden = false;
    btn.setAttribute('aria-expanded', 'true');
    const vert = isVert(this.dock), toward = vert ? this.dock.includes('left') : this.dock.startsWith('bottom');     // at a left edge the menu opens to the right, at a bottom edge upward, ...
    this.sub.classList.toggle('col', !vert);
    this.sub.classList.toggle('rev', vert ? !toward : toward);                 // (the first value always sits nearest the palette)
    const rr = this.v.root.getBoundingClientRect(), br = btn.getBoundingClientRect(), mw = this.sub.offsetWidth, mh = this.sub.offsetHeight, gap = 8;
    let l, t;
    if (vert) { l = toward ? br.right - rr.left + gap : br.left - rr.left - mw - gap; t = br.top - rr.top + br.height / 2 - mh / 2; }
    else { t = toward ? br.top - rr.top - mh - gap : br.bottom - rr.top + gap; l = br.left - rr.left + br.width / 2 - mw / 2; }
    this.sub.style.left = Math.max(4, Math.min(l, rr.width - mw - 4)) + 'px';
    this.sub.style.top = Math.max(4, Math.min(t, rr.height - mh - 4)) + 'px';
    this._subOut = e => {                                   // a tap elsewhere only closes the menu
      if (this.sub.contains(e.target) || btn.contains(e.target)) return;
      this._closeSub();
      if (!this.bar.contains(e.target)) { e.stopPropagation(); e.preventDefault(); }
    };
    document.addEventListener('pointerdown', this._subOut, true);
  }
  _pickSub(k) {
    if (this._subKind === 'acc') { this.accKind = k; this.acc = k; } else { this.dur = k; this.acc = 'o'; }
    this._closeSub(); this._saveState(); this._refresh(); this._clearHint();
  }
  _closeSub() {
    if (this.sub.hidden) return;
    this.sub.hidden = true;
    for (const b of this.bar.querySelectorAll('.ann-durbtn, .ann-accbtn')) b.setAttribute('aria-expanded', 'false');
    if (this._subOut) { document.removeEventListener('pointerdown', this._subOut, true); this._subOut = null; }
  }
  _closeMenu() {
    if (this.menu.hidden) return;
    this.menu.hidden = true;
    this.bar.querySelector('.ann-move')?.setAttribute('aria-expanded', 'false');
    if (this._menuOut) { document.removeEventListener('pointerdown', this._menuOut, true); this._menuOut = null; }
  }

  // The triangle opens the toolbar (with names); once open it only switches between names and icons-only (▸ expands, ◂ collapses). Close collapses it.
  _cyclePencil() {
    if (!this.anns || this.v.busy) return;
    if (!this.on) this.setOn(true);                        // re-opens in the state it was closed in
    else this._applyMode(this.mode === 'words' ? 'icons' : 'words');
  }
  _applyMode(m) {
    this.mode = m;
    this._closeSub();
    for (const k of ['collapsed', 'words', 'icons']) this.bar.classList.toggle('mode-' + k, k === m);
    const p = this.bar.querySelector('.ann-pencil-btn');
    p.title = p.ariaLabel = m === 'collapsed' ? 'Open the annotation toolbar ( a )' : m === 'words' ? 'Hide the button names' : 'Show the button names';
    if (m !== 'collapsed') { this.lastOpen = m; try { localStorage.setItem('mb-ann-mode', m); } catch {} this.v.onAnnotate?.(); }
    this._closeMenu();
  }

  _refresh() {
    for (const b of this.bar.querySelectorAll('[data-tool]')) b.setAttribute('aria-pressed', b.dataset.tool === this.tool ? 'true' : 'false');
    for (const b of this.bar.querySelectorAll('[data-color]')) b.setAttribute('aria-pressed', b.dataset.color === this.color ? 'true' : 'false');
    const nb = this.bar.querySelector('.ann-durbtn'), ab = this.bar.querySelector('.ann-accbtn');       // the grey box (Note only) shows the current shape and accidental
    nb.innerHTML = DUR_ICONS[this.dur] + LBL(DUR_SHORT[this.dur]); ab.innerHTML = ACC_BTN[this.accKind] + LBL(ACC_TITLES[this.accKind]);     // (the names show when the palette shows names)
    this.bar.querySelector('.ann-notes').hidden = this.tool !== 'note';
    nb.setAttribute('aria-pressed', this.tool === 'note' && this.acc === 'o' ? 'true' : 'false');
    ab.setAttribute('aria-pressed', this.tool === 'note' && this.acc !== 'o' ? 'true' : 'false');
    this.bar.querySelector('.ann-colors').hidden = this.tool !== 'hl';
    this.bar.querySelector('.ann-undo').disabled = !this.anns?.undoStack.length;
    this.bar.querySelector('.ann-redo').disabled = !this.anns?.redoStack.length;         // Redo always keeps its place (dimmed) so Undo never moves; it enables after an Undo
    this.bar.querySelector('.ann-nudge').hidden = !(this.tool === 'move' && this.sel);
    const eb = this.bar.querySelector('.ann-edit'), one = this.sel && this.sel.length === 1 && isText(this.sel[0]) ? this.sel[0] : null;
    eb.hidden = !one;                                       // Edit: only a selected fingering or comment
    eb.title = one && one.t === 'cmt' ? 'Edit the comment' : 'Edit the fingering'; eb.setAttribute('aria-label', eb.title);
    this.layer.classList.toggle('move', this.tool === 'move');
    this.layer.classList.toggle('selected', !!this.sel);                    // Move cursor: pointing hand, then grab hand once something is selected
    this.layer.classList.toggle('dragging', !!(this.st && this.st.drag));
    this.layer.classList.toggle('fing', this.tool === 'fing');
    this.layer.classList.toggle('erasing', this.tool === 'erase');
    this.layer.classList.toggle('noting', this.tool === 'note');
    this.layer.classList.toggle('cmting', this.tool === 'cmt');
    if (this.tool !== 'move' || !this.sel) this.nudgers.hidden = true;     // the arrows belong to Move with something selected
    if (this.on && this.hint.width) this._clearHint();                     // redraw the Move indicators right away
  }

  // ----- coordinates -----
  _point(e, near = false) {
    const g = this.v.geom, view = this.v.view;
    if (!g || !view) return null;
    const r = view.getBoundingClientRect();
    const cx = e.clientX - r.left, cy = e.clientY - r.top;
    const cs = g.S / g.dpr;                              // css px per page unit
    for (const b of g.blocks) {
      const top = b.top / g.dpr, h = b.h / g.dpr;
      if (cx >= 0 && cx <= r.width && cy >= top && cy < top + h) {
        return { b, p: b.p, x: g.x0 + cx / cs, y: b.y0 + (cy - top) / cs, cx, cy, clientX: e.clientX, clientY: e.clientY };
      }
    }
    if (near && g.blocks.length && r.width > 0) {          // pointer is off the music: use the nearest spot on it
      const at = this._atCss(cx, cy);
      return { ...at, clientX: e.clientX, clientY: e.clientY, near: true };
    }
    return null;
  }

  // A CSS position on the screen canvas -> page position, clamped onto the canvas. Systems are stacked with no gaps on
  // screen, so moving in screen space crosses from one system to the next smoothly.
  _atCss(cx, cy) {
    const g = this.v.geom, cs = g.S / g.dpr, W = this.v.view.getBoundingClientRect().width;
    const first = g.blocks[0], last = g.blocks[g.blocks.length - 1];
    const cxc = Math.min(Math.max(cx, 0), W);
    const cyc = Math.min(Math.max(cy, first.top / g.dpr), (last.top + last.h) / g.dpr - 1e-6);
    let b = g.blocks.find(k => cyc >= k.top / g.dpr && cyc < (k.top + k.h) / g.dpr) || last;
    const top = b.top / g.dpr;
    return { b, p: b.p, x: g.x0 + cxc / cs, y: b.y0 + (cyc - top) / cs, cx: cxc, cy: cyc };
  }

  // Where an item's centre is on the screen canvas (CSS px), or null if its page is not on this screen.
  _screenOf(it) {
    const g = this.v.geom, cs = g.S / g.dpr;
    it = this._ctr(it);
    const bl = g.blocks.filter(k => k.p === it.p);
    if (!bl.length) return null;
    const b = bl.find(k => it.y >= k.y0 && it.y <= k.y1)
      || bl.reduce((m, k) => Math.min(Math.abs(it.y - k.y0), Math.abs(it.y - k.y1)) < Math.min(Math.abs(it.y - m.y0), Math.abs(it.y - m.y1)) ? k : m);
    return { cx: (it.x - g.x0) * cs, cy: b.top / g.dpr + (Math.min(Math.max(it.y, b.y0), b.y1) - b.y0) * cs };
  }

  _opNew() { return { add: [], del: [] }; }

  // ----- gestures -----
  _down(e) {
    if (e.button > 0) return;
    e.preventDefault();
    this._commitPending(); this._commitCmt();
    const pt = this._point(e);
    try { this.layer.setPointerCapture(e.pointerId); } catch {}
    this.nudgeOp = null;
    this.st = { id: e.pointerId, shift: e.shiftKey, axis: null, start: pt, last: pt, moved: false, op: this._opNew(), cur: null, drag: null };
    if (pt && this.tool === 'erase' && (e.metaKey || e.ctrlKey)) {          // ⌘-drag: erase everything in a rectangle
      const lr = this.layer.getBoundingClientRect();
      this.st.rect = { p: pt.p, a: [pt.x, pt.y], b: [pt.x, pt.y], x0: e.clientX - lr.left, y0: e.clientY - lr.top, x1: e.clientX - lr.left, y1: e.clientY - lr.top };
      return;
    }
    if (pt && this.tool === 'erase') this._eraseAt(pt);
    if (this.tool === 'move') this._grab(e, pt);
  }

  _move(e) {
    const pt = this._point(e);
    const st = this.st;
    if (!st || st.id !== e.pointerId) {
      let cur = '';                                            // over a resize handle of the selected highlight: a resize cursor
      if (this.tool === 'move' && this.sel) {
        const vr = this.v.view.getBoundingClientRect(), h = this._handleAt(e.clientX - vr.left, e.clientY - vr.top);
        if (h) cur = { nw: 'nwse-resize', se: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize', n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize' }[h.k];
      }
      this.layer.style.cursor = cur;
      this._showHint(e, pt); return;
    }
    if (st.marquee) { this._marqueeTo(e); return; }
    if (st.rect) {
      const r = st.rect, lr = this.layer.getBoundingClientRect();
      r.x1 = e.clientX - lr.left; r.y1 = e.clientY - lr.top;
      this._rectTo(e);
      this._clearHint(); return;
    }
    if (st.start && pt && Math.hypot(pt.cx - st.start.cx, pt.cy - st.start.cy) > 6) st.moved = true;
    if (!st.start && pt) st.start = pt;
    if (pt) st.last = pt;
    if (this.tool === 'erase' && pt) {
      let q = pt;
      if (st.shift && st.moved && st.start && st.start.p === pt.p) {      // shift held at the press: the drag runs dead straight, horizontally or vertically
        if (!st.axis) st.axis = Math.abs(pt.cx - st.start.cx) >= Math.abs(pt.cy - st.start.cy) ? 'h' : 'v';
        q = st.axis === 'h' ? { ...pt, y: st.start.y } : { ...pt, x: st.start.x };
      }
      this._eraseAt(q);
    }
    if (st.drag && st.moved) this._dragTo(e);
    this._showHint(e, pt);
  }

  _up(e) {
    const st = this.st;
    if (!st || st.id !== e.pointerId) return;
    this.st = null;
    const pt = this._point(e) || st.last;
    try { this.layer.releasePointerCapture(e.pointerId); } catch {}
    const tool = this.tool, A = this.anns, op = st.op;

    if (tool === 'fing') {
      if (pt && !st.moved) {
        const hit = this.anns.items.filter(i => i.t === 'fing' && i.p === pt.p && circleHitsBox(pt.x, pt.y, 0, fingBox(i))).pop();
        if (hit) { this._selectTool('move'); this.sel = [hit]; this._refresh(); }      // tapping a fingering that is already there selects it, ready to move or delete
        else this._openPop(pt);
      }
    } else if (tool === 'cmt') {
      if (pt && !st.moved) {
        const hit = this.anns.items.filter(i => i.t === 'cmt' && i.p === pt.p && circleHitsBox(pt.x, pt.y, 0, cmtBox(i))).pop();
        if (hit) { this._selectTool('move'); this.sel = [hit]; this._refresh(); }      // tapping a comment that is already there selects it, ready to move, edit or delete
        else this._openCmt(pt);
      }
    } else if (tool === 'note') {
      if (pt) {
        const sn = snapNote(this.layout, pt.p, pt.y);
        const it = { id: uid(), t: 'note', p: pt.p, x: pt.x, y: sn.y, d: sn.d };
        if (this.acc !== 'o') it.a = this.acc;
        else if (this.dur !== '4') it.n = this.dur;               // (a quarter note is the default: no field)
        this._place(it, pt.b);
        A.items.push(it); op.add.push(it);
      }
    } else if (tool === 'hl') {
      if (!st.moved) { if (pt) this._removeHighlightAt(pt, op); }
      else this._addHighlight(st.start, pt || st.last, op);
    } else if (tool === 'erase') {
      if (st.rect) { this._rectTo(e, st.rect); this._finishRect(st); } else this._finishErase(st);
    } else if (tool === 'move') {
      if (st.deselect) {
        const gone = new Set(st.deselect.map(i => i.id));
        const rest = (this.sel || []).filter(i => !gone.has(i.id));
        this.sel = rest.length ? rest : null;
      } else if (st.marquee) {
        if (!st.marquee.on) {                                                               // a click: select what is under it (or nothing); with shift it is added to the selection
          const m = st.marquee;
          if (m.add) { const have = new Set(m.add.map(i => i.id)); this.sel = m.hit ? m.add.concat(m.hit.filter(i => !have.has(i.id))) : m.add; }
          else this.sel = m.hit;
          this._tap = null;
        }
      } else {
      const one = st.drag && !st.moved && st.drag.items.length === 1 && isText(st.drag.items[0]) ? st.drag.items[0] : null;
      const dbl = one && this._tap && this._tap.id === one.id && Date.now() - this._tap.t < 450;
      this._tap = one && !dbl ? { id: one.id, t: Date.now() } : null;
      if (dbl && pt) { this._tap = null; if (one.t === 'cmt') this._editSel(); else this._openPop(pt); }          // double-tap a fingering or comment: edit it
      else if (st.drag && st.moved && !st.drag.fixed) { op.add = st.drag.items.slice(); op.del = st.drag.snaps; }   // same ids: undo puts the old copies back
      else if (!st.drag) this.sel = null;                                                   // tapped empty space
      }
    }
    A.commit(op);
    this._refresh();
    this._clearHint();
    this.v.paint();
    if (tool === 'erase' && pt && pt.p != null) this._showHint(e, pt);      // the eraser square stays under the pointer
  }

  _cancel(e) {
    const st = this.st;
    if (!st) return;
    this.st = null;
    try { if (e) this.layer.releasePointerCapture(e.pointerId); } catch {}
    // roll back a half-finished erase stroke
    if (st.cur) this.anns.items = this.anns.items.filter(i => i !== st.cur);
    if (st.drag) {
      const cur = new Set(st.drag.items.map(i => i.id));
      this.anns.items = this.anns.items.filter(i => !cur.has(i.id)).concat(st.drag.snaps);
      this.sel = null;
    }
    for (const it of st.op.del) this.anns.items.push(it);
    this._clearHint();
    this.v.paint();
  }

  // ----- erase -----
  // When erasing stops, erase annotations that overlap are joined into one block (one undo step; Undo splits them again).
  _mergeErases() {
    const A = this.anns;
    if (!A) return;
    const er = A.items.filter(i => i.t === 'erase' && !i.rows && (i.sw || i.rect || i.rects));
    if (er.length < 2) return;
    const kind = () => 's';
    const shapes = i => [...eraseDabs(i).filter(Boolean).map(q => ({ c: q, r: i.sw })), ...eraseRects(i).map(([cx, cy, hw, hh]) => ({ box: [cx - hw, cy - hh, cx + hw, cy + hh] }))];
    const near = (a, b) => {                                   // do two shapes (a round dab or a rectangle) overlap?
      if (a.c && b.c) return Math.hypot(a.c[0] - b.c[0], a.c[1] - b.c[1]) <= a.r + b.r;
      if (a.box && b.box) return a.box[0] <= b.box[2] && b.box[0] <= a.box[2] && a.box[1] <= b.box[3] && b.box[1] <= a.box[3];
      const d = a.c ? a : b, r = a.c ? b : a, [x0, y0, x1, y1] = r.box;
      return Math.hypot(Math.max(x0 - d.c[0], 0, d.c[0] - x1), Math.max(y0 - d.c[1], 0, d.c[1] - y1)) <= d.r;
    };
    const touch = (a, b) => { const sb = shapes(b); return shapes(a).some(u => sb.some(v => near(u, v))); };
    const parent = er.map((_, i) => i), find = i => (parent[i] === i ? i : (parent[i] = find(parent[i])));
    for (let i = 0; i < er.length; i++) for (let j = i + 1; j < er.length; j++) {
      if (er[i].p !== er[j].p || kind(er[i]) !== kind(er[j]) || find(i) === find(j)) continue;
      if (touch(er[i], er[j])) parent[find(j)] = find(i);
    }
    const groups = new Map();
    er.forEach((it, i) => { const r = find(i); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(it); });
    const add = [], del = [];
    for (const g of groups.values()) {
      if (g.length < 2) continue;
      const f = g[0];
      const m = { id: uid(), t: 'erase', p: f.p, r: Math.max(...g.map(i => i.r || 0)) };
      m.sw = Math.max(0, ...g.map(i => i.sw || 0));
      m.pts = []; for (const i of g) { const d = eraseDabs(i); if (!d.length) continue; if (m.pts.length) m.pts.push(null); for (const q of d) m.pts.push(q); }
      const rects = g.flatMap(eraseRects);
      if (rects.length) m.rects = rects;
      g.forEach(i => del.push(i)); add.push(m);
      A.items[A.items.indexOf(f)] = m;
      for (const i of g.slice(1)) A.items.splice(A.items.indexOf(i), 1);
    }
    if (add.length) { A.commit({ add, del }); this.sel = null; this._refresh(); this.v.paint(); }
  }

  _eraseAt(pt) {
    const st = this.st, A = this.anns;
    const first = !st.prev;
    if (!first && !st.moved) return;                         // a wobble during a tap changes nothing
    const side = ERASER_SIDE * dAt(this.layout, pt.p, pt.y);
    const from = st.prev && st.prev.p === pt.p ? st.prev : null;
    st.prev = pt;
    const R1 = v => Math.round(v * 10) / 10;
    if (first) {                                              // a tap: the one note or accidental it covers
      const wiped = this._wipeNotes(pt, side / 2);
      st.tapAdded = [];
      if (!wiped) {
        const found = this._symbolsAt(pt, 0.5, true);
        for (const it of found) { A.items.push(it); st.op.add.push(it); st.tapAdded.push(it); }
        if (found.length) this.v.paint();
      }
      this._paintSoon();
      return;
    }
    // a drag: one item holding the whole path; whatever the square sweeps over goes (my own notes and fingerings too)
    let sw = st.sweep;
    if (!sw || sw.p !== pt.p) {
      if (st.tapAdded && st.tapAdded.length) {                // the press already took a note: the sweep covers that spot, so it becomes part of it
        const gone = new Set(st.tapAdded);
        A.items = A.items.filter(i => !gone.has(i)); st.op.add = st.op.add.filter(i => !gone.has(i)); st.tapAdded = [];
      }
      sw = st.sweep = { id: uid(), t: 'erase', p: pt.p, pts: [], r: R1(side / 2), sw: R1(side / 2) * 1 };
      A.items.push(sw); st.op.add.push(sw);
      if (st.start && st.start.p === pt.p) sw.pts.push([R1(st.start.x), R1(st.start.y)]);
    }
    const step = 0.2 * side, last = sw.pts[sw.pts.length - 1];
    let n = 1;
    if (last) n = Math.max(1, Math.ceil(Math.hypot(pt.x - last[0], pt.y - last[1]) / step));
    for (let i = 1; i <= n; i++) {                            // (fast drags are filled in so nothing the square passed over is missed)
      const x = last ? last[0] + (pt.x - last[0]) * i / n : pt.x, y = last ? last[1] + (pt.y - last[1]) * i / n : pt.y;
      sw.pts.push([R1(x), R1(y)]);
      this._wipeNotes({ p: pt.p, x, y }, side / 2);
    }
    this._paintSoon();
  }

  // wipe away any note or fingering of mine under the eraser square (half-side h); true if there was one
  _wipeNotes(pt, h) {
    const st = this.st, A = this.anns;
    let any = false;
    for (const it of A.items.filter(i => i.p === pt.p && (i.t === 'note' || isText(i)))) {
      let hit;
      if (it.t === 'note') hit = Math.abs(it.x - pt.x) < h + 0.35 * it.d && Math.abs(it.y - pt.y) < h + 0.35 * it.d;
      else { const b = textBox(it); hit = b.x0 < pt.x + h && b.x1 > pt.x - h && b.y0 < pt.y + h && b.y1 > pt.y - h; }
      if (hit) { A.items = A.items.filter(i => i !== it); st.op.del.push(it); any = true; }
    }
    return any;
  }

  // The printed noteheads and accidentals the eraser square covers (at least `rule` of them, by area; `single` = only the best one).
  // Works on the pixels of the music as it looks now (so what is already gone doesn't count): staff lines and stems are thinner than a
  // notehead and fall away in a morphological opening, the blobs left are heads (touching chord heads are cut apart on the pitch grid);
  // an accidental is a compact tall shape that has a straight vertical stroke and no head in it, once the staff lines are taken out.
  // Each hit becomes an erase item that holds the exact pixels of the symbol (as page-space row runs), plus the bits of staff line,
  // ledger line and stem that must be put back where the symbol covered them.
  _symbolsAt(pt, rule, single) {
    const g = this.v.geom, view = this.v.view, baseCv = this.v.base;
    if (!g || !view) return [];
    const b = g.blocks.find(k => k.p === pt.p && pt.y >= k.y0 && pt.y <= k.y1);
    if (!b) return [];
    const S = g.S, d = dAt(this.layout, pt.p, pt.y), ds = d * S;
    const cx = (pt.x - g.x0) * S, cy = b.top + (pt.y - b.y0) * S;
    const hs = ERASER_SIDE * ds / 2;                          // half the eraser's side, device px
    {                                                         // quick look first: nothing but staff lines under the square means nothing to remove
      const qx0 = Math.max(0, Math.floor(cx - hs - 0.3 * ds)), qx1 = Math.min(view.width, Math.ceil(cx + hs + 0.3 * ds));
      const qy0 = Math.max(Math.floor(b.top), Math.floor(cy - hs - 0.3 * ds)), qy1 = Math.min(Math.ceil(b.top + b.h), view.height, Math.ceil(cy + hs + 0.3 * ds));
      if (qx1 - qx0 > 2 && qy1 - qy0 > 2) {
        let qd; try { qd = view.getContext('2d').getImageData(qx0, qy0, qx1 - qx0, qy1 - qy0).data; } catch { qd = null; }
        if (qd) {
          const ys = [], qs = staffAt(this.layout, pt.p, pt.y);
          const qth = qs ? Math.max(qs.th * S, 1) / 2 + 1.5 : 2;
          for (const s2 of stavesOn(this.layout, pt.p)) for (let k = -8; k < s2.n + 8; k++) ys.push(b.top + (s2.top + k * s2.d - b.y0) * S);
          let dark = 0;
          for (let yy = qy0; yy < qy1 && dark < 12; yy++) {
            if (ys.some(l => Math.abs(l - yy - 0.5) <= qth)) continue;
            for (let xx = qx0; xx < qx1; xx++) { const o = ((yy - qy0) * (qx1 - qx0) + (xx - qx0)) * 4; if (qd[o + 3] > 40 && qd[o] * 0.299 + qd[o + 1] * 0.587 + qd[o + 2] * 0.114 < 150) dark++; }
          }
          if (dark < 12) return [];
        }
      }
    }
    const reach = Math.ceil(hs + 2.6 * ds);
    const x0 = Math.max(0, Math.floor(cx - reach)), x1 = Math.min(view.width, Math.ceil(cx + reach));
    const y0 = Math.max(Math.floor(b.top), Math.floor(cy - reach)), y1 = Math.min(Math.ceil(b.top + b.h), view.height, Math.ceil(cy + reach));
    const w = x1 - x0, h = y1 - y0;
    if (w < 8 || h < 8) return [];
    let px, bpx = null;
    try { px = view.getContext('2d').getImageData(x0, y0, w, h).data; } catch { return []; }
    try { if (baseCv) bpx = baseCv.getContext('2d').getImageData(x0, y0, w, h).data; } catch {}
    const N = w * h, lum = new Uint8Array(N), ink = new Uint8Array(N), nw = new Uint8Array(N), fr = new Uint8Array(N), bnw = new Uint8Array(N), blum = new Uint8Array(N);   // blum: the clean page, which is what a line is copied back from (the view may already have a neighbour rubbed out)
    for (let i = 0; i < N; i++) {
      const l = px[i * 4 + 3] > 40 ? Math.round(px[i * 4] * 0.299 + px[i * 4 + 1] * 0.587 + px[i * 4 + 2] * 0.114) : 255;
      blum[i] = bpx ? (bpx[i * 4 + 3] > 40 ? Math.round(bpx[i * 4] * 0.299 + bpx[i * 4 + 1] * 0.587 + bpx[i * 4 + 2] * 0.114) : 255) : l;
      lum[i] = l; ink[i] = l < 150 ? 1 : 0; nw[i] = l < 240 ? 1 : 0; fr[i] = l < 252 ? 1 : 0;
      if (bpx) bnw[i] = bpx[i * 4 + 3] > 40 && bpx[i * 4] * 0.299 + bpx[i * 4 + 1] * 0.587 + bpx[i * 4 + 2] * 0.114 < 240 ? 1 : 0; else bnw[i] = nw[i];
    }
    const edge = c => c.x0 === 0 || c.y0 === 0 || c.x1 === w - 1 || c.y1 === h - 1;      // cut by the window
    const stf = staffAt(this.layout, pt.p, pt.y);
    const cands = [];
    // A solid head under the pointer, found by laying the real head outline on the pitch grid (so a head with a stem, beam, flag or a
    // chord neighbour is still found): the outline must be nearly all ink and have little ink hugging it outside.
    let solidFound = false, ownedBySolid = null;                // ownedBySolid(X, Y): is this pixel inside a solid head found beside the pointer? (an open head touching it must not take its ink)
    if (single) {
      const sc = ds / 250, hwq = HEAD_WH['4'][0], hq = headPath('4');
      const hc = headCtx || (headCtx = document.createElement('canvas').getContext('2d'));
      const kk0 = Math.round(ds * 10);
      if (!this._tm || this._tm.k !== kk0) {
        const inn = [], ring = [];
        hc.lineWidth = 70;
        for (let dy = Math.floor(-0.75 * ds); dy <= Math.ceil(0.75 * ds); dy++) for (let dx = Math.floor(-0.95 * ds); dx <= Math.ceil(0.95 * ds); dx++) {
          const lx = dx / sc + hwq / 2, ly = dy / sc;
          if (hc.isPointInPath(hq, lx, ly)) inn.push([dx, dy]); else if (hc.isPointInStroke(hq, lx, ly)) ring.push([dx, dy]);
        }
        this._tm = { k: kk0, inn, ring };
      }
      const { inn, ring } = this._tm;
      const sy = snapNote(this.layout, pt.p, pt.y), base0 = sy ? b.top + (sy.y - b.y0) * S : cy;
      const fitAt = (ox, oy) => {
        let hit = 0, rg = 0;
        for (const [dx, dy] of inn) { const xx = ox + dx - x0, yy = oy + dy - y0; if (xx >= 0 && yy >= 0 && xx < w && yy < h && ink[yy * w + xx]) hit++; }
        for (const [dx, dy] of ring) { const xx = ox + dx - x0, yy = oy + dy - y0; if (xx >= 0 && yy >= 0 && xx < w && yy < h && ink[yy * w + xx]) rg++; }
        return { hit, rg, n: inn.length, score: hit - 0.7 * rg };
      };
      const found = [];
      for (let k = -4; k <= 4; k++) {
        const oy = Math.round(base0 + k * ds / 2);
        if (Math.abs(oy - cy) > 0.5 * ds + hs + 0.3 * ds) continue;
        let best = null;
        for (let ox = Math.round(cx - 1.2 * ds); ox <= cx + 1.2 * ds; ox++) { const f = fitAt(ox, oy); if (!best || f.score > best.score) best = { ...f, ox, oy }; }
        if (best && best.hit >= 0.9 * best.n) found.push(best);
      }
      found.sort((a, c) => c.score - a.score);
      const good = [];
      for (const f of found) if (!good.some(o => Math.abs(o.oy - f.oy) < 0.8 * ds && Math.abs(o.ox - f.ox) < 0.7 * ds)) good.push(f);
      const dn = f => ((cx - f.ox) / (0.75 * ds)) ** 2 + ((cy - f.oy) / (0.54 * ds)) ** 2;
      const mine = good.filter(f => dn(f) <= 1.4).sort((a, c) => dn(a) - dn(c))[0];
      if (good.length) {
        hc.lineWidth = 44;
        ownedBySolid = (X, Y) => { for (const o of good) { const lx = (X - o.ox) / sc + hwq / 2, ly = (Y - o.oy) / sc; if (hc.isPointInPath(hq, lx, ly) || hc.isPointInStroke(hq, lx, ly)) return true; } return false; };
      }
      if (mine) {
        solidFound = true;
        const fctx0 = fatCtx || (fatCtx = document.createElement('canvas').getContext('2d'));
        fctx0.lineWidth = 50; hc.lineWidth = 18;
        const inO = (ctx2, X, Y, t) => { const lx = (X - t.ox) / sc + hwq / 2, ly = (Y - t.oy) / sc; return ctx2.isPointInPath(hq, lx, ly) || ctx2.isPointInStroke(hq, lx, ly); };
        const dq = (X, Y, t) => { const ex = (X - t.ox) / (0.65 * ds), ey = (Y - t.oy) / (0.53 * ds); return ex * ex + ey * ey; };
        const nearest = (X, Y) => { let bt = null, bd = 1e9; for (const o of good) { const q = dq(X, Y, o); if (q < bd) { bd = q; bt = o; } } return bt; };
        const reg = [];
        for (const [dx, dy] of inn) {
          const X = mine.ox + dx, Y = mine.oy + dy, xx = X - x0, yy = Y - y0;
          if (xx < 0 || yy < 0 || xx >= w || yy >= h || !ink[yy * w + xx]) continue;
          if (good.length > 1 && nearest(X + 0.5, Y + 0.5) !== mine) continue;
          reg.push(yy * w + xx);
        }
        if (reg.length > 8) cands.push({ kind: 'h', tpl: true, reg, over: true, whole: false, ox: mine.ox, oy: mine.oy, edge: (X, Y) => (ink[(Math.floor(Y) - y0) * w + (Math.floor(X) - x0)] ? inO(hc, X, Y, mine) : inO(fctx0, X, Y, mine)) && (good.length < 2 || nearest(X, Y) === mine) });
      }
    }
    // heads
    const hm = headMask(ink, w, h, ds), bl = components(hm, w, h, false);
    let [hw] = HEAD_WH['4'];
    let hp = headPath('4');                                  // the real outline of a head (a little fattened), to cut touching heads apart
    const hctx = headCtx || (headCtx = document.createElement('canvas').getContext('2d'));
    hctx.lineWidth = 18;
    const fctx = fatCtx || (fatCtx = document.createElement('canvas').getContext('2d'));
    fctx.lineWidth = 50;
    const inHead = (X, Y, ox, oy) => { const sc = ds / 250, lx = (X - ox) / sc + hw / 2, ly = (Y - oy) / sc; return hctx.isPointInPath(hp, lx, ly) || hctx.isPointInStroke(hp, lx, ly); };
    const headLike = bl.list.map(c => (c.x1 - c.x0 + 1) / ds >= 0.7 && (c.y1 - c.y0 + 1) / ds >= 0.55);
    const stemmed = c => {                                     // does a stem run off the top or bottom of this blob, at its left or right edge?
      const reach = Math.round(0.3 * ds), need = Math.round(0.9 * ds);
      for (const xs of [[c.x0, c.x0 + reach], [c.x1 - reach, c.x1]]) for (let x = Math.max(0, xs[0]); x <= Math.min(w - 1, xs[1]); x++) {
        for (const dir of [-1, 1]) {
          let n = 0, y = dir < 0 ? c.y0 - 1 : c.y1 + 1;
          while (y >= 0 && y < h && ink[y * w + x]) { n++; y += dir; }
          if (n >= need) return true;
        }
      }
      return false;
    };
    for (const c of (solidFound ? [] : bl.list)) {
      if (edge(c)) continue;
      const bw = (c.x1 - c.x0 + 1) / ds, bh = (c.y1 - c.y0 + 1) / ds;
      const whole = bw >= 1.2 && bw <= 1.7 && !stemmed(c);        // a head with no stem is a whole note
      if (bw >= 0.7 && bw <= 2 && bh >= 0.55 && bh <= 1.5) cands.push({ kind: 'h', reg: c.idx, over: false, whole });
      else if (bw >= 0.7 && bw <= 2.4 && bh >= 0.55 && bh <= 3.6) {            // heads that touch: try the head outline on each line/space and keep what fits
        hp = headPath(whole ? '1' : '4'); hw = HEAD_WH[whole ? '1' : '4'][0];
        const sy = snapNote(this.layout, pt.p, pt.y), rxp = (whole ? 0.75 : 0.65) * ds;
        const base0 = sy ? b.top + (sy.y - b.y0) * S : cy, step = ds / 2, slots = [];
        const xs = [(c.x0 + c.x1 + 1) / 2 + x0, c.x0 + x0 + rxp, c.x1 + x0 + 1 - rxp];
        const fit = (ox, oy) => {                                                 // how well the outline sits on solid pixels: [score, pixels inside]
          let n = 0, hit = 0;
          for (let Y = Math.floor(oy - 0.62 * ds); Y <= Math.ceil(oy + 0.62 * ds); Y++) for (let X = Math.floor(ox - 0.7 * ds); X <= Math.ceil(ox + 0.7 * ds); X++) {
            if (!inHead(X + 0.5, Y + 0.5, ox, oy)) continue;
            n++;
            const xx = X - x0, yy = Y - y0;
            if (xx >= 0 && yy >= 0 && xx < w && yy < h && hm[yy * w + xx]) hit++;
          }
          return [2 * hit - n, n];
        };
        for (let k = -3; k <= 3; k++) {
          const oy = base0 + k * step;
          if (oy < cy - hs - ds || oy > cy + hs + ds) { slots.push(null); continue; }
          let best = null;
          for (const ox of xs) { const [sc, n] = fit(ox, oy); if (!best || sc > best.sc) best = { sc, n, ox, oy }; }
          slots.push(best);
        }
        // heads in a column are at least a staff space apart: of the slots that fit, take the set that fits best without two too close
        const valid = slots.filter(t => t && t.sc >= (whole ? 0.7 : 0.6) * t.n);
        let good = [], bestSum = -1;
        for (let mask = 1; mask < (1 << valid.length); mask++) {
          const pick = valid.filter((_, i) => mask & (1 << i));
          if (pick.some((a, i) => pick.some((o, j) => j > i && Math.abs(a.oy - o.oy) < 0.85 * ds && Math.abs(a.ox - o.ox) < 0.6 * ds))) continue;
          const sum = pick.reduce((acc, t) => acc + t.sc, 0);
          if (sum > bestSum) { bestSum = sum; good = pick; }
        }
        // The printed heads may be a bit bigger than the outline I know (and touching heads overlap): scale it to the blob's width, then
        // take what is under this head's outline but under no other head's; the faint edge goes to the nearest head.
        const kk = whole ? Math.min(1.12, Math.max(0.92, bw / 1.49)) : bw <= 1.6 ? Math.min(1.25, Math.max(0.9, bw / 1.3)) : 1.0;
        const at = (ctx2, X, Y, t, ks = 1) => { const sc = ds * kk * ks / 250, lx = (X - t.ox) / sc + hw / 2, ly = (Y - t.oy) / sc; return ctx2.isPointInPath(hp, lx, ly) || ctx2.isPointInStroke(hp, lx, ly); };
        const dq = (X, Y, t) => { const ex = (X - t.ox) / ((whole ? 0.75 : 0.65) * ds * kk), ey = (Y - t.oy) / (0.53 * ds * kk); return ex * ex + ey * ey; };
        const owns = (X, Y, t) => { for (const o of good) if (o !== t && at(hctx, X, Y, o)) return false; return true; };
        const edgeOf = (X, Y, t) => {
          if (!at(fctx, X, Y, t, whole ? 1.12 : 1)) return false;
          const mine = dq(X, Y, t);
          for (const o of good) if (o !== t && (at(hctx, X, Y, o) || (at(fctx, X, Y, o) && dq(X, Y, o) < mine))) return false;
          return true;
        };
        const near = Y => { let bt = null; for (const o of good) if (!bt || Math.abs(Y - o.oy) < Math.abs(Y - bt.oy)) bt = o; return bt; };   // whole notes: split at the midway lines
        for (const t of good) {
          const reg = whole ? c.idx.filter(j => near(((j / w) | 0) + y0 + 0.5) === t)
            : c.idx.filter(j => { const X = (j % w) + x0 + 0.5, Y = ((j / w) | 0) + y0 + 0.5; return at(hctx, X, Y, t) && owns(X, Y, t); });
          if (reg.length > 8) cands.push({ kind: 'h', reg, over: true, whole, ox: t.ox, oy: t.oy, edge: whole ? (X, Y) => near(Y) === t && at(fctx, X, Y, t, 1.15) : (X, Y) => edgeOf(X, Y, t) });
        }
      }
    }
    if (ownedBySolid && !solidFound) for (const c of cands) {       // an open head (half or whole note) that touches a solid head leaves that head's ink alone
      if (c.tpl) continue;
      c.reg = c.reg.filter(j => !ownedBySolid((j % w) + x0 + 0.5, ((j / w) | 0) + y0 + 0.5));
    }
    for (let i = cands.length - 1; i >= 0; i--) if (cands[i].kind === 'h' && cands[i].reg.length <= 8) cands.splice(i, 1);
    // accidentals
    if (stf) {
      const thD = Math.max(stf.th * S, 1), ink2 = ink.slice(), lineY = [];
      for (const s2 of stavesOn(this.layout, pt.p)) for (let k = -8; k < s2.n + 8; k++) lineY.push(b.top + (s2.top + k * s2.d - b.y0) * S - y0);
      for (let x = 0; x < w; x++) {                           // staff and ledger lines out: short vertical runs of ink sitting on a line position
        let y = 0;
        while (y < h) {
          if (!ink[y * w + x]) { y++; continue; }
          let e = y; while (e + 1 < h && ink[(e + 1) * w + x]) e++;
          if (e - y + 1 <= thD * 1.5 + 1.5) {
            const mid = (y + e) / 2, my = Math.round(mid), L = Math.round(0.9 * ds);
            const goes = xx => xx < 0 || xx >= w || ink[my * w + xx] === 1;      // a line runs on past the symbol, a bar of a sharp stops
            if (lineY.some(ly => Math.abs(ly - mid) <= thD * 0.7 + 1.5) && goes(x - L) && goes(x + L)) for (let q = y; q <= e; q++) ink2[q * w + x] = 0;
          }
          y = e + 1;
        }
      }
      for (const c of components(ink2, w, h, true).list) {
        if (edge(c)) continue;
        const bw = (c.x1 - c.x0 + 1) / ds, bh = (c.y1 - c.y0 + 1) / ds;
        if (bw < 0.5 || bw > 1.7 || bh < 0.9 || bh > 3.8) continue;
        let run = 0;
        for (let x = c.x0; x <= c.x1; x++) { let r = 0; for (let y = c.y0; y <= c.y1; y++) { if (ink2[y * w + x]) { if (++r > run) run = r; } else r = 0; } }
        if (run < 1.5 * ds) continue;                         // no straight vertical stroke: not a sharp, flat or natural
        let heads = 0;
        for (const i of c.idx) if (bl.lab[i] >= 0 && headLike[bl.lab[i]]) heads++;
        if (heads > 3) continue;                              // a head with its stem
        if (stf.prefix != null && g.x0 + ((c.x0 + c.x1) / 2 + x0) / S < stf.prefix) continue;   // the key signature stays
        cands.push({ kind: 'a', reg: c.idx, over: false });
      }
    }
    // a drag is plain rubbing: everything printed under the square goes (staff lines and barlines are put back, the key and clef stay)
    if (!single) {
      cands.length = 0;
      const xPx = [], keep = new Uint8Array(h);                 // rows of the staff lines themselves are never touched
      for (const s2 of stavesOn(this.layout, pt.p)) {
        const band = Math.max(s2.th * S, 1) / 2 + 1.5;
        for (let k = 0; k < s2.n; k++) {
          const yc = b.top + (s2.top + k * s2.d - b.y0) * S - y0;
          for (let yy = Math.max(0, Math.ceil(yc - band)); yy <= Math.min(h - 1, Math.floor(yc + band)); yy++) keep[yy] = 1;
        }
      }
      for (let yy = 0; yy < h; yy++) for (let xx = 0; xx < w; xx++) {
        if (keep[yy] || !fr[yy * w + xx]) continue;
        const X = xx + x0, Y = yy + y0;
        if (X < cx - hs || X > cx + hs || Y < cy - hs || Y > cy + hs) continue;
        if (stf && stf.prefix != null && g.x0 + (X + 0.5) / S < stf.prefix) continue;
        xPx.push(yy * w + xx);
      }
      if (xPx.length > 3) cands.push({ kind: 'x', reg: xPx, over: false });
    }
    // which of them does the square cover?
    const sq = 2 * hs, cap = 0.65 * sq * sq, res = [];
    for (const c of cands) {
      let inside = 0;
      for (const i of c.reg) { const X = (i % w) + x0, Y = ((i / w) | 0) + y0; if (X >= cx - hs && X <= cx + hs && Y >= cy - hs && Y <= cy + hs) inside++; }
      let area = Math.min(c.reg.length, cap);
      if (c.kind === 'a') {                                   // a tall accidental is bigger than the square: half of what the square could cover, and the square must be on it
        area = Math.min(c.reg.length, 0.4 * sq * sq);
        let bx0 = 1e9, bx1 = -1, by0 = 1e9, by1 = -1;
        for (const i of c.reg) { const X = (i % w) + x0, Y = ((i / w) | 0) + y0; if (X < bx0) bx0 = X; if (X > bx1) bx1 = X; if (Y < by0) by0 = Y; if (Y > by1) by1 = Y; }
        if (cx < bx0 - 0.2 * ds || cx > bx1 + 0.2 * ds || cy < by0 - 0.2 * ds || cy > by1 + 0.2 * ds) continue;
      }
      if (c.kind === 'x' ? inside > 3 : (inside > 8 && inside >= rule * area)) res.push({ c, score: inside / area });
    }
    res.sort((p, q) => q.score - p.score);
    const R1 = v => Math.round(v * 10) / 10;
    const pageX = dx => g.x0 + (dx + x0) / S, pageY = dy => b.y0 + (dy + y0 - b.top) / S;
    const out = [];
    for (const { c } of (single ? res.slice(0, 1) : res)) {
      // the symbol's pixels plus the faint anti-aliased fringe around them (and, for a lone head, any dark pixel right at its edge)
      const m = new Uint8Array(N);
      for (const i of c.reg) m[i] = 1;
      const rad = c.kind === 'x' ? 0 : c.whole ? Math.max(3, Math.round(0.14 * ds)) : Math.max(2, Math.round(0.06 * ds));
      if (c.over) {                                           // one of several touching heads: only the faint edge of its own outline, never a neighbour's solid pixels
        for (let Y = Math.floor(c.oy - 0.8 * ds); Y <= Math.ceil(c.oy + 0.8 * ds); Y++) for (let X = Math.floor(c.ox - 0.8 * ds); X <= Math.ceil(c.ox + 0.8 * ds); X++) {
          const xx = X - x0, yy = Y - y0;
          if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
          const j = yy * w + xx;
          if (!m[j] && fr[j] && c.edge(X + 0.5, Y + 0.5)) m[j] = 2;
        }
      } else for (const i of c.reg) {
        const x = i % w, y = (i / w) | 0;
        for (let yy = Math.max(0, y - rad); yy <= Math.min(h - 1, y + rad); yy++) for (let xx = Math.max(0, x - rad); xx <= Math.min(w - 1, x + rad); xx++) {
          const j = yy * w + xx;
          if (!m[j] && fr[j] && (!ink[j] || !hm[j])) m[j] = 2;   // (dark pixels only if they are not part of some other head)
        }
      }
      let mx0 = w, mx1 = -1, my0 = h, my1 = -1;
      const runs = [], ext = new Array(h).fill(null);
      for (let y = 0; y < h; y++) {
        let x = 0;
        while (x < w) {
          if (!m[y * w + x]) { x++; continue; }
          let e = x; while (e + 1 < w && m[y * w + e + 1]) e++;
          runs.push([y, x, e + 1]);
          ext[y] = ext[y] ? [Math.min(ext[y][0], x), Math.max(ext[y][1], e + 1)] : [x, e + 1];
          if (x < mx0) mx0 = x; if (e + 1 > mx1) mx1 = e + 1; if (y < my0) my0 = y; if (y > my1) my1 = y;
          x = e + 1;
        }
      }
      if (runs.length < 3) continue;
      // staff lines and ledger lines the symbol covered: copied back from a clean bit of the same line just beside it
      const lines = [];
      for (const s2 of stavesOn(this.layout, pt.p)) {
        const thD2 = Math.max(s2.th * S, 1), band = thD2 / 2 + 1.5;
        for (let k = -8; k < s2.n + 8; k++) {
          const ly = s2.top + k * s2.d, yc = b.top + (ly - b.y0) * S - y0;
          if (yc < my0 - band || yc > my1 + band) continue;
          let lo = 1e9, hi = -1;
          for (let yy = Math.max(0, Math.ceil(yc - band)); yy <= Math.min(h - 1, Math.floor(yc + band)); yy++) if (ext[yy]) { lo = Math.min(lo, ext[yy][0]); hi = Math.max(hi, ext[yy][1]); }
          if (hi < 0) continue;
          // a clean bit of the line to copy: two columns, one each side of the symbol, that look alike and hold a line
          const prof = xs => { const o = []; for (let yy = Math.floor(yc - band); yy <= Math.ceil(yc + band); yy++) o.push(xs >= 0 && xs < w && yy >= 0 && yy < h ? blum[yy * w + xs] : 255); return o; };
          let src = null;
          for (const o of [14, 11, 8, 6, 4, 3]) {
            const L = lo - o, R = hi - 1 + o;
            if (L < 0 || R >= w) continue;
            const pL = prof(L), pR = prof(R);
            const thin = pr => pr.filter(v => v < 200).length <= thD2 + 2.5;   // a line, not a notehead's ink (an erased neighbour's head still sits in the page raster)
            if (Math.min(...pL) < 150 && thin(pL) && thin(pR) && pL.every((v, i) => Math.abs(v - pR[i]) <= 14)) { src = L; break; }
          }
          if (src == null) {                                                  // a short ledger line has only a stub left beside the gap: take that
            const clean = xs => { if (xs < 0 || xs >= w) return false; const pr = prof(xs); return Math.min(...pr) < 150 && pr.filter(v => v < 200).length <= thD2 + 2.5; };
            for (const o of [1, 2, 3, 4, 5, 6, 8]) { if (clean(lo - o)) { src = lo - o; break; } if (clean(hi - 1 + o)) { src = hi - 1 + o; break; } }
          }
          const real = k >= 0 && k < s2.n;
          if (!real && src != null) {                                        // a ledger line must really be one there: a thin dark bar with white right above and below it
            const at2 = yy => (src >= 0 && src < w && yy >= 0 && yy < h ? blum[yy * w + src] : 255);
            let r1 = null, r2 = null;                                        // the dark bar in that column near the line's place
            for (let yy = Math.floor(yc - band) - 1; yy <= Math.ceil(yc + band) + 1; yy++) if (at2(yy) < 150) { if (r1 == null) r1 = yy; r2 = yy; }
            const okL = r1 != null && r2 - r1 + 1 <= Math.ceil(thD2) + 1 && at2(r1 - 2) > 235 && at2(r2 + 2) > 235;
            if (!okL) src = null;
          }
          if (!real && src == null) continue;                                // (a ledger line is only there if it runs out on both sides alike)
          let xa = pageX(lo), xb = pageX(hi);
          if (real) { xa = Math.max(xa, s2.x0); xb = Math.min(xb, s2.x1); }
          if (xb > xa) lines.push([R1(ly), R1(xa), R1(xb), R1(s2.th), src == null ? null : R1(pageX(src))]);
        }
      }
      // the stem a head hung from stays: copied back from the page, through the rows the head covered
      const sm = [];
      if (c.kind === 'h' && single && !c.whole) {   // (a drag rubs the stem out too)
        const runsIn = (yy, xlo, xhi) => {
          const o = []; let x = Math.max(0, Math.floor(xlo)); const end = Math.min(w - 1, Math.ceil(xhi));
          while (x <= end) { if (!nw[yy * w + x]) { x++; continue; } let e = x; while (e + 1 <= end && nw[yy * w + e + 1]) e++; o.push([x, e]); x = e + 1; }
          return o;
        };
        const findStem = dir => {
          const yS = dir < 0 ? my0 - 1 : my1 + 1, yE = dir < 0 ? Math.max(0, my0 - Math.round(4.2 * ds)) : Math.min(h - 1, my1 + Math.round(4.2 * ds));
          for (let yy = yS; dir < 0 ? yy >= yE : yy <= yE; yy += dir) {
            for (const [a, e] of runsIn(yy, mx0 - 0.4 * ds, mx1 + 0.4 * ds)) {
              const wd = e - a + 1, mid = (a + e) / 2;
              if (wd > 0.34 * ds + 1.5 || !(mid >= mx1 - 0.3 * ds || mid <= mx0 + 0.3 * ds)) continue;
              let ok = true;
              for (let q = 1; q <= 3 && ok; q++) { const y2 = yy + dir * q; ok = y2 >= 0 && y2 < h && runsIn(y2, a - 1, e + 1).some(([a2, e2]) => e2 - a2 + 1 <= wd + 2); }
              const need = Math.round(0.9 * ds);                          // a stem runs on for a good way (a dot or a flag's tip doesn't)
              for (let q = 4; q <= need && ok; q++) {
                const y2 = yy + dir * q;
                if (y2 < 0 || y2 >= h) break;
                let any = false; for (let x = a; x <= e && !any; x++) if (ink[y2 * w + x]) any = true;
                ok = any;
              }
              if (ok) return [a, e, yy];
            }
          }
          return null;
        };
        const inkAt = (yy, a, e) => {                        // is the original page dark across (most of) a..e on row yy?
          if (yy < 0 || yy >= h) return false;
          let n = 0; for (let x = a; x <= e; x++) if (bnw[yy * w + x]) n++;
          return n >= 0.5 * (e - a + 1);
        };
        const cyR = (my0 + my1) / 2;
        const up = findStem(-1), dn = up ? null : findStem(1);
        const add = (a, e, yr, ya, yb) => { if (yb > ya + 1) sm.push([R1(pageX(a)), R1(pageX(e + 1)), R1(pageY(ya)), R1(pageY(yb)), R1(pageY(yr))]); };
        if (up) { const [a, e, yr] = up; const cont = inkAt(my1 + 2, a, e) && inkAt(my1 + Math.round(0.25 * ds), a, e); add(a, e, yr, my0 - 2, cont ? my1 + 2 : cyR - 0.17 * ds); }
        if (dn) { const [a, e, yr] = dn; const cont = inkAt(my0 - 2, a, e) && inkAt(my0 - Math.round(0.25 * ds), a, e); add(a, e, yr, cont ? my0 - 2 : cyR + 0.17 * ds, my1 + 2); }
      }
      out.push({
        id: uid(), t: 'erase', p: pt.p, pts: [[R1(pageX((mx0 + mx1) / 2)), R1(pageY((my0 + my1) / 2))]], r: R1(hs / S), rh: Math.round(1000 / S) / 1000,
        rows: runs.map(([y, xa, xb]) => [R1(pageY(y)), R1(pageX(xa)), R1(pageX(xb))]), ln: lines, sm,
      });
    }
    return out;
  }

  // ⌘-drag: one whiteout rectangle (everything in it goes, the staff lines, barlines and clef/key are put back as always, and my own notes and fingerings in it are removed)
  // The far corner of a ⌘-drag rectangle, in page units on the page it started on: wherever the pointer is, even off the music,
  // between systems or over another page, it is clamped onto that page (so a drag past the edge erases right up to the edge).
  _rectTo(e, r = this.st && this.st.rect) {
    const g = this.v.geom, view = this.v.view;
    if (!r || !g || !view) return;
    const bl = g.blocks.filter(k => k.p === r.p); if (!bl.length) return;
    const vr = view.getBoundingClientRect(), cs = g.S / g.dpr;
    const cx = Math.min(Math.max(e.clientX - vr.left, 0), vr.width), cy = e.clientY - vr.top;
    const first = bl[0], last = bl[bl.length - 1];
    const cyc = Math.min(Math.max(cy, first.top / g.dpr), (last.top + last.h) / g.dpr - 1e-6);
    const b = bl.find(k => cyc >= k.top / g.dpr && cyc < (k.top + k.h) / g.dpr) || last;
    r.b = [g.x0 + cx / cs, b.y0 + (cyc - b.top / g.dpr) / cs];
  }
  _finishRect(st) {
    const r = st.rect, A = this.anns, R1 = v => Math.round(v * 10) / 10;
    const x0 = Math.min(r.a[0], r.b[0]), x1 = Math.max(r.a[0], r.b[0]), y0 = Math.min(r.a[1], r.b[1]), y1 = Math.max(r.a[1], r.b[1]);
    if (x1 - x0 < 1 || y1 - y0 < 1) return;                              // (a ⌘-click without a drag does nothing)
    for (const it of A.items.filter(i => i.p === r.p && (i.t === 'note' || isText(i)))) {
      let hit;
      if (it.t === 'note') hit = it.x > x0 - 0.35 * it.d && it.x < x1 + 0.35 * it.d && it.y > y0 - 0.35 * it.d && it.y < y1 + 0.35 * it.d;
      else { const b = textBox(it); hit = b.x0 < x1 && b.x1 > x0 && b.y0 < y1 && b.y1 > y0; }
      if (hit) { A.items = A.items.filter(i => i !== it); st.op.del.push(it); }
    }
    const it = { id: uid(), t: 'erase', p: r.p, pts: [[R1((x0 + x1) / 2), R1((y0 + y1) / 2)]], r: 0, rect: [R1((x1 - x0) / 2), R1((y1 - y0) / 2)] };
    A.items.push(it); st.op.add.push(it);
  }
  _drawEraseRect(c) {
    const m = this.st && this.st.rect;
    if (!m) return;
    c.setTransform(window.devicePixelRatio || 1, 0, 0, window.devicePixelRatio || 1, 0, 0);
    const x = Math.min(m.x0, m.x1), y = Math.min(m.y0, m.y1), w = Math.abs(m.x1 - m.x0), h = Math.abs(m.y1 - m.y0);
    c.fillStyle = 'rgba(220,40,40,.10)'; c.fillRect(x, y, w, h);
    c.lineWidth = 1.5; c.setLineDash([5, 3]); c.strokeStyle = 'rgba(220,40,40,.9)'; c.strokeRect(x + .5, y + .5, w, h); c.setLineDash([]);
  }
  _finishErase(st) {
    if (st.cur) st.op.add.push(st.cur);
    st.cur = null;
  }

  _paintSoon() {
    if (this._raf) return;
    this._raf = requestAnimationFrame(() => { this._raf = 0; this.v.paint(); });
  }

  // ----- highlight -----
  // A highlight is one screen rectangle, stored as one piece per system it covers.
  _hlPieces(rect, color, gid) {
    const g = this.v.geom, cs = g.S / g.dpr, out = [];
    for (const blk of g.blocks) {
      const top = blk.top / g.dpr, h = blk.h / g.dpr;
      const y0 = Math.max(rect.y0, top), y1 = Math.min(rect.y1, top + h);
      if (y1 - y0 < 1) continue;
      out.push({ id: uid(), t: 'hl', p: blk.p, gid, c: color,
        x0: g.x0 + rect.x0 / cs, x1: g.x0 + rect.x1 / cs, y0: blk.y0 + (y0 - top) / cs, y1: blk.y0 + (y1 - top) / cs });
    }
    return out;
  }

  _hlScreenRect(items) {
    const g = this.v.geom, cs = g.S / g.dpr;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const it of items) {
      const mid = (it.y0 + it.y1) / 2;
      const b = g.blocks.find(k => k.p === it.p && mid >= k.y0 && mid <= k.y1);
      if (!b) continue;
      const top = b.top / g.dpr;
      y0 = Math.min(y0, top + (Math.max(it.y0, b.y0) - b.y0) * cs); y1 = Math.max(y1, top + (Math.min(it.y1, b.y1) - b.y0) * cs);
      x0 = Math.min(x0, (it.x0 - g.x0) * cs); x1 = Math.max(x1, (it.x1 - g.x0) * cs);
    }
    return x1 < x0 ? null : { x0, x1, y0, y1 };
  }

  // Replace a highlight's pieces by the pieces of a moved rectangle (kept on the canvas). Returns the new pieces.
  _hlMoveTo(items, rect) {
    const A = this.anns, vr = this.v.view.getBoundingClientRect();
    const w = rect.x1 - rect.x0, h = rect.y1 - rect.y0;
    const nx = Math.min(Math.max(rect.x0, 0), Math.max(0, vr.width - w)), ny = Math.min(Math.max(rect.y0, 0), Math.max(0, vr.height - h));
    const pieces = this._hlPieces({ x0: nx, x1: nx + w, y0: ny, y1: ny + h }, items[0].c, items[0].gid);
    if (!pieces.length) return items;
    pieces.forEach((pc, k) => { if (items[k]) pc.id = items[k].id; });
    const gone = new Set(items.map(i => i.id));
    A.items = A.items.filter(i => !gone.has(i.id)).concat(pieces);
    return pieces;
  }

  _addHighlight(a, b, op) {
    if (!a || !b) return;
    const rect = { x0: Math.min(a.cx, b.cx), x1: Math.max(a.cx, b.cx), y0: Math.min(a.cy, b.cy), y1: Math.max(a.cy, b.cy) };
    for (const it of this._hlPieces(rect, this.color, uid())) { this.anns.items.push(it); op.add.push(it); }
  }

  _removeHighlightAt(pt, op) {
    const hit = this.anns.items.filter(i => i.t === 'hl' && i.p === pt.p && pt.x >= i.x0 && pt.x <= i.x1 && pt.y >= i.y0 && pt.y <= i.y1);
    if (!hit.length) return;
    const gids = new Set(hit.map(i => i.gid));
    const all = this.anns.items.filter(i => i.t === 'hl' && gids.has(i.gid));   // a box that spans pages goes as one
    this.anns.items = this.anns.items.filter(i => !all.includes(i));
    op.del.push(...all);
  }

  // ----- fingering -----
  // The Edit button: open the fingering editor on the selected fingering, the cursor after its last character.
  _editSel() {
    const it = this.sel && this.sel.length === 1 && isText(this.sel[0]) ? this.sel[0] : null;
    if (!it || !this.anns || !this.v.geom || !this.v.view) return;
    const at = this._toLayer(it.p, it.x, it.y);
    if (!at) return;
    const lr = this.layer.getBoundingClientRect(), vr = this.v.view.getBoundingClientRect();
    const pt = { b: this._blockFor(it), p: it.p, x: it.x, y: it.y, cx: lr.left + at[0] - vr.left, cy: lr.top + at[1] - vr.top, clientX: lr.left + at[0], clientY: lr.top + at[1] };
    if (it.t === 'cmt') this._openCmt(pt, it); else this._openPop(pt, it);
  }

  _openPop(pt, item) {
    const hit = item || this.anns.items.filter(i => i.t === 'fing' && i.p === pt.p && circleHitsBox(pt.x, pt.y, 0, fingBox(i))).pop();
    this.pending = { pt, existing: hit || null };
    this.input.value = hit ? hit.s : '';
    this.pop.querySelector('.del').hidden = !hit;          // only a fingering that is already there can be deleted
    this.pop.hidden = false;
    const w = this.pop.offsetWidth || 330, h = this.pop.offsetHeight || 44;
    const left = Math.min(Math.max(8, pt.clientX - w / 2), window.innerWidth - w - 8);
    const top = pt.clientY + h + 24 > window.innerHeight ? pt.clientY - h - 18 : pt.clientY + 18;
    this.pop.style.left = `${left}px`;
    this.pop.style.top = `${Math.max(8, top)}px`;
    this.input.focus();
    if (item) { const n = this.input.value.length; this.input.setSelectionRange(n, n); }      // (from the Edit button: the cursor at the end of the text, to add to it or backspace)
    else this.input.select();
    this._clearHint();                                     // draws the box where the number will go
  }

  _closePop() {
    this.pending = null;
    if (!this.pop.hidden) { this.pop.hidden = true; this.input.blur(); this._clearHint(); }
  }

  _commitPending() {
    const pd = this.pending;
    if (!pd || this.pop.hidden) { this._closePop(); return; }
    const s = this.input.value.replace(/[^0-9/\-]/g, '').slice(0, 8);
    const A = this.anns, op = this._opNew();
    if (pd.existing) { A.items = A.items.filter(i => i !== pd.existing); op.del.push(pd.existing); }
    if (s) {
      const it = { id: uid(), t: 'fing', p: pd.pt.p, x: pd.existing ? pd.existing.x : pd.pt.x, y: pd.existing ? pd.existing.y : pd.pt.y, s,
        d: pd.existing ? pd.existing.d : dAt(this.layout, pd.pt.p, pd.pt.y) };
      const blk = this.v.geom.blocks.find(k => k === pd.pt.b) || this._blockFor(it);
      if (blk) this._place(it, blk);
      A.items.push(it); op.add.push(it);
      if (pd.existing && this.sel && this.sel.some(x => x.id === pd.existing.id)) this.sel = [it];      // an edited fingering stays selected
    }
    this._closePop();
    A.commit(op);
    this._refresh();
    this.v.paint();
  }

  // ----- comment -----
  _openCmt(pt, item) {
    this._closePop();
    const hit = item || null;
    this.cpending = { pt, existing: hit };
    this.cinput.value = hit ? hit.s : '';
    this.cpop.querySelector('.del').hidden = !hit;          // only a comment that is already there can be deleted
    this.cpop.hidden = false;
    const w = this.cpop.offsetWidth || 330, h = this.cpop.offsetHeight || 44;
    const left = Math.min(Math.max(8, pt.clientX - w / 2), window.innerWidth - w - 8);
    const top = pt.clientY + h + 24 > window.innerHeight ? pt.clientY - h - 18 : pt.clientY + 18;
    this.cpop.style.left = `${left}px`;
    this.cpop.style.top = `${Math.max(8, top)}px`;
    this.cinput.focus();                                   // (opens the system keyboard on a touch screen)
    if (hit) { const n = this.cinput.value.length; this.cinput.setSelectionRange(n, n); } else this.cinput.select();
    this._clearHint();                                     // draws the preview where the comment will go
  }

  _closeCmt() {
    this.cpending = null;
    if (!this.cpop.hidden) { this.cpop.hidden = true; this.cinput.blur(); this._clearHint(); }
  }

  _commitCmt() {
    const pd = this.cpending;
    if (!pd || this.cpop.hidden) { this._closeCmt(); return; }
    const s = this.cinput.value.replace(/\s+/g, ' ').trim().slice(0, CMT_MAX);
    const A = this.anns, op = this._opNew();
    if (pd.existing && s === pd.existing.s) { this._closeCmt(); return; }       // (unchanged)
    if (pd.existing) { A.items = A.items.filter(i => i !== pd.existing); op.del.push(pd.existing); }
    if (s) {
      const it = { id: uid(), t: 'cmt', p: pd.pt.p, x: pd.existing ? pd.existing.x : pd.pt.x, y: pd.existing ? pd.existing.y : pd.pt.y, s,
        d: pd.existing ? pd.existing.d : dAt(this.layout, pd.pt.p, pd.pt.y) };
      const blk = this.v.geom.blocks.find(k => k === pd.pt.b) || this._blockFor(it);
      if (blk) this._place(it, blk);
      A.items.push(it); op.add.push(it);
      if (pd.existing && this.sel && this.sel.some(x => x.id === pd.existing.id)) this.sel = [it];      // an edited comment stays selected
    }
    this._closeCmt();
    A.commit(op);
    this._refresh();
    this.v.paint();
  }

  // ----- hints (cursor previews) -----
  _sizeHint() {
    const r = this.layer.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
    this.hint.width = Math.round(r.width * dpr); this.hint.height = Math.round(r.height * dpr);
  }
  _clearHint() {
    this._hintPos = null;
    const c = this.hint.getContext('2d');
    c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, this.hint.width, this.hint.height);
    if (this.on && this.tool === 'move' && this.anns && this.v.geom) this._drawMove(c);
    this._drawMarquee(c);
    this._drawEraseRect(c);
    if (this.cpending && !this.cpop.hidden && this.v.geom && this.v.view) {          // the comment, as typed, shown on the music where it will go (centred on the spot)
      const lr = this.layer.getBoundingClientRect(), vr = this.v.view.getBoundingClientRect(), pt = this.cpending.pt, ex = this.cpending.existing;
      const dpr = window.devicePixelRatio || 1, cs = this.v.scale, d = ex ? ex.d : dAt(this.layout, pt.p, pt.y);
      const X = vr.left - lr.left + pt.cx, Y = vr.top - lr.top + pt.cy, txt = this.cinput.value, bx = cmtBox({ x: 0, y: 0, s: txt, d });
      c.setTransform(dpr, 0, 0, dpr, 0, 0);
      const w = (bx.x1 - bx.x0) * cs, h = (bx.y1 - bx.y0) * cs;
      c.fillStyle = 'rgba(154,52,18,.10)'; c.fillRect(X - w / 2, Y - h / 2, w, h);
      c.lineWidth = 1.5; c.strokeStyle = 'rgba(154,52,18,.9)'; c.strokeRect(X - w / 2, Y - h / 2, w, h);
      if (txt) { c.font = cmtFont(CMT_SIZE * d * cs); c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillStyle = 'rgba(154,52,18,.75)'; c.fillText(txt, X, Y); }
    }
    if (this.pending && !this.pop.hidden && this.v.geom && this.v.view) {          // the fingering box stays where it was clicked while the number is chosen
      const lr = this.layer.getBoundingClientRect(), vr = this.v.view.getBoundingClientRect(), pt = this.pending.pt;
      c.setTransform(window.devicePixelRatio || 1, 0, 0, window.devicePixelRatio || 1, 0, 0);
      this._drawFingBox(c, pt, vr.left - lr.left + pt.cx, vr.top - lr.top + pt.cy);
    }
  }
  _drawFingBox(c, pt, X, Y) {                              // a box the size of one fingering character, centred on X, Y
    const cs = this.v.scale, d = dAt(this.layout, pt.p, pt.y), bx = fingBox({ x: 0, y: 0, s: '1', d });
    const w = (bx.x1 - bx.x0) * cs, h = (bx.y1 - bx.y0) * cs;
    c.fillStyle = 'rgba(29,78,216,.10)'; c.fillRect(X - w / 2, Y - h / 2, w, h);
    c.lineWidth = 1.5; c.strokeStyle = 'rgba(29,78,216,.9)'; c.strokeRect(X - w / 2, Y - h / 2, w, h);
  }
  overlay() {                                            // called after every repaint
    const hp = this._hintPos;
    this._clearHint();
    if (hp && this.on && this.tool === 'erase' && !this.pending) this._drawEraseBox(this.hint.getContext('2d'), hp.X, hp.Y, hp.half);   // (the eraser square stays while the music repaints under it)
  }
  _drawEraseBox(c, X, Y, half) {
    const dpr = window.devicePixelRatio || 1;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.lineWidth = 1.5; c.strokeStyle = 'rgba(220,40,40,.9)'; c.fillStyle = 'rgba(220,40,40,.08)';
    c.beginPath(); c.arc(X, Y, half, 0, 7); c.fill(); c.stroke();
    this._hintPos = { X, Y, half };
  }

  // ----- keeping annotations on the music -----
  // Blank space between systems is dropped from the screen, so a spot there would be invisible. Notes and fingerings
  // are therefore kept fully inside a block (and inside the music's width); a note keeps snapping to the staff grid.
  _half(it) {
    if (isText(it)) { const b = textBox(it); return { w: (b.x1 - b.x0) / 2, h: (b.y1 - b.y0) / 2 }; }
    return { w: 0.7 * it.d, h: 0.55 * it.d };
  }

  _place(it, blk) {
    const L = this.layout, hs = this._half(it);
    const xlo = L.x0 + hs.w, xhi = L.x1 - hs.w;
    it.x = xhi >= xlo ? Math.min(Math.max(it.x, xlo), xhi) : (L.x0 + L.x1) / 2;
    const lo = blk.y0, hi = blk.y1;                          // only the centre must be inside the block, so an item can sit on the boundary
    const s = it.t === 'note' ? staffAt(L, it.p, it.y) : null;
    if (s) {
      const half = s.d / 2;
      const kmin = Math.ceil((lo - s.top) / half), kmax = Math.floor((hi - s.top) / half);
      const k = Math.round((it.y - s.top) / half);
      it.y = kmin <= kmax ? s.top + Math.min(Math.max(k, kmin), kmax) * half : (lo + hi) / 2;
      it.d = s.d;
    } else it.y = Math.min(Math.max(it.y, lo), hi);
  }

  // The block of the current screen that an item belongs to (the one holding it, else the nearest on its page).
  _blockFor(it) {
    const bl = (this.v.geom?.blocks || []).filter(k => k.p === it.p);
    return bl.find(k => it.y >= k.y0 && it.y <= k.y1) || bl.reduce((m, k) => {
      const d = Math.min(Math.abs(it.y - k.y0), Math.abs(it.y - k.y1));
      return !m || d < m.d ? { ...k, d } : m;
    }, null);
  }

  // Pull anything that ended up in a dropped gap (or crossing a block edge) back onto the music. Runs when a file opens.
  rescue() {
    const L = this.layout;
    let changed = false;
    for (const it of this.anns.items) {
      if (!isText(it) && it.t !== 'note' && it.t !== 'hl') continue;
      const bl = L.blocks.filter(k => k.p === it.p);
      if (!bl.length) continue;
      if (it.t === 'hl') {
        const cy = (it.y0 + it.y1) / 2;
        if (bl.some(k => cy >= k.y0 && cy <= k.y1)) continue;
        const k = bl.reduce((m, q) => Math.min(Math.abs(cy - q.y0), Math.abs(cy - q.y1)) < Math.min(Math.abs(cy - m.y0), Math.abs(cy - m.y1)) ? q : m);
        const to = Math.min(Math.max(cy, k.y0), k.y1), dy = to - cy;
        it.y0 += dy; it.y1 += dy; changed = true;
        continue;
      }
      const hs = this._half(it);
      const inBlk = bl.find(k => it.y >= k.y0 - 1e-6 && it.y <= k.y1 + 1e-6);
      if (inBlk && it.x - hs.w >= L.x0 - 1e-6 && it.x + hs.w <= L.x1 + 1e-6) continue;
      const k = bl.find(q => it.y >= q.y0 && it.y <= q.y1) || bl.reduce((m, q) => Math.min(Math.abs(it.y - q.y0), Math.abs(it.y - q.y1)) < Math.min(Math.abs(it.y - m.y0), Math.abs(it.y - m.y1)) ? q : m);
      const before = [it.x, it.y];
      this._place(it, k);
      if (before[0] !== it.x || before[1] !== it.y) changed = true;
    }
    if (changed) this.anns._schedule();
  }

  // ----- Move tool -----
  _stopHold() { if (this.hold) { clearTimeout(this.hold.t); clearInterval(this.hold.i); this.hold = null; this._placeNudgers(); } }

  // Bounding box of an item in page units.
  _boxOf(it) {
    if (isText(it)) return textBox(it);
    if (it.t === 'note') { const r = 0.95 * it.d; return { x0: it.x - r, x1: it.x + r, y0: it.y - r, y1: it.y + r }; }
    if (it.t === 'erase' && it.rows) {
      let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
      for (const [ry, xa, xb] of it.rows) { if (xa < x0) x0 = xa; if (xb > x1) x1 = xb; if (ry < y0) y0 = ry; if (ry + it.rh > y1) y1 = ry + it.rh; }
      return { x0, x1, y0, y1 };
    }
    if (it.t === 'erase') {
      let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
      for (const q of it.sw ? it.pts : it.rect || it.rects ? [] : it.pts) { if (!q) continue; x0 = Math.min(x0, q[0] - it.r); x1 = Math.max(x1, q[0] + it.r); y0 = Math.min(y0, q[1] - it.r); y1 = Math.max(y1, q[1] + it.r); }
      for (const [cx, cy, hw, hh] of eraseRects(it)) { x0 = Math.min(x0, cx - hw); x1 = Math.max(x1, cx + hw); y0 = Math.min(y0, cy - hh); y1 = Math.max(y1, cy + hh); }
      return { x0, x1, y0, y1 };
    }
    return { x0: it.x0, x1: it.x1, y0: it.y0, y1: it.y1 };
  }

  // Page point -> CSS point inside the annotation layer (null if that part of the page is not on screen).
  _toLayer(p, x, y) {
    const g = this.v.geom, vr = this.v.view.getBoundingClientRect(), lr = this.layer.getBoundingClientRect(), cs = g.S / g.dpr;
    const b = g.blocks.find(k => k.p === p && y >= k.y0 - 1e-6 && y <= k.y1 + 1e-6);
    if (!b) return null;
    return [vr.left - lr.left + (x - g.x0) * cs, vr.top - lr.top + b.top / g.dpr + (y - b.y0) * cs];
  }

  _movable() { return this.anns.items; }                                     // (everything can be selected so it can be removed)
  _fixed(it) { return it.t === 'erase' && !!it.rows; }                         // a tapped-out note or accidental: selectable, deletable, but it stays where it was (by design)

  // An erase stroke has no single position: use the centre of its box. Moves replace `pts` (never edit it in place) so undo snapshots stay valid.
  _ctr(it) {
    if (it.t !== 'erase') return it;
    const b = this._boxOf(it);
    return { p: it.p, x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 };
  }
  _strokeTo(it, from, p, x, y) {                            // from = the stroke (or a snapshot) to translate so its centre lands on (x, y)
    const c = this._ctr(from), L = this.layout;
    const nx = Math.min(Math.max(x, L.x0), L.x1), dx = nx - c.x, dy = y - c.y;
    it.p = p;
    it.pts = from.pts.map(q => q && [q[0] + dx, q[1] + dy]);
    if (from.rects) it.rects = from.rects.map(([cx, cy, hw, hh]) => [cx + dx, cy + dy, hw, hh]);
  }

  // The frame drawn around a movable item, in layer CSS px (null if it is not on this screen).
  _frameOf(it) {
    const cs = this.v.scale, b = this._boxOf(it);
    const mid = this._toLayer(it.p, (b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2);     // place from the centre, which is always on screen
    if (!mid) return null;
    const hw = (b.x1 - b.x0) / 2 * cs, hh = (b.y1 - b.y0) / 2 * cs, pad = 3;
    let x0 = mid[0] - hw - pad, y0 = mid[1] - hh - pad, x1 = mid[0] + hw + pad, y1 = mid[1] + hh + pad;
    if (it.t === 'note') {                                 // keep tiny notes easy to see and to grab
      const mx = (x0 + x1) / 2, my = (y0 + y1) / 2, r = Math.max((x1 - x0) / 2, 11);
      x0 = mx - r; x1 = mx + r; y0 = my - r; y1 = my + r;
    }
    return { x0, y0, x1, y1 };
  }

  // The four nudge arrows sit around the four sides of the selected annotation.
  _placeNudgers() {
    const n = this.nudgers;
    const show = this.on && this.tool === 'move' && this.sel && !this.sel.every(i => this._fixed(i)) && !(this.st && this.st.drag && this.st.drag.moved) && !(this.st && this.st.marquee && this.st.marquee.on);
    if (!show) { n.hidden = true; return; }
    if (this.hold && !n.hidden) return;                    // hold-to-repeat: keep the arrows still under the finger
    let u = null;
    for (const it of this.sel) { const f = this._frameOf(it); if (f) u = u ? { x0: Math.min(u.x0, f.x0), y0: Math.min(u.y0, f.y0), x1: Math.max(u.x1, f.x1), y1: Math.max(u.y1, f.y1) } : f; }
    if (!u) { n.hidden = true; return; }
    const lr = this.layer.getBoundingClientRect(), rr = this.v.root.getBoundingClientRect();
    const S = 34, gap = 7, W = rr.width, H = rr.height, ox = lr.left - rr.left, oy = lr.top - rr.top;
    const cx = ox + (u.x0 + u.x1) / 2, cy = oy + (u.y0 + u.y1) / 2;
    const pos = { '0,-1': [cx - S / 2, oy + u.y0 - gap - S], '0,1': [cx - S / 2, oy + u.y1 + gap],
      '-1,0': [ox + u.x0 - gap - S, cy - S / 2], '1,0': [ox + u.x1 + gap, cy - S / 2] };
    n.hidden = false;
    for (const b of n.children) {
      const [x, y] = pos[b.dataset.nudge];
      b.style.left = Math.max(4, Math.min(x, W - S - 4)) + 'px';
      b.style.top = Math.max(4, Math.min(y, H - S - 4)) + 'px';
    }
  }

  _drawMove(c) {
    const dpr = window.devicePixelRatio || 1, cs = this.v.scale;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (this.sel) {     // keep the selection pointing at live items (undo replaces objects)
      const live = this.sel.map(s => this.anns.items.find(i => i.id === s.id)).filter(Boolean);
      this.sel = live.length ? live : null;
    }
    this._placeNudgers();
    const selIds = new Set((this.sel || []).map(i => i.id));
    for (const sel of [false, true]) for (const it of this._movable()) {
      if (selIds.has(it.id) !== sel) continue;
      const fr = this._frameOf(it);
      if (!fr) continue;
      const { x0, y0, x1, y1 } = fr;
      c.lineWidth = sel ? 2.5 : 1.5;
      c.strokeStyle = sel ? '#00b7ff' : '#ff9f1a';
      c.setLineDash(sel ? [] : [5, 4]);
      c.beginPath();
      if (it.t === 'note') c.ellipse((x0 + x1) / 2, (y0 + y1) / 2, (x1 - x0) / 2, (y1 - y0) / 2, 0, 0, Math.PI * 2);
      else c.rect(x0, y0, x1 - x0, y1 - y0);
      c.stroke();
      c.setLineDash([]);
      if (this._fixed(it)) continue;                         // (no move badge on something that can't be moved)
      if (sel && it.t === 'hl') continue;                    // (a selected highlight gets resize handles on its whole box, below)
      // badge: a small "move" cross on the top-right corner
      const bx = x1, by = y0, br = 8;
      c.fillStyle = sel ? '#00b7ff' : '#ff9f1a';
      c.beginPath(); c.arc(bx, by, br, 0, Math.PI * 2); c.fill();
      c.strokeStyle = '#111'; c.lineWidth = 1.6; c.beginPath();
      c.moveTo(bx - 4.5, by); c.lineTo(bx + 4.5, by); c.moveTo(bx, by - 4.5); c.lineTo(bx, by + 4.5); c.stroke();
      if (sel) {
        c.fillStyle = '#00b7ff';
        for (const [hx, hy] of [[x0, y0], [x1, y1], [x0, y1]]) c.fillRect(hx - 3, hy - 3, 6, 6);
      }
    }
    if (this.sel && this.sel[0].t === 'hl') {                // resize handles: corners and edge midpoints of the whole box
      let u = null;
      for (const it of this.sel) { const f = this._frameOf(it); if (f) u = u ? { x0: Math.min(u.x0, f.x0), y0: Math.min(u.y0, f.y0), x1: Math.max(u.x1, f.x1), y1: Math.max(u.y1, f.y1) } : f; }
      if (u) {
        c.fillStyle = '#fff'; c.strokeStyle = '#00b7ff'; c.lineWidth = 2;
        for (const [, hx, hy] of this._hlHandles(u)) { c.beginPath(); c.rect(hx - 5, hy - 5, 10, 10); c.fill(); c.stroke(); }
      }
    }
  }

  // Resize handles of a selected highlight: the four corners and four edge midpoints of its (whole) box, in view pixels.
  _hlHandles(r) {
    const mx = (r.x0 + r.x1) / 2, my = (r.y0 + r.y1) / 2;
    return [['nw', r.x0, r.y0], ['n', mx, r.y0], ['ne', r.x1, r.y0], ['e', r.x1, my], ['se', r.x1, r.y1], ['s', mx, r.y1], ['sw', r.x0, r.y1], ['w', r.x0, my]];
  }
  // The handle (if any) of the selected highlight under view point (px, py); the grab area shrinks on a very small box so its middle stays grabbable.
  _handleAt(px, py) {
    if (!this.sel || this.sel[0].t !== 'hl') return null;
    const r = this._hlScreenRect(this.sel);
    if (!r) return null;
    let best = null, bd = Math.max(7, Math.min(16, Math.min(r.x1 - r.x0, r.y1 - r.y0) / 3));
    for (const [k, x, y] of this._hlHandles(r)) { const d = Math.hypot(px - x, py - y); if (d <= bd) { bd = d; best = k; } }
    return best ? { k: best, r } : null;
  }

  // The topmost movable item at a point. Fingerings and notes win over highlights underneath. A highlight that
  // was dragged across two pages is stored as two pieces and moves as one.
  // The marquee: everything it touches is selected together (a highlight that spans systems comes along whole).
  _marqueeTo(e) {
    const m = this.st.marquee, lr = this.layer.getBoundingClientRect();
    m.x1 = e.clientX - lr.left; m.y1 = e.clientY - lr.top;
    if (!m.on && Math.hypot(m.x1 - m.x0, m.y1 - m.y0) > 5) m.on = true;
    if (!m.on) return;
    const x0 = Math.min(m.x0, m.x1), x1 = Math.max(m.x0, m.x1), y0 = Math.min(m.y0, m.y1), y1 = Math.max(m.y0, m.y1);
    const got = this.anns.items.filter(it => { const f = this._frameOf(it); return f && f.x0 <= x1 && f.x1 >= x0 && f.y0 <= y1 && f.y1 >= y0 && this._marksTouch(it, x0, y0, x1, y1); });
    const gids = new Set(got.filter(i => i.t === 'hl').map(i => i.gid));
    const all = gids.size ? this.anns.items.filter(i => got.includes(i) || (i.t === 'hl' && gids.has(i.gid))) : got;
    this.sel = all.length ? all : null;
    this._refresh(); this._clearHint();
  }
  // Does the marquee (layer pixels) touch the item's actual marks? Only erasures need a closer look than their bounding box:
  // a drag-erase is a trail of round dabs, a tapped-out note is a set of little rows.
  _marksTouch(it, x0, y0, x1, y1) {
    if (it.t !== 'erase') return true;
    const cs = this.v.scale;
    if (it.rows) {
      for (const [ry, xa, xb] of it.rows) {
        const a = this._toLayer(it.p, xa, ry), c = this._toLayer(it.p, xb, ry + it.rh);
        if (a && c && a[0] <= x1 && c[0] >= x0 && a[1] <= y1 && c[1] >= y0) return true;
      }
      return false;
    }
    for (const [cx, cy, hw, hh] of eraseRects(it)) {
      const a = this._toLayer(it.p, cx - hw, cy - hh), c = this._toLayer(it.p, cx + hw, cy + hh);
      if (a && c && a[0] <= x1 && c[0] >= x0 && a[1] <= y1 && c[1] >= y0) return true;
    }
    const r = (it.sw || it.r || 0) * cs;
    for (const q of eraseDabs(it)) {
      if (!q) continue;
      const m = this._toLayer(it.p, q[0], q[1]);
      if (!m) continue;
      const dx = Math.max(x0 - m[0], 0, m[0] - x1), dy = Math.max(y0 - m[1], 0, m[1] - y1);
      if (dx * dx + dy * dy <= r * r) return true;
    }
    return false;
  }
  _drawMarquee(c) {
    const m = this.st && this.st.marquee;
    if (!m || !m.on) return;
    const dpr = window.devicePixelRatio || 1;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    const x = Math.min(m.x0, m.x1), y = Math.min(m.y0, m.y1), w = Math.abs(m.x1 - m.x0), h = Math.abs(m.y1 - m.y0);
    c.fillStyle = 'rgba(29,78,216,.10)'; c.fillRect(x, y, w, h);
    c.lineWidth = 1; c.setLineDash([5, 3]); c.strokeStyle = 'rgba(29,78,216,.9)'; c.strokeRect(x + .5, y + .5, w, h); c.setLineDash([]);
  }

  _hit(pt) {
    const cs = this.v.scale, tol = 16 / cs;
    const on = this.anns.items.filter(i => i.p === pt.p);
    const last = f => { for (let k = on.length - 1; k >= 0; k--) if (f(on[k])) return on[k]; return null; };
    const it = last(i => isText(i) && circleHitsBox(pt.x, pt.y, tol * 0.6, textBox(i)))
      || last(i => i.t === 'note' && Math.hypot(i.x - pt.x, i.y - pt.y) <= Math.max(0.95 * i.d, tol))
      || last(i => i.t === 'hl' && pt.x >= i.x0 && pt.x <= i.x1 && pt.y >= i.y0 && pt.y <= i.y1)
      || last(i => i.t === 'erase' && i.rows && (b => pt.x >= b.x0 - tol * 0.3 && pt.x <= b.x1 + tol * 0.3 && pt.y >= b.y0 - tol * 0.3 && pt.y <= b.y1 + tol * 0.3)(this._boxOf(i)))
      || last(i => i.t === 'erase' && eraseRects(i).some(([cx, cy, hw, hh]) => Math.abs(pt.x - cx) <= hw && Math.abs(pt.y - cy) <= hh))
      || last(i => i.t === 'erase' && !i.rows && !i.rect && !i.rects && i.pts.some(q => q && Math.hypot(q[0] - pt.x, q[1] - pt.y) <= Math.max(i.r, tol * 0.6)))
      || last(i => i.t === 'erase' && i.rects && i.sw && i.pts.some(q => q && Math.hypot(q[0] - pt.x, q[1] - pt.y) <= Math.max(i.r, tol * 0.6)));
    if (!it) return null;
    return it.t === 'hl' ? this.anns.items.filter(i => i.t === 'hl' && i.gid === it.gid) : [it];
  }

  _grab(e, pt) {
    const st = this.st;
    const vr = this.v.view.getBoundingClientRect();
    const sx = e.clientX - vr.left, sy = e.clientY - vr.top;
    const hd = this._handleAt(sx, sy);                       // a handle of the selected highlight: resize it
    if (hd) {
      st.drag = { items: this.sel, snaps: this.sel.map(i => ({ ...i })), sx, sy, rect0: hd.r, handle: hd.k, moved: false };
      this._clearHint();
      return;
    }
    const hit = pt ? this._hit(pt) : null;
    let onSel = !!hit && !!this.sel && hit.some(h => this.sel.some(s => s.id === h.id));
    const lr = this.layer.getBoundingClientRect(), lx = e.clientX - lr.left, ly = e.clientY - lr.top;
    const inFrame = s => { const f = this._frameOf(s); return f && lx >= f.x0 && lx <= f.x1 && ly >= f.y0 && ly <= f.y1; };
    if (!onSel && this.sel && this.sel.some(inFrame)) onSel = true;       // anywhere inside the selection's box counts as pressing it
    if (e.shiftKey && onSel) {                               // shift-click on something selected: take it out of the selection (however it got selected)
      st.deselect = hit && hit.some(h => this.sel.some(s => s.id === h.id)) ? hit : this.sel.filter(inFrame);
      return;
    }
    let grab;
    if (e.shiftKey && hit) {                                 // shift-press on something else: it joins the selection at once, and a drag takes the whole selection along
      const have = new Set((this.sel || []).map(i => i.id));
      grab = (this.sel || []).concat(hit.filter(h => !have.has(h.id)));
    } else if (onSel) grab = this.sel;                       // pressing the selection drags all of it
    else if (hit) grab = hit;                                // pressing an annotation selects it, and a drag moves it (a drag never starts a marquee on an annotation)
    else if (e.pointerType === 'mouse') {                    // a mouse drag that starts on empty music draws a selection marquee; a plain click there deselects (with shift, the selection stays)
      st.marquee = { x0: lx, y0: ly, x1: lx, y1: ly, hit: null, on: false, add: e.shiftKey && this.sel ? this.sel.slice() : null };
      return;
    } else { this.sel = null; this._refresh(); return; }
    this.sel = grab;
    const hls = new Map();                                   // highlights move by their screen rectangle (a box that spans systems is several pieces with one gid)
    for (const i of grab) if (i.t === 'hl') (hls.get(i.gid) || hls.set(i.gid, []).get(i.gid)).push(i);
    const st0 = new Map();                                   // where each of the others is on screen now
    for (const i of grab) if (i.t !== 'hl') { const p0 = this._screenOf(i); if (p0) st0.set(i.id, p0); }
    st.drag = { items: grab, snaps: grab.map(i => ({ ...i, pts: i.pts ? i.pts.map(q => q && q.slice()) : undefined })), sx, sy, st0,
      hls: [...hls.values()].map(g => ({ cur: g, r0: this._hlScreenRect(g) })), moved: false, fixed: grab.every(i => this._fixed(i)) };
    this._refresh();
    this._clearHint();
  }

  // Dragging works in screen space (where the systems are stacked with no gaps), so an item slides smoothly from one
  // system to the next instead of hanging at the boundary.
  _dragTo(e) {
    const d = this.st.drag, vr = this.v.view.getBoundingClientRect();
    if (d.fixed) return;
    const px = e.clientX - vr.left, py = e.clientY - vr.top;
    if (d.handle) {                                          // resizing a highlight: the grabbed side(s) follow the pointer
      const r = d.rect0, k = d.handle, dx = px - d.sx, dy = py - d.sy, MIN = 8;
      let { x0, x1, y0, y1 } = r;
      if (k.includes('w')) x0 = Math.min(r.x0 + dx, x1 - MIN);
      if (k.includes('e')) x1 = Math.max(r.x1 + dx, x0 + MIN);
      if (k.includes('n')) y0 = Math.min(r.y0 + dy, y1 - MIN);
      if (k.includes('s')) y1 = Math.max(r.y1 + dy, y0 + MIN);
      d.items = this._hlMoveTo(d.items, { x0: Math.max(0, x0), x1: Math.min(vr.width, x1), y0: Math.max(0, y0), y1: Math.min(vr.height, y1) });
      this.sel = d.items;
    } else {                                                 // the whole selection moves by the pointer's travel (highlights keep their size)
      const dx = px - d.sx, dy = py - d.sy, snap = new Map(d.snaps.map(i => [i.id, i])), out = [];
      for (const it of d.items) {
        if (it.t === 'hl') continue;
        out.push(it);
        const p0 = d.st0.get(it.id);
        if (!p0 || this._fixed(it)) continue;
        const at = this._atCss(p0.cx + dx, p0.cy + dy);
        if (it.t === 'erase') { this._strokeTo(it, snap.get(it.id), at.p, at.x, Math.min(Math.max(at.y, at.b.y0), at.b.y1)); continue; }
        it.p = at.p; it.x = at.x; it.y = at.y;
        if (it.t === 'note') { const sn = snapNote(this.layout, it.p, it.y); it.y = sn.y; it.d = sn.d; }   // stay on a line or space
        this._place(it, at.b);
      }
      for (const g of d.hls) {
        if (g.r0) g.cur = this._hlMoveTo(g.cur, { x0: g.r0.x0 + dx, x1: g.r0.x1 + dx, y0: g.r0.y0 + dy, y1: g.r0.y1 + dy });
        out.push(...g.cur);
      }
      d.items = out;
      this.sel = out;
    }
    this._paintSoon();
  }

  // dir = "dx,dy" in steps. One step = 1 screen pixel at this zoom (Shift: 5); a note's vertical step is half a staff space
  // so it stays on a line or space (Shift: a whole space).
  _nudgeBy(dir, big) {
    if (!this.sel || !this.anns || this.sel.every(i => this._fixed(i))) return;
    const [sx, sy] = dir.split(',').map(Number);
    const A = this.anns, cs = this.v.scale, px = big ? 5 : 1;               // px = screen pixels per step
    const key = this.sel[0].gid || this.sel[0].id;
    if (!this.nudgeOp || this.nudgeOp.key !== key) {                         // consecutive nudges = one undo step
      const op = { add: this.sel.slice(), del: this.sel.map(i => ({ ...i })) };
      A.undoStack.push(op); A.redoStack.length = 0;
      this.nudgeOp = { key, op };
    }
    {
      const groups = new Map();                                             // highlights nudge by their rectangle, a group (one gid) at a time
      for (const i of this.sel) if (i.t === 'hl') (groups.get(i.gid) || groups.set(i.gid, []).get(i.gid)).push(i);
      const hlOut = [];
      for (const g of groups.values()) {
        const r = this._hlScreenRect(g);
        hlOut.push(...(r ? this._hlMoveTo(g, { x0: r.x0 + sx * px, x1: r.x1 + sx * px, y0: r.y0 + sy * px, y1: r.y1 + sy * px }) : g));
      }
      for (const it of this.sel.filter(i => i.t !== 'hl')) {                // move in screen space so it can cross into the next system
        const s = this._screenOf(it);
        if (!s) continue;
        if (it.t === 'erase') {
          const at = this._atCss(s.cx + sx * px, s.cy + sy * px);
          this._strokeTo(it, it, at.p, at.x, Math.min(Math.max(at.y, at.b.y0), at.b.y1));
          continue;
        }
        const stepY = it.t === 'note' ? (big ? 1 : 0.5) * it.d * cs : px;   // a note steps by half a staff space (a whole one with Shift)
        // A note snaps to its grid, so one step can land back where it started (at the end of a block's grid, before the
        // next system). Keep widening the step until the item really moves in the asked direction.
        let at = null, next = null;
        for (let k = 1; k <= 40; k++) {
          at = this._atCss(s.cx + sx * px, s.cy + sy * stepY * k);
          next = { ...it, p: at.p, x: at.x, y: at.y };
          if (it.t === 'note' && sy) { const sn = snapNote(this.layout, next.p, next.y); next.y = sn.y; next.d = sn.d; }
          this._place(next, at.b);
          const ns = this._screenOf(next);
          if (!sy || (ns && (ns.cy - s.cy) * sy > 0.01) || at.cy <= 0 || at.cy >= this.v.view.getBoundingClientRect().height - 1) break;
        }
        it.p = next.p; it.x = next.x; it.y = next.y; it.d = next.d;
      }
      if (groups.size) { this.sel = this.sel.filter(i => i.t !== 'hl').concat(hlOut); this.nudgeOp.op.add = this.sel.slice(); }
    }
    A._schedule();
    this._refresh();
    this.v.paint();
  }

  _deleteSel() {
    if (!this.sel || !this.anns) return;
    const A = this.anns, gone = new Set(this.sel.map(i => i.id));
    const op = { add: [], del: A.items.filter(i => gone.has(i.id)) };
    A.items = A.items.filter(i => !gone.has(i.id));
    this.sel = null; this.nudgeOp = null;
    A.commit(op);
    this._refresh();
    this.v.paint();
  }

  // Tab walks the annotations on the screen in reading order: measure by measure along a system (left to right, then on to the next system
  // down the page); within a measure, stave by stave from the top; within a stave, beat by beat (annotations lined up one above another
  // are one beat, taken top to bottom). Shift-Tab goes the other way. At either end it just says "no more".
  _readingOrder() {
    const g = this.v.geom, L = this.layout; if (!g || !L) return [];
    const units = new Map();
    for (const it of this.anns.items) {
      const k = it.t === 'hl' && it.gid ? 'g' + it.gid : it.id;
      if (!units.has(k)) units.set(k, []);
      units.get(k).push(it);
    }
    const rows = [], sysInfo = new Map();
    const info = bi => {                                                    // a system: its staves (top to bottom) and where its measures break
      if (sysInfo.has(bi)) return sysInfo.get(bi);
      const b = g.blocks[bi];
      const sv = stavesOn(L, b.p).filter(s => s.top + (s.n - 1) * s.d / 2 >= b.y0 && s.top + (s.n - 1) * s.d / 2 <= b.y1).sort((a, c) => a.top - c.top);
      const d = sv.length ? sv[0].d : typicalD(L, b.p), cut = [];
      for (const s of sv) for (const [x0, x1] of s.bars || []) cut.push((x0 + x1) / 2);
      cut.sort((a, c) => a - c);
      const bars = [];
      for (const x of cut) if (!bars.length || x - bars[bars.length - 1] > 1.5 * d) bars.push(x);
      const r = { sv, d, bars };
      sysInfo.set(bi, r); return r;
    };
    for (const its of units.values()) {
      let at = null;                                                        // the piece of it that is on this screen
      for (const it of its) {
        const bx = this._boxOf(it), x = (bx.x0 + bx.x1) / 2, y = (bx.y0 + bx.y1) / 2;
        let bi = -1;                                                        // the cut line between two blocks is where one system ends and the next begins
        g.blocks.forEach((k, j) => {
          if (k.p !== it.p || bi >= 0) return;
          const nx = g.blocks[j + 1], cut = nx && nx.p === k.p ? (k.y1 + nx.y0) / 2 : k.y1 + 1;
          const pv = g.blocks[j - 1], from = pv && pv.p === k.p ? (pv.y1 + k.y0) / 2 : k.y0 - 1;
          if (y >= from && y < cut) bi = j;
        });
        if (bi >= 0) { at = { it, x, y, bi }; break; }
      }
      if (!at) continue;
      const S = info(at.bi);
      let st = 0, best = Infinity;
      S.sv.forEach((s, k) => { const bot = s.top + (s.n - 1) * s.d, dist = at.y < s.top ? s.top - at.y : at.y > bot ? at.y - bot : 0; if (dist < best) { best = dist; st = k; } });
      const m = S.bars.filter(x => x < at.x - 0.5 * S.d).length;
      rows.push({ its, bi: at.bi, st, m, x: at.x, y: at.y, d: S.d });
    }
    rows.sort((a, c) => a.bi - c.bi || a.m - c.m || a.st - c.st || a.x - c.x || a.y - c.y);
    let beat = -1, last = null;                                             // beats: annotations lined up (within about a note's width) form one, anchored on its leftmost
    for (const r of rows) {
      if (!last || last.bi !== r.bi || last.m !== r.m || last.st !== r.st || r.x - last.ax > 0.9 * r.d) { beat++; r.ax = r.x; last = r; } else r.ax = last.ax;
      r.beat = beat;
    }
    rows.sort((a, c) => a.beat - c.beat || a.y - c.y);
    return rows;
  }

  _tabSel(back) {
    const order = this._readingOrder(), cur = new Set((this.sel || []).map(i => i.id));
    let at = -1;
    order.forEach((r, k) => { if (r.its.some(i => cur.has(i.id))) at = back ? (at < 0 ? k : Math.min(at, k)) : Math.max(at, k); });
    const nx = back ? at - 1 : at + 1;
    if (nx < 0 || nx >= order.length || (back && at < 0)) { this._noMore(); return; }
    this.sel = order[nx].its;
    this._refresh(); this.v.paint();
  }

  // A brief, faint "no more" over the selected annotation.
  _noMore() {
    const fr = (this.sel || []).map(i => this._frameOf(i)).filter(Boolean), n = this.nomore;
    if (!fr.length || !n) return;
    const x = (Math.min(...fr.map(f => f.x0)) + Math.max(...fr.map(f => f.x1))) / 2, y = (Math.min(...fr.map(f => f.y0)) + Math.max(...fr.map(f => f.y1))) / 2;
    n.style.left = x + 'px'; n.style.top = y + 'px';
    n.hidden = false; n.style.animation = 'none'; void n.offsetWidth; n.style.animation = '';
    clearTimeout(this._nmT); this._nmT = setTimeout(() => { n.hidden = true; }, 1000);
  }

  // Keys for a selected annotation (the global handler asks us first, so arrows nudge instead of turning pages).
  handleKey(e) {
    if (e.metaKey || e.ctrlKey || e.altKey) return false;
    const tool = TOOL_KEYS[e.key.toLowerCase()];            // F fingering, H highlight, N note, E erase, M move
    if (!this.on) {                                          // a tool key opens the toolbar straight onto that tool
      if (!tool || !this.anns || !this.v.geom || this.v.busy) return false;
      if (!e.repeat) { this.setOn(true); this._selectTool(tool); this._clearHint(); }
      return true;
    }
    if (!this.pop.hidden || !this.cpop.hidden) return false;
    if (tool && !e.repeat) { if (!this.menu.hidden) this._closeMenu(); this._selectTool(tool); this._clearHint(); return true; }
    if (tool) return true;
    if (this.tool !== 'move' || !this.sel) return false;
    if (e.key === 'Tab') { this._tabSel(e.shiftKey); return true; }
    const dirs = { ArrowLeft: '-1,0', ArrowRight: '1,0', ArrowUp: '0,-1', ArrowDown: '0,1' };
    if (dirs[e.key]) { this._nudgeBy(dirs[e.key], e.shiftKey); return true; }
    if (e.key === 'Delete' || e.key === 'Backspace') { this._deleteSel(); return true; }
    return false;
  }

  _showHint(e, pt) {
    this._clearHint();
    this.layer.classList.toggle('off', !pt);                // off the music (the grey around it) the pointer is the plain arrow
    // the fingering box replaces the mouse pointer, but only where a box is drawn: off the music (the grey around it) the pointer shows
    this.layer.classList.toggle('hint-on', (this.tool === 'fing' || this.tool === 'erase' || this.tool === 'note' || this.tool === 'cmt') && !!this.on && (!!pt || !!(this.pending && !this.pop.hidden) || !!(this.cpending && !this.cpop.hidden)));
    if (!this.on || !pt || (this.pending && !this.pop.hidden) || (this.cpending && !this.cpop.hidden)) return;       // (while a fingering is being typed, its box stays put)
    const lr = this.layer.getBoundingClientRect(), dpr = window.devicePixelRatio || 1, cs = this.v.scale;
    if (this.hint.width !== Math.round(lr.width * dpr) || this.hint.height !== Math.round(lr.height * dpr)) this._sizeHint();   // the screen changed size without a resize event (e.g. the iPad's toolbars): stretched previews would sit off the finger
    const c = this.hint.getContext('2d');
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    const X = e.clientX - lr.left, Y = e.clientY - lr.top;
    if (this.tool === 'fing') {                            // the pointer is a box the size of one fingering character
      this._drawFingBox(c, pt, X, Y);
    } else if (this.tool === 'cmt') {                      // the pointer is the reddish box the comment will be typed into
      const d = dAt(this.layout, pt.p, pt.y), bx = cmtBox({ x: 0, y: 0, s: '', d }), w = (bx.x1 - bx.x0) * cs, h = (bx.y1 - bx.y0) * cs;
      c.fillStyle = 'rgba(154,52,18,.10)'; c.fillRect(X - w / 2, Y - h / 2, w, h);
      c.lineWidth = 1.5; c.strokeStyle = 'rgba(154,52,18,.9)'; c.strokeRect(X - w / 2, Y - h / 2, w, h);
    } else if (this.tool === 'erase') {
      const half = ERASER_SIDE * dAt(this.layout, pt.p, pt.y) * cs / 2;      // the pointer is the square the eraser covers
      this._drawEraseBox(c, X, Y, half);
    } else if (this.tool === 'note') {
      const sn = snapNote(this.layout, pt.p, pt.y);
      const vr = this.v.view.getBoundingClientRect();
      const gy = vr.top + (pt.cy - 0) + (sn.y - pt.y) * cs - lr.top;
      if (this.acc !== 'o') {
        c.save(); c.fillStyle = 'rgba(0,0,0,.5)'; drawLel(c, this.acc, X, gy, sn.d * cs / 250); c.restore();
      } else {
        c.save(); c.translate(X, gy); c.fillStyle = c.strokeStyle = 'rgba(0,0,0,.5)';
        noteGlyph(c, this.dur, sn.d * cs); c.restore();
      }
    } else if (this.tool === 'hl' && this.st?.moved && this.st.start) {
      const vr = this.v.view.getBoundingClientRect();
      const x0 = vr.left - lr.left + Math.min(this.st.start.cx, pt.cx), x1 = vr.left - lr.left + Math.max(this.st.start.cx, pt.cx);
      const y0 = vr.top - lr.top + Math.min(this.st.start.cy, pt.cy), y1 = vr.top - lr.top + Math.max(this.st.start.cy, pt.cy);
      c.fillStyle = this.color; c.globalAlpha = 0.45; c.fillRect(x0, y0, x1 - x0, y1 - y0);
    }
  }
}

Object.assign(MB, { Annotator, drawAnnotations: draw });
})();
