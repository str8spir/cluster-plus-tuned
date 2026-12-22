'use strict';
/**
 * widgets.js - cluster-plus-tuned 0.9.50: map-area gauge widgets placed freely by the designer.
 *
 * A layout is a list of widgets, saved as JSON (map_widgets.json in the app's data folder):
 *   { g: 'g_power',            which value (map_gauges.GAUGES, bars)
 *     look: 'bar' | 'arc',     a straight bar, or a bar bent into a dial
 *     x, y,                    where the bar starts on the 1088x480 map (px)
 *     len,                     its length, 80..420 px (an arc: the length of its curve)
 *     thick,                   its thickness, 12..32 px: sets the text size too
 *     angle,                   its direction at the start, -180..180 degrees
 *     bend,                    an arc's turn end to end, -240..240 degrees (bar: 0)
 *     label }                  inline | along | above | below | off
 * A widget scales by its box: a short or thin one drops detail (scale marks, then label and icon) instead of
 * shrinking text past reading (map_gauges.geometry 'detail').
 *
 * apply(s, layout) turns the layout into the per-gauge mw_* values map_gauges draws from, like slots.apply.
 *
 * Strict Node 8.16.2 (ES2017).
 */
const fs = require('fs');
const path = require('path');
const MG = require('./map_gauges');

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const isNum = (x) => typeof x === 'number' && isFinite(x);
const k = (id, f) => 'mw_' + id + '_' + f;
const LABELS = ['inline', 'along', 'above', 'below', 'off'];
const CORNERS = ['tl', 'tr', 'bl', 'br'];

/** A widget with every field present and in range; null for one that can't be drawn. */
function normalize(w) {
    if (!w || typeof w !== 'object') return null;
    const spec = MG.BY_ID[w.g];
    if (!spec || (spec.kind !== 'bar' && spec.kind !== 'gears')) return null;
    const n = (v, d, a, b) => clamp(isNum(Number(v)) && v !== null && v !== '' ? Number(v) : d, a, b);
    // 0.9.53: the gear row (strip | box) and the corner wedge look
    if (spec.kind === 'gears') {
        const look = w.look === 'box' ? 'box' : 'strip';
        return { g: w.g, look, x: Math.round(n(w.x, spec.x, 0, MG.MAP_W)), y: Math.round(n(w.y, spec.y, 0, MG.MAP_H)),
            len: Math.round(n(w.len, 200, 80, 420)), thick: 20, angle: look === 'box' ? 0 : Math.round(n(w.angle, 0, -180, 180)), bend: 0, label: 'off' };
    }
    const look = w.look === 'arc' ? 'arc' : w.look === 'wedge' ? 'wedge' : 'bar';
    const out = {
        g: w.g, look,
        x: Math.round(n(w.x, spec.x, 0, MG.MAP_W)), y: Math.round(n(w.y, spec.y, 0, MG.MAP_H)),
        len: Math.round(n(w.len, look === 'arc' ? 260 : 200, 80, 420)),
        thick: Math.round(n(w.thick, 20, 12, 32) / 2) * 2,
        angle: look === 'wedge' ? 0 : Math.round(n(w.angle, look === 'arc' ? 180 : 0, -180, 180)),
        bend: look === 'arc' ? Math.round(n(w.bend, 180, -240, 240)) : 0,
        label: LABELS.indexOf(w.label) >= 0 ? w.label : (look === 'arc' ? 'below' : 'inline'),
    };
    if (look === 'wedge') out.corner = CORNERS.indexOf(w.corner) >= 0 ? w.corner : 'tl';
    return out;
}

/** The values map_gauges draws: every gauge off, then each widget's (the first one wins for a gauge used twice). */
function apply(s, layout) {
    const out = Object.create(s || {});
    MG.GAUGES.forEach((g) => { out[k(g.id, 'show')] = false; });
    const used = {};
    (Array.isArray(layout) ? layout : []).forEach((raw) => {
        const w = normalize(raw);
        if (!w || used[w.g]) return;
        used[w.g] = true;
        const id = w.g;
        out[k(id, 'show')] = true;
        out[k(id, 'look')] = w.look === 'wedge' ? 'wedge' : MG.BY_ID[id].kind === 'gears' ? (w.look === 'box' ? 'mbox' : 'boxes') : 'segments';
        out[k(id, 'corner')] = w.corner || 'tl';
        out[k(id, 'style')] = w.look === 'arc' ? 'curved' : 'straight';
        out[k(id, 'bend')] = w.bend;
        out[k(id, 'angle')] = w.angle;
        out[k(id, 'len')] = w.len;
        out[k(id, 'thick')] = w.thick;
        out[k(id, 'label')] = w.label;
        out[k(id, 'size')] = 100;
        out[k(id, 'anchor')] = 'tl';
        ['lx', 'ly', 'vx', 'vy', 'fx', 'fy'].forEach((f) => { out[k(id, f)] = 0; });
        out[k(id, 'edge')] = 'free';
        out[k(id, 'pair')] = 'none';
        // x / y name the bar's start: the canvas goes where that puts it
        const geo = MG.geometry(MG.BY_ID[id], out);
        out[k(id, 'x')] = Math.round(w.x - geo.origin[0] + geo.pad[0]);
        out[k(id, 'y')] = Math.round(w.y - geo.origin[1] + geo.pad[1]);
    });
    return out;
}

/**
 * The layout the slot menus (0.9.48-0.9.49) make from these settings, as widgets: where each shown bar starts, how
 * long and thick it is drawn (row size included), its angle and label. The designer starts from it, so nothing
 * placed before is lost.
 */
function fromSettings(s) {
    const eff = MG.effective(require('./slots').apply(s || {}));
    const out = [];
    MG.GAUGES.forEach((spec) => {
        if (spec.kind !== 'bar' || !MG.isShown(spec, eff)) return;
        const geo = MG.geometry(spec, eff);
        const r = MG.gaugeRect(spec, eff, geo);
        const sc = r.w / Math.max(1, geo.w);
        const kk = (f) => eff[k(spec.id, f)];
        const bend = kk('style') === 'curved' ? Number(kk('bend')) || 0 : 0;
        const arc = Math.abs(bend) >= 90;
        const lab = String(kk('label') || 'inline');
        const w = normalize({
            g: spec.id, look: arc ? 'arc' : 'bar',
            x: r.x + geo.origin[0] * sc, y: r.y + geo.origin[1] * sc,
            len: geo.len * sc, thick: geo.T * 2 * sc, angle: Number(kk('angle')) || 0, bend,
            label: LABELS.indexOf(lab) >= 0 ? lab : 'inline',
        });
        if (w) out.push(w);
    });
    return out;
}

/** The saved layout, or null when there is none (the slots menus apply then). */
function load(dir) {
    try {
        const j = JSON.parse(fs.readFileSync(path.join(dir, 'map_widgets.json'), 'utf8'));
        const list = Array.isArray(j) ? j : (j && Array.isArray(j.widgets) ? j.widgets : null);
        return list ? list.map(normalize).filter(Boolean) : null;
    } catch (e) { return null; }
}

function save(dir, layout) {
    const list = (Array.isArray(layout) ? layout : []).map(normalize).filter(Boolean);
    const f = path.join(dir, 'map_widgets.json');
    fs.writeFileSync(f + '.tmp', JSON.stringify({ v: 1, widgets: list }, null, 1));
    fs.renameSync(f + '.tmp', f);
    return list;
}

/**
 * 0.9.52: how far the cluster pushes this widget to keep it inside the map ({ dx, dy }; 0, 0 = it sits where it says).
 * The designer moves the widget by that much, so its position is always where it shows: no dead presses at the map's
 * edges (a bar turned into an arc and back grew past the top and the arrows did nothing until it came back in).
 */
function overflow(w) {
    const n = normalize(w);
    if (!n) return { dx: 0, dy: 0 };
    const v = MG.effective(apply({}, [n])), spec = MG.BY_ID[n.g], geo = MG.geometry(spec, v), rc = MG.gaugeRect(spec, v, geo);
    const pad = geo.pad || [0, 0];
    return { dx: rc.x - (v[k(n.g, 'x')] - pad[0]), dy: rc.y - (v[k(n.g, 'y')] - pad[1]) };
}

module.exports = { overflow, normalize, apply, fromSettings, load, save, LABELS };
