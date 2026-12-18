(function () {
'use strict';
// Full-screen viewer. For formats the layout analyser understands (PDFs, images) the music is cut into
// blocks (systems) at blank rows, and each screen shows as many whole blocks as fit, so a staff is never
// cut off and page turns advance by screen. Anything else falls back to one fitted page per turn.
// `siblings` is the ordered list of pieces in the piece's folder, so you can jump piece to piece.
const { readerById, getFile, getLayout, putLayout, analyzeDocument, packScreens, updatePiece } = MB;

const PAD = 12;               // breathing room around the music, in CSS px
const MIN_ZOOM = 0.3;
const SLIDE_MS = 400;         // how long each staff takes to slide in (a plain linear slide; a page turn of n staves takes n times this); local.js can set MUSIC_BOOK_SLIDE_MS to slow it down for debugging
const MAX_QUEUE = 12;         // most one-staff scrolls waiting their turn (a held key repeats faster than the slides can play)
const CENTER_MIN = 128;        // touch: the middle square that does nothing is at least this many CSS px across (two finger-widths)
const ARM_WINDOW = 20000;                  // a second turn past the end of a piece counts if it comes within this long

class Viewer {
  constructor(root, { onClose, onOpen, onAnnotate, onPageChange, getOptions, onOptionChange } = {}) {
    this.root = root;
    this.stage = root.querySelector('.stage');
    this.indicator = root.querySelector('.page-indicator');
    this.titleEl = root.querySelector('.vm-title');
    this.prevBtn = root.querySelector('.piece-prev');
    this.nextBtn = root.querySelector('.piece-next');
    this.zoomBox = root.querySelector('.zoom');
    this.zoomLabel = root.querySelector('.zoom-label');
    this.extrasBox = root.querySelector('.extras-check');
    this.extrasRow = root.querySelector('.vm-extras');
    this.menu = root.querySelector('.viewer-menu');
    this.menuBtn = root.querySelector('.viewer-settings');
    this.downloadBtn = root.querySelector('.vm-download');
    try { if (localStorage.getItem('mb-hide-buttons') === '1') root.classList.add('no-buttons'); } catch {}
    this.busyEl = root.querySelector('.busy');
    this.piece = null;
    this.doc = null;
    this.layout = null;          // null = fallback mode (one page per screen)
    this.screens = [];           // arrays of block indices (fallback: [page-1])
    this.screen = 0;
    this.zoom = 1;               // relative to fit-width; 1 = widest possible
    this.maxZoom = 1;
    this.token = 0;
    this._q = []; this._pre = null; this._qRun = false;     // one-staff scrolls waiting their turn
    this.cache = new Map();
    this.cacheKey = '';
    this.siblings = [];
    this.index = 0;
    this.busy = false;
    this.onClose = onClose;
    this.onOpen = onOpen;            // a piece is now showing (also after switching pieces)
    this.onAnnotate = onAnnotate;    // annotating was turned on or off
    this.onPageChange = onPageChange;
    this.getOptions = getOptions;
    this.onOptionChange = onOptionChange;
    this.vis = [];                // indices of the blocks currently shown
    this.geom = null;             // where each block sits on the current screen's canvas (for annotations)
    this.base = null;             // the music alone (cached screen canvas)
    this.view = null;             // what is on screen: base + annotations
    this.ann = new MB.Annotator(this);

    root.querySelector('.close').addEventListener('click', e => { e.stopPropagation(); this.close(); });
    this.prevBtn.addEventListener('click', e => { e.stopPropagation(); this.prevPiece(); });
    this.nextBtn.addEventListener('click', e => { e.stopPropagation(); this.nextPiece(); });
    root.querySelector('.zoom-in').addEventListener('click', e => { e.stopPropagation(); this.zoomBy(1 / 1.15); });   // + = one more line of music (smaller)
    root.querySelector('.zoom-out').addEventListener('click', e => { e.stopPropagation(); this.zoomBy(1.15); });       // − = one line fewer (bigger)
    this.zoomLabel.addEventListener('click', e => { e.stopPropagation(); this.showOne(); });
    this.extrasBox.addEventListener('change', async () => { await this.toggleExtras(); this.updateZoomLabel(); this.extrasBox.blur(); });     // (takes effect at once; the menu stays open)
    this.menuBtn.addEventListener('click', e => { e.stopPropagation(); this.menu.hidden ? this.openMenu() : this.closeMenu(); });
    this.downloadBtn.addEventListener('click', e => { e.stopPropagation(); this.download(); });
    // a press anywhere else closes the menu, and is not also a page turn
    document.addEventListener('pointerdown', e => {
      if (this.menu.hidden || this.menu.contains(e.target) || this.menuBtn.contains(e.target)) return;
      this.closeMenu();
      if (this.stage.contains(e.target)) e.stopPropagation();
    }, true);

    // tap zones: left third = previous, the rest = next. A horizontal swipe (finger or mouse drag) changes piece:
    // left = next, right = previous.
    let start = null;
    this.stage.addEventListener('pointerdown', e => { start = { x: e.clientX, y: e.clientY }; });
    this.stage.addEventListener('pointercancel', () => { start = null; });
    this.stage.addEventListener('pointerup', e => {
      if (!start) return;
      const dx = e.clientX - start.x, dy = e.clientY - start.y;
      start = null;
      if (Math.abs(dx) > 60 && Math.abs(dx) > 1.5 * Math.abs(dy)) {
        if (this.busy) return;
        if (dx < 0) { if (this.hasNextPiece) this.nextPiece(); } else if (this.hasPrevPiece) this.prevPiece();
        return;
      }
      if (Math.abs(dx) > 12 || Math.abs(dy) > 12) return;     // a drag that isn't a clear sideways swipe is not a tap either
      // The zones are measured on the displayed music (the page, corner to corner), whatever the pointer: a square in the middle (at least two finger-widths
      // across) shows or hides the buttons; around it four triangles meet at the middle: left = previous page, right = next page, top and bottom = one staff.
      const rect = this._zoneRect(), w = rect.width, h = rect.height, mx = e.clientX - rect.left - w / 2, my = e.clientY - rect.top - h / 2;
      const side = this._zoneSide(w, h);
      if (Math.abs(mx) <= side / 2 && Math.abs(my) <= side / 2) { this.toggleButtons(); return; }
      if (this.layout && Math.abs(my) * w > Math.abs(mx) * h) this.scrollStaff(my < 0 ? -1 : 1);
      else mx < 0 ? this.prev() : this.next();                // (without one-staff scrolling there are no top and bottom triangles: the left half is previous, the right half next)
    });

    let t = null;
    window.addEventListener('resize', () => {
      this._drawZones();
      if (!this.isOpen || this.busy) return;
      clearTimeout(t);
      t = setTimeout(() => { this._repack(); this.render(); }, 150);
    });
  }

  _zoneRect() {                                           // the displayed music, where it comes to rest (a slide in progress moves the canvas, so its transform is not used)
    const s = this.stage.getBoundingClientRect(), c = this.view && this.view.isConnected ? this.view : null;
    if (!c || !c.offsetWidth) return s;
    const w = Math.min(c.offsetWidth, s.width), h = Math.min(c.offsetHeight, s.height);
    return { left: s.left + (s.width - w) / 2, top: s.top + (s.height - h) / 2, width: w, height: h };
  }
  _zoneSide(w, h) { return Math.max(CENTER_MIN, 0.2 * Math.min(w, h)); }       // the middle square that shows/hides the buttons

  // Debugging only (local.js sets MUSIC_BOOK_DEBUG_ZONES): faint grey lines marking the tap zones.
  _drawZones() {
    if (!window.MUSIC_BOOK_DEBUG_ZONES || !this.isOpen) return;
    if (!this._zones) {
      this._zones = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      this._zones.setAttribute('class', 'zones-debug'); this._zones.setAttribute('aria-hidden', 'true');
      this.root.append(this._zones);
    }
    const r = this._zoneRect(), w = r.width, h = r.height, s = this._zoneSide(w, h), cx = w / 2, cy = h / 2, q = s / 2;
    const k = q / Math.max(cx, cy), ln = (a, b, c, d) => `<line x1="${a}" y1="${b}" x2="${c}" y2="${d}"/>`;
    let g = `<rect x="${cx - q}" y="${cy - q}" width="${s}" height="${s}"/>`;
    if (this.layout) for (const sx of [-1, 1]) for (const sy of [-1, 1]) g += ln(cx + sx * cx, cy + sy * cy, cx + sx * cx * k, cy + sy * cy * k);   // four triangles
    else g += ln(cx, 0, cx, cy - q) + ln(cx, cy + q, cx, h);                                                                                     // (no staves: left half / right half)
    Object.assign(this._zones.style, { left: r.left + 'px', top: r.top + 'px', width: w + 'px', height: h + 'px' });
    this._zones.setAttribute('viewBox', `0 0 ${w} ${h}`);
    this._zones.innerHTML = g;
  }

  // The middle of the screen shows or hides the buttons (settings, close, the pencil; the previous/next piece buttons always stay). Kept for all pieces, on this device.
  toggleButtons(show) {
    const hide = show === undefined ? !this.root.classList.contains('no-buttons') : !show;
    this.root.classList.toggle('no-buttons', hide);
    if (hide) this.closeMenu();
    try { localStorage.setItem('mb-hide-buttons', hide ? '1' : '0'); } catch {}
  }

  get isOpen() { return !!this.doc; }
  get hasNextPiece() { return this.index < this.siblings.length - 1; }
  get hasPrevPiece() { return this.index > 0; }

  async _load(piece) {
    const reader = readerById(piece.readerId);
    if (!reader) throw new Error(`No reader for format "${piece.readerId}"`);
    const blob = await getFile(piece.fileId || piece.id);
    if (!blob) throw new Error('The stored file for this piece is missing.');
    return reader.open(blob);
  }

  _setBusy(text) {
    this.busy = !!text;
    this.busyEl.hidden = !text;
    this.busyEl.textContent = text || '';
  }

  // Get (or compute and cache) the layout. Returns null when this format can't be analysed.
  async _getLayout(piece, doc) {
    if (!doc.renderRegion || !doc.getPageSize) return null;
    const fid = piece.fileId || piece.id;
    try {
      const saved = await getLayout(fid);
      if (saved && saved.v === MB.LAYOUT_VERSION && saved.pages?.length === doc.pageCount) return saved;
      this._setBusy('Analyzing layout…');
      const layout = await analyzeDocument(doc, (i, n) => { if (this.doc === doc) this._setBusy(`Analyzing layout… ${i} / ${n}`); });
      await putLayout(fid, layout);
      return layout;
    } catch (e) {
      console.warn('Layout analysis failed; showing whole pages instead.', e);
      return null;
    }
  }

  async _enter(piece, doc, start) {
    const old = this.doc;
    this._armed = null; this._ret = null;
    if (this.ann.on) this._palette = true;                 // (the annotation palette was open when we left the last piece)
    if (this.piece && this.piece.id !== piece.id) this._left = { id: this.piece.id, t: Date.now() };
    this.piece = piece;
    this.doc = doc;
    this.ann.detach();
    this.geom = this.base = this.view = null;
    this.layout = null;
    this.screens = [];
    this.cache.clear();
    old?.destroy();
    this.titleEl.textContent = '“' + piece.title + '”';
    this.updateNav();
    this.root.hidden = false;
    document.body.classList.add('viewing');
    this.onOpen?.(piece);
    this.stage.replaceChildren();
    const layout = await this._getLayout(piece, doc);
    this._setBusy(null);
    if (this.doc !== doc) return;                        // closed or switched while analysing
    this.layout = layout;
    if (layout) {
      await this.ann.attach(piece.fileId || piece.id, layout);
      if (this.doc !== doc) return;
    }
    this.hideExtras = !!this.getOptions?.().hideExtras;
    const keepPalette = !!layout && this._palette && this.getOptions?.().closePaletteOnOpen === false;   // (the setting says to leave the palette open from one piece to the next)
    this._palette = false;
    this.zoomBox.hidden = !layout;
    this.hasExtras = !!layout && layout.blocks.some(b => b.kind === 'header' || b.kind === 'footer');
    this.zoom = Number(piece.zoom) > 0 ? piece.zoom : 1;
    this.n = Number(piece.zoomN) >= 1 ? Math.floor(piece.zoomN) : (piece.zoom > 0 ? null : this.getOptions?.().defaultStaves ?? null);      // staves per screen (null: work it out from the saved size; a piece never zoomed starts at the default staves on screen)
    this.beforeOne = null;
    this.pendingAnchor = null;
    this._q = [];
    this._repack();
    if (start === 'last') this.screen = this.screens.length - 1;
    else if (start === 'resume') this.screen = this._screenOfPosition(piece);
    else this.screen = 0;
    await this.render();
    if (keepPalette && this.doc === doc) this.ann.setOn(true);
    if (start === 'resume' && this.doc === doc) {          // back where it was left, not on page 1: say which page, big and briefly
      const first = this.screens[this.screen]?.[0] ?? 0, page = this.layout ? this.layout.blocks[first].p : first + 1;
      if (page > 1) this._bigPage(page);
    }
  }

  _bigPage(n) {
    let el = this.root.querySelector('.big-page');
    if (!el) { el = document.createElement('div'); el.className = 'big-page'; el.setAttribute('aria-hidden', 'true'); this.root.append(el); }
    el.textContent = `PAGE ${n}`;
    el.classList.add('show');
    clearTimeout(this._bigT);
    this._bigT = setTimeout(() => el.classList.remove('show'), 1100);          // 1.1 s shown + 0.4 s fade = 1.5 s
  }

  // Which screen holds the position we last left off at?
  _screenOfPosition(piece) {
    if (this.layout) {
      let b = Number.isInteger(piece.lastBlock) ? piece.lastBlock : -1;
      if (b < 0 || b >= this.layout.blocks.length) {
        b = this.layout.blocks.findIndex(x => x.p >= (piece.lastPage || 1));
        if (b < 0) b = 0;
      }
      return Math.max(0, this.screens.findIndex(s => s.includes(b)));
    }
    return Math.min(Math.max(0, (piece.lastPage || 1) - 1), this.screens.length - 1);
  }

  _geometry() {
    const rect = this.stage.getBoundingClientRect();
    // never lay the music out wider than what is actually visible (a page that is wider than the phone would otherwise stretch the viewer)
    const vw = Math.min(rect.width, window.innerWidth || rect.width, document.documentElement.clientWidth || rect.width);
    // the stage is padded by the device's safe areas (notch, rounded corners, home bar, mostly in landscape): the music goes inside them
    const cs = getComputedStyle(this.stage), px = k => parseFloat(cs[k]) || 0;
    const padX = px('paddingLeft') + px('paddingRight'), padY = px('paddingTop') + px('paddingBottom');
    return { w: Math.max(50, Math.floor(vw - padX) - PAD), h: Math.max(50, Math.floor(rect.height - padY) - PAD) };
  }

  // The systems of music, each with the headers that wait for it and the footers that follow it: [{ ks: [positions in `shown`] }]
  _groups(shown) {
    const groups = [];
    let pend = [];                                      // headers wait for the next system, footers join the previous one
    shown.forEach((b, k) => {
      if (b.kind === 'music') { groups.push({ ks: [...pend, k], h: 0 }); pend = []; }
      else if (b.kind === 'header' || !groups.length) pend.push(k);
      else groups[groups.length - 1].ks.push(k);
    });
    if (groups.length) groups[groups.length - 1].ks.push(...pend);
    return groups;
  }

  // Recompute the zoom levels and which blocks go on which screen. The unit of everything here is the "group": one system of music with
  // the header that waits above it and the footer that follows it (so the cut lines between systems are the cut lines between groups).
  // A screen is a window of exactly `this.n` consecutive groups; a zoom step changes `n` by one, nothing else (see zoomBy).
  _repack() {
    if (!this.doc) return;
    if (!this.layout) {
      this.screens = Array.from({ length: this.doc.pageCount }, (_, i) => [i]);
      this.screen = Math.min(this.screen, this.screens.length - 1);
      this.updateZoomLabel();
      return;
    }
    const anchor = this.pendingAnchor ?? this.screens[this.screen]?.[0] ?? 0;
    this.pendingAnchor = null;
    const { w, h } = this._geometry();
    const L = this.layout;
    const hide = this.hideExtras;
    this.vis = L.blocks.map((b, i) => i).filter(i => !(hide && (L.blocks[i].kind === 'header' || L.blocks[i].kind === 'footer')));
    const shown = this.vis.map(i => L.blocks[i]);
    const cw = L.x1 - L.x0;
    const fitW = w / cw;
    const tallest = Math.max(...shown.map(b => b.y1 - b.y0));
    this.maxZoom = Math.min(1, h / (tallest * fitW));    // never wider than the page, never taller than the screen
    const groups = this._groups(shown);
    groups.forEach(g => { g.h = g.ks.reduce((t, k) => t + shown[k].y1 - shown[k].y0, 0); });
    this.groups = groups;
    if (!groups.length) {                                // nothing but headers/footers: one plain screen
      this.levels = [this.maxZoom]; this.n = 1; this.zoom = this.maxZoom; this.scale = fitW * this.zoom;
      this.screens = [this.vis.slice()]; this.screen = 0; this.winStarts = [0];
      this.updateZoomLabel();
      return;
    }
    this.levels = this._zoomLevels(groups, fitW, h);     // levels[n - 1] = the size at which n staves fit
    const maxN = this.levels.length;
    if (this.n == null) {                                // first time for this piece: the saved size decides
      const z = Math.min(Math.max(this.zoom, MIN_ZOOM), this.maxZoom);
      this.n = Math.max(1, this.levels.filter(q => q >= z * 0.995).length);     // as many staves as fit at that size
    }
    this.n = Math.min(Math.max(this.n, 1), maxN);
    this.zoom = this.levels[this.n - 1];
    this.scale = fitW * this.zoom;
    // the group the anchor block belongs to (a hidden header: the next one that is shown)
    let pos = this.vis.findIndex(i => i >= anchor);
    if (pos < 0) pos = shown.length - 1;
    let t = groups.findIndex(g => g.ks.includes(pos));
    if (t < 0) t = groups.length - 1;
    const G = groups.length, n = this.n;
    t = Math.min(t, G - n);                              // a window never runs past the end
    // windows of n groups, laid out from the current one: forward, and backward to the start (the first and last ones may overlap their neighbour)
    const st = this._stride(n);                          // (a page turn moves by n staves, or by n - 1 when the last one is to stay as the first)
    const starts = [];
    for (let s0 = t - st; s0 > -st; s0 -= st) starts.unshift(Math.max(0, s0));
    for (let s0 = t; s0 < G; s0 += st) starts.push(Math.min(s0, G - n));
    this.winStarts = starts.filter((v, i) => i === 0 || v !== starts[i - 1]);
    this.screens = this.winStarts.map(g0 => groups.slice(g0, g0 + n).flatMap(g => g.ks).map(k => this.vis[k]));
    this.screen = Math.max(0, this.winStarts.indexOf(t));
    const key = this._ck(h, t);
    if (key !== this.cacheKey) { this.cache.clear(); this.cacheKey = key; }
    this.updateZoomLabel();
  }

  // What a drawn screen depends on (size, headers shown, staves per screen, where the window starts, pixel ratio).
  _ck(h, t) { return `${this.scale.toFixed(4)}|${h}|${this.hideExtras ? 1 : 0}|${this.n}|${t}|${window.devicePixelRatio || 1}`; }

  // How many staves a page turn (left/right) moves, as its scroller decides.
  _stride(n = this.n) { return this._handler('lr', n)?.adv ?? n; }

  // Scrollers: how a turn from the left/right ('lr') or up/down ('ud') controls behaves with `N` staves on screen now: how many staves it moves,
  // whether it slides, and how fast.
  _handler(which, N = this.n) {
    const h = this.getOptions?.().handlers?.[which];
    return h ? { adv: MB.pageHandlers.advance(h, N, this.getOptions?.().defaultStaves || 4), smooth: h.smooth, ms: h.ms, axis: h.axis === 'h' ? 'h' : 'v' } : null;
  }

  // While a slide plays, draw the screen the next scroll will need, so it is ready the moment this slide ends.
  _preBuild(dirHint) {
    if (!this.layout || !this.groups?.length) return;
    const G = this.groups.length, k = this.n, t = this.winStarts[this.screen] ?? 0;
    const t2 = Math.max(0, Math.min(G - k, t + (this._q.length ? this._q[0] : dirHint) * (this._handler('ud')?.adv ?? 1)));
    if (t2 === t) return;
    const key = this._ck(this._geometry().h, t2);
    if (this._pre?.key === key) return;
    const ids = this.groups.slice(t2, t2 + k).flatMap(g => g.ks).map(j => this.vis[j]);
    const p = this._buildScreen(this.screen, ids).catch(() => null);
    this._pre = { key, p };
  }

  // Zoom steps: level n is the largest size at which ANY n consecutive systems (with the headers and footers that go with them) still
  // fit the screen height, wherever on the piece they are, so every screen can hold exactly n and the page is flush top and bottom on the
  // tightest one (or flush left and right when the page is narrower than that allows). Returns the zooms for n = 1, 2, ... (descending).
  _zoomLevels(groups, fitW, h) {
    const levels = [];
    for (let n = 1; n <= groups.length; n++) {
      let worst = 0;
      for (let s = 0; s + n <= groups.length; s++) {
        let sum = 0;
        for (let k = s; k < s + n; k++) sum += groups[k].h;
        worst = Math.max(worst, sum);
      }
      const z = Math.min(this.maxZoom, h / (worst * fitW));
      if (z < MIN_ZOOM) break;
      levels.push(z);
    }
    if (!levels.length) levels.push(this.maxZoom);
    return levels;
  }

  updateZoomLabel() {
    this.extrasBox.checked = !this.hideExtras;
    // The middle button shows how many staves (systems of music) are on screen; a click goes to exactly one, and another back again.
    const n = this.layout ? (this.n || 1) : 1;
    this.zoomLabel.innerHTML = `<span class="count">${n}</span><span class="sr">${Math.round(this.zoom * 100)}%</span>`;
    const tip = this.beforeOne != null && n === 1 ? 'Go back to the previous size ( 0 )' : 'Show one staff, as big as possible ( 0 )';
    this.zoomLabel.title = tip;
    this.zoomLabel.setAttribute('aria-label', tip);
    this.zoomBox.hidden = !this.layout;
    this.root.querySelector('.zoom-in').disabled = !this.layout || n >= (this.levels?.length || 1);     // + : every staff is already on screen / too small
    this.root.querySelector('.zoom-out').disabled = !this.layout || n <= 1;                              // − : already one staff
  }

  // The music-settings menu (the ⚙ beside the close button): the title, headers/footers, zoom, and a download.
  openMenu() { this.menu.hidden = false; this.menuBtn.setAttribute('aria-expanded', 'true'); }
  closeMenu() { this.menu.hidden = true; this.menuBtn.setAttribute('aria-expanded', 'false'); }
  get menuOpen() { return !this.menu.hidden; }

  // Save the piece with its annotations as a .mbook file (the same export the library's ⇪ button makes).
  async download() {
    if (!this.piece || this.downloadBtn.disabled) return;
    const label = this.downloadBtn.textContent;
    const say = t => { this.downloadBtn.textContent = t; };
    this.downloadBtn.disabled = true; say('Preparing…');
    try {
      const { blob, name } = await MB.share.exportPiece(this.piece);
      MB.share.download(blob, name);
      say('Downloaded ✓');
    } catch (err) {
      console.error(err); say('Could not download');
    }
    setTimeout(() => { say(label); this.downloadBtn.disabled = false; }, 2200);
  }

  async toggleExtras() {
    if (!this.doc || !this.layout || !this.hasExtras || this.busy) return;
    this.hideExtras = !this.hideExtras;                  // (the number of staves per screen stays as it is)
    this._repack();
    this.onOptionChange?.({ hideExtras: this.hideExtras });
    await this.render();
    this._remember();
  }

  // Put `n` staves on screen. The top staff stays where it is and the new ones come in at the bottom; if the bottom of the piece is already on
  // screen they come in at the top instead (and going back removes them the same way: from the top if the bottom is showing, else from the bottom).
  async setStaves(n) {
    if (!this.doc || !this.layout || this.busy || !this.groups?.length) return false;
    const G = this.groups.length, maxN = this.levels.length, old = this.n;
    n = Math.min(Math.max(n, 1), maxN);
    if (n === old) return false;
    const t = this.winStarts[this.screen] ?? 0;
    let t2 = t;
    if (n > old) t2 = t + n > G ? G - n : t;             // grow downward unless that runs off the end
    else if (t + old >= G && t > 0) t2 = Math.min(t + (old - n), G - n);   // bottom showing: shrink from the top
    t2 = Math.max(0, Math.min(t2, G - n));
    this.n = n;
    this.pendingAnchor = this.vis[this.groups[t2].ks[0]];
    this._repack();
    MB.setPieceLocal(this.piece.id, { zoom: this.zoom, zoomN: this.n });
    this.piece.zoom = this.zoom; this.piece.zoomN = this.n;
    await this.render();
    this._remember();
    return true;
  }

  // One step = exactly one more (or one fewer) staff on the screen.
  async zoomBy(factor) {
    if (!this.doc || !this.layout || this.busy) return;
    this.beforeOne = null;                               // any step forgets the size the middle button would go back to
    if (!(await this.setStaves(this.n + (factor > 1 ? -1 : 1)))) this.flashIndicator();
    this.updateZoomLabel();
  }
  async fitWidth() { return this.showOne(); }

  // The middle button: exactly one staff on screen, as big as it can be; pressed again it goes back to the size it was
  async showOne() {
    if (!this.doc || !this.layout || this.busy) return;
    if (this.n === 1 && this.beforeOne != null) { const back = this.beforeOne; this.beforeOne = null; await this.setStaves(back); }
    else if (this.n > 1) { this.beforeOne = this.n; await this.setStaves(1); }
    else this.flashIndicator();
    this.updateZoomLabel();
  }

  // Reopening a piece goes back to where it was left only if it was the last piece open here, it was closed a short while ago, and the app
  // hasn't been reloaded since (this is kept in memory); otherwise it starts on the first page. `resume` forces it (restoring after a reload).
  async open(piece, siblings = [piece], resume = false) {
    const doc = await this._load(piece);
    this.siblings = siblings.length ? siblings : [piece];
    this.index = Math.max(0, this.siblings.findIndex(p => p.id === piece.id));
    const back = resume || !!this.getOptions?.().resumePosition;     // (a reload puts the piece back where it was; otherwise the Start setting decides)
    await this._enter(piece, doc, back ? 'resume' : 'first');
  }

  async switchPiece(delta, start = 'first') {
    const i = this.index + delta;
    if (!this.doc || this._switching || this.busy || i < 0 || i >= this.siblings.length) return false;
    this._switching = true;
    try {
      const piece = this.siblings[i];
      const doc = await this._load(piece);
      if (!this.doc) { doc.destroy(); return false; }      // closed while loading
      this.index = i;
      await this._enter(piece, doc, start);
      return true;
    } catch (e) {
      console.error(e);
      this._setBusy(null);
      this.flashIndicator();
      return false;
    } finally {
      this._switching = false;
    }
  }

  nextPiece() { return this.switchPiece(1, this.getOptions?.().resumePosition ? 'resume' : 'first'); }
  prevPiece() { return this.switchPiece(-1, this.getOptions?.().resumePosition ? 'resume' : 'first'); }

  close() {
    if (!this.doc) return;
    this.token++;
    if (this.piece) this._left = { id: this.piece.id, t: Date.now() };
    this._palette = !!this.ann.on;
    this.ann.detach();
    this.geom = this.base = this.view = null;
    this.doc.destroy();
    this.doc = null;
    this.layout = null;
    this.piece = null;
    this.siblings = [];
    this.cache.clear(); this._pre = null;
    this.closeMenu();
    this._setBusy(null);
    this.stage.replaceChildren();
    this.root.hidden = true;
    document.body.classList.remove('viewing');
    this.onClose?.();
  }

  // Scroll by exactly one staff (with its header/footer): dir > 0 brings one more staff in at the bottom, dir < 0 one more at the top.
  // Presses are queued and played one after another, each a smooth slide, until the queue is empty. (A page turn or zoom drops the queue.)
  async scrollStaff(dir) {
    if (!this.doc || !this.layout || !this.groups?.length) return;
    if (this._q.length < MAX_QUEUE) this._q.push(dir > 0 ? 1 : -1);
    if (this._qRun) return;
    this._qRun = true; this._chain = false;
    try {
      while (this._q.length && this.doc) {
        if (this.busy) { await new Promise(r => setTimeout(r, 30)); continue; }
        if (!await this._scrollOne(this._q.shift())) this._q.length = 0;     // at the end of the piece: the rest of the queue has nowhere to go
      }
    } finally { this._qRun = false; }
  }

  async _scrollOne(dir) {
    if (!this.doc || !this.layout || !this.groups?.length) return false;
    const G = this.groups.length, k = this.n, t = this.winStarts[this.screen] ?? 0;
    const want = Math.max(0, Math.min(G - k, t + dir * (this._handler('ud')?.adv ?? 1)));
    if (want === t) { this.flashIndicator(); return false; }
    this._armed = null; this._ret = null;
    const old = { view: this.view, geom: this.geom, t };
    this.pendingAnchor = this.vis[this.groups[want].ks[0]];
    this._repack();
    const slide = this._slideFor(old, want);
    await this.render(slide);
    this._remember();
    return true;
  }

  // What a slide needs to know about a move from the window that started at group `old.t` to the one starting at `t2`: the direction, and
  // how many blocks of the strip the two pictures do NOT share (when they share none, the new one simply follows the old one).
  _slideFor(old, t2, page) {
    if (!old.view || !old.geom || t2 === old.t) return null;
    const H = this._handler(page ? 'lr' : 'ud');
    if (H && !H.smooth) return null;                       // this handler jumps
    const d = Math.abs(t2 - old.t), dir = t2 > old.t ? 1 : -1;
    const from = dir > 0 ? old.t : t2;                      // the groups that are only in the picture that is going away / coming in
    const m = this.groups.slice(from, from + Math.min(d, this.n)).reduce((a, g) => a + g.ks.length, 0);
    return { dir, view: old.view, geom: old.geom, m, full: d >= this.n, page, d, ms: H?.ms, axis: H?.axis };
  }

  // Milliseconds per staff for this slide: its scroller's speed (a debugging override in local.js wins).
  _slideMs(sl) {
    return window.MUSIC_BOOK_SLIDE_MS || sl.ms || SLIDE_MS;
  }

  // Finish (instantly) a slide that is still running and take the old picture off the screen.
  _finishSlide() {
    const a = this._slide;
    if (!a) return;
    this._slide = null;
    a.anims.forEach(x => { try { x.cancel(); } catch (e) { /* already gone */ } });
    a.old.remove();
    this.stage.style.clipPath = '';
    a.view.style.gridArea = '';
    if (this.ann?.layer) this.ann.layer.style.clipPath = '';
    a.resolve();
  }

  // Slide from the old picture to the new one: both are the same music, the new one shifted by one staff (and its header/footer), so
  // moving the two together by that height shows one continuous strip scrolling past a fixed window.
  _slideIn(view, sl) {
    if (sl.axis === 'h') return this._slideSideways(view, sl);
    const dpr = window.devicePixelRatio || 1;
    const old = sl.view;
    const h = c => c.height / dpr;
    const shift = sl.dir > 0 ? (sl.full ? h(old) : sl.geom.blocks[sl.m]?.top / dpr) : (sl.full ? h(view) : this.geom.blocks[sl.m]?.top / dpr);
    if (!(shift > 0)) return null;
    old.style.gridArea = view.style.gridArea = '1 / 1';
    this.stage.insertBefore(old, view);
    const ro = old.getBoundingClientRect(), rn = view.getBoundingClientRect(), rs = this.stage.getBoundingClientRect();
    const clip = `inset(${Math.max(0, Math.min(rn.top, ro.top) - rs.top)}px 0 ${Math.max(0, rs.bottom - Math.max(rn.bottom, ro.bottom))}px 0)`;
    this.stage.style.clipPath = clip;                                       // the window the music slides past
    const end = (rn.top - ro.top) - sl.dir * shift;                         // the whole strip moves this far (the two pictures are centred differently)
    // Start slowly, speed up, slow to a stop. In a run of queued scrolls only the run's first slide eases in and its last eases out (the
    // curves meet the straight middle at the same speed), so the music doesn't stop and start between staves.
    const more = this._q.length > 0, chained = this._chain;
    this._chain = more;
    const easing = chained ? (more ? 'linear' : 'cubic-bezier(.25, .25, .5, 1)') : (more ? 'cubic-bezier(.5, 0, .75, .75)' : 'cubic-bezier(.45, 0, .55, 1)');
    const opt = { duration: this._slideMs(sl) * (sl.d || 1), easing, fill: 'both' };
    const fromTo = (a0, a1) => [{ transform: `translateY(${a0}px)` }, { transform: `translateY(${a1}px)` }];
    const anims = [old.animate(fromTo(0, end), opt), view.animate(fromTo(-end, 0), opt)];
    // the annotation overlay (selection frames, handles, nudge arrows) was drawn for the new picture's final place: it travels with it
    const ann = this.ann;
    if (ann?.hint && ann.layer && !ann.layer.hidden) {
      anims.push(ann.hint.animate(fromTo(-end, 0), opt));
      ann.layer.style.clipPath = clip;
      if (ann.nudgers && !ann.nudgers.hidden) anims.push(ann.nudgers.animate(fromTo(-end, 0), opt));
    }
    return new Promise(resolve => {
      this._slide = { anims, old, view, resolve };
      anims[1].onfinish = () => { if (this._slide?.anims === anims) this._finishSlide(); };
    });
  }

  // A horizontal scroller: the old screen is pushed out to one side while the new one comes in from the other (forward: out to the left).
  _slideSideways(view, sl) {
    const old = sl.view;
    old.style.gridArea = view.style.gridArea = '1 / 1';
    this.stage.insertBefore(old, view);
    const ro = old.getBoundingClientRect(), rn = view.getBoundingClientRect(), rs = this.stage.getBoundingClientRect();
    const W = rs.width;
    if (!(W > 0)) { old.remove(); view.style.gridArea = ''; return null; }
    this.stage.style.clipPath = `inset(0 0 0 0)`;                         // (the stage's own edges are the window)
    const more = this._q.length > 0, chained = this._chain;
    this._chain = more;
    const easing = chained ? (more ? 'linear' : 'cubic-bezier(.25, .25, .5, 1)') : (more ? 'cubic-bezier(.5, 0, .75, .75)' : 'cubic-bezier(.45, 0, .55, 1)');
    const opt = { duration: this._slideMs(sl) * (sl.d || 1), easing, fill: 'both' };
    const fromTo = (a0, a1) => [{ transform: `translateX(${a0}px)` }, { transform: `translateX(${a1}px)` }];
    const anims = [old.animate(fromTo(0, -sl.dir * W), opt), view.animate(fromTo(sl.dir * W, 0), opt)];
    const ann = this.ann;
    if (ann?.hint && ann.layer && !ann.layer.hidden) {
      anims.push(ann.hint.animate(fromTo(sl.dir * W, 0), opt));
      ann.layer.style.clipPath = this.stage.style.clipPath;
      if (ann.nudgers && !ann.nudgers.hidden) anims.push(ann.nudgers.animate(fromTo(sl.dir * W, 0), opt));
    }
    return new Promise(resolve => {
      this._slide = { anims, old, view, resolve };
      anims[1].onfinish = () => { if (this._slide?.anims === anims) this._finishSlide(); };
    });
  }

  next() { return this.goTo(this.screen + 1); }
  prev() { return this.goTo(this.screen - 1); }

  async goTo(n) {
    this._finishSlide();
    this._q.length = 0; this._chain = false;                 // a page turn drops the one-staff scrolls still waiting
    if (!this.doc || this.busy) return;
    const autoAdvance = !!this.getOptions?.().autoAdvance;
    if (n >= this.screens.length || n < 0) {
      const dir = n < 0 ? -1 : 1;
      // Turning past the end of a piece needs a second turn to go on to the neighbouring piece (so one stray pedal press can't lose your place).
      if (autoAdvance && (dir > 0 ? this.hasNextPiece : this.hasPrevPiece)) {
        const a = this._armed, back = this._ret && this._ret.dir === dir;      // `back`: going straight back to the piece just left
        if (back || (a && a.dir === dir && Date.now() - a.t < ARM_WINDOW)) {
          this._armed = null;
          if (await this.switchPiece(dir, dir > 0 ? 'first' : 'last')) { this._ret = { dir: -dir }; return; }
        } else {
          this._armed = { dir, t: Date.now() };
          this._say(dir > 0 ? 'End of the piece · turn again for the next piece' : 'Start of the piece · turn again for the previous piece');
          return;
        }
      }
      this.flashIndicator();
      return;
    }
    this._armed = null; this._ret = null;
    if (n === this.screen) { this.flashIndicator(); return; }
    // A window that was pulled back to the end (or forward to the start) overlaps its neighbour; turning away from it should still be a
    // whole page, so re-anchor the windows on the step actually taken instead of using the neighbour.
    if (this.layout && this.groups?.length && Math.abs(n - this.screen) === 1) {
      const G = this.groups.length, k = this.n, st = this._stride(), t = this.winStarts[this.screen];
      const want = n < this.screen ? Math.max(0, t - st) : Math.min(G - k, t + st);
      if (this.winStarts[n] !== want) {
        const old = { view: this.view, geom: this.geom, t };
        this.pendingAnchor = this.vis[this.groups[want].ks[0]];
        this._repack();
        await this.render(this._slideFor(old, want, true));
        this._remember();
        return;
      }
    }
    const old = this.layout && this.groups?.length ? { view: this.view, geom: this.geom, t: this.winStarts[this.screen] } : null;
    this.screen = n;
    await this.render(old ? this._slideFor(old, this.winStarts[n], true) : undefined);
    this._remember();
  }

  // Save where we are: the page of the first block on screen, and that block (so zoom changes can restore it).
  _remember() {
    if (!this.piece) return;
    const first = this.screens[this.screen]?.[0] ?? 0;
    const page = this.layout ? this.layout.blocks[first].p : first + 1;
    const patch = { lastPage: page };
    if (this.layout) patch.lastBlock = first;
    Object.assign(this.piece, patch);
    MB.setPieceLocal(this.piece.id, patch);                 // (the place you were at is per device: not synced)
    this.onPageChange?.(this.piece, page);
  }

  // Draw one screen: its blocks stacked on a single canvas.
  async _buildScreen(idx, ids = this.screens[idx]) {
    const { w, h } = this._geometry();
    const canvas = document.createElement('canvas');
    canvas.className = 'page';
    if (!this.layout) {
      const ok = await this.doc.renderPage(idx + 1, canvas, { maxWidth: w, maxHeight: h, dpr: window.devicePixelRatio || 1 });
      return ok ? canvas : null;
    }
    const L = this.layout, dpr = window.devicePixelRatio || 1, scale = this.scale;
    const blocks = ids.map(i => L.blocks[i]);
    const cw = L.x1 - L.x0;
    const wPx = Math.max(1, Math.round(cw * scale * dpr));
    const ys = [0];
    let acc = 0;
    for (const b of blocks) { acc += (b.y1 - b.y0) * scale * dpr; ys.push(Math.round(acc)); }
    canvas.width = wPx;
    canvas.height = Math.max(1, ys[ys.length - 1]);
    canvas.style.width = `${wPx / dpr}px`;
    canvas.style.height = `${canvas.height / dpr}px`;
    canvas._geom = { x0: L.x0, S: scale * dpr, dpr, blocks: blocks.map((b, k) => ({ p: b.p, y0: b.y0, y1: b.y1, top: ys[k], h: ys[k + 1] - ys[k] })) };
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const doc = this.doc;
    for (let k = 0; k < blocks.length; k++) {
      const b = blocks[k];
      const tmp = document.createElement('canvas');
      await doc.renderRegion(b.p, tmp, { x: L.x0, y: b.y0, w: cw, h: b.y1 - b.y0, scale, dpr });
      if (this.doc !== doc) return null;
      ctx.drawImage(tmp, 0, ys[k], wPx, ys[k + 1] - ys[k]);
    }
    return canvas;
  }

  _screenCanvas(idx) {
    if (idx < 0 || idx >= this.screens.length) return null;
    let p = this.cache.get(idx);
    if (!p && this._pre && this._pre.key === this._ck(this._geometry().h, this.winStarts[idx])) { p = this._pre.p; this._pre = null; this.cache.set(idx, p); }
    if (!p) {
      p = this._buildScreen(idx).catch(e => { console.error(e); return null; });
      this.cache.set(idx, p);
      p.then(c => { if (!c && this.cache.get(idx) === p) this.cache.delete(idx); });
    }
    return p;
  }

  async render(slide) {
    if (!this.doc) return;
    this._finishSlide();
    if (!slide) { this._q.length = 0; this._chain = false; }                          // anything else that redraws (zoom, ...) cancels the scrolls still waiting
    const my = ++this.token;
    this.updateIndicator();
    this.updateZoomLabel();
    this._drawZones();
    const idx = this.screen;
    const canvas = await this._screenCanvas(idx);
    if (!canvas || my !== this.token) return;              // superseded by a newer render
    if (canvas._geom) {                                    // composed screen: show music + annotations on a copy
      const view = document.createElement('canvas');
      view.className = 'page';
      view.width = canvas.width; view.height = canvas.height;
      view.style.width = canvas.style.width; view.style.height = canvas.style.height;
      this.base = canvas; this.view = view; this.geom = canvas._geom;
      this.stage.replaceChildren(view);                    // swap in only when ready: no blank flash
      this.paint();                                        // after attaching: the annotation overlay measures the canvas on screen
      if (slide?.view && slide.view.isConnected === false && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
        const done = this._slideIn(view, slide);
        if (done) {
          if (slide.page) { this._screenCanvas(idx + 1); this._screenCanvas(idx - 1); }     // (a page turn: have the neighbouring screens ready)
          else this._preBuild(slide.dir);
          await done;
        }
      }
    } else {
      this.base = this.view = this.geom = null;
      this.stage.replaceChildren(canvas);
    }
    this._placeExtras();
    for (const k of [...this.cache.keys()]) if (k < idx - 1 || k > idx + 2) this.cache.delete(k);
    this._screenCanvas(idx + 1);                           // get the next page turn ready
  }

  // The headers/footers button sits beside the title; it shows whenever the piece has headers or footers.
  _placeExtras() { this.extrasRow.hidden = !(this.hasExtras && this.layout); }

  // Redraw the current screen: the music, then the annotations on top.
  paint() {
    queueMicrotask(() => this._drawZones());
    if (!this.view || !this.base) return;
    const ctx = this.view.getContext('2d');
    ctx.globalCompositeOperation = 'source-over';
    ctx.drawImage(this.base, 0, 0);
    if (this.ann.anns) MB.drawAnnotations(ctx, this.geom, this.ann.anns.items, this.layout, this.base);
    if (window.MUSIC_BOOK_DEBUG_CUTS) {                    // (set in local.js only, so it never reaches production) a thin grey line at each cut between systems
      ctx.save(); ctx.strokeStyle = 'rgba(120,120,120,.8)'; ctx.lineWidth = 1;
      const bl = this.geom.blocks;
      for (let k = 0; k + 1 < bl.length; k++) {
        if (bl[k].p !== bl[k + 1].p) continue;
        const y = Math.round(bl[k].top + bl[k].h) + .5;
        ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(this.view.width, y); ctx.stroke();
      }
      ctx.restore();
    }
    if (this.ann.on) this.ann.overlay();
  }

  toggleAnnotate() { if (this.doc && this.layout && !this.busy) this.ann.setOn(!this.ann.on); }
  annotateUndo() { if (this.ann.on) this.ann.undo(); }
  annotateRedo() { if (this.ann.on) this.ann.redo(); }

  // Esc goes up one level: close the fingering box, then leave annotating, then close the music.
  handleEscape() {
    if (this.menuOpen) { this.closeMenu(); return; }
    if (this.ann.escape()) return;
    this.close();
  }

  updateNav() {
    const many = this.siblings.length > 1;
    this.prevBtn.hidden = this.nextBtn.hidden = !many;
    this.prevBtn.disabled = !this.hasPrevPiece;
    this.nextBtn.disabled = !this.hasNextPiece;
  }

  _indicatorText() {
    const many = this.siblings.length > 1;
    return `${this.screen + 1} / ${this.screens.length}` + (many ? ` · piece ${this.index + 1} of ${this.siblings.length}` : '');
  }
  updateIndicator() {
    this.indicator.textContent = this._indicatorText();
    this.flashIndicator();
  }

  _say(text) {                                              // a short message in the page indicator (it goes back to the page number when it fades)
    this.indicator.textContent = text;
    this.flashIndicator();
    clearTimeout(this._sayT);
    this._sayT = setTimeout(() => { if (this.doc) this.indicator.textContent = this._indicatorText(); }, 1800);      // (the message has faded by now)
  }

  flashIndicator() {
    this.indicator.classList.add('show');
    clearTimeout(this._ind);
    this._ind = setTimeout(() => this.indicator.classList.remove('show'), 1500);
  }
}

MB.Viewer = Viewer;
})();
