'use strict';

/**
 * gpu_menu.js - cluster-plus-tuned: the settings as one drawn page on the centre display, drawn by mgu-render
 * (robertn + IterioDev, a Store tool) inside the app's own HMI page (embed mode) instead of RHMI rows.
 *
 *   rail (tabs) | list (rows with on / off switches) | live picture of the cluster's map area
 *                                                     | chips of the selected item (X, Y, size, angle, edge, ...)
 *
 * 0.9.45: drawn the way the idrive7-apps kit (M Vitals, Redline) draws: each frame is a short list of draw commands
 * (lib/kit/record.js: rectangles, rounded rectangles, text from baked glyph atlases) that the renderer's GPU draws.
 * Nothing is rasterised in JavaScript any more; the photo of the map area is a picture sent once, and each gauge in
 * it is its own small picture, sent again only when the gauge itself changed (moving it only moves its rectangle).
 * The controller is held through the HMI's controller gate (mgu-inputgate, which M Vitals installs) where there is
 * one, so the knob reaches the page straight from the renderer; without the gate the page's hidden HMI buttons
 * drive it as in 0.9.44.
 *
 * Input (controller held):
 *   knob turn   moves the focus; while a value is being changed it changes the value (faster when turned fast)
 *   knob push   tabs -> list -> the item's chips; on a chip or a setting: change it, push again to keep
 *   push right  next zone; while changing a chip: the next chip, still changing (X -> Y -> Size -> Angle ...)
 *   push left   back a zone; while changing a chip: the chip before; from the tabs: leaves the editor
 *   push down   item on / off;   push up: the tabs
 *   touch       tap a tab, a row, a switch, a chip, - / +; on the picture: tap a switch, drag an item to move it,
 *               two fingers on it to size it
 *
 * Editor is the page (model, recording, input) and needs no renderer, so tests and the bench drive it directly.
 * GpuMenu connects it to mgu-render.
 */

const EventEmitter = require('events');
const kit = require('./lib/kit/record');
const { Canvas: KitCanvas } = require('./lib/kit/canvas');
const studio = require('./layout_studio');
const mapGauges = require('./map_gauges');

const W = 1796, H = 632;
const BG = [8, 12, 18, 255];
const CARD = [18, 26, 38, 255];
const CARD_HI = [24, 44, 72, 255];
const LINE = [38, 52, 72, 255];
const BLUE = [61, 155, 255, 255];
const WH = [240, 244, 250, 255];
const DIM = [150, 165, 185, 255];
const GREEN = [46, 160, 90, 255];
const OFF = [60, 70, 84, 255];

const RAIL = { x: 16, y: 16, w: 184, h: 600 };
const LIST = { x: 216, y: 16, w: 430, h: 600 };
const WIDE = { x: 216, y: 16, w: W - 216 - 16, h: 600 };
const PREV = { x: 662, y: 16, w: mapGauges.MAP_W, h: mapGauges.MAP_H };
const CHIPS = { x: 662, y: 508, w: mapGauges.MAP_W, h: 108 };
const ROW_H = 72;
const SET_ROW_H = 64;
const STEPPER_W = 156;

const TABS = [
    { id: 'gauges', title: 'Gauges', kind: 'gauge' },
    { id: 'readouts', title: 'Readouts', kind: 'widget' },
    { id: 'cluster', title: 'Cluster', screens: ['CLUSTER'] },
    { id: 'hud', title: 'HUD', screens: ['HUD'] },
    { id: 'alerts', title: 'Alerts', screens: ['ALERTS'] },
    { id: 'general', title: 'General', screens: ['GENERAL'], actions: [['classic', 'All settings (classic menus)']] },
];
const ZONES = ['tabs', 'list', 'chips'];

// the chips of a map item, in this order, where its settings have them
const CHIP_FIELDS = ['show', 'x', 'y', 'size', 'angle', 'edge', 'lane', 'label', 'look', 'thick', 'ticks', 'icon', 'style', 'bend',
    'pair', 'gap', 'anchor', 'lx', 'ly', 'vx', 'vy'];
// 0.9.45: the chips shown first; the rest behind "More"
const CHIP_BASIC = ['show', 'x', 'y', 'size', 'angle', 'edge', 'label'];
const MORE = '__more', LESS = '__less';
const CHIP_NAMES = { show: 'Show', x: 'X', y: 'Y', size: 'Size', angle: 'Angle', edge: 'Edge', lane: 'Lane', label: 'Label', look: 'Look',
    thick: 'Thickness', ticks: 'Marks', icon: 'Icon', style: 'Shape', bend: 'Curve', pair: 'Pair with', gap: 'Pair gap',
    anchor: 'Corner', lx: 'Label X', ly: 'Label Y', vx: 'Value X', vy: 'Value Y' };

const OP_IMAGE = 18;            // mgu-render's IMAGE op (native form: x y w h r id)
const WRITE_MS = 250;           // settings are saved (a whole file) at most this often while a value moves

function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
function num(v, d) { const n = Number(v); return isFinite(n) ? n : d; }
function inside(r, x, y) { return x >= r.x && y >= r.y && x < r.x + r.w && y < r.y + r.h; }
function short(s) {
    const t = String(s).replace(/^Gauge: /, '').replace(/^PHEV: /, '');
    return t.charAt(0).toUpperCase() + t.slice(1);
}

/** A setting's value as a word (option label, number with unit, On / Off). */
function valueText(item, v, brief) {
    if (!item) return String(v);
    if (item.type === 'bool') return v ? 'On' : 'Off';
    if (item.type === 'choice') {
        const o = (item.options || []).find((p) => p[0] === v || String(p[0]) === String(v));
        const t = o ? String(o[1]) : String(v);
        return brief ? t.replace(/\s*\(.*\)\s*$/, '') : t;
    }
    if (item.labels && Object.prototype.hasOwnProperty.call(item.labels, String(v))) return String(item.labels[String(v)]);
    return v + (item.unit ? (item.unit === '°' || item.unit === '%' ? item.unit : ' ' + item.unit) : '');
}

/** The value d steps on from v (choices and step lists wrap or stop at the ends). */
function stepValue(item, v, d) {
    if (!item || !d) return v;
    if (item.type === 'bool') return !v;
    if (item.type === 'choice') {
        const vals = (item.options || []).map((o) => o[0]);
        let i = vals.findIndex((x) => x === v || String(x) === String(v));
        if (i < 0) i = 0;
        return vals[clamp(i + d, 0, vals.length - 1)];
    }
    if (Array.isArray(item.steps) && item.steps.length) {
        const st = item.steps;
        let i = 0, best = Infinity;
        st.forEach((s, k) => { const e = Math.abs(s - num(v, 0)); if (e < best) { best = e; i = k; } });
        return st[clamp(i + d, 0, st.length - 1)];
    }
    const step = num(item.step, 1);
    return clamp(num(v, 0) + d * step, num(item.min, -Infinity), num(item.max, Infinity));
}

// picture ids on the renderer (pixmaps): the photo once, then one per map item
const PIX_BACKDROP = 1;
const PIX_ITEM0 = 10;
// a knob turn within this many ms of the last one while a position changes: bigger steps
const FAST_MS = 90;
// a press or turn that changes nothing still changes the picture for this long (the focus ring flashes), so the
// renderer's safety net (4 inputs with no new picture: input ignored for 10 s) never takes the controller away
const BUMP_MS = 160;

class Editor extends EventEmitter {
    /** opts: { settings, renderer, spec, log } */
    constructor(opts) {
        super();
        this.settings = opts.settings;
        this.renderer = opts.renderer || null;
        this.log = opts.log || console;
        this.spec = opts.spec || { screens: [] };
        this.r = new kit.Recorder(W, H);
        this.items = studio.items();
        this.tab = 0;
        this.zone = 'list';
        this.focus = { tabs: 0, list: 0, chips: 0 };
        this.scroll = { list: 0, chips: 0 };
        this.editing = false;
        this.more = false;
        this.pending = {};
        this.writeTimer = null;
        this.lastWrite = 0;
        this.hits = [];
        this.changed = true;
        this.drag = null;
        this.hint = '';
        this.bumpAt = 0;
        this.lastTurn = 0;
        this.images = [];                       // the pictures the last recording draws: { id, it, L, x, y, w, h, at }
        this.tabKeys = TABS.map((t) => this._keysOf(t));
    }

    _keysOf(t) {
        if (!t.screens) return [];
        const out = [];
        const byName = {};
        (this.spec.screens || []).forEach((s) => { byName[s.name] = s; });
        t.screens.forEach((n) => {
            const s = byName[n];
            if (!s || !Array.isArray(s.settings)) return;
            s.settings.forEach((k) => {
                if (typeof k === 'string' && this.item(k) && out.indexOf(k) < 0) out.push(k);
            });
        });
        return out;
    }

    item(key) { return typeof this.settings.item === 'function' ? this.settings.item(key) : null; }
    val(key) { return Object.prototype.hasOwnProperty.call(this.pending, key) ? this.pending[key] : this.settings.values[key]; }
    /** The settings as they will be (the ones not yet written included). */
    values() {
        const ks = Object.keys(this.pending);
        if (!ks.length) return this.settings.values;
        const v = Object.assign({}, this.settings.values);
        ks.forEach((k) => { v[k] = this.pending[k]; });
        return v;
    }

    /** Change a setting: shown at once, written at most every WRITE_MS (now = at once). */
    set(key, v, now) {
        if (this.val(key) === v) return;
        this.pending[key] = v;
        this.markAll();
        const due = this.lastWrite + WRITE_MS - Date.now();
        if (now || due <= 0) this.flush();
        else if (!this.writeTimer) this.writeTimer = setTimeout(() => this.flush(), due);
    }

    flush() {
        if (this.writeTimer) { clearTimeout(this.writeTimer); this.writeTimer = null; }
        const ks = Object.keys(this.pending);
        if (!ks.length) return;
        const p = this.pending;
        this.pending = {};
        this.lastWrite = Date.now();
        ks.forEach((k) => { if (this.settings.values[k] !== p[k]) this.settings.set(k, p[k], 'app'); });
        this.markAll();
        this.emit('changed', ks);
    }

    /** The page needs recording again (cheap: the whole page is recorded each time). */
    markAll() { this.changed = true; }
    mark() { this.changed = true; }
    /** An input that changed nothing: the focus ring flashes (a new picture, see BUMP_MS). */
    bump() { this.bumpAt = Date.now(); this.changed = true; }

    /* ---- the model ---- */
    curTab() { return TABS[this.tab]; }
    isItems() { return !!this.curTab().kind; }
    rows() {
        const t = this.curTab();
        if (t.kind) return this.items.filter((it) => it.kind === t.kind).map((it) => ({ type: 'item', it }));
        const rows = this.tabKeys[this.tab].map((k) => ({ type: 'setting', key: k }));
        (t.actions || []).forEach((a) => rows.push({ type: 'action', id: a[0], title: a[1] }));
        return rows;
    }
    curRow() { const r = this.rows(); return r[clamp(this.focus.list, 0, r.length - 1)] || null; }
    curItem() { const r = this.curRow(); return r && r.type === 'item' ? r.it : null; }
    /** The chips of an item: its main settings, then "More" (or all of them, then "Less"). */
    chips(it) {
        it = it || this.curItem();
        if (!it) return [];
        const all = CHIP_FIELDS.map((f) => 'mw_' + it.id + '_' + f).filter((k) => this.item(k));
        const basic = all.filter((k) => CHIP_BASIC.indexOf(k.slice(('mw_' + it.id + '_').length)) >= 0);
        if (basic.length === all.length) return all;
        return this.more ? all.concat([LESS]) : basic.concat([MORE]);
    }
    shown(it) {
        const s = this.values();
        return it.kind === 'gauge' ? mapGauges.isShown(it.spec, s) : require('./map_widgets').isShown(it.spec, s);
    }
    summary(it) {
        const s = this.values();
        if (!this.shown(it)) return 'Off';
        const k = (f) => s['mw_' + it.id + '_' + f];
        const edge = k('edge');
        if (edge && edge !== 'free') return 'On, ' + (mapGauges.EDGE_LABELS[edge] || edge) + (num(k('lane'), 0) ? ', lane ' + (num(k('lane'), 0) + 1) : '');
        return 'On, ' + num(k('x'), 0) + ', ' + num(k('y'), 0) + (num(k('size'), 100) !== 100 ? ', ' + num(k('size'), 100) + ' %' : '');
    }

    /**
     * The places the HMI's focus can be on host page `host` (0.9.44, one hidden HMI button each, as robertn's drawn
     * Store does): host 1 (EDITOR) the tabs and the rows, host 2 (EDITOR_ITEM) the chips of the item opened.
     */
    ring(host) {
        const out = [];
        if (host === 2) {
            this.chips().forEach((k, i) => out.push({ zone: 'chips', i }));
            return out;
        }
        TABS.forEach((t, i) => out.push({ zone: 'tabs', i }));
        this.rows().forEach((r, i) => out.push({ zone: 'list', i }));
        return out;
    }

    /** The HMI's focus went to hidden button j of host page `host`. */
    focusRing(host, j) {
        const p = this.ring(host)[j];
        if (!p) return;
        if (p.zone === 'tabs') {
            this.zone = 'tabs';
            if (p.i !== this.tab) this._setTab(p.i);
            this.focus.tabs = p.i;
        } else if (p.zone === 'list') {
            this.zone = 'list';
            if (p.i !== this.focus.list) { this.focus.list = p.i; this.focus.chips = 0; this.scroll.chips = 0; }
        } else {
            this.zone = 'chips';
            this.focus.chips = p.i;
        }
        this.markAll();
    }

    toggleItem(it) {
        if (!it) return;
        this.set('mw_' + it.id + '_show', !this.shown(it), true);
    }

    /* ---- input ---- */
    knob(steps) {
        if (!steps) return;
        const now = Date.now(), fast = now - this.lastTurn < FAST_MS;
        this.lastTurn = now;
        if (this.editing) { this._edit(steps, fast); return; }
        let moved = false;
        if (this.zone === 'tabs') {
            const i = clamp(this.focus.tabs + steps, 0, TABS.length - 1);
            moved = i !== this.focus.tabs;
            this._setTab(i);
        } else if (this.zone === 'list') {
            const i = clamp(this.focus.list + steps, 0, Math.max(0, this.rows().length - 1));
            moved = i !== this.focus.list;
            this.focus.list = i;
            this.focus.chips = 0;
            this.scroll.chips = 0;
        } else {
            const i = clamp(this.focus.chips + steps, 0, Math.max(0, this.chips().length - 1));
            moved = i !== this.focus.chips;
            this.focus.chips = i;
        }
        if (moved) this.markAll(); else this.bump();
    }

    press() {
        if (this.editing) { this._endEdit(); return; }
        if (this.zone === 'tabs') { this._zone('list'); return; }
        if (this.zone === 'list') {
            const r = this.curRow();
            if (!r) { this.bump(); return; }
            if (r.type === 'item') { if (this.chips().length) this._zone('chips'); return; }
            if (r.type === 'action') { this.emit('action', r.id); this.bump(); return; }
            const it = this.item(r.key);
            if (it && it.type === 'bool') this.set(r.key, !this.val(r.key), true);
            else this._startEdit();
            return;
        }
        const k = this.chips()[this.focus.chips];
        if (k === MORE || k === LESS) { this._more(k === MORE); return; }
        const it = k && this.item(k);
        if (it && it.type === 'bool') this.set(k, !this.val(k), true);
        else if (k) this._startEdit();
    }

    _more(on) {
        const it = this.curItem();
        this.more = on;
        const ks = this.chips(it);
        const pre = 'mw_' + (it ? it.id : '') + '_';
        // opened: on the first chip that wasn't there before; closed: on "More"
        this.focus.chips = on ? ks.findIndex((k) => k !== LESS && CHIP_BASIC.indexOf(k.slice(pre.length)) < 0) : ks.indexOf(MORE);
        if (this.focus.chips < 0) this.focus.chips = 0;
        this.markAll();
    }

    /** Pushes of the controller: E / W / S / N. Returns 'back' when the editor should be left. */
    tilt(dir) {
        if (this.editing) {
            if ((dir === 'E' || dir === 'W') && this.zone === 'chips') {
                // the next / previous chip, still changing: X -> Y -> Size -> Angle without pushing in between
                const ks = this.chips();
                let i = this.focus.chips + (dir === 'E' ? 1 : -1);
                while (i >= 0 && i < ks.length && (ks[i] === MORE || ks[i] === LESS || (this.item(ks[i]) || {}).type === 'bool')) i += dir === 'E' ? 1 : -1;
                if (i < 0 || i >= ks.length) { this.bump(); return null; }
                this.flush();
                this.focus.chips = i;
                this.markAll();
                return null;
            }
            this._endEdit();
            return null;
        }
        const zs = this.isItems() ? ZONES : ['tabs', 'list'];
        const at = zs.indexOf(this.zone);
        if (dir === 'E') {
            if (at < zs.length - 1 && !(zs[at + 1] === 'chips' && !this.chips().length)) this._zone(zs[at + 1]);
            else this.bump();
        } else if (dir === 'W') {
            if (at <= 0) return 'back';
            this._zone(zs[at - 1]);
        } else if (dir === 'N') {
            if (this.zone !== 'tabs') this._zone('tabs'); else this.bump();
        } else if (dir === 'S') {
            if (this.isItems() && this.zone !== 'tabs') this.toggleItem(this.curItem());
            else if (this.zone === 'tabs') this._zone('list');
            else this.press();
        }
        return null;
    }

    _setTab(i) {
        if (i === this.tab && this.focus.tabs === i) return;
        this.flush();
        this.tab = i;
        this.focus.tabs = i;
        this.focus.list = 0;
        this.focus.chips = 0;
        this.scroll.list = 0;
        this.scroll.chips = 0;
        this.editing = false;
        if (this.zone === 'chips' && !this.isItems()) this.zone = 'list';
        this.markAll();
    }

    _zone(z) {
        this.zone = z;
        this.editing = false;
        this.markAll();
    }

    _startEdit() { this.editing = true; this.markAll(); }
    _endEdit() { this.editing = false; this.flush(); this.markAll(); }

    /** The key being edited: the focused chip, or the focused setting row. */
    editKey() {
        if (this.zone === 'chips') {
            const k = this.chips()[this.focus.chips];
            return k && k !== MORE && k !== LESS ? k : null;
        }
        const r = this.curRow();
        return r && r.type === 'setting' ? r.key : null;
    }

    _edit(d, fast) {
        const k = this.editKey();
        if (!k) return;
        const it = this.item(k);
        // positions and offsets move 4 x as far per detent while the knob turns fast
        if (fast && /_(x|y|fx|fy|lx|ly|vx|vy|gap)$/.test(k)) d *= 4;
        const v = stepValue(it, this.val(k), d);
        if (v === this.val(k)) { this.bump(); return; }
        // moving it by hand: no edge preset any more (main.js's listener sets the shape for an edge)
        if (/_x$|_y$/.test(k)) this.set(k.replace(/_[xy]$/, '_edge'), 'free');
        this.set(k, v);
    }

    /* touch: logical px on the page */
    touch(phase, x, y) {
        if (phase === 'down') {
            this.drag = { x0: x, y0: y, x, y, moved: false, hit: this._hit(x, y) };
            const h = this.drag.hit;
            if (h && h.drag) this.drag.start = h.drag();
            return;
        }
        const d = this.drag;
        if (!d) return;
        if (phase === 'move') {
            d.x = x; d.y = y;
            if (Math.abs(x - d.x0) + Math.abs(y - d.y0) > 12) d.moved = true;
            if (d.moved && d.start && d.start.move) d.start.move(x - d.x0, y - d.y0);
            else if (d.moved && d.hit && d.hit.scroll) d.hit.scroll(y - d.y0, d);
            return;
        }
        this.drag = null;
        if (phase === 'cancel') { this.flush(); return; }
        if (d.moved) { if (d.start && d.start.end) d.start.end(); this.flush(); return; }
        if (d.hit && d.hit.tap) d.hit.tap(x, y);
        else this.bump();
    }

    /** Two fingers on an item in the picture: the distance between them sizes it. */
    pinch(ratio) {
        const it = this.curItem();
        if (!it || !this.pinchFrom) return;
        const k = 'mw_' + it.id + '_size';
        const v = stepValue(this.item(k), clamp(Math.round(this.pinchFrom * ratio / 10) * 10, 50, 200), 0);
        this.set(k, v);
    }

    _hit(x, y) {
        for (let i = this.hits.length - 1; i >= 0; i--) if (inside(this.hits[i], x, y)) return this.hits[i];
        return null;
    }

    /** Selects a map item (its tab, its row) from the picture. */
    select(it) {
        const ti = TABS.findIndex((t) => t.kind === it.kind);
        if (ti >= 0 && ti !== this.tab) this._setTab(ti);
        const idx = this.rows().findIndex((r) => r.it === it);
        if (idx >= 0 && idx !== this.focus.list) { this.focus.list = idx; this.focus.chips = 0; this.scroll.chips = 0; }
        if (this.zone === 'tabs') this.zone = 'list';
        this.editing = false;
        this.markAll();
    }

    /* ---- the recording ---- */
    /**
     * Records the whole page (well under a millisecond: nothing is drawn here) when something changed; returns the
     * recording, or null when nothing changed. force: record anyway.
     */
    paint(force) {
        const bumping = Date.now() - this.bumpAt < BUMP_MS;
        if (!this.changed && !force && !bumping && !this.wasBumping) return null;
        this.wasBumping = bumping;
        this.changed = false;
        const r = this.r.reset();
        this.hits = [];
        this.images = [];
        r.clear(BG);
        this._paintRail(r);
        if (this.isItems()) {
            this._paintList(r);
            this._paintPreview(r);
            this._paintChips(r);
        } else {
            this._paintSettings(r);
        }
        return r;
    }

    /** The focus ring colour: white for a moment after an input that changed nothing. */
    _ring() { return Date.now() - this.bumpAt < BUMP_MS ? WH : BLUE; }

    _hitAdd(zone, x, y, w, h, o) { this.hits.push(Object.assign({ zone, x, y, w, h }, o)); }

    _paintRail(r) {
        TABS.forEach((t, i) => {
            const y = RAIL.y + i * 76;
            const on = i === this.tab;
            const foc = this.zone === 'tabs' && i === this.focus.tabs;
            r.roundRect(RAIL.x, y, RAIL.w, 60, 12, on ? CARD_HI : CARD);
            if (on) r.fillRect(RAIL.x, y + 12, 4, 36, BLUE);
            if (foc) r.strokeRoundRect(RAIL.x, y, RAIL.w, 60, 12, 2.5, this._ring());
            r.text(t.title, RAIL.x + 24, y + 38, 23, on ? WH : DIM, { font: 'bold', literal: true });
            this._hitAdd('rail', RAIL.x, y, RAIL.w, 60, { tap: () => { this._setTab(i); this.zone = 'list'; this.markAll(); } });
        });
        r.text('Turn: choose', RAIL.x + 4, H - 64, 15, DIM, { literal: true });
        r.text('Push: open / change', RAIL.x + 4, H - 44, 15, DIM, { literal: true });
        r.text('Push left: back', RAIL.x + 4, H - 24, 15, DIM, { literal: true });
    }

    _keepVisible(n, per) {
        const f = this.focus.list;
        if (f < this.scroll.list) this.scroll.list = f;
        if (f >= this.scroll.list + per) this.scroll.list = f - per + 1;
        this.scroll.list = clamp(this.scroll.list, 0, Math.max(0, n - per));
    }

    _listScroll(dy, d, per, n, rowH) {
        if (d.scroll0 === undefined) d.scroll0 = this.scroll.list;
        const s = clamp(d.scroll0 - Math.round(dy / rowH), 0, Math.max(0, n - per));
        if (s !== this.scroll.list) {
            this.scroll.list = s;
            this.focus.list = clamp(this.focus.list, s, s + per - 1);
            this.markAll();
        }
    }

    _switch(r, x, y, on) {
        r.roundRect(x, y, 52, 28, 14, on ? GREEN : OFF);
        r.circle(on ? x + 38 : x + 14, y + 14, 10, WH);
    }

    _paintList(r) {
        const rows = this.rows();
        const per = Math.floor((LIST.h - 16) / ROW_H);
        this._keepVisible(rows.length, per);
        r.roundRect(LIST.x, LIST.y, LIST.w, LIST.h, 14, CARD);
        for (let i = 0; i < per && this.scroll.list + i < rows.length; i++) {
            const idx = this.scroll.list + i;
            const it = rows[idx].it;
            const y = LIST.y + 8 + i * ROW_H;
            const foc = idx === this.focus.list;
            if (foc) {
                r.roundRect(LIST.x + 10, y, LIST.w - 20, ROW_H - 8, 10, CARD_HI);
                if (this.zone === 'list') r.strokeRoundRect(LIST.x + 10, y, LIST.w - 20, ROW_H - 8, 10, 2, this._ring());
            }
            const on = this.shown(it);
            r.text(short(it.title), LIST.x + 28, y + 28, 21, WH, { font: 'bold', literal: true });
            r.text(this.summary(it), LIST.x + 28, y + 52, 15, on ? DIM : [110, 120, 135, 255], { literal: true });
            this._switch(r, LIST.x + LIST.w - 78, y + 18, on);
            this._hitAdd('list', LIST.x + LIST.w - 96, y, 96, ROW_H - 8, { tap: () => this.toggleItem(it) });
            this._hitAdd('list', LIST.x, y, LIST.w - 96, ROW_H - 8, {
                tap: () => { this.select(it); },
                scroll: (dy, d) => this._listScroll(dy, d, per, rows.length, ROW_H),
            });
        }
        if (rows.length > per) {
            const th = LIST.h - 24, bh = Math.max(30, th * per / rows.length);
            const by = LIST.y + 12 + (th - bh) * (this.scroll.list / Math.max(1, rows.length - per));
            r.roundRect(LIST.x + LIST.w - 6, by, 3, bh, 1.5, LINE);
        }
    }

    /** The cluster layer of an item, when it has a picture to show. */
    _layer(it) {
        const L = this.renderer && this.renderer.layers && this.renderer.layers[it.layer];
        return L && L.cv && L.visible ? L : null;
    }

    /** A picture (pixmap id) over x, y, w, h: an IMAGE op in mgu-render's native form (x y w h r id). */
    _image(r, id, x, y, w, h, extra) {
        r._grow(7);
        const i = r.n;
        r.u[i] = OP_IMAGE; r.f[i + 1] = x; r.f[i + 2] = y; r.f[i + 3] = w; r.f[i + 4] = h; r.f[i + 5] = 0; r.u[i + 6] = id;
        r.n += 7;
        this.images.push(Object.assign({ id, x, y, w, h, at: i }, extra || {}));
    }

    _paintPreview(r) {
        const P = PREV;
        const ph = studio.photoBackdrop();
        if (ph) this._image(r, PIX_BACKDROP, P.x, P.y, P.w, P.h, { photo: ph });
        else r.roundRect(P.x, P.y, P.w, P.h, 14, [14, 18, 24, 255]);
        const s = this.values();
        const es = mapGauges.effective(s);
        const sel = this.curItem();
        const kind = this.curTab().kind;
        const pills = [];
        r.clip(P.x, P.y, P.w, P.h);
        this.items.forEach((it, n) => {
            const on = this.shown(it);
            const rc = studio.rectOf(it, es);
            const L = this._layer(it);
            if (on && L) this._image(r, PIX_ITEM0 + n, P.x + rc.x, P.y + rc.y, rc.w, rc.h, { it, L });
            else if (on) r.strokeRoundRect(P.x + rc.x, P.y + rc.y, rc.w, rc.h, 6, 1.5, [255, 255, 255, 90]);
            if (it.kind === kind && (on || it === sel)) pills.push({ it, r: rc, on });
        });
        if (sel) {
            const rc = studio.rectOf(sel, es);
            const on = this.shown(sel);
            if (!on) this._dashed(r, P.x + rc.x, P.y + rc.y, rc.w, rc.h);
            r.strokeRoundRect(P.x + rc.x - 4, P.y + rc.y - 4, rc.w + 8, rc.h + 8, 8, 3, on ? (this.zone === 'chips' ? this._ring() : BLUE) : DIM);
            const tag = short(sel.title) + (on ? '' : ' (off)');
            const tw = r.textWidth(tag, 18, { font: 'bold', literal: true }) + 16;
            const ty = rc.y + rc.h + 40 < P.h ? P.y + rc.y + rc.h + 8 : P.y + Math.max(0, rc.y - 34);
            const tx = clamp(P.x + rc.x - 4, P.x, P.x + P.w - tw);
            r.roundRect(tx, ty, tw, 26, 6, on ? BLUE : [70, 78, 92, 255]);
            r.text(tag, tx + 8, ty + 19, 18, WH, { font: 'bold', literal: true });
        }
        // items: drag to move (the selected one first), a switch on each
        pills.slice().sort((a, b) => (a.it === sel) - (b.it === sel)).forEach((p) => {
            const it = p.it, rc = p.r;
            this._hitAdd('preview', P.x + rc.x, P.y + rc.y, Math.max(40, rc.w), Math.max(32, rc.h), {
                tap: () => this.select(it),
                drag: () => this._dragItem(it),
            });
        });
        pills.forEach((p) => {
            const x = P.x + p.r.x + 4, y = P.y + p.r.y + 4;
            r.roundRect(x, y, 46, 24, 12, p.on ? [46, 160, 90, 235] : [70, 80, 96, 235]);
            r.strokeRoundRect(x, y, 46, 24, 12, 1.5, [255, 255, 255, 200]);
            r.circle(p.on ? x + 34 : x + 12, y + 12, 8.5, WH);
            this._hitAdd('preview', x - 6, y - 6, 58, 36, { tap: () => this.toggleItem(p.it) });
        });
        r.noclip();
        r.strokeRoundRect(P.x, P.y, P.w, P.h, 14, 1.5, LINE);
        if (this.hint) {
            const tw = r.textWidth(this.hint, 16, { literal: true }) + 20;
            r.roundRect(P.x + 10, P.y + 10, tw, 28, 8, [0, 0, 0, 170]);
            r.text(this.hint, P.x + 20, P.y + 30, 16, [255, 220, 120, 255], { literal: true });
        }
    }

    _dashed(r, x, y, w, h) {
        const c = [200, 210, 225, 200];
        for (let i = 0; i < w; i += 14) { r.fillRect(x + i, y, Math.min(8, w - i), 2, c); r.fillRect(x + i, y + h, Math.min(8, w - i), 2, c); }
        for (let i = 0; i < h; i += 14) { r.fillRect(x, y + i, 2, Math.min(8, h - i), c); r.fillRect(x + w, y + i, 2, Math.min(8, h - i), c); }
    }

    /** Dragging an item in the picture: its X / Y (8 / 4 px steps plus the 1 px fine nudge for gauges). */
    _dragItem(it) {
        this.select(it);
        const s = this.values();
        const k = (f) => 'mw_' + it.id + '_' + f;
        const es = mapGauges.effective(s);
        if (it.kind === 'gauge' && es !== s && Object.prototype.hasOwnProperty.call(es, k('x'))) {
            this.hint = 'Paired with another bar: move that one, or set "Pair with" to None';
            this.markAll();
            return { end: () => { this.hint = ''; this.markAll(); } };
        }
        const x0 = num(s[k('x')], it.spec.x) + num(s[k('fx')], 0);
        const y0 = num(s[k('y')], it.spec.y) + num(s[k('fy')], 0);
        const fine = it.kind === 'gauge' && !!this.item(k('fx'));
        const axis = (f, ff, want, step, max) => {
            want = clamp(Math.round(want), 0, max);
            if (!fine) { this.set(k(f), clamp(Math.round(want / step) * step, 0, max)); return; }
            const coarse = clamp(Math.round(want / step) * step, 0, max);
            this.set(k(f), coarse);
            this.set(k(ff), clamp(want - coarse, -8, 8));
        };
        return {
            move: (dx, dy) => {
                if (s[k('edge')] && s[k('edge')] !== 'free') this.set(k('edge'), 'free');
                axis('x', 'fx', x0 + dx, 8, mapGauges.MAP_W);
                axis('y', 'fy', y0 + dy, 4, mapGauges.MAP_H);
            },
            end: () => this.flush(),
        };
    }

    _chipLabel(k, it) {
        if (k === MORE) return ['MORE', 'All settings'];
        if (k === LESS) return ['LESS', 'Main ones'];
        const f2 = k.slice(('mw_' + it.id + '_').length);
        return [(CHIP_NAMES[f2] || f2).toUpperCase(), valueText(this.item(k), this.val(k), true)];
    }

    _paintChips(r) {
        const C = CHIPS;
        const it = this.curItem();
        const ks = this.chips(it);
        if (!it || !ks.length) return;
        const stepper = this.editing && this.zone === 'chips';
        const avail = C.w - (stepper ? STEPPER_W + 10 : 0);
        const labels = ks.map((k) => this._chipLabel(k, it));
        const widths = labels.map((l) => Math.max(108, r.textWidth(l[1], 20, { font: 'bold', literal: true }) + 32));
        // keep the focused chip in view
        const f = clamp(this.focus.chips, 0, ks.length - 1);
        let first = clamp(this.scroll.chips, 0, ks.length - 1);
        if (f < first) first = f;
        const fits = (a) => { let w = 0; for (let i = a; i <= f; i++) w += widths[i] + 10; return w <= avail; };
        while (first < f && !fits(first)) first++;
        this.scroll.chips = first;
        let x = C.x;
        for (let i = first; i < ks.length && x + widths[i] <= C.x + avail; i++) {
            const k = ks[i], w = widths[i];
            const foc = this.zone === 'chips' && i === f;
            const ed = foc && this.editing;
            r.roundRect(x, C.y + 8, w, 76, 12, ed ? [30, 58, 96, 255] : foc ? CARD_HI : CARD);
            if (foc) r.strokeRoundRect(x, C.y + 8, w, 76, 12, ed ? 2.5 : 2, this._ring());
            r.text(labels[i][0], x + 14, C.y + 34, 14, ed ? [170, 205, 245, 255] : DIM, { font: 'bold', spacing: 1, literal: true });
            r.text(labels[i][1], x + 14, C.y + 68, 20, WH, { font: 'bold', literal: true });
            const idx = i;
            this._hitAdd('chips', x, C.y + 8, w, 76, {
                tap: () => {
                    this.zone = 'chips';
                    if (k === MORE || k === LESS) { this.focus.chips = idx; this._more(k === MORE); return; }
                    const item = this.item(k);
                    if (item && item.type === 'bool') { this.focus.chips = idx; this.set(k, !this.val(k), true); return; }
                    if (this.focus.chips === idx && this.editing) this._endEdit();
                    else { this.focus.chips = idx; this.editing = true; this.markAll(); }
                },
            });
            x += w + 10;
        }
        if (stepper) this._stepper(r, C.x + C.w - STEPPER_W, C.y + 8, 76, 'chips');
        r.text(stepper ? 'Turn to change (fast = bigger steps)  |  push left / right: next setting  |  push: keep'
            : (this.zone === 'chips' ? 'Push to change the chosen setting  |  push left: to the list' : 'Push on a row for its settings  |  push down: on / off'),
        C.x, H - 4, 14, DIM, { literal: true });
        r.text('Tap a switch to show / hide, drag to move, two fingers to size', C.x + C.w, H - 4, 14, DIM, { align: 'right', literal: true });
    }

    _stepper(r, x, y, h, zone) {
        [['-', -1], ['+', 1]].forEach((b, i) => {
            const bx = x + i * (STEPPER_W / 2 + 4);
            const bw = STEPPER_W / 2 - 4;
            r.roundRect(bx, y, bw, h, 12, [30, 58, 96, 255]);
            r.text(b[0], bx + bw / 2, y + h / 2 + 12, 34, WH, { font: 'bold', align: 'center', literal: true });
            this._hitAdd(zone, bx, y, bw, h, { tap: () => this._edit(b[1]) });
        });
    }

    _paintSettings(r) {
        const R = WIDE;
        const rows = this.rows();
        const per = Math.floor((R.h - 16) / SET_ROW_H);
        this._keepVisible(rows.length, per);
        r.roundRect(R.x, R.y, R.w, R.h, 14, CARD);
        for (let i = 0; i < per && this.scroll.list + i < rows.length; i++) {
            const idx = this.scroll.list + i;
            const row = rows[idx];
            const y = R.y + 8 + i * SET_ROW_H;
            const foc = idx === this.focus.list;
            const ed = foc && this.editing;
            if (foc) {
                r.roundRect(R.x + 10, y, R.w - 20, SET_ROW_H - 6, 10, ed ? [30, 58, 96, 255] : CARD_HI);
                if (this.zone === 'list') r.strokeRoundRect(R.x + 10, y, R.w - 20, SET_ROW_H - 6, 10, 2, this._ring());
            }
            const right = R.x + R.w - 30 - (ed ? STEPPER_W + 16 : 0);
            if (row.type === 'action') {
                r.text(row.title, R.x + 28, y + 38, 22, WH, { font: 'bold', literal: true });
                r.text('>', right, y + 40, 30, DIM, { align: 'right', font: 'bold', literal: true });
                this._hitAdd('list', R.x, y, R.w, SET_ROW_H - 6, { tap: () => { this.focus.list = idx; this.emit('action', row.id); } });
                continue;
            }
            const item = this.item(row.key);
            r.text(item.label, R.x + 28, y + 38, 21, WH, { font: 'bold', literal: true });
            if (item.type === 'bool') {
                this._switch(r, right - 52, y + 15, !!this.val(row.key));
            } else {
                const t = valueText(item, this.val(row.key));
                r.text(ed ? '<  ' + t + '  >' : t, right, y + 38, 20, ed ? WH : DIM, { align: 'right', font: ed ? 'bold' : 'label', literal: true });
            }
            if (ed) this._stepper(r, R.x + R.w - 18 - STEPPER_W, y + 4, SET_ROW_H - 14, 'list');
            this._hitAdd('list', R.x, y, (ed ? R.w - STEPPER_W - 30 : R.w), SET_ROW_H - 6, {
                tap: () => {
                    this.zone = 'list';
                    if (this.focus.list !== idx) { this.focus.list = idx; this.editing = false; }
                    this.markAll();
                    this.press();
                },
                scroll: (dy, d) => this._listScroll(dy, d, per, rows.length, SET_ROW_H),
            });
        }
    }

    /**
     * The page as pixels (tests, the PC preview, the docs): the recording played into a canvas, with the pictures
     * drawn where the frame has them.
     */
    softPicture() {
        const r = this.paint(true);
        const cv = new KitCanvas(W, H);
        const u = r.words();
        let at = 0;
        this.images.forEach((im) => {
            if (im.at > at) kit.play(u.subarray(at, im.at), cv);
            const src = im.photo || (im.L && im.L.cv);
            if (src) studio.blit(cv, src, im.x, im.y, im.w, im.h);
            at = im.at + 7;
        });
        if (at < u.length) kit.play(u.subarray(at), cv);
        return cv;
    }
}

/* ---- the controller over SOME/IP (FrontCCU), as robertn's drawn Store reads it ---- */
const PUSHED = ['DREHGEBER_KURZ_GEDRUECKT', 'DREHGEBER_LANG_GEDRUECKT', 1, 2];
const RELEASED = ['KEINE_BETAETIGUNG', 0];
const TILTS = { 1: 'N', 2: 'N', 4: 'E', 5: 'E', 7: 'S', 8: 'S', 10: 'W', 11: 'W' };
const DIAL_MAX_STEP = 24;

function tiltOf(v, last) {
    if (v === undefined || v === null) return last || null;
    if (typeof v === 'number') return TILTS[v] || null;
    const s = String(v);
    if (/^NORD/.test(s)) return 'N';
    if (/^OST/.test(s)) return 'E';
    if (/^SUED/.test(s)) return 'S';
    if (/^WEST/.test(s)) return 'W';
    return null;
}

/** Turns FrontCCU samples into knob steps, pushes and tilts. */
class FrontCcu {
    constructor(sink) { this.sink = sink; this.last = null; }
    feed(s) {
        if (!s) return;
        const last = this.last;
        const op = s.frontRotaryEncoderOperation;
        const push = s.frontRotaryEncoderPushButton;
        const seq = s.frontSequenceNumberOperatingElement;
        const tilt = tiltOf(s.frontRotaryEncoderDeflection, last ? last.tilt : null);
        const pushed = PUSHED.indexOf(push) >= 0;
        const cur = {
            knob: typeof op === 'number' && op !== 0xffff ? op : (last ? last.knob : 0xffff),
            press: pushed ? true : RELEASED.indexOf(push) >= 0 ? false : !!(last && last.press),
            seq: pushed ? seq : last && last.seq,
            tilt,
        };
        this.last = cur;
        if (!last) return;
        const steps = ((cur.knob - last.knob + 0x18000) % 0x10000) - 0x8000;
        if (cur.knob !== 0xffff && last.knob !== 0xffff && steps !== 0 && Math.abs(steps) <= DIAL_MAX_STEP) this.sink.knob(steps);
        if (pushed && (!last.press || (seq !== undefined && seq !== last.seq))) this.sink.press();
        if (tilt && tilt !== last.tilt) this.sink.tilt(tilt);
    }
}

/* ---- tile diffs (0.9.41-0.9.44 sent the page as pixels; kept for the tests and tools) ---- */
const TW = 128, TH = 32;

/**
 * The parts of zones that differ from what the renderer has (prev, updated here): 128 x 32 tiles, the changed
 * ones in a band joined left to right; at most 64 rects (the protocol's limit), else bands are joined.
 */
function changedRects(cur, prev, zones) {
    const out = [];
    zones.forEach((z) => {
        const x0 = Math.max(0, Math.floor(z.x)), x1 = Math.min(W, Math.ceil(z.x + z.w));
        const y0 = Math.max(0, Math.floor(z.y)), y1 = Math.min(H, Math.ceil(z.y + z.h));
        for (let ty = y0; ty < y1; ty += TH) {
            const th = Math.min(TH, y1 - ty);
            let run = null;
            for (let tx = x0; tx < x1; tx += TW) {
                const tw = Math.min(TW, x1 - tx);
                let diff = false;
                for (let y = ty; y < ty + th && !diff; y++) {
                    const a = (y * W + tx) * 4;
                    if (cur.compare ? Buffer.compare(cur.subarray(a, a + tw * 4), prev.subarray(a, a + tw * 4)) !== 0
                        : Buffer.from(cur.buffer, cur.byteOffset + a, tw * 4).compare(prev, a, a + tw * 4) !== 0) diff = true;
                }
                if (diff) {
                    for (let y = ty; y < ty + th; y++) {
                        const a = (y * W + tx) * 4;
                        prev.set(cur.subarray(a, a + tw * 4), a);
                    }
                    if (run && run.x + run.w === tx) run.w += tw;
                    else { run = { x: tx, y: ty, w: tw, h: th }; out.push(run); }
                } else {
                    run = null;
                }
            }
        }
    });
    while (out.length > 64) {
        // join each pair of neighbours into their bounding box
        const j = [];
        for (let i = 0; i < out.length; i += 2) {
            const a = out[i], b = out[i + 1];
            if (!b) { j.push(a); continue; }
            const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
            j.push({ x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y });
        }
        out.length = 0;
        j.forEach((r) => out.push(r));
    }
    return out;
}

/**
 * The controller as mgu-render forwards it while the app holds it (X_CCU: the HMI's controller gate): knob counter,
 * press and tilt, the way the kit's display.js reads them.
 */
class GateCcu {
    constructor(sink) { this.sink = sink; this.last = null; }
    feed(v) {
        if (!v) return;
        const k = Number(v.knob), pb = Number(v.press), df = Number(v.tilt);
        const L = this.last;
        this.last = { k, pb, df };
        if (pb === 15 && df === 15) return;              // no controller behind it
        let d = L ? ((k - L.k + 32768) & 0xffff) - 32768 : 0;
        if (Math.abs(d) > 64) d = 0;                     // a counter reset
        const down = (x) => x === 1 || x === 2;
        if (d) this.sink.knob(d);
        if (down(pb) && !(L && down(L.pb))) this.sink.press();
        const t = TILTS[df];
        if (t && !(L && TILTS[L.df] === t)) this.sink.tilt(t);
    }
}

class GpuMenu extends EventEmitter {
    /** opts: { settings, renderer, spec, log, appId, signals, RenderClient (tests) } */
    constructor(opts) {
        super();
        this.log = opts.log || console;
        this.editor = new Editor(opts);
        this.appId = opts.appId || 'cluster_metrics';
        this.signals = opts.signals || null;
        this.Client = opts.RenderClient || null;
        this.gpu = null;
        this.mode = null;
        this.pageVisible = false;
        this.on_ = false;
        this.sentAt = 0;
        this.keepalive = null;
        this.live = null;
        this.fingers = new Map();
        this.pix = new Map();                       // pixmap id -> { w, h, ver, src }
        this.gate = false;                          // the HMI's controller gate is there: the controller is held
        // without the gate the HMI drives the page through its hidden buttons (proxyFocus / proxyPress); the car's
        // knob messages only turn a value while one is being changed (its other buttons are hidden then)
        this.ccu = new FrontCcu({
            knob: (n) => { if (this.editor.editing && !this.holding()) this.knob(n); },
            press: () => {},
            tilt: () => {},
        });
        this.gateCcu = new GateCcu({
            knob: (n) => this.knob(n),
            press: () => this.press(),
            tilt: (d) => this.tilt(d),
        });
        this.setProxy = opts.setProxy || null;      // (name, visible): main.js shows / hides an HMI button
        this.proxies = opts.proxies || { 1: { prefix: 'EDP', n: 0 }, 2: { prefix: 'EIP', n: 0 } };
        this.hosts = {};                            // host -> visible
        this.hostFocus = {};                        // host -> has the HMI's focus
        this.lastProxy = { 1: 0, 2: 0 };
        this.editor.on('changed', (ks) => this.emit('changed', ks));
        this.editor.on('action', (id) => this.emit('action', id));
    }

    /** True once the renderer offered a mode this page can use. */
    available() { return !!this.mode; }
    /** The controller is this page's (held through the gate) while it shows. */
    holding() { return this.on_ && this.gate; }

    start() {
        if (this.gpu) return;
        let Client = this.Client;
        if (!Client) {
            try { Client = require('./lib/gpu/mgu_render_client').RenderClient; } catch (e) { this.log.warn('gpu menu: ' + e); return; }
        }
        const gpu = this.gpu = new Client(this.appId, this.log, { kit });
        gpu.on('ready', (screen, info) => this._ready(info));
        gpu.on('close', () => { this.pix.clear(); this._setMode(null); });
        gpu.on('tick', () => this._frame());
        gpu.on('touch', (phase, x, y) => { this.editor.touch(phase, x, y); this._kick(); });
        gpu.on('finger', (phase, id, x, y) => this._finger(phase, id, x, y));
        gpu.on('ccu', (v) => { if (this.on_) this.gateCcu.feed(v); });
        gpu.on('closed', () => { this.on_ = false; });
        gpu.on('state', (st) => {
            // back on screen after a popup / the HMI's own page: the picture again at once
            if (st && st.onScreen && this.on_) this._frame(true);
        });
        try { gpu.connect(); } catch (e) { this.log.warn('gpu menu: connect ' + e); }
        if (this.signals && typeof this.signals.watch === 'function') {
            Promise.resolve(this.signals.watch('de.bmw.infotainment.controlelements.FrontCCU', '1', {
                statusRotaryEncoderState: (s) => { if (this.on_) this.ccu.feed(s); else this.ccu.last = null; },
            }, this.log)).then((r) => { this.ccuSub = r; }).catch(() => {});
        }
    }

    stop() {
        this.visible(false);
        if (this.gpu) { this.gpu.removeAllListeners(); try { this.gpu.close(); } catch (e) { /* ignore */ } this.gpu = null; }
        if (this.ccuSub && this.ccuSub.shutdown) this.ccuSub.shutdown();
        this.editor.flush();
    }

    _ready(info) {
        let mode = null;
        if (info) {
            if (info.modes.indexOf('embed') >= 0 && info.embedBox && info.embedBox.w > 0) mode = 'embed';
            else if (info.modes.indexOf('layer') >= 0) mode = 'layer';
        }
        this.pix.clear();
        this.gate = !!(info && info.controller);
        if (mode) {
            const box = mode === 'embed' ? info.embedBox : info.appArea;
            const scale = Math.min(box.w / W, box.h / H);
            this.scale = scale;
            this.gpu.mode(mode);
            this.gpu.place({ x: box.x, y: box.y, w: box.w, h: box.h, scale, ox: (box.w / scale - W) / 2, oy: (box.h / scale - H) / 2 });
            this.useFingers = !!info.fingers;
            this.gpu.fingers(this.useFingers);
            this.log.info('gpu menu: ' + mode + ' ' + box.w + 'x' + box.h + ' at ' + box.x + ',' + box.y + ' scale ' + scale.toFixed(3) +
                (this.gate ? ', controller held through the gate' : ', controller through the HMI (no gate)'));
        } else {
            this.log.info('gpu menu: the renderer has no mode for it; RHMI menus');
        }
        this.editor.markAll();
        this._setMode(mode);
    }

    _setMode(mode) {
        this.mode = mode;
        this.emit('mode', mode);
        this.on_ = false;
        this._update();
    }

    /** The HMI page that holds the drawing (main.js: its state's visibility). host 1 = EDITOR, 2 = EDITOR_ITEM. */
    visible(on, host) {
        const h = host || 1;
        this.hosts[h] = !!on;
        if (on) this.hostFocus[h] = true;
        if (on && h === 2) { this.editor.zone = 'chips'; this.editor.editing = false; }
        if (on && h === 1 && !this.hosts[2] && this.editor.zone === 'chips' && !this.gate) { this.editor.zone = 'list'; this.editor.editing = false; }
        this.pageVisible = !!(this.hosts[1] || this.hosts[2]);
        if (on) this.editor.markAll();
        this.syncProxies();
        this._update();
    }

    /** The HMI's focus on a host page (a popup, the header menu or another app takes it). */
    focus(on, host) {
        this.hostFocus[host || 1] = !!on;
        if (on) this.editor.markAll();
        this._update();
    }

    _hostNow() { return this.hosts[2] ? 2 : 1; }

    /** Shows the hidden HMI buttons the page has now: one per place, only the edited one while a value changes. */
    syncProxies() {
        if (!this.setProxy) return;
        [1, 2].forEach((h) => {
            const P = this.proxies[h];
            if (!P || !P.n) return;
            const n = Math.min(P.n, this.editor.ring(h).length);
            const only = this.editor.editing && h === this._hostNow() ? this.lastProxy[h] : -1;
            for (let i = 0; i < P.n; i++) {
                const vis = only >= 0 ? i === only : i < Math.max(1, n);
                this.setProxy(P.prefix + '_' + (i < 10 ? '0' : '') + i, vis);
            }
        });
    }

    proxyFocus(host, i, on) {
        if (!on || this.holding()) return;
        this.lastProxy[host] = i;
        if (!this.editor.editing) this.editor.focusRing(host, i);
        this.syncProxies();
        this._kick();
    }

    proxyPress(host, i) {
        const e = this.editor;
        if (this.holding()) { this.press(); return; }
        this.lastProxy[host] = i;
        if (e.editing) {
            e._endEdit();
        } else {
            e.focusRing(host, i);
            const r = host === 1 && e.zone === 'list' ? e.curRow() : null;
            if (r && r.type === 'item') {
                // an item: its settings on the second page (BACK returns to the list, the HMI's focus where it was)
                e.zone = 'chips'; e.focus.chips = 0; e.scroll.chips = 0; e.markAll();
                this.emit('open-item', r.it);
            } else if (e.zone !== 'tabs') {
                e.press();
            }
        }
        this.syncProxies();
        this._kick();
    }

    _update() {
        const h = this._hostNow();
        const on = !!this.mode && this.pageVisible && !!this.gpu && this.hostFocus[h] !== false;
        if (on === this.on_) return;
        this.on_ = on;
        clearInterval(this.keepalive);
        clearInterval(this.live);
        this.keepalive = this.live = null;
        if (!this.gpu) return;
        this.gpu.claim(on ? [{ x: 0, y: 0, w: W, h: H }] : []);
        if (this.gate && typeof this.gpu.grab === 'function') this.gpu.grab(on);
        this.gateCcu.last = null;
        if (on) {
            this._frame(true);
            this.gpu.show(true);
            // a frame at least once a second (as the kit's apps do): the HMI may have shown its own page meanwhile
            this.keepalive = setInterval(() => { if (Date.now() - this.sentAt > 900) this._frame(true); }, 450);
            // the gauges in the picture are live: a gauge's picture goes again only when its layer was drawn again
            this.live = setInterval(() => { if (this._layersChanged()) this._frame(true); }, 250);
        } else {
            this.gpu.show(false);
            this.ccu.last = null;
            this.editor.flush();
        }
    }

    _kick() {
        if (this.editing_ !== this.editor.editing) { this.editing_ = this.editor.editing; this.syncProxies(); }
        if (this.on_ && this.gpu && !this.gpu.waiting) this._frame();
        // the focus ring's flash ends: one more frame then
        clearTimeout(this.bumpTimer);
        if (Date.now() - this.editor.bumpAt < BUMP_MS) this.bumpTimer = setTimeout(() => this._kick(), BUMP_MS + 20);
    }

    /** True when a picture the page shows was drawn again since it was sent. */
    _layersChanged() {
        return this.editor.images.some((im) => {
            if (!im.L) return false;
            const p = this.pix.get(im.id);
            return !p || p.ver !== im.L.ver || p.src !== im.L.cv;
        });
    }

    /** Sends the pictures the recording draws that the renderer doesn't have as they are now. */
    _syncPictures() {
        this.editor.images.forEach((im) => {
            const src = im.photo || (im.L && im.L.cv);
            if (!src || !src.w || !src.h) return;
            const ver = im.photo ? 0 : im.L.ver;
            let p = this.pix.get(im.id);
            if (p && p.src === src && p.ver === ver && p.w === src.w && p.h === src.h) return;
            if (!p || p.w !== src.w || p.h !== src.h) {
                this.gpu.pixmap(im.id, src.w, src.h, im.photo ? 'rgbx' : 'rgba', 'linear');
            }
            const data = im.photo ? src.d : premultiplied(src.d);
            this.gpu.pixels(im.id, [{ x: 0, y: 0, w: src.w, h: src.h }], data);
            this.pix.set(im.id, { w: src.w, h: src.h, ver, src });
        });
    }

    /** Records the page when it changed and sends it: a few kilobytes of draw commands, no pixels. */
    _frame(force) {
        if (!this.on_ || !this.gpu) return;
        const r = this.editor.paint(force);
        if (!r) return;
        this._syncPictures();
        if (typeof this.gpu.frame === 'function') this.gpu.frame(r);
        else this.gpu.frameWords(r.words());
        this.sentAt = Date.now();
    }

    /* the controller: FrontCcu / GateCcu call these */
    knob(steps) { this.editor.knob(steps); this._kick(); }
    press() {
        const e = this.editor;
        // held controller: the item's chips on this same page (no second HMI page)
        e.press();
        this._kick();
    }
    tilt(dir) {
        if (this.editor.tilt(dir) === 'back') this.emit('back');
        this._kick();
    }

    /** Every finger (info.fingers): one finger is a touch, a second one on the picture sizes the selected item. */
    _finger(phase, id, x, y) {
        const e = this.editor;
        if (phase === 'down') this.fingers.set(id, { x, y });
        else if (phase === 'move' && this.fingers.has(id)) this.fingers.set(id, { x, y });
        const pts = Array.from(this.fingers.values());
        if (phase === 'down' && pts.length === 2 && e.curItem() && inside(PREV, pts[0].x, pts[0].y)) {
            e.drag = null;            // the one-finger drag ends: the size is what moves now
            e.pinchFrom = num(e.val('mw_' + e.curItem().id + '_size'), 100);
            this.pinchD = Math.max(20, Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y));
        } else if (phase === 'move' && pts.length === 2 && e.pinchFrom) {
            e.pinch(Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) / this.pinchD);
        } else if (pts.length === 1 && !e.pinchFrom) {
            e.touch(phase, x, y);
        }
        if (phase === 'up' || phase === 'cancel') {
            this.fingers.delete(id);
            if (!this.fingers.size) {
                if (e.pinchFrom) { e.pinchFrom = null; e.flush(); }
                if (e.drag) e.touch(phase, x, y);
            }
        }
        this._kick();
    }
}

/** A straight-alpha RGBA picture (our canvases) premultiplied, as mgu-render's RGBA pixmaps take it. */
function premultiplied(d) {
    const out = Buffer.allocUnsafe(d.length);
    for (let i = 0; i < d.length; i += 4) {
        const a = d[i + 3];
        if (a === 255) { out[i] = d[i]; out[i + 1] = d[i + 1]; out[i + 2] = d[i + 2]; out[i + 3] = 255; continue; }
        if (a === 0) { out[i] = out[i + 1] = out[i + 2] = out[i + 3] = 0; continue; }
        out[i] = (d[i] * a + 127) / 255 | 0; out[i + 1] = (d[i + 1] * a + 127) / 255 | 0; out[i + 2] = (d[i + 2] * a + 127) / 255 | 0; out[i + 3] = a;
    }
    return out;
}

module.exports = { Editor, GpuMenu, FrontCcu, GateCcu, changedRects, valueText, stepValue, premultiplied, TABS, W, H, PREV, CHIPS, LIST, RAIL, WIDE };
