'use strict';
/**
 * designer.js - cluster-plus-tuned 0.9.50: the drawn map-widget designer on the head unit (kit/, record.js).
 *
 * The page: a picture of the map with every widget (a line as long, thick and turned as the bar) on the left, the
 * picked widget's controls on the right. Nothing is dragged: every change is a press, for touch and the iDrive knob
 * alike (kit cv.target). The cluster shows the real gauges live while the page is open, so this picture only has to
 * say which is which.
 *
 *   Designer   the layout and what a press does (no drawing; the tests drive it)
 *   draw(cv, t, d, G, P)   the page (1600 x 520)
 *
 * Strict Node 8.16.2 (ES2017).
 */
const MG = require('./map_gauges');
const W = require('./widgets');
const { FAMILY } = require('./design');

const BAR_IDS = MG.GAUGES.filter((g) => g.kind === 'bar').map((g) => g.id);
const NAMES = {};
MG.GAUGES.forEach((g) => { NAMES[g.id] = g.title.replace(/^Gauge: /, ''); });
const FAM = {
    g_brake: 'brake', g_regen: 'energy', g_power: 'drive', g_oil: 'thermal', g_cool: 'thermal', g_gbx: 'thermal', g_btemp: 'thermal',
    g_soc: 'electric', g_rpm: 'shift', g_hvkw: 'balance', g_pedal: 'drive', g_torque: 'drive', g_boost: 'drive', g_glat: 'balance',
    g_glong: 'balance', g_iat: 'thermal', g_v12: 'electric', g_erange: 'electric', g_front: 'drive', g_rear: 'drive',
};
const famCol = (id) => { const f = FAMILY[FAM[id] || 'drive']; return f.ramp ? f.ramp[1] : f.left || '#e8edf3'; };
const fade = (hex, a) => { const h = String(hex).replace('#', ''); return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16), Math.round(a * 255)]; };
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/** The starting layout: the four gauges of the slots' default, as free widgets along the cutout. */
const STARTER = [
    { g: 'g_power', x: 192, y: 196, len: 200, thick: 20, angle: -56, label: 'along' },
    { g: 'g_brake', x: 196, y: 306, len: 200, thick: 20, angle: 52, label: 'along' },
    { g: 'g_soc', x: 716, y: 30, len: 200, thick: 20, angle: 28, label: 'along' },
    { g: 'g_hvkw', x: 784, y: 462, len: 200, thick: 20, angle: -48, label: 'along' },
];

class Designer {
    /** opts: { layout (array or null), save(list), changed(list) } */
    constructor(opts) {
        this.o = opts || {};
        this.list = (Array.isArray(this.o.layout) ? this.o.layout : STARTER).map(W.normalize).filter(Boolean);
        this.sel = this.list.length ? 0 : -1;
        this.fine = false;
        this.note = '';
        this.ver = 0;
    }
    cur() { return this.sel >= 0 ? this.list[this.sel] : null; }
    /** Every widget where the cluster really shows it (0.9.52). */
    _settle() {
        this.list = this.list.map(W.normalize).filter(Boolean);
        this.list.forEach((w) => { const o = W.overflow(w); w.x += o.dx; w.y += o.dy; });
        this.list = this.list.map(W.normalize).filter(Boolean);
    }
    _commit(note) {
        this._settle();
        if (this.sel >= this.list.length) this.sel = this.list.length - 1;
        this.ver++;
        this.note = note || '';
        if (this.o.changed) this.o.changed(this.list, this.ver);
        if (this.o.save) this.o.save(this.list);
    }
    pick(i) { if (i >= 0 && i < this.list.length) { this.sel = i; this.note = ''; } }
    next(d) { if (this.list.length) this.pick((this.sel + d + this.list.length) % this.list.length); }
    /** A gauge not on the map yet, near the middle; null when every gauge is used. */
    add() {
        const used = new Set(this.list.map((w) => w.g));
        const g = BAR_IDS.find((id) => !used.has(id));
        if (!g) { this.note = 'Every gauge is on the map already'; return null; }
        this.list.push({ g, x: 440, y: 240, len: 200, thick: 20, angle: 0, label: 'inline' });
        this.sel = this.list.length - 1;
        this._commit('Added ' + NAMES[g]);
        return g;
    }
    remove() {
        const w = this.cur();
        if (!w) return;
        this.list.splice(this.sel, 1);
        this._commit('Removed ' + NAMES[w.g]);
    }
    /** Another value for the picked widget (one not used yet), d = +1 / -1 through the list. */
    gauge(d) {
        const w = this.cur();
        if (!w) return;
        const used = new Set(this.list.map((x) => x.g));
        let i = BAR_IDS.indexOf(w.g);
        for (let n = 0; n < BAR_IDS.length; n++) {
            i = (i + d + BAR_IDS.length) % BAR_IDS.length;
            if (!used.has(BAR_IDS[i])) { w.g = BAR_IDS[i]; this._commit(); return; }
        }
        this.note = 'Every gauge is on the map already';
    }
    look() {
        const w = this.cur();
        if (!w) return;
        // 0.9.52: back to a bar, its text as before (kept per gauge), else along a slanted bar
        if (!this.barLabel) this.barLabel = {};
        if (w.look === 'arc') { w.look = 'bar'; w.bend = 0; w.label = this.barLabel[w.g] || (w.angle % 180 !== 0 ? 'along' : 'inline'); }
        else { this.barLabel[w.g] = w.label; w.look = 'arc'; w.bend = 180; w.label = 'below'; }
        this._commit();
    }
    label() {
        const w = this.cur();
        if (!w) return;
        const L = W.LABELS;
        w.label = L[(L.indexOf(w.label) + 1) % L.length];
        this._commit();
    }
    move(dx, dy) {
        const w = this.cur();
        if (!w) return;
        const s = this.fine ? 1 : 8, x0 = w.x, y0 = w.y;
        w.x += dx * s; w.y += dy * s;
        this._commit();
        const c = this.cur();
        if (c && c.x === x0 && c.y === y0) this.note = 'At the edge of the map';
    }
    /** f: angle | len | thick | bend; d: +1 / -1 (fine: smaller steps) */
    step(f, d) {
        const w = this.cur();
        if (!w) return;
        const st = { angle: this.fine ? 1 : 5, len: this.fine ? 2 : 10, thick: 2, bend: this.fine ? 2 : 10 }[f];
        if (f === 'bend' && w.look !== 'arc') { this.note = 'Bend is for an arc: press Look first'; return; }
        w[f] = (w[f] || 0) + d * st;
        if (f === 'angle') { if (w.angle > 180) w.angle -= 360; if (w.angle < -180) w.angle += 360; }
        this._commit();
    }
    toggleFine() { this.fine = !this.fine; }
}

/* ---------- the page ---------- */
const MAPX = 24, MAPY = 60, SC = 0.72, MW = Math.round(MG.MAP_W * SC), MH = Math.round(MG.MAP_H * SC);

/** The widget's line on the picture: its path's points on the page, and the line's width. */
function linePts(w) {
    const p = MG.makePath(w.len, w.angle, w.look === 'arc' ? w.bend : 0);
    return p.pts.map((q) => [MAPX + (w.x + q[0]) * SC, MAPY + (w.y + q[1]) * SC]);
}

function draw(cv, t, d, G, P) {
    // the map
    cv.roundRect(MAPX, MAPY, MW, MH, 18, [14, 30, 48, 255]);
    cv.strokeRoundRect(MAPX, MAPY, MW, MH, 18, 1.5, [90, 130, 170, 200]);
    // the cutout's edges (where the slots sit), faint
    Object.keys(MG.EDGES).forEach((e) => {
        const E = MG.EDGES[e], a = E.a * Math.PI / 180, L = 200;
        cv.line(MAPX + E.x * SC, MAPY + E.y * SC, MAPX + (E.x + Math.cos(a) * L) * SC, MAPY + (E.y + Math.sin(a) * L) * SC, 1, [120, 160, 200, 70]);
    });
    d.list.forEach((w, i) => {
        const pts = linePts(w), on = i === d.sel, col = famCol(w.g);
        const width = Math.max(3, w.thick * SC);
        if (on) cv.polyline(pts, width + 8, [255, 255, 255, 90]);
        cv.polyline(pts, width, on ? col : fade(col, 0.55));
        const p0 = pts[0];
        cv.circle(p0[0], p0[1], on ? 6 : 4, on ? '#ffffff' : [200, 210, 222, 160]);
        // a press on the line picks it
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        pts.forEach((q) => { x0 = Math.min(x0, q[0]); y0 = Math.min(y0, q[1]); x1 = Math.max(x1, q[0]); y1 = Math.max(y1, q[1]); });
        cv.target(x0 - 14, y0 - 14, x1 - x0 + 28, y1 - y0 + 28, () => d.pick(i), 'w' + i);
        const mid = pts[Math.floor(pts.length / 2)];
        cv.text((i + 1) + ' ' + NAMES[w.g], mid[0], mid[1] - width / 2 - 8, 18, on ? t.text : t.dim, { font: 'bold', align: 'center' });
    });
    // the controls
    const x = MAPX + MW + 24, cw = 1600 - 24 - x, w = d.cur();
    const row = (y, items) => P.actions(cv, t, x, y, cw, 52, items);
    const title = w ? (d.sel + 1) + ' of ' + d.list.length + ': ' + NAMES[w.g] : 'No widgets';
    cv.text(P.fit(cv, title, 28, cw, { font: 'bold' }), x, MAPY + 26, 28, t.text, { font: 'bold' });
    const sub = w ? cap(w.look) + ', ' + w.len + ' px long, ' + w.thick + ' px thick, ' + w.angle + ' deg' + (w.look === 'arc' ? ', bend ' + w.bend : '') + ', text ' + w.label : '';
    cv.text(P.fit(cv, sub, 20, cw), x, MAPY + 56, 20, t.dim);
    let y = MAPY + 72;
    row(y, [{ label: '<', run: () => d.next(-1), key: 'prev' }, { label: '>', run: () => d.next(1), key: 'next' },
        { label: 'Add', run: () => d.add(), key: 'add' }, { label: 'Remove', run: () => d.remove(), key: 'rm', confirm: true }]); y += 62;
    if (w) {
        row(y, [{ label: 'Gauge <', run: () => d.gauge(-1), key: 'g-' }, { label: 'Gauge >', run: () => d.gauge(1), key: 'g+' },
            { label: w.look === 'arc' ? 'Make bar' : 'Make arc', run: () => d.look(), key: 'look' }, { label: 'Text', run: () => d.label(), key: 'lab' }]); y += 62;
        row(y, [{ label: '<', run: () => d.move(-1, 0), key: 'ml' }, { label: '>', run: () => d.move(1, 0), key: 'mr' },
            { label: '^', run: () => d.move(0, -1), key: 'mu' }, { label: 'v', run: () => d.move(0, 1), key: 'md' },
            { label: d.fine ? 'Fine' : 'Coarse', run: () => d.toggleFine(), key: 'fine', primary: d.fine }]); y += 62;
        row(y, [{ label: 'Turn -', run: () => d.step('angle', -1), key: 'a-' }, { label: 'Turn +', run: () => d.step('angle', 1), key: 'a+' },
            { label: 'Shorter', run: () => d.step('len', -1), key: 'l-' }, { label: 'Longer', run: () => d.step('len', 1), key: 'l+' }]); y += 62;
        row(y, [{ label: 'Thinner', run: () => d.step('thick', -1), key: 't-' }, { label: 'Thicker', run: () => d.step('thick', 1), key: 't+' },
            { label: 'Bend -', run: () => d.step('bend', -1), key: 'b-' }, { label: 'Bend +', run: () => d.step('bend', 1), key: 'b+' }]); y += 62;
    }
    // the buttons are drawn only where the kit runs the screen (the Store's renderer); elsewhere say so
    if (!cv.own) cv.text(P.fit(cv, 'The designer needs the Store renderer (mgu-render)', 22, cw), x, MAPY + 120, 22, t.warn || t.dim);
    P.note(cv, t, x, 506, cw, d.note || 'Changes show on the cluster at once and are saved by themselves.');
}

module.exports = { Designer, draw, linePts, STARTER, NAMES, BAR_IDS };
