'use strict';

/**
 * gpu_menu.js - cluster-plus-tuned 0.9.41: the settings as one drawn page on the centre display, drawn by
 * mgu-render (robertn + IterioDev, a Store tool) inside the app's own HMI page (embed mode) instead of RHMI rows.
 *
 *   rail (tabs) | list (rows with on / off switches) | live picture of the cluster's map area
 *                                                     | chips of the selected item (X, Y, size, angle, edge, ...)
 *
 * Input:
 *   knob turn   moves the focus; while a value is being edited it changes the value
 *   knob push   tabs -> list -> the item's chips; on a chip or a setting: edit, push again to keep
 *   tilt right  next zone (tabs, list, chips)
 *   tilt down   item on / off
 *   touch       tap a tab, a row, a switch, a chip, - / +; on the picture: tap a switch, drag an item to move it,
 *               two fingers on it to size it
 * The controller comes from FrontCCU over SOME/IP (the HMI keeps it; up is its header menu, left is BACK).
 *
 * Editor is the page (model, picture, input) and needs no renderer, so tests and the bench drive it directly.
 * GpuMenu connects it to mgu-render: a pixmap of the page, only the zones that changed are sent.
 */

const EventEmitter = require('events');
const { Canvas } = require('./lib/canvas');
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
    { id: 'hud', title: 'HUD ramp', screens: ['HUD_RAMP', 'HUD'] },
    { id: 'home', title: 'Home widget', screens: ['HOME_WIDGET'] },
    { id: 'general', title: 'General', screens: ['GENERAL', 'CLUSTER', 'MAP_LAYOUT'], actions: [['classic', 'All settings (classic menus)']] },
];
const ZONES = ['tabs', 'list', 'chips'];

// the chips of a map item, in this order, where its settings have them
const CHIP_FIELDS = ['show', 'x', 'y', 'size', 'angle', 'edge', 'lane', 'label', 'look', 'thick', 'ticks', 'icon', 'style', 'bend',
    'pair', 'gap', 'anchor', 'lx', 'ly', 'vx', 'vy'];
const CHIP_NAMES = { show: 'Show', x: 'X', y: 'Y', size: 'Size', angle: 'Angle', edge: 'Edge', lane: 'Lane', label: 'Label', look: 'Look',
    thick: 'Thickness', ticks: 'Marks', icon: 'Icon', style: 'Shape', bend: 'Curve', pair: 'Pair with', gap: 'Pair gap',
    anchor: 'Corner', lx: 'Label X', ly: 'Label Y', vx: 'Value X', vy: 'Value Y' };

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

class Editor extends EventEmitter {
    /** opts: { settings, renderer, spec, log } */
    constructor(opts) {
        super();
        this.settings = opts.settings;
        this.renderer = opts.renderer || null;
        this.log = opts.log || console;
        this.spec = opts.spec || { screens: [] };
        this._cv = null;                        // made when first painted (4.5 MB), not at app start
        this.items = studio.items();
        this.tab = 0;
        this.zone = 'list';
        this.focus = { tabs: 0, list: 0, chips: 0 };
        this.scroll = { list: 0, chips: 0 };
        this.editing = false;
        this.pending = {};
        this.writeTimer = null;
        this.lastWrite = 0;
        this.hits = [];
        this.dirty = { rail: true, list: true, preview: true, chips: true };
        this.drag = null;
        this.hint = '';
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

    get cv() { return this._cv || (this._cv = new Canvas(W, H)); }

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

    markAll() { this.dirty.rail = this.dirty.list = this.dirty.preview = this.dirty.chips = true; }
    mark(z) { this.dirty[z] = true; }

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
    chips(it) {
        it = it || this.curItem();
        if (!it) return [];
        return CHIP_FIELDS.map((f) => 'mw_' + it.id + '_' + f).filter((k) => this.item(k));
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
        if (this.editing) { this._edit(steps); return; }
        if (this.zone === 'tabs') {
            this._setTab(clamp(this.focus.tabs + steps, 0, TABS.length - 1));
        } else if (this.zone === 'list') {
            this.focus.list = clamp(this.focus.list + steps, 0, Math.max(0, this.rows().length - 1));
            this.focus.chips = 0;
            this.scroll.chips = 0;
            this.markAll();
        } else {
            this.focus.chips = clamp(this.focus.chips + steps, 0, Math.max(0, this.chips().length - 1));
            this.mark('chips');
        }
    }

    press() {
        if (this.editing) { this._endEdit(); return; }
        if (this.zone === 'tabs') { this._zone('list'); return; }
        if (this.zone === 'list') {
            const r = this.curRow();
            if (!r) return;
            if (r.type === 'item') { if (this.chips().length) this._zone('chips'); return; }
            if (r.type === 'action') { this.emit('action', r.id); return; }
            const it = this.item(r.key);
            if (it && it.type === 'bool') this.set(r.key, !this.val(r.key), true);
            else this._startEdit();
            return;
        }
        const k = this.chips()[this.focus.chips];
        const it = k && this.item(k);
        if (it && it.type === 'bool') this.set(k, !this.val(k), true);
        else if (k) this._startEdit();
    }

    tilt(dir) {
        if (dir === 'E') {
            if (this.editing) this._endEdit();
            const zs = this.isItems() ? ZONES : ['tabs', 'list'];
            this._zone(zs[(zs.indexOf(this.zone) + 1) % zs.length]);
        } else if (dir === 'S') {
            if (this.isItems()) this.toggleItem(this.curItem());
            else this.press();
        }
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
        if (this.zone === 'chips') return this.chips()[this.focus.chips] || null;
        const r = this.curRow();
        return r && r.type === 'setting' ? r.key : null;
    }

    _edit(d) {
        const k = this.editKey();
        if (!k) return;
        const it = this.item(k);
        let v = stepValue(it, this.val(k), d);
        if (/_edge$/.test(k) || /_x$|_y$/.test(k)) {
            // picking an edge preset or moving it by hand: main.js's listener sets the shape for an edge
            if (/_x$|_y$/.test(k)) this.set(k.replace(/_[xy]$/, '_edge'), 'free');
        }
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

    /* ---- the picture ---- */
    /** Paints the zones that changed; returns their rectangles (page px). */
    paint() {
        const out = [];
        const d = this.dirty;
        if (!this.isItems() && (d.list || d.preview || d.chips)) d.list = d.preview = d.chips = true;
        this.hits = this.hits.filter((h) => !d[h.zone]);
        if (d.rail) { this._paintRail(); out.push(RAIL); }
        if (this.isItems()) {
            if (d.list) { this._paintList(); out.push(LIST); }
            if (d.preview) { this._paintPreview(); out.push(PREV); }
            if (d.chips) { this._paintChips(); out.push(CHIPS); }
        } else if (d.list || d.preview || d.chips) {
            this._paintSettings();
            out.push(WIDE);
        }
        this.dirty = { rail: false, list: false, preview: false, chips: false };
        return out;
    }

    _hitAdd(zone, x, y, w, h, o) { this.hits.push(Object.assign({ zone, x, y, w, h }, o)); }

    _paintRail() {
        const cv = this.cv;
        cv.fillRect(0, 0, RAIL.x + RAIL.w + 8, H, BG);
        TABS.forEach((t, i) => {
            const y = RAIL.y + i * 76;
            const on = i === this.tab;
            const foc = this.zone === 'tabs' && i === this.focus.tabs;
            cv.roundRect(RAIL.x, y, RAIL.w, 60, 12, on ? CARD_HI : CARD);
            if (on) cv.fillRect(RAIL.x, y + 12, 4, 36, BLUE);
            if (foc) cv.strokeRoundRect(RAIL.x, y, RAIL.w, 60, 12, 2.5, BLUE);
            cv.text(t.title, RAIL.x + 24, y + 38, 23, on ? WH : DIM, { font: 'bold' });
            this._hitAdd('rail', RAIL.x, y, RAIL.w, 60, { tap: () => { this._setTab(i); this.zone = 'list'; this.markAll(); } });
        });
        cv.text('Knob: choose', RAIL.x + 4, H - 64, 15, DIM);
        cv.text('Push: open / edit', RAIL.x + 4, H - 44, 15, DIM);
        cv.text('Tilt right: next area', RAIL.x + 4, H - 24, 15, DIM);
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

    _switch(x, y, on) {
        this.cv.roundRect(x, y, 52, 28, 14, on ? GREEN : OFF);
        this.cv.circle(on ? x + 38 : x + 14, y + 14, 10, WH);
    }

    _paintList() {
        const cv = this.cv;
        const rows = this.rows();
        const per = Math.floor((LIST.h - 16) / ROW_H);
        this._keepVisible(rows.length, per);
        cv.fillRect(LIST.x - 8, 0, LIST.w + 16, H, BG);
        cv.roundRect(LIST.x, LIST.y, LIST.w, LIST.h, 14, CARD);
        for (let i = 0; i < per && this.scroll.list + i < rows.length; i++) {
            const idx = this.scroll.list + i;
            const it = rows[idx].it;
            const y = LIST.y + 8 + i * ROW_H;
            const foc = idx === this.focus.list;
            if (foc) {
                cv.roundRect(LIST.x + 10, y, LIST.w - 20, ROW_H - 8, 10, CARD_HI);
                if (this.zone === 'list') cv.strokeRoundRect(LIST.x + 10, y, LIST.w - 20, ROW_H - 8, 10, 2, BLUE);
            }
            const on = this.shown(it);
            cv.text(short(it.title), LIST.x + 28, y + 28, 21, WH, { font: 'bold' });
            cv.text(this.summary(it), LIST.x + 28, y + 52, 15, on ? DIM : [110, 120, 135, 255]);
            this._switch(LIST.x + LIST.w - 78, y + 18, on);
            this._hitAdd('list', LIST.x + LIST.w - 96, y, 96, ROW_H - 8, { tap: () => this.toggleItem(it) });
            this._hitAdd('list', LIST.x, y, LIST.w - 96, ROW_H - 8, {
                tap: () => { this.select(it); },
                scroll: (dy, d) => this._listScroll(dy, d, per, rows.length, ROW_H),
            });
        }
        if (rows.length > per) {
            const th = LIST.h - 24, bh = Math.max(30, th * per / rows.length);
            const by = LIST.y + 12 + (th - bh) * (this.scroll.list / Math.max(1, rows.length - per));
            cv.roundRect(LIST.x + LIST.w - 6, by, 3, bh, 1.5, LINE);
        }
    }

    _layer(it) {
        const L = this.renderer && this.renderer.layers && this.renderer.layers[it.layer];
        return L && L.cv && L.visible ? L : null;
    }

    _paintPreview() {
        const cv = this.cv;
        const P = PREV;
        cv.fillRect(P.x - 8, 0, W - P.x + 8, P.y + P.h + 6, BG);
        const ph = studio.photoBackdrop();
        if (ph && ph.w === P.w && ph.h === P.h) {
            for (let y = 0; y < P.h; y++) cv.d.set(ph.d.subarray(y * ph.w * 4, (y + 1) * ph.w * 4), ((P.y + y) * W + P.x) * 4);
        } else {
            cv.roundRect(P.x, P.y, P.w, P.h, 14, [14, 18, 24, 255]);
            if (ph) studio.blit(cv, ph, P.x, P.y, P.w, P.h);
        }
        const s = this.values();
        const es = mapGauges.effective(s);
        const sel = this.curItem();
        const kind = this.curTab().kind;
        const pills = [];
        this.items.forEach((it) => {
            const on = this.shown(it);
            const r = studio.rectOf(it, es);
            const L = this._layer(it);
            if (on && L) studio.blit(cv, L.cv, P.x + r.x, P.y + r.y, r.w, r.h);
            else if (on) cv.strokeRoundRect(P.x + r.x, P.y + r.y, r.w, r.h, 6, 1.5, [255, 255, 255, 90]);
            if (it.kind === kind && (on || it === sel)) pills.push({ it, r, on });
        });
        if (sel) {
            const r = studio.rectOf(sel, es);
            const on = this.shown(sel);
            if (!on) this._dashed(P.x + r.x, P.y + r.y, r.w, r.h);
            cv.strokeRoundRect(P.x + r.x - 4, P.y + r.y - 4, r.w + 8, r.h + 8, 8, 3, on ? BLUE : DIM);
            const tag = short(sel.title) + (on ? '' : ' (off)');
            const tw = cv.textWidth(tag, 18, { font: 'bold' }) + 16;
            const ty = r.y + r.h + 40 < P.h ? P.y + r.y + r.h + 8 : P.y + Math.max(0, r.y - 34);
            const tx = clamp(P.x + r.x - 4, P.x, P.x + P.w - tw);
            cv.roundRect(tx, ty, tw, 26, 6, on ? BLUE : [70, 78, 92, 255]);
            cv.text(tag, tx + 8, ty + 19, 18, WH, { font: 'bold' });
        }
        // items: drag to move (the selected one first), a switch on each
        pills.slice().sort((a, b) => (a.it === sel) - (b.it === sel)).forEach((p) => {
            const it = p.it, r = p.r;
            this._hitAdd('preview', P.x + r.x, P.y + r.y, Math.max(40, r.w), Math.max(32, r.h), {
                tap: () => this.select(it),
                drag: () => this._dragItem(it),
            });
        });
        pills.forEach((p) => {
            const x = P.x + p.r.x + 4, y = P.y + p.r.y + 4;
            this.cv.roundRect(x, y, 46, 24, 12, p.on ? [46, 160, 90, 235] : [70, 80, 96, 235]);
            this.cv.strokeRoundRect(x, y, 46, 24, 12, 1.5, [255, 255, 255, 200]);
            this.cv.circle(p.on ? x + 34 : x + 12, y + 12, 8.5, WH);
            this._hitAdd('preview', x - 6, y - 6, 58, 36, { tap: () => this.toggleItem(p.it) });
        });
        cv.strokeRoundRect(P.x, P.y, P.w, P.h, 14, 1.5, LINE);
        if (this.hint) {
            const tw = cv.textWidth(this.hint, 16) + 20;
            cv.roundRect(P.x + 10, P.y + 10, tw, 28, 8, [0, 0, 0, 170]);
            cv.text(this.hint, P.x + 20, P.y + 30, 16, [255, 220, 120, 255]);
        }
    }

    _dashed(x, y, w, h) {
        const c = [200, 210, 225, 200];
        for (let i = 0; i < w; i += 14) { this.cv.fillRect(x + i, y, Math.min(8, w - i), 2, c); this.cv.fillRect(x + i, y + h, Math.min(8, w - i), 2, c); }
        for (let i = 0; i < h; i += 14) { this.cv.fillRect(x, y + i, 2, Math.min(8, h - i), c); this.cv.fillRect(x + w, y + i, 2, Math.min(8, h - i), c); }
    }

    /** Dragging an item in the picture: its X / Y (8 / 4 px steps plus the 1 px fine nudge for gauges). */
    _dragItem(it) {
        this.select(it);
        const s = this.values();
        const k = (f) => 'mw_' + it.id + '_' + f;
        const es = mapGauges.effective(s);
        if (it.kind === 'gauge' && es !== s && Object.prototype.hasOwnProperty.call(es, k('x'))) {
            this.hint = 'Paired with another bar: move that one, or set "Pair with" to None';
            this.mark('preview');
            return { end: () => { this.hint = ''; this.mark('preview'); } };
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

    _paintChips() {
        const cv = this.cv;
        const C = CHIPS;
        cv.fillRect(C.x - 8, C.y - 6, W - C.x + 8, H - C.y + 6, BG);
        const it = this.curItem();
        const ks = this.chips(it);
        if (!it || !ks.length) return;
        const stepper = this.editing && this.zone === 'chips';
        const avail = C.w - (stepper ? STEPPER_W + 10 : 0);
        const widths = ks.map((k) => Math.max(108, this.cv.textWidth(valueText(this.item(k), this.val(k), true), 20, { font: 'bold' }) + 32));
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
            cv.roundRect(x, C.y + 8, w, 76, 12, ed ? [30, 58, 96, 255] : foc ? CARD_HI : CARD);
            if (foc) cv.strokeRoundRect(x, C.y + 8, w, 76, 12, ed ? 2.5 : 2, BLUE);
            const f2 = k.slice(('mw_' + it.id + '_').length);
            cv.text((CHIP_NAMES[f2] || f2).toUpperCase(), x + 14, C.y + 34, 14, ed ? [170, 205, 245, 255] : DIM, { font: 'bold', spacing: 1 });
            cv.text(valueText(this.item(k), this.val(k), true), x + 14, C.y + 68, 20, WH, { font: 'bold' });
            const idx = i;
            this._hitAdd('chips', x, C.y + 8, w, 76, {
                tap: () => {
                    const item = this.item(k);
                    this.zone = 'chips';
                    if (item && item.type === 'bool') { this.focus.chips = idx; this.set(k, !this.val(k), true); return; }
                    if (this.focus.chips === idx && this.editing) this._endEdit();
                    else { this.focus.chips = idx; this.editing = true; this.markAll(); }
                },
            });
            x += w + 10;
        }
        if (stepper) this._stepper(C.x + C.w - STEPPER_W, C.y + 8, 76, 'chips');
        cv.text(stepper ? 'Turn the knob or tap - / + to change, push to keep'
            : (this.zone === 'chips' ? 'Push to change the chosen setting  |  tilt right: back to the tabs' : 'Push on a row (or tilt right) for its settings  |  tilt down: on / off'),
        C.x, H - 4, 14, DIM);
        cv.text('LIVE picture: tap a switch to show / hide, drag to move, two fingers to size', C.x + C.w, H - 4, 14, DIM, { align: 'right' });
    }

    _stepper(x, y, h, zone) {
        const cv = this.cv;
        [['-', -1], ['+', 1]].forEach((b, i) => {
            const bx = x + i * (STEPPER_W / 2 + 4);
            const bw = STEPPER_W / 2 - 4;
            cv.roundRect(bx, y, bw, h, 12, [30, 58, 96, 255]);
            cv.text(b[0], bx + bw / 2, y + h / 2 + 12, 34, WH, { font: 'bold', align: 'center' });
            this._hitAdd(zone, bx, y, bw, h, { tap: () => this._edit(b[1]) });
        });
    }

    _paintSettings() {
        const cv = this.cv;
        const R = WIDE;
        const rows = this.rows();
        const per = Math.floor((R.h - 16) / SET_ROW_H);
        this._keepVisible(rows.length, per);
        cv.fillRect(R.x - 8, 0, W - R.x + 8, H, BG);
        cv.roundRect(R.x, R.y, R.w, R.h, 14, CARD);
        for (let i = 0; i < per && this.scroll.list + i < rows.length; i++) {
            const idx = this.scroll.list + i;
            const r = rows[idx];
            const y = R.y + 8 + i * SET_ROW_H;
            const foc = idx === this.focus.list;
            const ed = foc && this.editing;
            if (foc) {
                cv.roundRect(R.x + 10, y, R.w - 20, SET_ROW_H - 6, 10, ed ? [30, 58, 96, 255] : CARD_HI);
                if (this.zone === 'list') cv.strokeRoundRect(R.x + 10, y, R.w - 20, SET_ROW_H - 6, 10, 2, BLUE);
            }
            const right = R.x + R.w - 30 - (ed ? STEPPER_W + 16 : 0);
            if (r.type === 'action') {
                cv.text(r.title, R.x + 28, y + 38, 22, WH, { font: 'bold' });
                cv.text('>', right, y + 40, 30, DIM, { align: 'right', font: 'bold' });
                this._hitAdd('list', R.x, y, R.w, SET_ROW_H - 6, { tap: () => { this.focus.list = idx; this.emit('action', r.id); } });
                continue;
            }
            const item = this.item(r.key);
            cv.text(item.label, R.x + 28, y + 38, 21, WH, { font: 'bold' });
            if (item.type === 'bool') {
                this._switch(right - 52, y + 15, !!this.val(r.key));
            } else {
                const t = valueText(item, this.val(r.key));
                cv.text(ed ? '<  ' + t + '  >' : t, right, y + 38, 20, ed ? WH : DIM, { align: 'right', font: ed ? 'bold' : 'label' });
            }
            if (ed) this._stepper(R.x + R.w - 18 - STEPPER_W, y + 4, SET_ROW_H - 14, 'list');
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

/* ---- the renderer connection ---- */
const PIXMAP = 1;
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
        // 0.9.44: the HMI drives the page through its hidden buttons (proxyFocus / proxyPress); the car's knob
        // messages only turn a value while one is being changed (its other buttons are hidden then, so the HMI's
        // focus stays put)
        this.ccu = new FrontCcu({
            knob: (n) => { if (this.editor.editing) this.knob(n); },
            press: () => {},
            tilt: () => {},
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

    start() {
        if (this.gpu) return;
        let Client = this.Client;
        if (!Client) {
            try { Client = require('./lib/gpu/mgu_render_client').RenderClient; } catch (e) { this.log.warn('gpu menu: ' + e); return; }
        }
        const gpu = this.gpu = new Client(this.appId, this.log);
        gpu.on('ready', (screen, info) => this._ready(info));
        gpu.on('close', () => this._setMode(null));
        gpu.on('tick', () => this._frame());
        gpu.on('touch', (phase, x, y) => this.editor.touch(phase, x, y) || this._kick());
        gpu.on('finger', (phase, id, x, y) => this._finger(phase, id, x, y));
        gpu.on('closed', () => { this.on_ = false; });
        gpu.on('state', (st) => {
            // back on screen after a popup / the HMI's own page: the whole picture again
            if (st && st.onScreen && this.on_) { this.uploadedAll = false; this.editor.markAll(); this._frame(true); }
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
        if (info && info.pixmap !== false) {
            if (info.modes.indexOf('embed') >= 0 && info.embedBox && info.embedBox.w > 0) mode = 'embed';
            else if (info.modes.indexOf('layer') >= 0) mode = 'layer';
        }
        if (mode) {
            const box = mode === 'embed' ? info.embedBox : info.appArea;
            const scale = Math.min(box.w / W, box.h / H);
            this.scale = scale;
            this.gpu.mode(mode);
            this.gpu.place({ x: box.x, y: box.y, w: box.w, h: box.h, scale, ox: (box.w / scale - W) / 2, oy: (box.h / scale - H) / 2 });
            this.gpu.pixmap(PIXMAP, W, H, 'rgbx', 'linear');
            this.useFingers = !!info.fingers;
            this.gpu.fingers(this.useFingers);
            this.log.info('gpu menu: ' + mode + ' ' + box.w + 'x' + box.h + ' at ' + box.x + ',' + box.y + ' scale ' + scale.toFixed(3));
        } else {
            this.log.info('gpu menu: the renderer has no mode for it; RHMI menus');
        }
        this.editor.markAll();
        this.uploadedAll = false;
        this._setMode(mode);
    }

    _setMode(mode) {
        this.mode = mode;
        this.emit('mode', mode);
        this._update();
    }

    /** The HMI page that holds the drawing (main.js: its state's visibility). host 1 = EDITOR, 2 = EDITOR_ITEM. */
    visible(on, host) {
        const h = host || 1;
        this.hosts[h] = !!on;
        if (on) this.hostFocus[h] = true;
        if (on && h === 2) { this.editor.zone = 'chips'; this.editor.editing = false; }
        if (on && h === 1 && !this.hosts[2] && this.editor.zone === 'chips') { this.editor.zone = 'list'; this.editor.editing = false; }
        this.pageVisible = !!(this.hosts[1] || this.hosts[2]);
        if (on) { this.editor.markAll(); this.uploadedAll = false; }
        this.syncProxies();
        this._update();
    }

    /** The HMI's focus on a host page (a popup, the header menu or another app takes it). */
    focus(on, host) {
        this.hostFocus[host || 1] = !!on;
        if (on) { this.editor.markAll(); this.uploadedAll = false; }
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
        if (!on) return;
        this.lastProxy[host] = i;
        if (!this.editor.editing) this.editor.focusRing(host, i);
        this.syncProxies();
        this._kick();
    }

    proxyPress(host, i) {
        const e = this.editor;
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
        if (on) {
            this.uploadedAll = false;
            this._frame(true);
            this.gpu.show(true);
            // a frame at least once a second (as the kit's apps do): the HMI may have shown its own page meanwhile
            this.keepalive = setInterval(() => { if (Date.now() - this.sentAt > 900) this._frame(true); }, 450);
            // the picture of the map area is live (the gauges move with the car)
            // only when the renderer sent the cluster something new (0.9.43: no repaint of an unchanged picture)
            this.live = setInterval(() => {
                const r = this.editor.renderer, sent = r ? r.bytesSent : 0;
                if (!this.editor.isItems() || sent === this.liveSent) return;
                this.liveSent = sent;
                this.editor.mark('preview');
                this._kick();
            }, 1000);
        } else {
            this.gpu.show(false);
            this.ccu.last = null;
            this.editor.flush();
        }
    }

    _kick() {
        if (this.editing_ !== this.editor.editing) { this.editing_ = this.editor.editing; this.syncProxies(); }
        if (this.on_ && this.gpu && !this.gpu.waiting) this._frame();
    }

    /** Paints what changed, sends those regions and a frame that draws the page. */
    _frame(force) {
        if (!this.on_ || !this.gpu) return;
        const e = this.editor;
        if (!this.uploadedAll) e.markAll();
        const rects = e.paint();
        if (!rects.length && !force) return;
        let rs;
        if (!this.uploadedAll || !this.prev) {
            rs = [{ x: 0, y: 0, w: W, h: H }];
            this.prev = Buffer.from(e.cv.d);
        } else {
            rs = changedRects(e.cv.d, this.prev, rects);
        }
        this.uploadedAll = true;
        if (rs.length) this.gpu.pixels(PIXMAP, rs, e.cv.d);
        else if (!force) return;
        const op = require('./lib/gpu/mgu_render_client').imageOp(PIXMAP, 0, 0, W, H, 0);
        this.gpu.frameWords(op);
        this.sentAt = Date.now();
    }

    /* the controller: FrontCcu calls these */
    knob(steps) { this.editor.knob(steps); this._kick(); }
    press() { this.editor.press(); this._kick(); }
    tilt(dir) { this.editor.tilt(dir); this._kick(); }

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

module.exports = { Editor, GpuMenu, FrontCcu, changedRects, valueText, stepValue, TABS, W, H, PREV, CHIPS, LIST, RAIL, WIDE };
