(function () {
'use strict';
const { ACTIONS, describeSignature, describeKey, saveSettings } = MB;
// Settings dialog: choose MIDI input devices, bind pedals/keys to page turns.



class SettingsUI {
  constructor(dialog, midi, bindings) {
    this.dialog = dialog;
    this.midi = midi;
    this.bindings = bindings;
    this.learningAction = null;
    this._open = { music: false, midi: false, speed: false };
    this.lastMsg = null;

    dialog.querySelector('.settings-close').addEventListener('click', () => this.close());
    dialog.addEventListener('close', () => this._stopLearning());
    midi.onDevices(() => { if (dialog.open) this.render(); });
    bindings.onMonitor((m, press) => {
      this.lastMsg = { m, press };
      if (dialog.open) this._renderMonitor();
    });
  }

  open() { this._open = { music: false, midi: false, speed: false }; this.render(); this.dialog.showModal(); }
  close() { this.dialog.close(); }

  // The "New Scroller" / "Edit Scroller" dialog. A scroller says what a page turn does (turns n staves, or leaves
  // n of them behind), and how the move looks (smooth, and how fast, or a jump). `existing` is the scroller being edited (none: a new one).
  _scrollerDialog(existing) {
    let dlg = document.getElementById('handler-dialog');
    if (!dlg) {
      dlg = el('dialog', { id: 'handler-dialog' });
      dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close(); });
      document.body.append(dlg);
    }
    const MAX = 12, h = existing ? { ...existing } : { kind: 'turns', n: 'all', smooth: true, ms: 250, axis: 'v', name: '', desc: '' };    // (a fresh one: a turn moves them all)
    dlg.replaceChildren();
    dlg.append(el('h2', {}, existing ? 'Edit Scroller' : 'New Scroller'));
    const stepper = (label, get, set, lo, hi, show = String) => {
      const row = el('div', { class: 'ph-row' }), minus = el('button', { type: 'button', 'aria-label': 'Fewer' }, '−');
      const val = el('span', { class: 'ph-val' }), plus = el('button', { type: 'button', 'aria-label': 'More' }, '+');
      const draw = () => { val.textContent = show(get()); minus.disabled = get() <= lo(); plus.disabled = get() >= hi(); };
      // one step on press; hold it down and, after a brief pause, it counts briskly. (A keyboard activation arrives as a click with no pointer.)
      const hold = (btn, dir) => {
        let t1 = 0, t2 = 0;
        const step = () => { if (btn.disabled) return stop(); set(get() + dir); refresh(); };
        const stop = () => { clearTimeout(t1); clearInterval(t2); t1 = t2 = 0; };
        btn.addEventListener('pointerdown', e => {
          if (e.button !== 0 || btn.disabled) return;
          step(); stop(); t1 = setTimeout(() => { t2 = setInterval(step, 70); }, 450);
        });
        for (const ev of ['pointerup', 'pointerleave', 'pointercancel', 'blur']) btn.addEventListener(ev, stop);
        btn.addEventListener('contextmenu', e => e.preventDefault());
        btn.addEventListener('click', e => { if (e.detail === 0) step(); });
      };
      hold(minus, -1); hold(plus, 1);
      const step = el('span', { class: 'ph-step' });                         // the − and + sit close to the number they change
      step.append(minus, val, plus);
      row.append(el('span', { class: 'ph-label' }, label), step);
      return { row, draw, tail: row };
    };
    // page turn: [turns|leaves] n staves (n runs from 1 up to MAX; for turns one step past MAX reads "all")
    const ALL = MAX + 1;
    const nS = stepper('Page turn', () => h.n === 'all' ? ALL : h.n, v => { h.n = v >= ALL ? 'all' : v; }, () => 1, () => h.kind === 'turns' ? ALL : MAX, v => v >= ALL ? 'all' : String(v));
    const kind = el('select', { 'aria-label': 'Turns or leaves' });
    for (const k of ['turns', 'leaves']) kind.append(el('option', { value: k }, k));
    kind.value = h.kind;
    kind.addEventListener('change', () => { h.kind = kind.value; h.n = h.kind === 'leaves' ? 1 : 'all'; refresh(); });   // leaves → 1 staff, turns → all
    const unit = el('span', { class: 'ph-unit' });
    nS.row.querySelector('.ph-label').after(kind);
    const axis = el('select', { 'aria-label': 'Scroll vertically or horizontally' });          // which way the music slides (vertical unless asked)
    for (const [v, t] of [['v', 'vertically'], ['h', 'horizontally']]) axis.append(el('option', { value: v }, t));
    axis.value = h.axis === 'h' ? 'h' : 'v';
    // Horizontal pushes whole screens, so the stepper reads "all" there; the vertical choice is remembered (h.vk / h.vn) and comes back with "vertically"
    axis.addEventListener('change', () => {
      if (axis.value === 'h' && h.axis !== 'h') { h.vk = h.kind; h.vn = h.n; h.kind = 'turns'; h.n = 'all'; }
      else if (axis.value !== 'h' && h.axis === 'h') { h.kind = h.vk || 'turns'; h.n = h.vn ?? 'all'; delete h.vk; delete h.vn; }
      h.axis = axis.value; kind.value = h.kind; refresh();
    });
    nS.row.append(unit, axis);
    // 3. smooth
    const smRow = el('label', { class: 'ph-check' }), sm = el('input', { type: 'checkbox' });
    sm.checked = h.smooth;
    sm.addEventListener('change', () => { h.smooth = sm.checked; refresh(); });
    smRow.append(sm, el('span', {}, 'Smooth'));
    // 4. speed
    const spRow = el('div', { class: 'slider-row' }), sp = el('input', { type: 'range', id: 'ph-speed', min: '100', max: '1500', step: '50' }), spv = el('span', { class: 'slider-val muted' });
    sp.value = String(h.ms);
    sp.addEventListener('input', () => { h.ms = Number(sp.value); refresh(); });
    spRow.append(el('label', { for: 'ph-speed' }, 'Speed:'), sp, spv);
    const refresh = () => {
      nS.draw();
      const side = h.axis === 'h';
      kind.disabled = side; for (const b of nS.row.querySelectorAll('.ph-step button')) if (side) b.disabled = true;
      unit.textContent = h.n === 1 ? 'staff' : 'staves';
      spRow.hidden = !h.smooth;
      spv.textContent = h.ms + 'ms / staff';
    };
    const cancel = el('button', { type: 'button' }, 'Cancel'), save = el('button', { type: 'button', class: 'primary' }, 'Save');
    cancel.addEventListener('click', () => dlg.close());
    save.addEventListener('click', () => {
      const S = this.bindings.settings, L = MB.pageHandlers.ensure(S);
      const rec = { id: existing?.id || MB.pageHandlers.newId(L, h.name), name: h.name.trim(), desc: h.desc.trim(), kind: h.kind, n: h.n, axis: h.axis === 'h' ? 'h' : 'v', smooth: h.smooth, ms: h.ms };
      if (rec.axis === 'h') { rec.vk = h.vk || 'turns'; rec.vn = h.vn ?? 'all'; }                 // what "vertically" goes back to
      const i = L.findIndex(x => x.id === rec.id);
      if (i >= 0) L[i] = rec; else L.push(rec);
      saveSettings(S);
      dlg.close();
      this.render();
    });
    const actions = el('div', { class: 'ph-actions' });
    actions.append(cancel, save);
    const head = el('div', { class: 'ph-head' });                              // "Scrolling" and its Smooth checkbox share a line
    head.append(el('h3', {}, 'Scrolling'), smRow);
    // name (one line) and optional description (a textarea that grows with its text, one line to start)
    const nameIn = el('input', { type: 'text', id: 'ph-name', autocomplete: 'off', spellcheck: 'false', maxlength: '30' });
    nameIn.value = h.name || '';
    nameIn.addEventListener('input', () => { h.name = nameIn.value; save.disabled = !h.name.trim(); });
    save.disabled = !(h.name || '').trim();                                    // a scroller needs a name
    const descIn = el('textarea', { id: 'ph-desc', rows: '1', maxlength: String(MB.pageHandlers.DESC_MAX) });
    descIn.value = h.desc || '';
    const grow = () => { descIn.style.height = 'auto'; descIn.style.height = descIn.scrollHeight + 'px'; };
    descIn.addEventListener('input', () => { h.desc = descIn.value; grow(); });
    const nameRow = el('div', { class: 'ph-field ph-name' });
    nameRow.append(el('label', { for: 'ph-name' }, 'Name:'), nameIn);
    const descBox = el('details', { class: 'ph-desc' });                         // collapsed until wanted
    descBox.append(el('summary', {}, 'Description (optional)'), descIn);
    descBox.addEventListener('toggle', () => { if (descBox.open) { grow(); descIn.focus(); } });
    dlg.append(nameRow, el('hr', { class: 'ph-rule' }), nS.row, head, spRow, descBox, actions);
    refresh();
    dlg.showModal();
    if (h.desc) descBox.open = true;
    dlg.onkeydown = e => {                                                      // Return saves (in the description box, where Return could mean a new line, Ctrl/⌘-Return does)
      if (e.key !== 'Enter' || e.isComposing || e.target.tagName === 'BUTTON' || e.target.tagName === 'SELECT' || e.target.tagName === 'SUMMARY') return;
      if (e.target === descIn && !(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      if (!save.disabled) save.click();
    };
    nameIn.focus();
  }

  // "Manage Scrollers": an expando listing every scroller with Edit and Delete, and New Scroller… at the bottom.
  _manageScrollers() {
    const S = this.bindings.settings, PH = MB.pageHandlers;
    const box = el('details', { class: 'manage-scrollers' });
    box.open = !!this._open.manage;
    box.addEventListener('toggle', () => { this._open.manage = box.open; });
    box.append(el('summary', {}, 'Manage Scrollers'), el('p', { class: 'sc-welcome muted' }, 'Welcome, Power User! Note that scroller definitions will sync to your other devices.'));
    const L = PH.list(S);
    for (const sc of L) {
      const row = el('div', { class: 'sc-row' }), ed = el('button', { type: 'button' }, 'Edit'), del = el('button', { type: 'button', class: 'danger' }, 'Delete');
      const text = el('span', { class: 'sc-text' });                              // name over its description, together about as tall as a button
      text.append(el('span', { class: 'sc-name' }, sc.name));
      if (sc.desc) text.append(el('span', { class: 'sc-desc muted' }, sc.desc));
      row.append(text, ed, del);
      const item = el('div', { class: 'sc-item' });
      ed.addEventListener('click', () => this._scrollerDialog(sc));
      del.disabled = L.length < 2;                                                // (one has to stay: the menus need something to offer)
      del.addEventListener('click', () => this._confirmDelete(sc));
      item.append(row);
      box.append(item);
    }
    const nb = el('button', { type: 'button', class: 'new-handler' }, 'New Scroller…');
    nb.addEventListener('click', () => this._scrollerDialog());
    box.append(nb);
    return box;
  }

  _confirmDelete(sc) {
    let dlg = document.getElementById('confirm-scroller');
    if (!dlg) { dlg = el('dialog', { id: 'confirm-scroller' }); document.body.append(dlg); }
    dlg.replaceChildren();
    const no = el('button', { type: 'button' }, 'Cancel'), yes = el('button', { type: 'button', class: 'danger' }, 'Delete');
    const actions = el('div', { class: 'ph-actions' });
    actions.append(no, yes);
    dlg.append(el('h2', {}, 'Delete this scroller?'), el('p', {}, '“' + sc.name + '” will be gone for good. No take-backs!'), actions);
    no.addEventListener('click', () => dlg.close());
    yes.addEventListener('click', () => {
      const S = this.bindings.settings, L = MB.pageHandlers.ensure(S), i = L.findIndex(x => x.id === sc.id);
      if (i >= 0 && L.length > 1) L.splice(i, 1);
      for (const k of ['handlerUD', 'handlerLR']) if (S[k] === sc.id) delete S[k];      // a menu that showed it falls back to its usual one
      saveSettings(S);
      dlg.close();
      this.render();
    });
    dlg.showModal();
    no.focus();
  }

  // A "?" button whose text (from `text()`) pops up at once beside it: on hover, keyboard focus or a tap (not the browser's slow title tooltip).
  _helpTip(text) {
    const btn = el('button', { type: 'button', class: 'help-q', 'aria-label': 'What this does' }, '?');
    const tip = () => {
      let t = this.dialog.querySelector('.mb-tip');
      if (!t) { t = el('div', { class: 'mb-tip', role: 'tooltip' }); this.dialog.append(t); }
      return t;
    };
    const show = () => {
      const t = tip(); t.textContent = text(); t.hidden = false;
      const r = btn.getBoundingClientRect(), w = Math.min(260, innerWidth - 16);
      t.style.width = w + 'px';
      t.style.left = Math.max(8, Math.min(r.left, innerWidth - w - 8)) + 'px';
      t.style.top = (r.bottom + 6) + 'px';
    };
    const hide = () => { const t = this.dialog.querySelector('.mb-tip'); if (t) t.hidden = true; };
    btn.addEventListener('mouseenter', show); btn.addEventListener('mouseleave', hide);
    btn.addEventListener('focus', show); btn.addEventListener('blur', hide);
    btn.addEventListener('click', e => { e.stopPropagation(); show(); });             // (a tap: touch screens have no hover)
    this.dialog.addEventListener('click', hide);
    return btn;
  }

  _stopLearning() {
    this.learningAction = null;
    this.bindings.cancelLearn();
  }

  render() {
    const body = this.dialog.querySelector('.settings-body');
    body.replaceChildren();

    // --- Appearance ---
    const ap = el('div', { class: 'appearance' });
    const apLabel = el('label', { for: 'set-theme' }, 'Appearance:');
    const apSel = el('select', { id: 'set-theme' });
    for (const [v, t] of [['dark', 'Dark'], ['light', 'Light'], ['auto', 'Match this device']]) apSel.append(el('option', { value: v }, t));
    apSel.value = MB.getTheme();
    apSel.addEventListener('change', () => MB.setTheme(apSel.value));
    ap.append(apLabel, apSel);
    body.append(ap);

    // Two collapsible sections, closed when the dialog opens (and kept as you leave them while it redraws).
    const section = (key, title) => {
      const d = el('details', { class: 'set-sec' }), sm = el('summary', {}, title);
      d.open = !!this._open[key];
      d.addEventListener('toggle', () => { this._open[key] = d.open; });
      d.append(sm);
      body.append(d);
      return d;
    };
    const music = el('div', { class: 'opening' });                              // always showing: how a piece opens
    music.append(el('h3', {}, 'Display'));
    body.append(music);
    const mid = section('midi', 'Scrolling');

    const posRow = el('div', { class: 'appearance' }), posSel = el('select', { id: 'set-resume' });
    for (const [v, t] of [['first', 'On the first page'], ['remember', 'Where I left off']]) posSel.append(el('option', { value: v }, t));
    posSel.value = this.bindings.settings.resumePosition ? 'remember' : 'first';
    posSel.addEventListener('change', () => { this.bindings.settings.resumePosition = posSel.value === 'remember'; saveSettings(this.bindings.settings); });
    posRow.classList.add('wrap');
    posRow.append(el('label', { for: 'set-resume' }, 'Start:'), posSel, el('span', {}, 'and'));
    const palRow = el('label', { class: 'row' }), palBox = el('input', { type: 'checkbox' });
    palBox.checked = !!this.bindings.settings.closePaletteOnOpen;
    palBox.addEventListener('change', () => { this.bindings.settings.closePaletteOnOpen = palBox.checked; saveSettings(this.bindings.settings); });
    palRow.append(palBox, el('span', {}, 'Close the annotation palette'));
    posRow.append(palRow);                                                     // (on the same line as Start, wrapping on a narrow screen)
    music.append(posRow);
    {
      // staves on screen for a piece that has no zoom of its own yet; a zoom set on a piece (this session) overrides it
      const S0 = this.bindings.settings, dRow = el('div', { class: 'appearance' }), step = el('span', { class: 'ph-step' });
      const dm = el('button', { type: 'button', 'aria-label': 'Fewer' }, '−'), dp = el('button', { type: 'button', 'aria-label': 'More' }, '+'), dv = el('span', { class: 'ph-val' });
      const draw = () => { const v = Math.min(12, Math.max(1, Math.floor(S0.defaultStaves) || 4)); dv.textContent = String(v); dm.disabled = v <= 1; dp.disabled = v >= 12; return v; };
      const bump = d => { S0.defaultStaves = draw() + d; saveSettings(S0); draw(); };
      dm.addEventListener('click', () => bump(-1)); dp.addEventListener('click', () => bump(1));
      step.append(dm, dv, dp);
      dRow.append(el('span', {}, 'Default staves on screen:'), step);
      draw();
      music.append(dRow);
    }
    music.append(el('p', { class: 'muted sc-note' }, 'These settings, along with each piece\'s current zoom and place, apply to this device only.'));

    // --- Bindings ---
    const hasMidi = this.midi.supported && !this.midi.error;
    if (MB.Sync?.signedIn) {                                                    // with sync on, these controls can be shared by all devices or private to this one
      // the menu rides on the section's title line, and shows only while the section is open
      const extra = el('span', { class: 'sum-extra' }), sel = el('select', { id: 'set-controls-mode', 'aria-label': 'Which collection of controls this device uses' });
      for (const [v, t] of [['sync', 'Shared'], ['device', 'Device only']]) sel.append(el('option', { value: v }, t));
      sel.value = this.bindings.deviceOnly ? 'device' : 'sync';
      sel.addEventListener('change', () => { this.bindings.setControlsMode(sel.value); this.render(); });
      extra.append(sel, this._helpTip(() => 'Shared controls are synchronized across all your devices. Device-only controls are kept on this device alone.'));
      mid.querySelector('summary').append(extra);
    }
    mid.append(el('p', { class: 'muted' }, hasMidi
      ? 'Press “Learn”, then press the pedal or key you want to use. A pedal counts as pressed when it goes past halfway down. A key you teach it takes over from the standard one; remove it (×) and the standard one is back.'
      : 'Press “Learn”, then press the key you want to use. A key you teach it takes over from the standard one; remove it (×) and the standard one is back.'));

    // the scroller each pair of controls uses: the left/right pair and the up/down pair each pick one
    const scrollerRow = (key, id, dflt) => {
      const PH = MB.pageHandlers, row = el('div', { class: 'appearance sc-pick' }), sel = el('select', { id });
      for (const h of PH.list(this.bindings.settings)) sel.append(el('option', { value: h.id }, h.name));
      sel.value = PH.pick(this.bindings.settings, this.bindings.settings[key], dflt).id;
      sel.addEventListener('change', () => { this.bindings.settings[key] = sel.value; saveSettings(this.bindings.settings); });
      row.append(el('label', { for: id }, 'Scroller:'), sel);
      return row;
    };
    let bucket = null;                                                          // controls come in pairs (right/left, down/up, next/previous), each pair in a bucket
    for (const [i, a] of ACTIONS.entries()) {
      if (i % 2 === 0) { bucket = el('div', { class: 'bind-group' }); mid.append(bucket); }
      const row = el('div', { class: 'binding', 'data-action': a.id });
      row.append(el('div', { class: 'binding-label' }, a.label));
      const chips = el('div', { class: 'chips' });
      for (const sig of this.bindings.bindingsFor(a.id)) {
        const chip = el('span', { class: 'chip' }, describeSignature(sig));
        const x = el('button', { class: 'chip-x', title: 'Remove', type: 'button' }, '×');
        x.addEventListener('click', () => { this.bindings.remove(a.id, sig); this.render(); });
        chip.append(x);
        chips.append(chip);
      }
      for (const sig of this.bindings.keysFor(a.id)) {                       // keys you taught it sit beside the pedals
        const chip = el('span', { class: 'chip' }, 'Key ' + describeKey(sig));
        const x = el('button', { class: 'chip-x', title: 'Forget this key', type: 'button' }, '×');
        x.addEventListener('click', () => { this.bindings.removeKey(a.id, sig); this.render(); });
        chip.append(x);
        chips.append(chip);
      }
      if (!chips.children.length) chips.append(el('span', { class: 'muted' }, 'none'));
      row.append(chips);

      const learn = el('button', { type: 'button', class: 'learn' }, this.learningAction === a.id ? (hasMidi ? 'Press a pedal or key…' : 'Press a key…') : 'Learn');
      if (this.learningAction === a.id) learn.classList.add('active');
      learn.addEventListener('click', async () => {
        if (this.learningAction === a.id) { this._stopLearning(); this.render(); return; }
        this.learningAction = a.id;
        this.render();
        const result = await this.bindings.learn(a.id);
        if (this.learningAction === a.id) this.learningAction = null;
        if (result !== null || this.dialog.open) this.render();
        if (result?.already) {                                                  // that key already does this: say so for a moment
          const msg = el('span', { class: 'bind-msg' }, result.already === 'default' ? 'That’s the default!' : 'That’s already set!');
          this.dialog.querySelector(`.binding[data-action="${a.id}"] .chips`)?.replaceChildren(msg);
          setTimeout(() => { if (msg.isConnected) this.render(); }, 2200);
        }
      });
      row.append(learn);
      const help = el('button', { type: 'button', class: 'help', title: a.hint, 'aria-label': 'Keyboard: ' + a.hint });
      help.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="5.5" width="20" height="13" rx="2.2"/><path d="M6 9.5h.01M10 9.5h.01M14 9.5h.01M18 9.5h.01M6 13.5h.01M18 13.5h.01M9 14.5h6"/></svg>';
      const hint = el('div', { class: 'binding-hint muted', hidden: '' }, 'Keyboard: ' + a.hint);
      help.addEventListener('click', () => { hint.hidden = !hint.hidden; });                 // tooltips don't show on touch screens
      row.append(help);
      const item = el('div', { class: 'bind-item' });                           // the row and its hint stay together, above the line between the pair
      item.append(row, hint);
      bucket.append(item);
      if (i === 1) bucket.append(scrollerRow('handlerLR', 'set-handler-lr', 'smooth'));         // (right/left)
      if (i === 3) bucket.append(scrollerRow('handlerUD', 'set-handler-ud', 'nibbles'));        // (down/up)
    }

    const adv = el('label', { class: 'row' });
    const advBox = el('input', { type: 'checkbox' });
    advBox.checked = !!this.bindings.settings.autoAdvance;
    advBox.addEventListener('change', () => {
      this.bindings.settings.autoAdvance = advBox.checked;
      saveSettings(this.bindings.settings);
    });
    adv.append(advBox, el('span', {}, 'Two attempts to scroll past the last staff advances to next piece'));
    mid.append(adv);
    mid.append(this._manageScrollers());

    if (!hasMidi) return;                                                       // no MIDI here: no device list or monitor to show

    // --- MIDI devices ---
    mid.append(el('h3', {}, 'MIDI input'));
    {
      const devices = this.midi.deviceList();
      if (!devices.length) {
        mid.append(el('p', { class: 'muted' }, 'No MIDI devices found. Connect your keyboard or pedal and it will appear here.'));
      }
      const all = this.bindings.settings.midiInputs === null;
      const allRow = el('label', { class: 'row' });
      const allBox = el('input', { type: 'checkbox' });
      allBox.checked = all;
      allBox.addEventListener('change', () => {
        this.bindings.setMidiInputs(allBox.checked ? null : devices.map(d => d.id));
        this.render();
      });
      allRow.append(allBox, el('span', {}, 'Listen to all devices'));
      mid.append(allRow);

      for (const d of devices) {
        const row = el('label', { class: 'row indent' + (all ? ' disabled' : '') });
        const box = el('input', { type: 'checkbox' });
        box.checked = d.active;
        box.disabled = all;
        box.addEventListener('change', () => {
          const cur = new Set((this.bindings.settings.midiInputs || []));
          box.checked ? cur.add(d.id) : cur.delete(d.id);
          this.bindings.setMidiInputs([...cur]);
        });
        row.append(box, el('span', {}, d.name + (d.connected ? '' : ' (disconnected)')));
        mid.append(row);
      }
    }

    // --- Live monitor ---
    mid.append(el('h3', {}, 'Last MIDI message'));
    mid.append(el('div', { class: 'monitor' }));
    this._renderMonitor();
  }

  _renderMonitor() {
    const box = this.dialog.querySelector('.monitor');
    if (!box) return;
    if (!this.lastMsg) { box.textContent = 'Nothing received yet.'; return; }
    const { m, press } = this.lastMsg;
    box.textContent = `${m.deviceName} · ch ${m.channel} · ${describeSignature(m)} · value ${m.value}${press ? ' · press' : ''}`;
  }
}

function el(tag, attrs = {}, text) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (text !== undefined) e.textContent = text;
  return e;
}
MB.SettingsUI = SettingsUI;
})();
