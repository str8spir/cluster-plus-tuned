'use strict';

/**
 * layout_studio.js - cluster-plus-tuned: a drawn screen on the centre display for placing the map-area
 * gauges and readouts. Left: the cluster's 1088x480 map area with every item where it sits, painted from
 * the same images the cluster gets. Right: the selected item, enlarged, with its settings.
 *
 * Bar buttons (app.json screen STUDIO): Next, Left, Right, Up, Down, Step (8 px / 1 px / size / angle / edge), Show,
 * Options. A bar paired with another (map_gauges.js effective) moves with it: its arrows change the distance.
 */

const { Canvas } = require('./lib/canvas');
const mapWidgets = require('./map_widgets');
const mapGauges = require('./map_gauges');

const W = 1600, H = 520;
const MX = 12, MY = 20;                     // map area on the screen, 1:1
const PX = MX + mapGauges.MAP_W + 18;       // side panel
const PW = W - PX - 12;
const MODES = ['move', 'fine', 'size', 'angle', 'edge', 'label', 'value'];

const BLUE = [61, 155, 255, 255];
const WHITE = [240, 244, 250, 255];
const DIM = [140, 150, 165, 255];
const FAINT = [255, 255, 255, 60];

function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
function num(v, d) { const n = Number(v); return isFinite(n) ? n : d; }

function items() {
    const out = [];
    mapGauges.GAUGES.forEach((g) => out.push({ kind: 'gauge', id: g.id, title: g.title, spec: g, layer: 'mw_' + g.id }));
    mapWidgets.WIDGETS.forEach((w) => out.push({ kind: 'widget', id: w.id, title: w.title, spec: w, layer: 'mw_' + w.id }));
    return out;
}

/** Where an item sits (map pixels), from the settings alone. */
function rectOf(it, s) {
    if (it.kind === 'gauge') return mapGauges.gaugeRect(it.spec, s, mapGauges.geometry(it.spec, s));
    return mapWidgets.widgetRect(it.spec, s);
}

function shownOf(it, s) {
    return it.kind === 'gauge' ? mapGauges.isShown(it.spec, s) : mapWidgets.isShown(it.spec, s);
}

/** Alpha-blend src (a Canvas) scaled into dst at x, y, w, h (bilinear, so small sizes stay readable). */
function blit(dst, src, x, y, w, h) {
    if (!src || !src.w || !src.h || w < 1 || h < 1) return;
    const sw = src.w, sh = src.h, sd = src.d;
    const x0 = Math.max(0, Math.floor(x)), x1 = Math.min(dst.w, Math.ceil(x + w));
    const y0 = Math.max(0, Math.floor(y)), y1 = Math.min(dst.h, Math.ceil(y + h));
    const kx = sw / w, ky = sh / h;
    const c = [0, 0, 0, 0];
    for (let py = y0; py < y1; py++) {
        const sy = clamp((py + 0.5 - y) * ky - 0.5, 0, sh - 1);
        const iy = Math.floor(sy), fy = sy - iy, iy1 = Math.min(sh - 1, iy + 1);
        for (let px = x0; px < x1; px++) {
            const sx = clamp((px + 0.5 - x) * kx - 0.5, 0, sw - 1);
            const ix = Math.floor(sx), fx = sx - ix, ix1 = Math.min(sw - 1, ix + 1);
            const a = (iy * sw + ix) * 4, b = (iy * sw + ix1) * 4, e = (iy1 * sw + ix) * 4, f = (iy1 * sw + ix1) * 4;
            const wa = (1 - fx) * (1 - fy), wb = fx * (1 - fy), we = (1 - fx) * fy, wf = fx * fy;
            const al = sd[a + 3] * wa + sd[b + 3] * wb + sd[e + 3] * we + sd[f + 3] * wf;
            if (al < 1) continue;
            for (let k = 0; k < 3; k++) {
                c[k] = (sd[a + k] * sd[a + 3] * wa + sd[b + k] * sd[b + 3] * wb + sd[e + k] * sd[e + 3] * we + sd[f + k] * sd[f + 3] * wf) / al;
            }
            c[3] = 255;
            dst._blend(px, py, c, al / 255);
        }
    }
}

/** Sorin's photo of the G05 cluster's map area (2026-12-16), cropped to the 1088 x 480 map slot: the real cutout. */
let backdrop;
function photoBackdrop() {
    if (backdrop !== undefined) return backdrop;
    backdrop = null;
    try {
        const img = require('./image_decode').decodeImage(require('fs').readFileSync(require('path').join(__dirname, 'map_backdrop.jpg')));
        if (img && img.w && img.h) {
            const c = new Canvas(img.w, img.h);
            c.d.set(img.rgba.subarray(0, c.d.length));
            backdrop = c;
        }
    } catch (e) { backdrop = null; }
    return backdrop;
}

/** The map area behind the gauges: the photo of the real cluster, else a dark stand-in with a few streets. */
function paintMapBackdrop(cv) {
    const w = mapGauges.MAP_W, h = mapGauges.MAP_H;
    const ph = photoBackdrop();
    if (ph) { blit(cv, ph, MX, MY, w, h); cv.strokeRoundRect(MX, MY, w, h, 18, 2, [60, 70, 86, 255]); return; }
    cv.roundRect(MX, MY, w, h, 18, [14, 18, 24, 255]);
    const road = [30, 38, 50, 255];
    [[0.05, 0.78, 0.98, 0.62], [0.18, 0.0, 0.36, 1.0], [0.62, 0.0, 0.7, 1.0], [0.0, 0.3, 1.0, 0.38], [0.82, 0.0, 0.92, 1.0]].forEach((r) => {
        cv.line(MX + r[0] * w, MY + r[1] * h, MX + r[2] * w, MY + r[3] * h, 9, road);
    });
    cv.stroke([[MX + 0.36 * w, MY + h], [MX + 0.33 * w, MY + 0.56 * h], [MX + 0.5 * w, MY + 0.42 * h], [MX + 0.66 * w, MY + 0.3 * h]], 7, [42, 108, 200, 255]);
    cv.circle(MX + 0.36 * w, MY + h - 40, 11, [61, 155, 255, 255]);
    cv.strokeRoundRect(MX, MY, w, h, 18, 2, [60, 70, 86, 255]);
}

class LayoutStudio {
    /** opts: { settings, renderer, log } */
    constructor(opts) {
        this.settings = opts.settings;
        this.renderer = opts.renderer;
        this.log = opts.log || console;
        this.items = items();
        this.sel = 0;
        this.mode = 'move';
        this.cv = new Canvas(W, H);
    }

    current() { return this.items[this.sel]; }

    next(d) {
        const n = this.items.length;
        this.sel = ((this.sel + (d || 1)) % n + n) % n;
    }

    cycleMode() { this.mode = MODES[(MODES.indexOf(this.mode) + 1) % MODES.length]; }

    toggleShow() {
        const it = this.current();
        this.settings.set('mw_' + it.id + '_show', !shownOf(it, this.settings.values), 'studio');
    }

    /** One press of an arrow: dx, dy in -1, 0, 1. */
    nudge(dx, dy) {
        const it = this.current();
        const s = this.settings.values;
        const set = (k, v) => { if (s[k] !== v) this.settings.set(k, v, 'studio'); };
        const k = (f) => 'mw_' + it.id + '_' + f;
        if (this.mode === 'edge') {
            // bar gauges: Left / Right walk the edge presets (map_gauges.js EDGES)
            if (it.kind !== 'gauge' || it.spec.kind !== 'bar') return;
            const ids = mapGauges.EDGE_IDS.filter((e) => e !== 'free');
            const cur = ids.indexOf(s[k('edge')]);
            let nxt = s[k('edge')];
            if (dx || cur < 0) {
                const d = dx || 1;
                nxt = ids[((cur < 0 ? (d > 0 ? -1 : 0) : cur) + d + ids.length) % ids.length];
                set(k('edge'), nxt);
            } else {
                // Up / Down: the lane, stacking bars along the same edge (Down = further in)
                set(k('lane'), clamp(Math.round(num(s[k('lane')], 0)) + dy, 0, 3));
            }
            // without main.js's listener (tests, bench) apply it here too
            const patch = mapGauges.edgePatch(it.spec, nxt, s, Boolean(dx || cur < 0));
            if (patch) Object.keys(patch).forEach((pk) => set(pk, patch[pk]));
            return;
        }
        const es = mapGauges.effective(s);
        const paired = it.kind === 'gauge' && es !== s && Object.prototype.hasOwnProperty.call(es, k('x'));
        if (this.mode === 'label' || this.mode === 'value') {
            // bar gauges: the label or the value on its own, 2 px a press (the bar stays put)
            if (it.kind !== 'gauge' || it.spec.kind !== 'bar') return;
            const f = this.mode === 'label' ? 'l' : 'v';
            if (dx) set(k(f + 'x'), clamp(Math.round(num(s[k(f + 'x')], 0) / 2) * 2 + dx * 2, -80, 80));
            if (dy) set(k(f + 'y'), clamp(Math.round(num(s[k(f + 'y')], 0) / 2) * 2 + dy * 2, -80, 80));
            return;
        }
        if (this.mode === 'angle') {
            if (it.kind !== 'gauge' || it.spec.kind === 'ramp') return;
            const d = dx || dy;
            let a = Math.round(num(s[k('angle')], 0) / 5) * 5 + d * 5;
            if (a > 180) a -= 360;
            if (a < -180) a += 360;
            set(k('angle'), a);
            return;
        }
        if (paired && this.mode !== 'size') {
            // a paired bar follows its partner: the arrows set the distance between the two
            const d = dx || dy;
            set(k('gap'), clamp(Math.round(num(s[k('gap')], 28) / 4) * 4 + d * (this.mode === 'fine' ? 4 : 8), -80, 80));
            return;
        }
        if (this.mode === 'size') {
            const d = dx || -dy;
            set(k('size'), clamp(Math.round(num(s[k('size')], 100) / 10) * 10 + d * 10, 50, 200));
            return;
        }
        const fine = this.mode === 'fine' && it.kind === 'gauge';
        const axis = (dir, f, ff, step, def, max) => {
            if (!dir) return;
            const base = num(s[k(f)], def);
            if (!fine) {
                set(k(f), clamp(Math.round(base / step) * step + dir * step, 0, max));
                return;
            }
            // 1 px: the coarse step plus the fine nudge (-8..8) together
            const want = clamp(base + num(s[k(ff)], 0) + dir, 0, max);
            const coarse = clamp(Math.round(want / step) * step, 0, max);
            set(k(f), coarse);
            set(k(ff), clamp(want - coarse, -8, 8));
        };
        axis(dx, 'x', 'fx', 8, it.spec.x, mapGauges.MAP_W);
        axis(dy, 'y', 'fy', 4, it.spec.y, mapGauges.MAP_H);
    }

    /** The image of a live layer, if the renderer has painted it. */
    _layer(it) {
        const L = this.renderer && this.renderer.layers && this.renderer.layers[it.layer];
        return L && L.cv && L.visible ? L : null;
    }

    draw() {
        const cv = this.cv;
        const s = this.settings.values;
        const es = mapGauges.effective(s);
        cv.clear([6, 8, 11, 255]);
        paintMapBackdrop(cv);
        const sel = this.current();
        const mapMode = s.clusterSlotMode;
        let selRect = null;
        this.items.forEach((it) => {
            const on = shownOf(it, s);
            const r = rectOf(it, es);
            if (it === sel) selRect = r;
            const L = this._layer(it);
            if (on && L) blit(cv, L.cv, MX + r.x, MY + r.y, r.w, r.h);
            else if (on) cv.strokeRoundRect(MX + r.x, MY + r.y, r.w, r.h, 6, 1.5, FAINT);
        });
        if (selRect) {
            const r = selRect;
            const on = shownOf(sel, s);
            cv.strokeRoundRect(MX + r.x - 4, MY + r.y - 4, r.w + 8, r.h + 8, 8, 3, on ? BLUE : DIM);
            const tag = sel.title;
            const tw = cv.textWidth(tag, 20, { font: 'bold' }) + 16;
            const ty = r.y > 34 ? MY + r.y - 34 : MY + r.y + r.h + 8;
            const tx = clamp(MX + r.x - 4, MX, MX + mapGauges.MAP_W - tw);
            cv.roundRect(tx, ty, tw, 26, 6, on ? BLUE : [70, 78, 92, 255]);
            cv.text(tag, tx + 8, ty + 20, 20, WHITE, { font: 'bold' });
        }
        this._panel(cv, sel, selRect, s, mapMode);
        return cv;
    }

    _panel(cv, it, r, s, mapMode) {
        const es = mapGauges.effective(s);
        let y = MY + 30;
        cv.text('LAYOUT STUDIO', PX, y, 22, DIM, { font: 'bold', spacing: 2 });
        y += 14;
        // tabs: gauges / readouts
        const tabs = [['gauge', 'Gauges'], ['widget', 'Readouts']];
        let tx = PX;
        tabs.forEach((t) => {
            const on = it.kind === t[0];
            const tw = cv.textWidth(t[1], 22, { font: 'bold' }) + 28;
            cv.roundRect(tx, y, tw, 36, 8, on ? BLUE : [28, 34, 44, 255]);
            cv.text(t[1], tx + 14, y + 26, 22, on ? WHITE : DIM, { font: 'bold' });
            tx += tw + 10;
        });
        const list = this.items.filter((x) => x.kind === it.kind);
        cv.text((list.indexOf(it) + 1) + ' / ' + list.length, PX + PW, y + 26, 20, DIM, { font: 'num', align: 'right' });
        y += 76;
        cv.text(it.title, PX, y, 30, WHITE, { font: 'bold' });
        y += 14;
        // enlarged preview
        const box = { x: PX, y, w: PW, h: 136 };
        cv.roundRect(box.x, box.y, box.w, box.h, 10, [18, 22, 30, 255]);
        const L = this._layer(it);
        const on = shownOf(it, s);
        if (L) {
            const k = Math.min(2, (box.w - 24) / L.cv.w, (box.h - 24) / L.cv.h);
            const w = L.cv.w * k, h = L.cv.h * k;
            blit(cv, L.cv, box.x + (box.w - w) / 2, box.y + (box.h - h) / 2, w, h);
        } else {
            const msg = !on ? 'Hidden: press Show' : (mapMode !== 'map_only' ? 'Shows in Center Map Area Only mode' : 'Shows while the map is on the cluster');
            cv.text(msg, box.x + box.w / 2, box.y + box.h / 2 + 8, 22, DIM, { font: 'label', align: 'center' });
        }
        y += box.h + 32;
        const row = (label, val, hi) => {
            cv.text(label, PX, y, 22, DIM, { font: 'label' });
            cv.text(val, PX + PW, y, 24, hi ? BLUE : WHITE, { font: 'num', align: 'right' });
            y += 30;
        };
        row('Show', on ? 'On' : 'Off', false);
        if (r) {
            row('Position', 'X ' + r.x + '   Y ' + r.y, this.mode !== 'size');
            row('Size', num(es['mw_' + it.id + '_size'], 100) + ' %', this.mode === 'size');
        }
        if (it.kind === 'gauge' && it.spec.kind !== 'ramp') {
            const lead = mapGauges.BY_ID[s['mw_' + it.id + '_pair']];
            row('Angle', num(es['mw_' + it.id + '_angle'], 0) + '°', this.mode === 'angle');
            if (lead && es !== s && Object.prototype.hasOwnProperty.call(es, 'mw_' + it.id + '_x')) row('Paired with', lead.title.replace(/^Gauge: /, '') + '  ' + num(s['mw_' + it.id + '_gap'], 28) + ' px', false);
        }
        const modeText = this.mode === 'move' ? 'Arrows move 8 px' : this.mode === 'fine'
            ? (it.kind === 'gauge' ? 'Arrows move 1 px' : 'Arrows move 8 px (readouts have no 1 px)')
            : this.mode === 'size' ? 'Arrows change the size'
            : this.mode === 'angle' ? 'Arrows turn it 5°'
            : (this.mode === 'label' || this.mode === 'value') ? (it.kind === 'gauge' && it.spec.kind === 'bar'
                ? ('Arrows move the ' + this.mode + ' 2 px  (' + num(s['mw_' + it.id + '_' + this.mode[0] + 'x'], 0) + ', ' + num(s['mw_' + it.id + '_' + this.mode[0] + 'y'], 0) + ')')
                : 'Only bar gauges have a separate label and value')
                : (it.spec.kind === 'bar' ? 'Edge: ' + (mapGauges.EDGE_LABELS[s['mw_' + it.id + '_edge']] || 'Left / Right pick one') + '  lane ' + (num(s['mw_' + it.id + '_lane'], 0) + 1)
                    : 'Edge presets are for the bar gauges');
        cv.roundRect(PX, y - 4, PW, 34, 8, [28, 34, 44, 255]);
        cv.text(modeText, PX + 12, y + 21, 20, WHITE, { font: 'label' });
    }
}

module.exports = { LayoutStudio, W, H, MX, MY, blit, items, rectOf, photoBackdrop };
