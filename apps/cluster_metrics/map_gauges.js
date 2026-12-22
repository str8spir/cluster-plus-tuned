'use strict';
/**
 * map_gauges.js - cluster-plus-tuned: graphic gauges for the map area (Center Map Area Only mode).
 *
 * Each gauge is its own cluster-render layer on the 1088x480 map slot, placed by its own settings like the map
 * widgets (map_widgets.js): mw_<id>_show / _x / _y / _size, plus
 *   _fx, _fy    a fine nudge, -8..+8 px, on top of the coarse 8 / 4 px X / Y steps
 *   _style      straight | curved   (bar gauges and the gear strip)
 *   _bend       curved: how far the bar turns end to end, -90..+90 degrees (+ bends down, - up)
 *   _angle      the direction at its start, -180..+180 degrees (0 = left to right, - climbs, 180 = right to
 *               left), for straight and curved alike (0.9.29)
 *   _anchor     tl | tr | bl | br: which corner of the gauge's box X / Y place (that corner stays put when
 *               the size or angle changes)
 *   _pair       none | another bar's id: drawn beside that bar, parallel (same angle, curve, size, corner),
 *   _gap        its distance from it, -80..+80 px across the bar (- = the other side)
 *   _edge       a preset that lays the bar along one side of the map's cut-out (EDGES)
 * so a bar can run along the edge of the map's cut-out, alone or as a pair.
 *
 * Gauges:
 *   bars    brake force (friction g), regen (kW), power (engine + electric kW, stacked), oil, coolant, gearbox oil,
 *           battery temperature, battery charge: a bar along a path with zone colours, a bright tip, the value
 *   gears   P R N D 1 2 3 4 5 6 7 8 along the same kind of path, the current gear lit and a highlight that glides
 *           between gears; blue while driving electric; in M (manual) the next gear blinks at the shift point
 *   ramp    the HUD ramp gauge (hud_ramp.js), small, on the map
 *
 * The path drawing uses the same per-pixel along / under field as hud_ramp.js (no seams on a curve).
 */
const hudRamp = require('./hud_ramp');
const style = require('./gauge_style');
const design = require('./design');
const legible = require('./legible');
const wedge = require('./wedge');

const MAP_W = 1088, MAP_H = 480;
const BAR_L = 200, BAR_T = 10;

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const c01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const isNum = (x) => typeof x === 'number' && isFinite(x);

// id, menu title, kind, default place, shown by default
const GAUGES = [
    { id: 'g_brake', title: 'Gauge: brake force', kind: 'bar', x: 688, y: 330, on: false },
    { id: 'g_regen', title: 'Gauge: regen', kind: 'bar', x: 688, y: 280, on: false, phev: true },
    { id: 'g_power', title: 'Gauge: power', kind: 'bar', x: 200, y: 280, on: false },
    { id: 'g_oil', title: 'Gauge: oil temperature', kind: 'bar', x: 200, y: 330, on: false },
    { id: 'g_cool', title: 'Gauge: coolant temperature', kind: 'bar', x: 200, y: 380, on: false },
    { id: 'g_gbx', title: 'Gauge: gearbox oil temperature', kind: 'bar', x: 432, y: 380, on: false },
    { id: 'g_btemp', title: 'Gauge: battery temperature', kind: 'bar', x: 688, y: 380, on: false, phev: true },
    { id: 'g_soc', title: 'Gauge: battery charge', kind: 'bar', x: 880, y: 24, on: false, phev: true },
    { id: 'g_rpm', title: 'Gauge: rpm / shift', kind: 'bar', x: 820, y: 300, on: false },
    // 0.9.34: more values, each in its design family (design.js)
    { id: 'g_hvkw', title: 'Gauge: battery power (charge / use)', kind: 'bar', x: 432, y: 330, on: false, phev: true },
    { id: 'g_pedal', title: 'Gauge: accelerator pedal', kind: 'bar', x: 432, y: 280, on: false },
    { id: 'g_torque', title: 'Gauge: engine torque', kind: 'bar', x: 200, y: 230, on: false },
    { id: 'g_boost', title: 'Gauge: boost pressure', kind: 'bar', x: 432, y: 230, on: false },
    { id: 'g_glat', title: 'Gauge: cornering g', kind: 'bar', x: 688, y: 230, on: false },
    { id: 'g_glong', title: 'Gauge: accel / brake g', kind: 'bar', x: 688, y: 180, on: false },
    { id: 'g_iat', title: 'Gauge: intake air temperature', kind: 'bar', x: 200, y: 180, on: false },
    { id: 'g_v12', title: 'Gauge: 12V battery', kind: 'bar', x: 432, y: 180, on: false },
    { id: 'g_erange', title: 'Gauge: electric range', kind: 'bar', x: 880, y: 74, on: false, phev: true },
    // 0.9.35: xDrive torque split, two bars stacked (rear sits under front by default)
    { id: 'g_front', title: 'Gauge: xDrive front axle', kind: 'bar', x: 432, y: 130, on: false },
    { id: 'g_rear', title: 'Gauge: xDrive rear axle', kind: 'bar', x: 432, y: 170, on: false, pair: 'g_front', gap: 40 },
    { id: 'g_gears', title: 'Gauge: gear strip', kind: 'gears', x: 384, y: 16, on: false },
    { id: 'g_ramp', title: 'Gauge: ramp (power / rpm)', kind: 'ramp', x: 360, y: 300, on: false },
];
const BY_ID = {};
GAUGES.forEach((g) => { BY_ID[g.id] = g; });

const key = (id, f) => 'mw_' + id + '_' + f;
function num(s, k, d) { const n = Number(s[k]); return s[k] !== undefined && s[k] !== null && isFinite(n) ? n : d; }

function isShown(spec, s) {
    const v = s[key(spec.id, 'show')];
    return v === undefined ? spec.on : v === true;
}

/* ---------- the path ---------- */
/** A path of length L from (0, 0): heading angle (deg), turning bend (deg) evenly along it. */
function makePath(L, angleDeg, bendDeg) {
    const N = 32, pts = [[0, 0]];
    let h = angleDeg * Math.PI / 180;
    const dh = bendDeg * Math.PI / 180 / N, step = L / N;
    let x = 0, y = 0;
    for (let i = 0; i < N; i++) {
        const a = h + dh / 2;
        x += Math.cos(a) * step;
        y += Math.sin(a) * step;
        pts.push([x, y]);
        h += dh;
    }
    const len = [0];
    for (let i = 1; i < pts.length; i++) len.push(len[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    return { pts, len, all: len[len.length - 1] };
}

function shift(path, dx, dy) {
    return { pts: path.pts.map((p) => [p[0] + dx, p[1] + dy]), len: path.len, all: path.all };
}

/** s (along) and d (signed, across) for every pixel within reach of the path; sorted by s. */
function buildField(path, w, h, reach) {
    const n = w * h, S = new Float32Array(n), D = new Float32Array(n), list = [];
    const pts = path.pts, len = path.len, last = pts.length - 1;
    for (let py = 0; py < h; py++) {
        for (let px = 0; px < w; px++) {
            const qx = px + 0.5, qy = py + 0.5;
            let best = Infinity, bs = 0, bd = 0;
            for (let i = 1; i <= last; i++) {
                const ax = pts[i - 1][0], ay = pts[i - 1][1], vx = pts[i][0] - ax, vy = pts[i][1] - ay;
                const l2 = vx * vx + vy * vy || 1, l = Math.sqrt(l2);
                let t = ((qx - ax) * vx + (qy - ay) * vy) / l2;
                if (i > 1) t = Math.max(0, t);
                if (i < last) t = Math.min(1, t);
                const ex = qx - (ax + vx * t), ey = qy - (ay + vy * t), dist = Math.hypot(ex, ey);
                if (dist < best) { best = dist; bs = len[i - 1] + t * l; bd = ((-vy * ex + vx * ey) >= 0 ? 1 : -1) * dist; }
            }
            if (Math.abs(bd) <= reach) { const i = py * w + px; S[i] = bs; D[i] = bd; list.push(i); }
        }
    }
    list.sort((a, b) => S[a] - S[b]);
    const idx = Int32Array.from(list), SS = new Float32Array(idx.length);
    for (let j = 0; j < idx.length; j++) SS[j] = S[idx[j]];
    return { S, D, idx, SS };
}

const hexCache = Object.create(null);
function rgba(c) {
    if (Array.isArray(c)) return c.length === 4 ? c : [c[0], c[1], c[2], 255];
    if (hexCache[c]) return hexCache[c];
    const s = String(c).replace('#', '');
    const v = [parseInt(s.slice(0, 2), 16), parseInt(s.slice(2, 4), 16), parseInt(s.slice(4, 6), 16), s.length >= 8 ? parseInt(s.slice(6, 8), 16) : 255];
    hexCache[c] = v;
    return v;
}

/** The strip s0..s1 along, d0..d1 across, anti-aliased, in one pass over the field's pixels between s0 and s1. */
function strip(cv, f, s0, s1, d0, d1, col) {
    if (!(s1 - s0 > 0.05)) return;
    const S = f.S, D = f.D, idx = f.idx, SS = f.SS, w = cv.w, c = rgba(col);
    let lo = 0, hi = SS.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (SS[m] < s0 - 0.5) lo = m + 1; else hi = m; }
    for (let j = lo; j < idx.length && SS[j] <= s1 + 0.5; j++) {
        const i = idx[j], d = D[i];
        if (d < d0 - 0.5 || d > d1 + 0.5) continue;
        const s = S[i];
        const cov = c01(d - d0 + 0.5) * c01(d1 - d + 0.5) * c01(s - s0 + 0.5) * c01(s1 - s + 0.5);
        if (cov > 0) cv._blend(i % w, (i / w) | 0, c, cov);
    }
}

function pointAt(path, s) {
    const L = path.len, P = path.pts;
    let i = 1;
    while (i < L.length - 1 && L[i] < s) i++;
    const a = P[i - 1], b = P[i], t = clamp((s - L[i - 1]) / ((L[i] - L[i - 1]) || 1), 0, 1);
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

/** A bar's label and value, upright, where its _label setting puts them (geometry made the room). */
function paintBarLabel(cv, geo, m, ctx, T, icon) {
    const COL = ctx.COL, b = geo.box, mode = geo.label || 'above';
    if (mode === 'off') return;
    const o = geo.off || [0, 0, 0, 0];
    const text = ctx.drawText;
    // the label at its spot + (lx, ly), the value at its spot + (vx, vy); an icon goes first, with the label
    const lab = (str, x, y, size, col, op) => {
        if (!icon || mode === 'stacked') return text(cv, str, x + o[0], y + o[1], size, col, op);
        const al = op && op.align, tw = cv.textWidth(str, size, op);
        const left = al === 'right' ? x - tw - 22 : al === 'center' ? x - (tw + 22) / 2 : x;
        icon(cv, left + o[0], y - size - 4 + o[1], 18, col);
        text(cv, str, left + 22 + o[0], y + o[1], size, col, Object.assign({}, op, { align: 'left' }));
        return tw + 22;
    };
    const val = (str, x, y, size, col, op) => text(cv, str, x + o[2], y + o[3], size, col, op);
    if (mode === 'inline') {
        const P = geo.path.pts, pa = P[0], pb = P[P.length - 1], lft = pa[0] <= pb[0] ? pa : pb, rgt = lft === pa ? pb : pa;
        const ts = geo.ts || 1;
        if (geo.detail !== 'min') lab(m.label, lft[0] - T - 10, lft[1] + 5 * ts, Math.round(13 * ts), COL.tagBlue, { font: 'bold', align: 'right', spacing: 1 });
        val(m.value, rgt[0] + T + 10, rgt[1] + 7 * ts, Math.round(20 * ts), m.col, { font: 'bold', align: 'left' });
        return;
    }
    if (mode === 'above') {
        const p = pointAt(geo.path, 0);
        const lx = Math.max(2, p[0] - T), ly = geo.labelY - T - 6;
        const lw = lab(m.label, lx, ly - 2, 12, COL.tagBlue, { font: 'bold', align: 'left' });
        val(m.value, lx + lw + 8, ly, 20, m.col, { font: 'bold', align: 'left' });
        return;
    }
    if (mode === 'below') {
        const lx = Math.max(2, b[0] + 2), ly = b[3] + TEXT_H - 8;
        const lw = lab(m.label, lx, ly - 2, 12, COL.tagBlue, { font: 'bold', align: 'left' });
        val(m.value, lx + lw + 8, ly, 20, m.col, { font: 'bold', align: 'left' });
        return;
    }
    if (mode === 'right' || mode === 'left') {
        const cy = (b[1] + b[3]) / 2;
        const x = mode === 'right' ? b[2] + 6 : b[0] - 6, al = mode === 'right' ? 'left' : 'right';
        lab(m.label, x, cy - 4, 12, COL.tagBlue, { font: 'bold', align: al });
        val(m.value, x, cy + 18, 20, m.col, { font: 'bold', align: al });
        return;
    }
    // stacked: the label's letters one under another down the left side, the value under the bar
    const letters = String(m.label).replace(/\s+/g, '').split('');
    const step = 13, x = b[0] - 10;
    let y = b[1] + 12;
    letters.forEach((ch) => {
        if (y > b[3]) return;
        lab(ch, x, y, 12, COL.tagBlue, { font: 'bold', align: 'center' });
        y += step;
    });
    val(m.value, Math.max(2, b[0] - 18), b[3] + 20, 18, m.col, { font: 'bold', align: 'left' });
}

/* ---------- geometry per gauge (cached by its look) ---------- */
const TEXT_H = 28;     // room above the start for the label and value (bars)
const SIDE_W = 112;    // room beside the bar for a label on the right / left
const INLINE_LW = 128, INLINE_VW = 104;   // inline: room for the label before the bar, the value after it
const geoCache = new Map();

/** A gauge's geometry from its settings: canvas size, the path inside it, the field. Cached. */
function geometry(spec, s) {
    // 0.9.53: the corner wedge look (wedge.js): a wedge in a cut corner, the xDrive split tab, the gear box
    const look0 = s[key(spec.id, 'look')];
    if ((spec.kind === 'bar' && look0 === 'wedge') || (spec.kind === 'gears' && look0 === 'mbox')) {
        const L0 = clamp(Math.round(num(s, key(spec.id, 'len'), BAR_L)), 80, 420);
        const kind = spec.kind === 'gears' ? 'box' : (spec.id === 'g_front' || spec.id === 'g_rear') ? 'split' : 'wedge';
        const corner = String(s[key(spec.id, 'corner')] || 'tl');
        const gk0 = 'w|' + kind + '|' + corner + '|' + L0;
        const hit0 = geoCache.get(gk0);
        if (hit0) return hit0;
        const wg = kind === 'wedge' ? wedge.geometry(corner, L0) : kind === 'split' ? wedge.splitGeometry(L0) : wedge.boxGeometry(L0);
        const g0 = Object.assign({}, wg, { kind: spec.kind, look: kind === 'box' ? 'mbox' : 'wedge', wkind: kind, key: gk0, origin: [0, 0], pad: [0, 0],
            len: L0, detail: 'full', ts: 1, label: 'off', off: [0, 0, 0, 0], box: [0, 0, wg.w, wg.h] });
        if (geoCache.size > 40) geoCache.clear();
        geoCache.set(gk0, g0);
        return g0;
    }
    if (spec.kind === 'ramp') {
        const k = 0.8;
        return { kind: 'ramp', w: Math.round(hudRamp.W * k), h: Math.round(hudRamp.H * k), k, key: 'ramp' };
    }
    const curved = s[key(spec.id, 'style')] === 'curved';
    // 0.9.50: up to 240 degrees, so a bar can be an arc (a dial)
    const bend = curved ? clamp(num(s, key(spec.id, 'bend'), 30), -240, 240) : 0;
    const angle = clamp(num(s, key(spec.id, 'angle'), 0), -180, 180);
    // 0.9.50: a bar's own length (80..420 px); its thickness (below) sizes the text, and a short or thin bar
    // drops detail instead of shrinking it: full (scale marks, icon, label, value), compact (no marks), min (value only)
    const L = spec.kind === 'gears' ? 300 : clamp(Math.round(num(s, key(spec.id, 'len'), BAR_L)), 80, 420);
    const lab = spec.kind === 'bar' ? String(s[key(spec.id, 'label')] || 'inline') : '';
    // label / value offsets (0.9.32): each moves on its own, -80..80 px, the bar stays where it is
    const off = spec.kind === 'bar' ? ['lx', 'ly', 'vx', 'vy'].map((f) => clamp(Math.round(num(s, key(spec.id, f), 0)), -80, 80)) : [0, 0, 0, 0];
    // 0.9.33: the look (segments | line; gear strip boxes | text), bar thickness, scale marks, icon
    const look = String(s[key(spec.id, 'look')] || (spec.kind === 'gears' ? 'boxes' : 'segments'));
    const segs = spec.kind === 'bar' && look === 'segments';
    const BT = segs ? clamp(Math.round(num(s, key(spec.id, 'thick'), 20) / 2) * 2, 12, 32) : BAR_T;
    const detail = spec.kind !== 'bar' ? 'full' : (L >= 150 && BT >= 16 ? 'full' : L >= 100 ? 'compact' : 'min');
    const ts = spec.kind === 'bar' && segs ? clamp(BT / 20, 0.75, 1.4) : 1;
    const ticks = segs && detail === 'full' && s[key(spec.id, 'ticks')] !== false && lab !== 'off';
    const icon = spec.kind === 'bar' && detail !== 'min' && s[key(spec.id, 'icon')] !== false && lab !== 'off' && lab !== 'stacked';
    // 'along' text goes on the side of the bar that faces the map's middle, so the cutout never hides it (0.9.34)
    let side = 1;
    if (lab === 'along') {
        const am = (angle + bend / 2) * Math.PI / 180, nx = -Math.sin(am), ny = Math.cos(am);
        const mx = num(s, key(spec.id, 'x'), spec.x) + Math.cos(am) * L / 2, my = num(s, key(spec.id, 'y'), spec.y) + Math.sin(am) * L / 2;
        side = nx * (MAP_W / 2 - mx) + ny * (MAP_H / 2 - my) < 0 ? -1 : 1;
    }
    const gk = spec.kind + '|' + L + '|' + bend + '|' + angle + '|' + lab + side + '|' + off.join(',') + '|' + look + BT + ticks + icon + detail;
    const hit = geoCache.get(gk);
    if (hit) return hit;
    const p = makePath(L, angle, bend);
    const reach = spec.kind === 'gears' ? 18 : BT / 2 + (segs ? 5 : 3);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    p.pts.forEach((q) => { x0 = Math.min(x0, q[0]); y0 = Math.min(y0, q[1]); x1 = Math.max(x1, q[0]); y1 = Math.max(y1, q[1]); });
    x0 -= reach + 2; y0 -= reach + 2; x1 += reach + 2; y1 += reach + 2;
    // bars: the label and value sit above the path where they run (its first 150 px across), upright whatever the angle
    let topNear = 0;
    p.pts.forEach((q) => { if (q[0] - p.pts[0][0] < 150) topNear = Math.min(topNear, q[1]); });
    // where the label goes (0.9.31, _label): above | below | right | left | stacked (letters down the side) | off.
    // Text never turns with the bar; it sits beside the bar's box so an icon or value is never under the bar.
    const bx = [x0, y0, x1, y1];
    if (spec.kind === 'bar') {
        if (lab === 'above') { y0 = Math.min(y0, topNear - BT / 2 - TEXT_H); x1 = Math.max(x1, 150 + (icon ? 24 : 0)); }
        else if (lab === 'along') {
            // a band one text row (label) plus one more (value) deep, on the inner side only
            const n = p.pts.length;
            p.pts.forEach((q, i) => {
                const a2 = i < n - 1 ? Math.atan2(p.pts[i + 1][1] - q[1], p.pts[i + 1][0] - q[0]) : Math.atan2(q[1] - p.pts[i - 1][1], q[0] - p.pts[i - 1][0]);
                const ex = q[0] - Math.sin(a2) * side * (BT / 2 + 36), ey = q[1] + Math.cos(a2) * side * (BT / 2 + 36);
                x0 = Math.min(x0, ex - 26); x1 = Math.max(x1, ex + 26); y0 = Math.min(y0, ey - 18); y1 = Math.max(y1, ey + 18);
            });
        }
        else if (lab === 'inline') {
            // label before the bar's left end, value after its right end (the design language's default)
            const pa = p.pts[0], pb = p.pts[p.pts.length - 1], lft = pa[0] <= pb[0] ? pa : pb, rgt = lft === pa ? pb : pa;
            const lw = detail === 'min' ? 0 : INLINE_LW * ts + (icon ? 22 : 0);
            x0 = Math.min(x0, lft[0] - BT / 2 - 12 - lw); x1 = Math.max(x1, rgt[0] + BT / 2 + 12 + INLINE_VW * ts);
            y0 = Math.min(y0, Math.min(lft[1], rgt[1]) - 16); y1 = Math.max(y1, Math.max(lft[1], rgt[1]) + 16);
        }
        else if (lab === 'below') { y1 += TEXT_H; x1 = Math.max(x1, x0 + 150 + (icon ? 24 : 0)); }
        else if (lab === 'right') { x1 += SIDE_W; y1 = Math.max(y1, y0 + 44); }
        else if (lab === 'left') { x0 -= SIDE_W; y1 = Math.max(y1, y0 + 44); }
        else if (lab === 'stacked') { x0 -= 20; y1 += 24; x1 = Math.max(x1, x0 + 80); }
        // scale marks beside the bar (the side away from an 'along' label)
        if (ticks) { x0 -= 16; y0 -= 16; x1 += 16; y1 += 16; }
        // room for moved text: grow the canvas the way the label / value moved
        const lo = Math.min(0, off[0], off[2]), hi = Math.max(0, off[0], off[2]);
        const up = Math.min(0, off[1], off[3]), dn = Math.max(0, off[1], off[3]);
        x0 += lo; x1 += hi; y0 += up; y1 += dn;
    }
    // the boxed gear row has a caption under it (SHIFT, two arrows, M4)
    if (spec.kind === 'gears' && look === 'boxes') y1 += 24;
    // where the bar's box would sit in the default layout (label above, no offsets): X / Y keep the bar there
    const ay0 = spec.kind === 'bar' ? Math.min(bx[1], topNear - BT / 2 - TEXT_H) : y0;
    const pad = spec.kind === 'bar' ? [bx[0] - x0, ay0 - y0] : [0, 0];
    const w = Math.ceil(x1 - x0), h = Math.ceil(y1 - y0);
    const path = shift(p, -x0, -y0);
    const g = {
        kind: spec.kind, w, h, path, field: buildField(path, w, h, reach + 1), key: gk, origin: [-x0, -y0], labelY: topNear - y0,
        label: lab, box: [bx[0] - x0, bx[1] - y0, bx[2] - x0, bx[3] - y0], off, pad, look, T: BT / 2, ticks, icon, side,
        len: L, detail, ts,
    };
    if (geoCache.size > 40) geoCache.clear();
    geoCache.set(gk, g);
    return g;
}

/** The layer's rect on the map from the settings: top-left, size %, fine nudge; kept on the map. */
function gaugeRect(spec, s, geo) {
    const scale = clamp(num(s, key(spec.id, 'size'), 100), 50, 200) / 100;
    const w = Math.max(1, Math.round(geo.w * scale)), h = Math.max(1, Math.round(geo.h * scale));
    const anchor = String(s[key(spec.id, 'anchor')] || 'tl');
    let x = Math.round(num(s, key(spec.id, 'x'), spec.x) + clamp(num(s, key(spec.id, 'fx'), 0), -8, 8));
    let y = Math.round(num(s, key(spec.id, 'y'), spec.y) + clamp(num(s, key(spec.id, 'fy'), 0), -8, 8));
    if (geo.pad) { x -= Math.round(geo.pad[0] * scale); y -= Math.round(geo.pad[1] * scale); }
    if (anchor[1] === 'r') x -= w;
    if (anchor[0] === 'b') y -= h;
    return { x: clamp(x, 0, MAP_W - w), y: clamp(y, 0, MAP_H - h), w, h, iw: geo.w, ih: geo.h };
}

/* ---------- what each bar shows ---------- */
const POWER_MAX = 300, REGEN_MAX = 60, HV_MAX = 100, G_MAX = 1.0, TQ_MAX = 600, BOOST_MAX = 1.6, ERANGE_MAX = 90;
/**
 * { label, value text, frac (0..1), col, segs: [[from, to, colour]] (stacked fills), zones: [frac] (ticks), warn }
 * ctx: { t, units, thresh, formatTemp, COL, brake: { fg, absActive } }
 */
function barModel(id, ctx) {
    const t = ctx.t || {}, COL = ctx.COL, th = ctx.thresh || {};
    const temp = (v) => (isNum(v) ? ctx.formatTemp(v, ctx.units).text : '--');
    const tempBar = (label, v, lo, hi, cold, warn, hot) => {
        const f = isNum(v) ? c01((v - lo) / (hi - lo)) : 0;
        const col = !isNum(v) ? COL.dim : v < cold ? COL.icyBlue : v >= hot ? COL.red : v >= warn ? COL.amber : COL.white;
        return { label, value: temp(v), segs: isNum(v) ? [[0, f, col]] : [], zones: [(cold - lo) / (hi - lo), (warn - lo) / (hi - lo)], col,
            ramp: 'amber', warnCol: isNum(v) && v >= warn ? col : null, scale: [lo, Math.round((lo + hi) / 2), hi] };
    };
    if (id === 'g_oil') return tempBar('OIL', t.oilTempC, 40, 140, th.coldOilC || 75, th.oilWarnC || 118, (th.oilWarnC || 118) + 14);
    if (id === 'g_cool') return tempBar('COOLANT', t.coolantTempC, 40, 130, 60, (th.coolantWarnC || 108) - 6, th.coolantWarnC || 108);
    if (id === 'g_gbx') return tempBar('GEARBOX', t.gearboxOilC, 40, 130, 50, th.gearboxWarnC || 105, (th.gearboxWarnC || 105) + 10);
    if (id === 'g_btemp') return tempBar('BATTERY', t.battTempC, -10, 50, 15, 35, 42);
    if (id === 'g_soc') {
        const v = isNum(t.soc) ? clamp(t.soc, 0, 100) : null;
        const col = v === null ? COL.dim : v <= 10 ? COL.red : v <= 20 ? COL.amber : COL.cyan;
        return { label: 'CHARGE', value: v === null ? '--%' : Math.round(v) + '%', segs: v === null ? [] : [[0, v / 100, col]], zones: [0.2, 0.5, 0.8], col,
            ramp: 'cyan', warnCol: v !== null && v <= 20 ? col : null, scale: [0, 50, 100] };
    }
    if (id === 'g_brake') {
        const b = ctx.brake || {}, fg = isNum(b.fg) ? Math.max(0, b.fg) : 0;
        const f = c01(fg / 0.6), col = b.absActive || fg >= 0.36 ? COL.red : fg >= 0.15 ? COL.orange : COL.amber;
        const bar = isNum(t.brakeBar) && t.brakeBar >= 1.5 ? Math.round(t.brakeBar) + ' bar' : fg.toFixed(2) + ' g';
        return { label: b.absActive ? 'ABS' : 'BRAKE FORCE', value: fg > 0.02 ? bar : '0', segs: f > 0.003 ? [[0, f, col]] : [], zones: [0.25, 0.6], col: fg > 0.02 ? col : COL.white,
            ramp: 'red', scale: ['0', '0.3', '0.6 g'] };
    }
    const d = ctx.ramp || {};
    if (id === 'g_regen') {
        const kw = isNum(d.chargeKw) ? d.chargeKw : 0;
        return { label: 'REGEN', value: kw > 0.5 ? Math.round(kw) + ' kW' : '0', segs: kw > 0.3 ? [[0, c01(kw / REGEN_MAX), COL.green]] : [], zones: [0.5], col: kw > 0.5 ? COL.green : COL.white,
            ramp: 'green', scale: [0, REGEN_MAX / 2, REGEN_MAX] };
    }
    if (id === 'g_power') {
        const e = c01((d.engKw || 0) / POWER_MAX), el = Math.min(c01((d.elecKw || 0) / POWER_MAX), 1 - e);
        const segs = [];
        if (e > 0.003) segs.push([0, e, COL.white]);
        if (el > 0.003) segs.push([e, e + el, '#3d9bff']);
        const total = (d.engKw || 0) + (d.elecKw || 0);
        return { label: 'POWER', value: Math.round(total) + ' kW', segs, zones: [1 / 3, 2 / 3], col: COL.white, scale: [0, POWER_MAX / 2, POWER_MAX] };
    }
    if (id === 'g_rpm') {
        // rpm toward the shift point: green to red along the bar, all of it blinking at the shift point
        const rpm = isNum(ctx.rpm) ? ctx.rpm : (isNum(t.rpm) ? t.rpm : 0);
        const shiftAt = ctx.shiftRpm || 6000, max = Math.max(7000, Math.ceil((shiftAt + 800) / 500) * 500);
        const f = c01(rpm / max), at = rpm >= shiftAt && rpm > 500;
        return { label: 'RPM / SHIFT', value: rpm > 50 ? (rpm / 1000).toFixed(1) + 'k rpm' : '0 rpm', segs: f > 0.003 ? [[0, f, at ? COL.red : COL.white]] : [],
            zones: [shiftAt / max], col: at ? COL.red : COL.white, ramp: 'shift', blink: at, scale: [0, (max / 2000).toFixed(1) + 'k', (max / 1000) + 'k'] };
    }
    // 0.9.34 values. family = colour meaning (design.js); a two-sided bar (center) lights out from its middle
    const side = (v, lim, lc, rc) => {
        if (!isNum(v)) return [];
        const f = clamp(v / lim, -1, 1) / 2;
        return Math.abs(f) < 0.004 ? [] : f < 0 ? [[0.5 + f, 0.5, lc]] : [[0.5, 0.5 + f, rc]];
    };
    if (id === 'g_hvkw') {
        // negative = into the battery (charging / regen), positive = out of it (driving)
        const kw = isNum(t.hvKw) ? t.hvKw : null, B = design.FAMILY.balance;
        const val = kw === null ? '-- kW' : kw < -0.5 ? '+' + Math.round(-kw) + ' kW' : Math.round(kw) + ' kW';
        return { label: kw !== null && kw < -0.5 ? 'CHARGING' : 'BATTERY kW', value: val, segs: side(kw, HV_MAX, B.left, B.right), zones: [0.5], center: true,
            family: 'balance', col: kw === null ? COL.dim : kw < -0.5 ? B.left : COL.white, scale: ['-' + HV_MAX, 0, '+' + HV_MAX] };
    }
    if (id === 'g_glat' || id === 'g_glong') {
        const lat = id === 'g_glat', v = isNum(lat ? t.gLat : t.gLong) ? (lat ? t.gLat : t.gLong) : null;
        const lc = lat ? design.FAMILY.balance.left : design.FAMILY.brake.text, rc = lat ? design.FAMILY.balance.right : design.FAMILY.drive.text;
        return { label: lat ? 'CORNERING' : 'ACCEL / BRAKE', value: v === null ? '-- g' : Math.abs(v).toFixed(2) + ' g', segs: side(v, G_MAX, lc, rc), zones: [0.5],
            center: true, family: 'balance', col: v === null ? COL.dim : COL.white, scale: [G_MAX.toFixed(1), 0, G_MAX.toFixed(1)] };
    }
    if (id === 'g_pedal') {
        const v = isNum(t.pedalPct) ? clamp(t.pedalPct, 0, 100) : null;
        return { label: 'PEDAL', value: v === null ? '--%' : Math.round(v) + '%', segs: v ? [[0, v / 100, COL.white]] : [], zones: [0.5], family: 'drive',
            col: v === null ? COL.dim : COL.white, scale: [0, 50, 100] };
    }
    if (id === 'g_torque') {
        const v = isNum(t.torqueNm) ? Math.max(0, t.torqueNm) : null;
        return { label: 'TORQUE', value: v === null ? '-- Nm' : Math.round(v) + ' Nm', segs: v ? [[0, c01(v / TQ_MAX), COL.white]] : [], zones: [0.5], family: 'drive',
            col: v === null ? COL.dim : COL.white, scale: [0, TQ_MAX / 2, TQ_MAX] };
    }
    if (id === 'g_boost') {
        const v = isNum(t.boostBar) ? Math.max(0, t.boostBar) : null;
        return { label: 'BOOST', value: v === null ? '-- bar' : v.toFixed(2) + ' bar', segs: v ? [[0, c01(v / BOOST_MAX), COL.white]] : [], zones: [0.5], family: 'drive',
            col: v === null ? COL.dim : COL.white, scale: [0, (BOOST_MAX / 2).toFixed(1), BOOST_MAX.toFixed(1)] };
    }
    if (id === 'g_iat') return Object.assign(tempBar('INTAKE AIR', t.iatC, -10, 80, 0, 55, 65), { family: 'thermal' });
    if (id === 'g_v12') {
        const v = isNum(t.v12) ? t.v12 : null, f = v === null ? 0 : c01((v - 11) / 4);
        const col = v === null ? COL.dim : v < 11.8 ? COL.red : v < 12.2 ? COL.amber : COL.cyan;
        return { label: '12V', value: v === null ? '-- V' : v.toFixed(1) + ' V', segs: v === null ? [] : [[0, f, col]], zones: [0.3, 0.8], family: 'electric',
            col, warnCol: v !== null && v < 12.2 ? col : null, scale: [11, 13, 15] };
    }
    if (id === 'g_erange') {
        const v = isNum(t.erangeKm) ? Math.max(0, t.erangeKm) : null, mi = ctx.units && ctx.units.distUnit === 'mi';
        const shown = v === null ? null : mi ? v * 0.621371 : v, max = mi ? 50 : ERANGE_MAX;
        return { label: 'EV RANGE', value: shown === null ? '--' : Math.round(shown) + (mi ? ' mi' : ' km'), segs: shown ? [[0, c01(shown / max), COL.cyan]] : [],
            zones: [0.25], family: 'electric', col: v === null ? COL.dim : COL.cyan, warnCol: v !== null && v < 8 ? COL.amber : null, scale: [0, max / 2, max] };
    }
    if (id === 'g_front' || id === 'g_rear') {
        // valueDistributionLongitudinalTorqueRearAxisFrontAxis: the front axle's share in %, the rear gets the rest
        const fp = isNum(t.xdriveFrontPct) && t.xdriveFrontPct >= 0 && t.xdriveFrontPct <= 100 ? t.xdriveFrontPct : null;
        const v = fp === null ? null : id === 'g_front' ? fp : 100 - fp;
        // from the transfer case (no split signal): an estimate, shown with a ~
        const approx = t.xdriveSrc === 'lmv' ? '~' : '';
        return { label: id === 'g_front' ? 'FRONT' : 'REAR', value: v === null ? '--%' : approx + Math.round(v) + '%', segs: v ? [[0, v / 100, COL.white]] : [],
            zones: [0.5], family: 'drive', col: v === null ? COL.dim : COL.white, scale: [0, 50, 100] };
    }
    return { label: '', value: '', segs: [], zones: [], col: COL.white };
}

/* ---------- painting ---------- */
/**
 * Paint gauge spec on cv (geo.w x geo.h). ctx: { t, units, thresh, formatTemp, COL, brake, ramp (hud_ramp data),
 * now, drawText (outlined text), shiftRpm, rampOpts }. Returns true while it animates on its own.
 */
function paintGauge(spec, cv, geo, ctx, state) {
    const COL = ctx.COL;
    if (spec.kind === 'ramp') {
        if (!state.painter || state.painter.k !== geo.k) state.painter = new hudRamp.RampPainter(geo.k);
        const o = hudRamp.optsFrom(Object.assign({}, ctx.rampOpts || {}, { rampTrack: 'dim', rampSize: geo.k * 100 }));
        state.painter.paint(cv, Object.assign({}, ctx.ramp, { now: ctx.now }), o);
        return state.painter.animating;
    }
    if (geo.wkind === 'wedge') return wedge.paint(cv, geo, spec.id, barModel(spec.id, ctx), ctx);
    if (geo.wkind === 'split') return wedge.paintSplit(cv, geo, ctx);
    if (geo.wkind === 'box') {
        const gs = gearState(ctx);
        gs.hintIdx = gs.manual && gs.gearIdx >= 0 && gs.gearIdx < 11 && isNum(ctx.rpm) && ctx.rpm >= (ctx.shiftRpm || 6000) ? gs.gearIdx + 1 : -1;
        return wedge.paintBox(cv, geo, gs, ctx);
    }
    cv.clear([0, 0, 0, 0]);
    const f = geo.field, path = geo.path, L = path.all;
    if (spec.kind === 'bar' && geo.look === 'segments') {
        const m0 = barModel(spec.id, ctx), T = geo.T;
        // 0.9.46: with the cluster's GPU drawing the lit segments (gpu_bars.js) this picture has the rest only
        const m = ctx.litOnGpu ? Object.assign({}, m0, { segs: [], blink: false }) : m0;
        const blinkOn = Math.floor((ctx.now || 0) / 90) % 2 === 0;
        const strong = ctx.contrast === 'strong' || ctx.contrast === 'backing';
        const icon = geo.icon ? legible.iconDrawer(style.ICONS[spec.id], ctx.contrast) : null;
        style.paintSegments(cv, geo, m, T, blinkOn, strong);
        if (geo.ticks) style.paintTicks(cv, geo, m, T, (c, str, x, y, size, col, o) => ctx.drawText(c, str, x, y, size, col, o), pointAt);
        if (geo.label === 'along') style.paintAlong(cv, geo, m, T, ctx, pointAt, icon);
        else paintBarLabel(cv, geo, m, ctx, T, icon);
        return Boolean(m.blink);
    }
    if (spec.kind === 'bar') {
        const m = barModel(spec.id, ctx), T = BAR_T / 2;
        // outline, then the dim track, then the fills, the zone ticks and a bright tip
        strip(cv, f, -2, L + 2, -T - 2, T + 2, COL.outline);
        strip(cv, f, 0, L, -T, T, COL.mapRailDim);
        let tip = 0;
        m.segs.forEach((sg) => { strip(cv, f, sg[0] * L, sg[1] * L, -T, T, sg[2]); tip = Math.max(tip, sg[1] * L); });
        m.zones.forEach((z) => { if (z > 0.01 && z < 0.99) strip(cv, f, z * L - 0.6, z * L + 0.6, -T, T, [2, 6, 12, 200]); });
        if (tip > 2) strip(cv, f, tip - 2, tip, -T - 1.5, T + 1.5, '#ffffff');
        const icon = geo.icon ? legible.iconDrawer(style.ICONS[spec.id], ctx.contrast) : null;
        if (geo.label === 'along') style.paintAlong(cv, geo, m, T, ctx, pointAt, icon);
        else paintBarLabel(cv, geo, m, ctx, T, icon);
        return Boolean(m.blink);
    }
    // the gear strip
    const g = gearState(ctx);
    if (geo.look === 'boxes') {
        g.hintIdx = g.manual && g.gearIdx >= 0 && g.gearIdx < 11 && isNum(ctx.rpm) && ctx.rpm >= (ctx.shiftRpm || 6000) ? g.gearIdx + 1 : -1;
        return style.paintGearBoxes(cv, geo, g, ctx, state, pointAt);
    }
    const cells = ['P', 'R', 'N', g.prog, '1', '2', '3', '4', '5', '6', '7', '8'];
    const n = cells.length, pitch = L / (n - 1);
    const at = (i) => pointAt(path, i * pitch);
    // the highlight glides to the lit cell (tau 120 ms)
    const target = g.index;
    if (target >= 0) {
        if (!isNum(state.pos) || !isNum(state.t) || ctx.now - state.t > 1000) state.pos = target;
        else state.pos += (target - state.pos) * (1 - Math.exp(-(ctx.now - state.t) / 120));
        state.t = ctx.now;
    }
    let anim = target >= 0 && Math.abs(state.pos - target) > 0.02;
    const hiCol = g.electric ? '#3d9bff' : COL.white;
    if (target >= 0) {
        const p = pointAt(path, clamp(state.pos, 0, n - 1) * pitch);
        cv.roundRect(p[0] - 14, p[1] - 15, 28, 30, 7, [2, 6, 12, 200]);
        cv.strokeRoundRect(p[0] - 14, p[1] - 15, 28, 30, 7, 2, hiCol);
    }
    // the shift hint: in M, at the shift point, the next gear blinks
    let hint = -1;
    if (g.manual && g.gearIdx >= 0 && g.gearIdx < n - 1 && isNum(ctx.rpm) && ctx.rpm >= (ctx.shiftRpm || 6000)) {
        hint = g.gearIdx + 1;
        anim = true;
    }
    const blink = Math.floor((ctx.now || 0) / 90) % 2 === 0;
    for (let i = 0; i < n; i++) {
        const p = at(i);
        const lit = i === target || (i === 3 && g.index >= 4);
        let col = lit ? (i === target ? hiCol : COL.white) : [158, 197, 235, 150];
        if (i === hint) col = blink ? COL.red : [239, 68, 68, 90];
        const size = i === target ? 22 : 17;
        ctx.drawText(cv, cells[i], p[0], p[1] + size * 0.36, size, col, { font: 'bold', align: 'center' });
        // a thin divider between P R N D and the gears
        if (i === 3) { const q = pointAt(path, 3.5 * pitch); cv.fillRect(q[0] - 0.8, q[1] - 9, 1.6, 18, [158, 197, 235, 120]); }
    }
    return anim;
}

/** Which cell is lit: P R N, the programme letter (D / S / M) and the gear 1-8. */
function gearState(ctx) {
    const t = ctx.t || {}, r = ctx.ramp || {};
    const st = t.stage, prog = t.program === 'S' || t.program === 'M' ? t.program : 'D';
    const gear = isNum(t.rampGear) && t.rampGear >= 1 ? t.rampGear : t.gear;
    const out = { prog, manual: prog === 'M', index: -1, gearIdx: -1, electric: r.engineOn === false && r.electric === true && st !== 'P',
        stageLetter: st === 'P' || st === 'R' || st === 'N' ? st : prog };
    if (st === 'P') out.index = 0;
    else if (st === 'R') out.index = 1;
    else if (st === 'N') out.index = 2;
    else if (isNum(gear) && gear >= 1 && gear <= 8) { out.index = 3 + Math.round(gear); out.gearIdx = out.index; }
    else if (st === 'D') out.index = 3;
    return out;
}

/** A key for what a gauge would show (unchanged: not drawn again). */
function gaugeKey(spec, ctx, geo) {
    const t = ctx.t || {}, r = ctx.ramp || {};
    if (geo.wkind === 'wedge') return geo.key + '|' + wedge.key(geo, spec.id, barModel(spec.id, ctx), ctx);
    if (geo.wkind === 'split') return geo.key + '|' + wedge.splitKey(geo, ctx);
    if (geo.wkind === 'box') { const g = gearState(ctx); return [geo.key, g.index, g.prog, g.electric, Math.round((ctx.rpm || 0) / 100)].join('|'); }
    if (spec.kind === 'gears') {
        const g = gearState(ctx);
        return [geo.key, g.index, g.prog, g.electric, Math.round((ctx.rpm || 0) / 100)].join('|');
    }
    if (spec.kind === 'ramp') return null;     // the ramp painter keeps its own pace
    const m = barModel(spec.id, ctx);
    // 0.9.43: only a change that shows repaints: a segmented bar by whole segments (half ones at the edges), a line by 1/160
    const q = geo.look === 'line' || !geo.path ? 160 : 2 * Math.max(6, Math.round(geo.path.all / design.TOKENS.segPitch));
    return [geo.key, m.label, m.value, m.segs.map((sg) => Math.round(sg[0] * q) + ':' + Math.round(sg[1] * q) + sg[2]).join(','), String(m.col), t.stage,
        m.blink ? Math.floor((ctx.now || 0) / 90) % 2 : ''].join('|') + (r.mode || '');
}

const EDGE_LABELS = {
    free: 'Free (your own position)', top_l: 'Top edge, left', top_r: 'Top edge, right', upper_l: 'Upper left slant',
    upper_r: 'Upper right slant', lower_l: 'Lower left slant', lower_r: 'Lower right slant', bottom_l: 'Bottom edge, left', bottom_r: 'Bottom edge, right',
};
const LABEL_MODES = [['inline', 'Label before, value after the bar'], ['above', 'Above the bar'], ['below', 'Below the bar'], ['right', 'Right of the bar'], ['left', 'Left of the bar'],
    ['stacked', 'Letters down the side (for upright bars)'], ['along', 'Along the bar (turns with it)'], ['off', 'Hidden']];
const ANCHORS = [['tl', 'Top left'], ['tr', 'Top right'], ['bl', 'Bottom left'], ['br', 'Bottom right']];
const EDGE_SETTING = (id) => ({ key: key(id, 'edge'), label: 'Along the map edge', type: 'choice', default: 'free', options: EDGE_IDS.map((e) => [e, EDGE_LABELS[e]]) });

/** Settings entries for one gauge (the menu: Show, X, Y, fine X / Y, Size, Style, Bend, Angle). */
function settingsSchema() {
    const out = [];
    const range = (a, b, st) => { const r = []; for (let v = a; v <= b; v += st) r.push(v); return r; };
    GAUGES.forEach((g) => {
        out.push({ key: key(g.id, 'show'), label: 'Show', type: 'bool', default: g.on });
        out.push({ key: key(g.id, 'x'), label: 'Position X', type: 'number', unit: 'px', default: Math.round(g.x / 8) * 8, steps: range(0, MAP_W, 8) });
        out.push({ key: key(g.id, 'y'), label: 'Position Y', type: 'number', unit: 'px', default: Math.round(g.y / 4) * 4, steps: range(0, MAP_H, 4) });
        out.push({ key: key(g.id, 'fx'), label: 'Fine left / right', type: 'number', unit: 'px', default: 0, steps: range(-8, 8, 1) });
        out.push({ key: key(g.id, 'fy'), label: 'Fine up / down', type: 'number', unit: 'px', default: 0, steps: range(-8, 8, 1) });
        out.push({ key: key(g.id, 'size'), label: 'Size', type: 'number', unit: '%', default: 100, steps: range(50, 200, 10) });
        if (g.kind !== 'ramp') {
            out.push({ key: key(g.id, 'style'), label: 'Shape', type: 'choice', default: 'straight', options: [['straight', 'Straight'], ['curved', 'Curved (follow the map edge)']] });
            out.push({ key: key(g.id, 'bend'), label: 'Curve (end to end)', type: 'number', unit: '°', default: 30, steps: range(-90, 90, 5) });
            out.push({ key: key(g.id, 'angle'), label: 'Angle', type: 'number', unit: '°', default: 0, steps: range(-180, 180, 5) });
            out.push({ key: key(g.id, 'anchor'), label: 'X / Y set this corner', type: 'choice', default: 'tl', options: ANCHORS });
            out.push(g.kind === 'bar'
                ? { key: key(g.id, 'look'), label: 'Look', type: 'choice', default: 'segments', options: [['segments', 'Segments in a frame'], ['line', 'Thin line']] }
                : { key: key(g.id, 'look'), label: 'Look', type: 'choice', default: 'boxes', options: [['boxes', 'Boxed gears, green to red'], ['text', 'Letters on a line']] });
            if (g.kind === 'bar') {
                out.push({ key: key(g.id, 'thick'), label: 'Thickness (segments)', type: 'number', unit: 'px', default: 20, steps: range(12, 32, 2) });
                out.push({ key: key(g.id, 'ticks'), label: 'Scale marks', type: 'bool', default: true });
                out.push({ key: key(g.id, 'icon'), label: 'Icon with the label', type: 'bool', default: true });
            }
            if (g.kind === 'bar') {
                out.push({ key: key(g.id, 'label'), label: 'Label and value', type: 'choice', default: 'inline', options: LABEL_MODES });
                out.push({ key: key(g.id, 'lx'), label: 'Label: move left / right', type: 'number', unit: 'px', default: 0, steps: range(-80, 80, 2) });
                out.push({ key: key(g.id, 'ly'), label: 'Label: move up / down', type: 'number', unit: 'px', default: 0, steps: range(-80, 80, 2) });
                out.push({ key: key(g.id, 'vx'), label: 'Value: move left / right', type: 'number', unit: 'px', default: 0, steps: range(-80, 80, 2) });
                out.push({ key: key(g.id, 'vy'), label: 'Value: move up / down', type: 'number', unit: 'px', default: 0, steps: range(-80, 80, 2) });
                out.push(EDGE_SETTING(g.id));
                out.push({ key: key(g.id, 'lane'), label: 'Edge lane (stack along the edge)', type: 'choice', default: 0,
                    options: [[0, 'On the edge'], [1, '2nd, one bar in'], [2, '3rd'], [3, '4th']] });
                out.push({ key: key(g.id, 'pair'), label: 'Pair with (side by side)', type: 'choice', default: g.pair || 'none',
                    options: [['none', 'None (on its own)']].concat(GAUGES.filter((o) => o.kind === 'bar' && o.id !== g.id).map((o) => [o.id, o.title])) });
                out.push({ key: key(g.id, 'gap'), label: 'Pair distance', type: 'number', unit: 'px', default: g.gap || 28, steps: range(-80, 80, 4) });
            }
        }
    });
    return out;
}

/**
 * Edge presets (Sorin's sketch, 2026-12-15): a straight bar laid along one side of the map's cutout on the
 * G05 cluster. x, y = where the bar starts (map pixels), a = its direction. Picking one sets Shape, angle and
 * position; fine-tune from there. Measured from a photo of the cluster, so a few px off is expected.
 */
// cluster-plus-tuned 0.9.42: measured on Sorin's photo of the G05 map area (map_backdrop.jpg): inside the
// visible cutout, clear of the speed, range, eDrive and drive-mode texts
const EDGES = {
    top_l: { x: 300, y: 64, a: 0 },
    top_r: { x: 600, y: 64, a: 0 },
    upper_l: { x: 192, y: 196, a: -56 },
    upper_r: { x: 716, y: 30, a: 28 },
    lower_l: { x: 196, y: 306, a: 52 },
    lower_r: { x: 784, y: 462, a: -48 },
    bottom_l: { x: 380, y: 432, a: 0 },
    bottom_r: { x: 600, y: 432, a: 0 },
    // 0.9.48 slots: one flat bar centred at the top / bottom (label before, value after: ~480 px wide in all)
    top: { x: 467, y: 64, a: 0 },
    bottom: { x: 467, y: 432, a: 0 },
};
const EDGE_IDS = ['free'].concat(Object.keys(EDGES));

/**
 * The settings as the gauges use them: a paired bar takes its partner's angle, curve, size and corner and
 * sits beside it, gap px across the bar. Cheap: an object over s holding only the derived values.
 */
function effective(s) {
    let out = null;
    GAUGES.forEach((g) => {
        if (g.kind !== 'bar') return;
        const lead = BY_ID[s[key(g.id, 'pair')]];
        if (!lead || lead.kind !== 'bar' || lead.id === g.id || BY_ID[s[key(lead.id, 'pair')]]) return;
        if (!out) out = Object.create(s);
        ['style', 'bend', 'angle', 'size'].forEach((f) => { out[key(g.id, f)] = s[key(lead.id, f)]; });
        // line the bars up by their paths (their labels may sit on different sides, so the boxes differ)
        const a = clamp(num(s, key(lead.id, 'angle'), 0), -180, 180) * Math.PI / 180;
        const sc = clamp(num(s, key(lead.id, 'size'), 100), 50, 200) / 100;
        const gap = clamp(num(s, key(g.id, 'gap'), g.gap || 28), -80, 80) * sc;
        const lg = geometry(lead, s), lr = gaugeRect(lead, s, lg);   // lr: the canvas on the map (pad applied)
        const sx = lr.x + lg.origin[0] * sc - Math.sin(a) * gap, sy = lr.y + lg.origin[1] * sc + Math.cos(a) * gap;
        out[key(g.id, 'anchor')] = 'tl';
        const pg = geometry(g, out);
        out[key(g.id, 'x')] = sx - (pg.origin[0] - pg.pad[0]) * sc;
        out[key(g.id, 'y')] = sy - (pg.origin[1] - pg.pad[1]) * sc;
        out[key(g.id, 'fx')] = 0;
        out[key(g.id, 'fy')] = 0;
    });
    return out || s;
}

/** The settings an edge preset sets for a bar gauge (keeps its size); null for 'free' or a non-bar. */
function edgePatch(spec, edge, s, picked) {
    const e = EDGES[edge];
    if (!e || !spec || spec.kind !== 'bar') return null;
    const look = {};
    // picked = the edge was just chosen: on a slanted edge the default label (before / after the bar) would hang
    // outside the cutout, so the text goes along the bar instead (the mock-up look). Later label picks are kept.
    if (picked && e.a !== 0 && String((s || {})[key(spec.id, 'label')] || 'inline') === 'inline') look[key(spec.id, 'label')] = 'along';
    look[key(spec.id, 'style')] = 'straight';
    look[key(spec.id, 'angle')] = e.a;
    look[key(spec.id, 'anchor')] = 'tl';
    const geo = geometry(spec, Object.assign({}, s || {}, look, { [key(spec.id, 'x')]: e.x, [key(spec.id, 'y')]: e.y }));
    const sc = clamp(num(s || {}, key(spec.id, 'size'), 100), 50, 200) / 100;
    // X / Y place the canvas minus its pad (gaugeRect): aim the bar's start at the preset point
    // lanes (0.9.34): several bars stacked parallel along one edge, each lane one bar plus a gap further in
    const lane = clamp(Math.round(num(s || {}, key(spec.id, 'lane'), 0)), 0, 3);
    const BT = clamp(Math.round(num(s || {}, key(spec.id, 'thick'), 20) / 2) * 2, 12, 32);
    const a = e.a * Math.PI / 180;
    let nx = -Math.sin(a), ny = Math.cos(a);
    if (nx * (MAP_W / 2 - e.x) + ny * (MAP_H / 2 - e.y) < 0) { nx = -nx; ny = -ny; }
    // one bar plus a gap per lane; with text along the bars (inner side) a text band too, so the lanes don't cover it
    const step = lane * (BT + 14 + (geo.ticks ? 12 : 0) + (geo.label === 'along' ? 60 : 0)) * sc;
    const rx = Math.round(e.x + nx * step - (geo.origin[0] - geo.pad[0]) * sc);
    const ry = Math.round(e.y + ny * step - (geo.origin[1] - geo.pad[1]) * sc);
    const cx = clamp(Math.round(rx / 8) * 8, 0, MAP_W), cy = clamp(Math.round(ry / 4) * 4, 0, MAP_H);
    look[key(spec.id, 'x')] = cx;
    look[key(spec.id, 'y')] = cy;
    look[key(spec.id, 'fx')] = clamp(rx - cx, -8, 8);
    look[key(spec.id, 'fy')] = clamp(ry - cy, -8, 8);
    return look;
}

const FAST_KINDS = { gears: true, ramp: true };
const FAST_IDS = { g_brake: true, g_regen: true, g_power: true, g_rpm: true, g_hvkw: true, g_pedal: true, g_glat: true, g_glong: true };
/** Gauges worth drawing between the full 4 Hz renders. */
const isFast = (spec) => Boolean(FAST_KINDS[spec.kind] || FAST_IDS[spec.id]);

module.exports = { GAUGES, BY_ID, MAP_W, MAP_H, isShown, geometry, gaugeRect, paintGauge, gaugeKey, barModel, gearState, settingsSchema, isFast, makePath, EDGES, EDGE_IDS, EDGE_LABELS, edgePatch, effective, ANCHORS };
