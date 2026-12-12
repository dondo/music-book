(function () {
'use strict';
// Maps input (MIDI messages, keyboard) to actions, and persists the settings.
//
// A binding "signature" is { type, number } (channel and device are ignored so a
// pedal works whichever port it arrives on). Several signatures can map to one
// action. "Learn" waits for the next MIDI message and records its signature.

const KEY = 'music-book.settings.v1';

const ACTIONS = [
  { id: 'next', label: 'Scroll right', hint: '→, Space or PageDown, or tap the right side of the page' },          // (ids stay next/prev/down/up so saved pedal bindings keep working)
  { id: 'prev', label: 'Scroll left', hint: '←, Shift+Space or PageUp, or tap the left side of the page' },
  { id: 'down', label: 'Scroll down', hint: '↓, or tap the bottom of the page' },
  { id: 'up', label: 'Scroll up', hint: '↑, or tap the top of the page' },
  { id: 'nextPiece', label: 'Next piece in folder', hint: '] or ⌘→' },
  { id: 'prevPiece', label: 'Previous piece in folder', hint: '[ or ⌘←' },
];

// The keys that do each action unless a key you taught the app (Learn) says otherwise. Modifiers must match exactly; `shift` only matters where listed.
const STANDARD_KEYS = {
  next: [{ key: 'ArrowRight' }, { key: ' ', shift: false }, { key: 'PageDown' }],
  prev: [{ key: 'ArrowLeft' }, { key: ' ', shift: true }, { key: 'PageUp' }],
  down: [{ key: 'ArrowDown' }],
  up: [{ key: 'ArrowUp' }],
  nextPiece: [{ key: ']' }, { key: 'ArrowRight', meta: true }],
  prevPiece: [{ key: '[' }, { key: 'ArrowLeft', meta: true }],
};

const DEFAULTS = {
  keyBindings: {},                         // keys you taught it, by action: [{ type: 'key', key, shift?, ctrl?, alt?, meta? }]
  hideExtras: false,                       // hide page headers/footers (page numbers, copyright lines...)
  closePaletteOnOpen: false,               // whether opening a piece closes the annotation palette (this device only)
  resumePosition: false,                   // opening a piece goes back to where you left it, not page 1 (this device only)
  autoAdvance: false,                      // turning past the last page continues into the next piece
  midiInputs: null,                        // null = all devices, else [deviceId...]
  midiBindings: {
    next: [{ type: 'cc', number: 67 }],    // soft pedal
    prev: [{ type: 'cc', number: 66 }],    // sostenuto pedal
    down: [],                              // unbound until you Learn them
    up: [],
    nextPiece: [],                         // unbound until you Learn them
    prevPiece: [],
  },
};

// Settings that are kept in step across devices (the MIDI input choice is left out: device ids differ from one device to the next).
// `u` is the time of the last change to any of them.
const proj = s => JSON.stringify([!!s.autoAdvance, !!s.hideExtras, s.midiBindings, s.scrollers || null, s.keyBindings || {}]);
let lastProj = '';

function loadSettings() {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (raw) {
      const s = { ...DEFAULTS, ...raw, midiBindings: { ...DEFAULTS.midiBindings, ...(raw.midiBindings || {}) }, keyBindings: { ...(raw.keyBindings || {}) } };
      // bindings still at the old defaults (sustain = next, soft = previous) move to the new ones; anything you changed is kept
      const only = (a, n) => Array.isArray(a) && a.length === 1 && a[0].type === 'cc' && a[0].number === n;
      if (only(raw.midiBindings?.next, 64) && only(raw.midiBindings?.prev, 67)) { s.midiBindings.next = DEFAULTS.midiBindings.next; s.midiBindings.prev = DEFAULTS.midiBindings.prev; }
      for (const k of Object.keys(s.midiBindings)) if (!(k in DEFAULTS.midiBindings)) delete s.midiBindings[k];   // actions that no longer exist (zoom, headers/footers)
      lastProj = proj(s);
      return s;
    }
  } catch {}
  const d = structuredClone(DEFAULTS); lastProj = proj(d);
  return d;
}

function saveSettings(s, fromSync = false) {
  const p = proj(s);
  if (!fromSync && p !== lastProj) { s.u = Date.now(); MB.notifyChange?.('settings'); }      // something that is synced changed
  lastProj = p;
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch {}
}

const same = (a, b) => a.type === b.type && a.number === b.number;

// A key press as a binding signature. Shift counts only where it isn't already part of the character (arrows, Space, function keys...).
const MODS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'Dead', 'AltGraph']);
function keySig(e) {
  const sig = { type: 'key', key: e.key.length === 1 ? e.key.toLowerCase() : e.key };
  if (e.shiftKey && (e.key.length > 1 || e.key === ' ')) sig.shift = true;
  if (e.ctrlKey) sig.ctrl = true;
  if (e.altKey) sig.alt = true;
  if (e.metaKey) sig.meta = true;
  return sig;
}
const sameKey = (a, b) => a.key === b.key && !!a.shift === !!b.shift && !!a.ctrl === !!b.ctrl && !!a.alt === !!b.alt && !!a.meta === !!b.meta;
const matchStandard = (std, sig) => std.key === sig.key && !!std.ctrl === !!sig.ctrl && !!std.alt === !!sig.alt && !!std.meta === !!sig.meta && (std.shift === undefined || !!std.shift === !!sig.shift);
const KEY_NAMES = { ArrowRight: '→', ArrowLeft: '←', ArrowUp: '↑', ArrowDown: '↓', ' ': 'Space', Enter: 'Return', Backspace: '⌫', Delete: '⌦' };
const describeKey = s => (s.ctrl ? '⌃' : '') + (s.alt ? '⌥' : '') + (s.shift ? '⇧' : '') + (s.meta ? '⌘' : '') + (KEY_NAMES[s.key] || (s.key.length === 1 ? s.key.toUpperCase() : s.key));

class Bindings {
  constructor(midi, settings) {
    this.midi = midi;
    this.settings = settings;
    this.handlers = new Map();      // action id -> fn
    this.learning = null;           // { action, resolve }
    this.down = new Map();          // 'type:number' -> bool, for rising-edge detection
    this.monitorListeners = new Set();
    midi.onMessage(m => this._onMidi(m));
  }

  // The collection of pedal and key controls this device uses: the synchronized one (kept in step across devices), or, when you chose "Device-only controls"
  // (Settings, only offered while sync is on), a private one kept on this device.
  get deviceOnly() { return this.settings.controlsMode === 'device' && !!MB.Sync?.signedIn; }
  get store() {
    if (!this.deviceOnly) return this.settings;
    const d = this.settings.deviceControls = this.settings.deviceControls || { midiBindings: structuredClone(this.settings.midiBindings), keyBindings: structuredClone(this.settings.keyBindings || {}) };   // (starts as a copy of the synchronized ones)
    return d;
  }
  setControlsMode(mode) {
    this.settings.controlsMode = mode === 'device' ? 'device' : 'sync';
    saveSettings(this.settings);
  }

  setHandler(action, fn) { this.handlers.set(action, fn); }
  clearHandlers() { this.handlers.clear(); }
  onMonitor(fn) { this.monitorListeners.add(fn); return () => this.monitorListeners.delete(fn); }

  bindingsFor(action) { return this.store.midiBindings[action] || []; }
  keysFor(action) { return (this.store.keyBindings && this.store.keyBindings[action]) || []; }

  // A key you taught the app belongs to one action only, and beats the standard key for it (forget it and the standard one is back).
  addKey(action, sig) {
    const kb = this.store.keyBindings = this.store.keyBindings || {};
    for (const a of Object.keys(kb)) kb[a] = kb[a].filter(s => !sameKey(s, sig));
    (kb[action] = kb[action] || []).push(sig);
    saveSettings(this.settings);
  }
  removeKey(action, sig) {
    const kb = this.store.keyBindings = this.store.keyBindings || {};
    kb[action] = (kb[action] || []).filter(s => !sameKey(s, sig));
    saveSettings(this.settings);
  }
  // Which action a key press does: a learned key first, then the standard keys. null: not one of ours.
  actionForKey(e) {
    if (!e.key || MODS.has(e.key)) return null;
    const sig = keySig(e), kb = this.store.keyBindings || {};
    for (const a of ACTIONS) if ((kb[a.id] || []).some(s => sameKey(s, sig))) return a.id;
    for (const a of ACTIONS) if ((STANDARD_KEYS[a.id] || []).some(s => matchStandard(s, sig))) return a.id;
    return null;
  }
  runKey(e) {
    const a = this.actionForKey(e);
    if (!a) return false;
    this.handlers.get(a)?.();
    return true;
  }

  add(action, sig) {
    const list = this.store.midiBindings[action] = this.store.midiBindings[action] || [];
    // a signature belongs to one action only
    for (const a of Object.keys(this.store.midiBindings)) {
      this.store.midiBindings[a] = this.store.midiBindings[a].filter(s => !same(s, sig));
    }
    this.store.midiBindings[action].push({ type: sig.type, number: sig.number });
    saveSettings(this.settings);
  }

  remove(action, sig) {
    this.store.midiBindings[action] = this.bindingsFor(action).filter(s => !same(s, sig));
    saveSettings(this.settings);
  }

  setMidiInputs(ids) {
    this.settings.midiInputs = ids;
    this.midi.setEnabled(ids);
    saveSettings(this.settings);
  }

  // Wait for the next pedal press / key press and bind it to `action`.
  // Works without MIDI too: the next key press (other than Esc, which cancels) is taught instead.
  learn(action) {
    this.cancelLearn();
    return new Promise(resolve => {
      const onKey = e => {
        if (MODS.has(e.key)) return;                                  // (wait for the key itself)
        e.preventDefault(); e.stopImmediatePropagation();
        if (e.key === 'Escape') { this.cancelLearn(); return; }
        this.learning.stop(); this.learning = null;
        const sig = keySig(e);
        if (this.actionForKey(e) === action) {                         // this key already does it: nothing to add
          resolve({ ...sig, already: this.keysFor(action).some(s => sameKey(s, sig)) ? 'set' : 'default' });
          return;
        }
        this.addKey(action, sig);
        resolve(sig);
      };
      window.addEventListener('keydown', onKey, true);
      this.learning = { action, resolve, stop: () => window.removeEventListener('keydown', onKey, true) };
    });
  }

  cancelLearn() {
    if (this.learning) { this.learning.stop?.(); this.learning.resolve(null); this.learning = null; }
  }

  // A press is: CC crossing up through 64, a note-on, or a program change.
  _isPress(m) {
    const k = m.type + ':' + m.number;
    if (m.type === 'cc') {
      const was = this.down.get(k) || false;
      const now = m.value >= 64;
      this.down.set(k, now);
      return now && !was;
    }
    if (m.type === 'note') return m.value > 0;
    return true;
  }

  _onMidi(m) {
    const press = this._isPress(m);
    for (const fn of this.monitorListeners) fn(m, press);
    if (!press) return;

    if (this.learning) {
      const { action, resolve, stop } = this.learning;
      stop?.();
      this.learning = null;
      this.add(action, m);
      resolve({ type: m.type, number: m.number });
      return;
    }
    for (const a of ACTIONS) {
      if (this.bindingsFor(a.id).some(s => same(s, m))) {
        this.handlers.get(a.id)?.();
        return;
      }
    }
  }
}
MB.ACTIONS = ACTIONS;
MB.describeKey = describeKey;
MB.loadSettings = loadSettings;
MB.saveSettings = saveSettings;
MB.Bindings = Bindings;
})();
