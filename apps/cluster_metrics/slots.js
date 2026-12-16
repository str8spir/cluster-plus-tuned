'use strict';
/**
 * slots.js - cluster-plus-tuned 0.9.48: the map gauges laid out by slot instead of free X / Y / angle.
 *
 * The map cutout has eight edges (map_gauges.EDGES, measured on the G05 cluster). Each edge has two lanes:
 * lane 1 sits on the edge, lane 2 one bar further in, parallel to it. A slot holds one bar gauge. Each edge
 * also has two small nudges (in / out across the edge, along the edge) that move both its lanes together, so
 * stacked bars always stay parallel. The angle always comes from the edge: nothing turns by hand.
 *
 * apply(settings) turns the slot settings into the per-gauge values (mw_g_*) that map_gauges.js draws from.
 * Strict Node 8.16.2 (ES2017).
 */

const MG = require('./map_gauges');

const EDGES = ['upper_l', 'lower_l', 'upper_r', 'lower_r', 'top', 'bottom'];
// which way along each slant leads away from the corner where two slants meet (2nd-row bars move that way)
const AWAY = { upper_l: 1, lower_l: 1, upper_r: -1, lower_r: -1 };
const LANES = 2;
const EDGE_TITLES = {
    upper_l: 'Upper left slant', lower_l: 'Lower left slant', upper_r: 'Upper right slant', lower_r: 'Lower right slant',
    top: 'Top', bottom: 'Bottom',
};
const SLOT_GAUGES = MG.GAUGES.filter((g) => g.kind === 'bar');
const SHORT = {
    g_brake: 'Brake force', g_regen: 'Regen', g_power: 'Power', g_oil: 'Oil temp', g_cool: 'Coolant temp',
    g_gbx: 'Gearbox oil temp', g_btemp: 'Battery temp', g_soc: 'Battery charge', g_rpm: 'Rpm / shift',
    g_hvkw: 'Battery power', g_pedal: 'Accelerator pedal', g_torque: 'Engine torque', g_boost: 'Boost',
    g_glat: 'Cornering g', g_glong: 'Accel / brake g', g_iat: 'Intake air temp', g_v12: '12V battery',
    g_erange: 'Electric range', g_front: 'xDrive front', g_rear: 'xDrive rear',
};
// a hybrid's useful first layout (Sorin's X5 45e): power and regen on the left, battery on the right
const DEFAULT_SLOTS = { upper_l_1: 'g_power', lower_l_1: 'g_brake', upper_r_1: 'g_soc', lower_r_1: 'g_hvkw' };

const slotKey = (edge, lane) => 'slot_' + edge + '_' + lane;
// 0.9.49: each row's own fine-tuning (Sorin: the slots alone took away too much freedom). Short lists only.
const rowKey = (edge, lane, f) => 'row_' + edge + '_' + lane + '_' + f;
const ROW_FIELDS = [
    ['ang', 'angle', '\u00b0', -45, 45, 5],
    ['mx', 'move left / right', 'px', -80, 80, 8],
    ['my', 'move up / down', 'px', -80, 80, 8],
    ['fx', 'fine left / right', 'px', -7, 7, 1],
    ['fy', 'fine up / down', 'px', -7, 7, 1],
    ['size', 'size', '%', 60, 140, 10],
];
const nudgeKey = (edge, f) => 'edge_' + edge + '_' + f;
const isNum = (x) => typeof x === 'number' && isFinite(x);
const range = (a, b, st) => { const r = []; for (let v = a; v <= b; v += st) r.push(v); return r; };

/** The settings entries: a slot choice per edge and lane, two nudges per edge, plus gear strip / ramp / size. */
function settingsSchema() {
    const out = [];
    const opts = [['none', 'Empty']].concat(SLOT_GAUGES.map((g) => [g.id, SHORT[g.id] || g.title]));
    EDGES.forEach((e) => {
        for (let lane = 1; lane <= LANES; lane++) {
            out.push({ key: slotKey(e, lane), label: lane === 1 ? 'Row 1 gauge (on the edge)' : 'Row 2 gauge (further in)', type: 'choice',
                default: DEFAULT_SLOTS[e + '_' + lane] || 'none', options: opts });
        }
        for (let lane = 1; lane <= LANES; lane++) {
            ROW_FIELDS.forEach((f) => {
                out.push({ key: rowKey(e, lane, f[0]), label: (lane === 1 ? 'Row 1: ' : 'Row 2: ') + f[1], type: 'number', unit: f[2],
                    default: f[0] === 'size' ? 100 : 0, steps: range(f[3], f[4], f[5]) });
            });
        }
        out.push({ key: nudgeKey(e, 'in'), label: 'Both rows: move in / out', type: 'number', unit: 'px', default: 0, steps: range(-20, 20, 2) });
        out.push({ key: nudgeKey(e, 'along'), label: 'Both rows: move along', type: 'number', unit: 'px', default: 0, steps: range(-40, 40, 4) });
    });
    out.push({ key: 'gaugeSize', label: 'Gauge size', type: 'number', unit: '%', default: 100, steps: range(70, 130, 10) });
    out.push({ key: 'gearStrip', label: 'Gear strip', type: 'choice', default: 'off', options: [['off', 'Off'], ['top', 'Top of the map'], ['bottom', 'Bottom of the map']] });
    out.push({ key: 'miniRamp', label: 'Power ramp', type: 'choice', default: 'off', options: [['off', 'Off'], ['bottom', 'Bottom of the map']] });
    return out;
}

const sigCache = { key: null, base: null, out: null };
/**
 * The per-gauge values from the slots: an object over s (s itself is never changed). A gauge picked in two
 * slots shows in the first only. Cached on the slot values.
 */
function apply(s) {
    s = s || {};
    let sig = String(s.gaugeSize) + '|' + s.gearStrip + '|' + s.miniRamp + '|' + s.mapIconStyle + '|' + s.gaugeContrast;
    EDGES.forEach((e) => {
        for (let lane = 1; lane <= LANES; lane++) sig += '|' + s[slotKey(e, lane)];
        sig += '|' + s[nudgeKey(e, 'in')] + ',' + s[nudgeKey(e, 'along')];
        for (let lane = 1; lane <= LANES; lane++) ROW_FIELDS.forEach((f) => { sig += ',' + s[rowKey(e, lane, f[0])]; });
    });
    if (sigCache.base === s && sigCache.key === sig) return sigCache.out;
    const out = Object.create(s);
    const k = (id, f) => 'mw_' + id + '_' + f;
    MG.GAUGES.forEach((g) => { out[k(g.id, 'show')] = false; out[k(g.id, 'pair')] = 'none'; });
    const size = Math.max(70, Math.min(130, Number(s.gaugeSize) || 100));
    const used = {};
    const placed = [];
    const rows = [];
    EDGES.forEach((e) => {
        const E = MG.EDGES[e];
        const a = E.a * Math.PI / 180;
        let nx = -Math.sin(a), ny = Math.cos(a);
        if (nx * (MG.MAP_W / 2 - E.x) + ny * (MG.MAP_H / 2 - E.y) < 0) { nx = -nx; ny = -ny; }
        const din = isNum(Number(s[nudgeKey(e, 'in')])) ? Number(s[nudgeKey(e, 'in')]) : 0;
        const dal = isNum(Number(s[nudgeKey(e, 'along')])) ? Number(s[nudgeKey(e, 'along')]) : 0;
        for (let lane = 1; lane <= LANES; lane++) {
            const id = s[slotKey(e, lane)] !== undefined ? s[slotKey(e, lane)] : (DEFAULT_SLOTS[e + '_' + lane] || 'none');
            const spec = MG.BY_ID[id];
            if (!spec || spec.kind !== 'bar' || used[id]) continue;
            used[id] = true;
            out[k(id, 'show')] = true;
            // the 2nd row is a little shorter and moved away from the corner, with no scale marks (they would sit on
            // the 1st row's text), so two slants' inner rows don't run into each other
            out[k(id, 'size')] = lane === 1 ? size : Math.round(size * 0.8);
            out[k(id, 'ticks')] = lane === 1;
            out[k(id, 'look')] = 'segments';
            out[k(id, 'style')] = 'straight';
            // slanted edges: the text runs along the bar on the map side; flat edges: label before, value after
            out[k(id, 'label')] = E.a !== 0 ? 'along' : 'inline';
            ['lx', 'ly', 'vx', 'vy'].forEach((f) => { out[k(id, f)] = 0; });
            out[k(id, 'lane')] = lane - 1;
            out[k(id, 'edge')] = e;
            const patch = MG.edgePatch(spec, e, out, false);
            if (!patch) continue;
            Object.keys(patch).forEach((pk) => { out[pk] = patch[pk]; });
            // the edge's nudges: x / y move the whole canvas, so the lanes stay parallel
            const al = dal + (lane === 1 ? 0 : (AWAY[e] || 0) * 36);
            out[k(id, 'x')] = patch[k(id, 'x')] + patch[k(id, 'fx')] + Math.round(nx * din + Math.cos(a) * al);
            out[k(id, 'y')] = patch[k(id, 'y')] + patch[k(id, 'fy')] + Math.round(ny * din + Math.sin(a) * al);
            out[k(id, 'fx')] = 0;
            out[k(id, 'fy')] = 0;
            placed.push(id);
            rows.push({ id, e, lane });
        }
        // a canvas past the map's side is pushed back in by gaugeRect. Done per bar, that would shift one lane and
        // not the other (stacked bars no longer parallel), so the whole edge moves by the largest push instead.
        let px = 0, py = 0;
        placed.forEach((id) => {
            const g = MG.BY_ID[id], geo = MG.geometry(g, out);
            const sc = out[k(id, 'size')] / 100, w = Math.round(geo.w * sc), h = Math.round(geo.h * sc);
            const x = out[k(id, 'x')] - Math.round(geo.pad[0] * sc), y = out[k(id, 'y')] - Math.round(geo.pad[1] * sc);
            const cx = Math.min(Math.max(x, 0), MG.MAP_W - w) - x, cy = Math.min(Math.max(y, 0), MG.MAP_H - h) - y;
            if (Math.abs(cx) > Math.abs(px)) px = cx;
            if (Math.abs(cy) > Math.abs(py)) py = cy;
        });
        if (px || py) placed.forEach((id) => { out[k(id, 'x')] += px; out[k(id, 'y')] += py; });
        placed.length = 0;
    });
    // 0.9.49: the row's own angle (turned about the bar's start), size (about the start too) and moves
    rows.forEach((r) => {
        const id = r.id, g = MG.BY_ID[id];
        const num = (f, d) => { const v = Number(s[rowKey(r.e, r.lane, f)]); return isNum(v) ? v : d; };
        const dAng = Math.max(-45, Math.min(45, num('ang', 0)));
        const rs = Math.max(60, Math.min(140, num('size', 100)));
        const mx = num('mx', 0) + num('fx', 0), my = num('my', 0) + num('fy', 0);
        if (!dAng && rs === 100 && !mx && !my) return;
        const geo0 = MG.geometry(g, out), sc0 = out[k(id, 'size')] / 100;
        const sx = out[k(id, 'x')] - geo0.pad[0] * sc0 + geo0.origin[0] * sc0;
        const sy = out[k(id, 'y')] - geo0.pad[1] * sc0 + geo0.origin[1] * sc0;
        const ang = MG.EDGES[r.e].a + dAng;
        out[k(id, 'angle')] = ang;
        out[k(id, 'label')] = ang !== 0 ? 'along' : 'inline';
        out[k(id, 'size')] = Math.round(out[k(id, 'size')] * rs / 100);
        const geo1 = MG.geometry(g, out), sc1 = out[k(id, 'size')] / 100;
        out[k(id, 'x')] = Math.round(sx + mx - (geo1.origin[0] - geo1.pad[0]) * sc1);
        out[k(id, 'y')] = Math.round(sy + my - (geo1.origin[1] - geo1.pad[1]) * sc1);
    });
    const gs = s.gearStrip || 'off';
    out[k('g_gears', 'show')] = gs !== 'off';
    out[k('g_gears', 'angle')] = 0;
    out[k('g_gears', 'style')] = 'straight';
    out[k('g_gears', 'anchor')] = 'tl';
    out[k('g_gears', 'x')] = 394;
    out[k('g_gears', 'y')] = gs === 'bottom' ? 404 : 16;
    out[k('g_ramp', 'show')] = (s.miniRamp || 'off') !== 'off';
    out[k('g_ramp', 'x')] = 376;
    out[k('g_ramp', 'y')] = 300;
    sigCache.key = sig; sigCache.base = s; sigCache.out = out;
    return out;
}

module.exports = { EDGES, LANES, EDGE_TITLES, SHORT, SLOT_GAUGES, DEFAULT_SLOTS, ROW_FIELDS, slotKey, rowKey, nudgeKey, settingsSchema, apply };
