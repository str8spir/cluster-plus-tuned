'use strict';
/**
 * gauge_style.js - cluster-plus-tuned 0.9.33: the "segments" look for the map-area bar gauges, after Sorin's
 * mock-up (2026-12-15): chunky LED-ladder segments inside a thin frame, the segment cuts level with the screen
 * (so a slanted bar ends like a parallelogram along the map's cut-out), a colour ramp along the bar, scale
 * marks, an icon with the label, text that can run along the bar, and boxed gear cells.
 */
const icons = require('./map_icons');
const design = require('./design');

const c01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const { Canvas } = require('./lib/canvas');

const hexCache = Object.create(null);
function rgba(c) {
    if (Array.isArray(c)) return c.length === 4 ? c : [c[0], c[1], c[2], 255];
    if (hexCache[c]) return hexCache[c];
    const s = String(c).replace('#', '');
    const v = [parseInt(s.slice(0, 2), 16), parseInt(s.slice(2, 4), 16), parseInt(s.slice(4, 6), 16), s.length >= 8 ? parseInt(s.slice(6, 8), 16) : 255];
    hexCache[c] = v;
    return v;
}
function mix(a, b, t) { a = rgba(a); b = rgba(b); return [0, 1, 2, 3].map((i) => Math.round(a[i] + (b[i] - a[i]) * t)); }
function rampAt(stops, f) {
    if (!stops || !stops.length) return [255, 255, 255, 255];
    if (stops.length === 1) return rgba(stops[0]);
    const x = c01(f) * (stops.length - 1), i = Math.min(stops.length - 2, Math.floor(x));
    return mix(stops[i], stops[i + 1], x - i);
}

// colour ramps along the bar (start -> end)
const RAMPS = {
    amber: ['#8a5a12', '#e0a530', '#ffd95a'],
    green: ['#1f7a3a', '#35c95f', '#9cff9e'],
    red: ['#7a1f1f', '#e04040', '#ff8a7a'],
    cyan: ['#1d5f8a', '#38c7ff', '#a8ecff'],
    shift: ['#2fbf4f', '#9be33a', '#ffd23a', '#ff8a2a', '#ff3b30'],
    white: ['#9aa4b2', '#e8edf3', '#ffffff'],
};

// the icon each gauge shows beside its label
const ICONS = {
    g_oil: icons.oilCan, g_cool: icons.coolant, g_gbx: icons.gearbox, g_btemp: (cv, x, y, s, col) => icons.battery(cv, x, y, s, col, {}),
    g_soc: (cv, x, y, s, col) => icons.battery(cv, x, y, s, col, {}), g_brake: icons.brakeDisc, g_regen: icons.bolt, g_power: icons.engine, g_rpm: icons.engine,
    g_hvkw: icons.bolt, g_pedal: icons.engine, g_torque: icons.engine, g_boost: icons.intakeAir, g_iat: icons.intakeAir,
    g_v12: (cv, x, y, s, col) => icons.battery(cv, x, y, s, col, {}), g_erange: icons.plug,
    g_front: icons.gearbox, g_rear: icons.gearbox,
};

/** The level cut: s + d * k is constant along a screen-level line (horizontal for upright bars, vertical for flat ones). */
function cutSlope(path) {
    const P = path.pts, a = P[0], b = P[Math.min(P.length - 1, 4)];
    const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
    const c = Math.cos(ang), s = Math.sin(ang);
    const k = Math.abs(s) > Math.abs(c) ? c / s : -s / c;
    return clamp(k, -1.2, 1.2);
}

/**
 * Paint a segmented bar (design.js tokens). m: barModel ({ segs: [[from, to, colour]], family, warnCol, center, blink }).
 * A segment is lit when its middle lies in one of m.segs (so two-sided "balance" bars light from the centre).
 * T: half thickness. blinkOn: the blink phase (shift point, warnings).
 */
function paintSegments(cv, geo, m, T, blinkOn, strong) {
    const f = geo.field, path = geo.path, L = path.all, S = f.S, D = f.D, idx = f.idx, w = cv.w;
    const k = geo.cut === undefined ? (geo.cut = cutSlope(path)) : geo.cut;
    const n = Math.max(6, Math.round(L / design.TOKENS.segPitch)), segLen = L / n, gap = Math.max(2, segLen * design.TOKENS.segGap);
    const segs = m.segs || [];
    const fam = design.FAMILY[m.family] || null;
    const base = m.ramp ? RAMPS[m.ramp] : (fam && fam.ramp) || null;
    const litAt = (pos) => {
        for (let q = 0; q < segs.length; q++) if (pos >= segs[q][0] - 0.5 / n && pos <= segs[q][1] + 0.5 / n && segs[q][1] - segs[q][0] > 0.002) return segs[q];
        return null;
    };
    let litLo = 1, litHi = 0;
    segs.forEach((q) => { if (q[1] - q[0] > 0.002) { litLo = Math.min(litLo, q[0]); litHi = Math.max(litHi, q[1]); } });
    const colOf = (pos, sg) => {
        if (m.warnCol) return rgba(m.warnCol);
        if (m.family === 'balance' || !base) return rgba(sg[2]);
        return rampAt(base, pos);
    };
    const tk = design.TOKENS;
    // 0.9.46 strong: a brighter frame, fuller unlit segments and a dark band round the bar, so it reads over the
    // shaded sides of the map
    const frameCol = strong ? mix(base ? rampAt(base, 0.7) : rgba(m.col || '#e8edf3'), [255, 255, 255, 255], 0.2)
        : mix(base ? rampAt(base, 0.6) : rgba(m.col || '#e8edf3'), [0, 0, 0, 255], 0.25);
    frameCol[3] = strong ? 255 : tk.frame.alpha;
    const unlitA = strong ? 92 : tk.unlitAlpha;
    const dark = strong ? [2, 5, 10, 205] : [2, 6, 12, 170];
    const fr0 = T + tk.frame.gap, fr1 = fr0 + (strong ? tk.frame.width + 0.6 : tk.frame.width), g1 = fr1 + tk.glow.width + (strong ? 1 : 0);
    for (let j = 0; j < idx.length; j++) {
        const i = idx[j], s = S[i], d = D[i], ad = Math.abs(d);
        if (ad > g1 + 0.5) continue;
        const sp = s + d * k;
        if (sp < -g1 || sp > L + g1) continue;
        const x = i % w, y = (i / w) | 0;
        const inner = ad <= T && sp >= 0 && sp <= L;
        if (!inner) {
            const fr = (ad > fr0 && ad <= fr1 && sp >= -fr1 && sp <= L + fr1) || ((sp < -fr0 || sp > L + fr0) && sp >= -fr1 && sp <= L + fr1 && ad <= fr1);
            if (fr) { cv._blend(x, y, frameCol, c01(fr1 + 0.5 - ad) * c01(sp + fr1 + 0.5) * c01(L + fr1 + 0.5 - sp)); continue; }
            if (ad <= fr0 && sp >= -fr0 && sp <= L + fr0) { cv._blend(x, y, dark, 1); continue; }
            // the glow: round the lit stretch only, fading out
            const pos = c01(sp / L);
            const out = Math.max(ad - fr1, sp < 0 ? -sp - fr1 : 0, sp > L ? sp - L - fr1 : 0);
            if (strong) cv._blend(x, y, [2, 5, 10, Math.round(150 * c01(1 - out / (g1 - fr1)))], 1);
            if (litHi > litLo && pos >= litLo && pos <= litHi && !(m.blink && !blinkOn)) {
                const sg = litAt(pos);
                if (sg) {
                    const gc = colOf(pos, sg).slice();
                    gc[3] = Math.round(tk.glow.alpha * (strong ? 1.4 : 1) * c01(1 - out / tk.glow.width));
                    if (gc[3] > 2) cv._blend(x, y, gc, 1);
                }
            }
            continue;
        }
        const seg = Math.floor(sp / segLen), r = sp - seg * segLen;
        if (r > segLen - gap) { cv._blend(x, y, dark, 1); continue; }
        const pos = (seg + 0.5) / n;
        const sg = litAt(pos);
        let col;
        if (sg) {
            col = colOf(pos, sg);
            if (m.blink && !blinkOn) col = mix(col, [0, 0, 0, 255], 0.65);
            if (r < 1.5) col = mix(col, '#ffffff', tk.leadingEdge);
        } else {
            const c0 = base ? rampAt(base, pos) : (m.family === 'balance' && fam ? rgba(pos < 0.5 ? fam.left : fam.right) : rgba(m.col || '#9aa4b2'));
            col = [c0[0], c0[1], c0[2], unlitA];
        }
        cv._blend(x, y, col, c01(T + 0.5 - ad));
    }
    // a two-sided bar: a bright zero mark in the middle
    if (m.center) {
        for (let j = 0; j < idx.length; j++) {
            const i = idx[j], sp = S[i] + D[i] * k;
            if (Math.abs(D[i]) <= T + 1 && Math.abs(sp - L / 2) <= 1) cv._blend(i % w, (i / w) | 0, [255, 255, 255, 230], 1);
        }
    }
}

/** Text drawn on its own canvas and turned by ang (radians) about its centre (cx, cy). */
// 0.9.48: the turned pixels are worked out once per text / size / colour / angle / sub-pixel place and kept
// (the label of a slanted bar never changes, so a repaint only copies them: was the gauges' biggest CPU cost)
const ROT_CACHE = new Map();
function rotText(cv, str, cx, cy, ang, size, col, drawText, opts) {
    const fx = Math.round((cx - Math.floor(cx)) * 4) / 4, fy = Math.round((cy - Math.floor(cy)) * 4) / 4;
    const key = str + '|' + size + '|' + String(col) + '|' + ang.toFixed(4) + '|' + fx + ',' + fy + '|' + JSON.stringify(opts || {}) + '|' + (drawText.id || drawText.name || '');
    let pix = ROT_CACHE.get(key);
    if (!pix) {
        pix = rotPixels(cv, str, fx, fy, ang, size, col, drawText, opts);
        if (ROT_CACHE.size > 200) ROT_CACHE.delete(ROT_CACHE.keys().next().value);
        ROT_CACHE.set(key, pix);
    }
    const ox = Math.floor(cx), oy = Math.floor(cy);
    for (let i = 0; i < pix.length; i++) { const q = pix[i]; cv._blend(ox + q[0], oy + q[1], q[2], q[3]); }
}
function rotPixels(cv, str, cx, cy, ang, size, col, drawText, opts) {
    const out = [];
    // 0.9.46: room for the larger text and the halo of the strong looks (legible.js), the text in the middle
    const tw0 = cv.textWidth(str, size, opts);
    if (tw0 < 1) return out;
    const tw = Math.ceil(tw0 * 1.15 + 24), th = Math.ceil(size * 1.9 + 12);
    const tc = new Canvas(tw, th);
    drawText(tc, str, tw / 2, Math.round(th / 2 + size * 0.36), size, col, Object.assign({}, opts, { align: 'center' }));
    const ca = Math.cos(ang), sa = Math.sin(ang), hw = tw / 2, hh = th / 2;
    const ex = Math.abs(ca) * hw + Math.abs(sa) * hh, ey = Math.abs(sa) * hw + Math.abs(ca) * hh;
    const d = tc.d;
    for (let py = Math.floor(cy - ey); py <= Math.ceil(cy + ey); py++) {
        for (let px = Math.floor(cx - ex); px <= Math.ceil(cx + ex); px++) {
            const dx = px + 0.5 - cx, dy = py + 0.5 - cy;
            const u = dx * ca + dy * sa + hw - 0.5, v = -dx * sa + dy * ca + hh - 0.5;
            if (u < 0 || v < 0 || u >= tw - 1 || v >= th - 1) continue;
            const iu = Math.floor(u), iv = Math.floor(v), fu = u - iu, fv = v - iv;
            const a = (iv * tw + iu) * 4, b = a + 4, e = a + tw * 4, g = e + 4;
            const wa = (1 - fu) * (1 - fv), wb = fu * (1 - fv), we = (1 - fu) * fv, wg = fu * fv;
            const al = d[a + 3] * wa + d[b + 3] * wb + d[e + 3] * we + d[g + 3] * wg;
            if (al < 2) continue;
            const c = [0, 1, 2].map((q) => (d[a + q] * d[a + 3] * wa + d[b + q] * d[b + 3] * wb + d[e + q] * d[e + 3] * we + d[g + q] * d[g + 3] * wg) / al);
            c.push(255);
            out.push([px, py, c, al / 255]);
        }
    }
    return out;
}

/** The direction of the path at s (radians), and the point there offset d across it. */
function frameAt(path, s, d, pointAt) {
    const L = path.all, p0 = pointAt(path, clamp(s - 3, 0, L)), p1 = pointAt(path, clamp(s + 3, 0, L));
    const ang = Math.atan2(p1[1] - p0[1], p1[0] - p0[0]);
    const p = pointAt(path, clamp(s, 0, L));
    return { ang, x: p[0] - Math.sin(ang) * d, y: p[1] + Math.cos(ang) * d };
}

/** Scale marks (0 / half / full) beside the bar, small and upright. */
function paintTicks(cv, geo, m, T, drawText, pointAt) {
    if (!m.scale) return;
    const L = geo.path.all;
    [[0, m.scale[0]], [0.5, m.scale[1]], [1, m.scale[2]]].forEach((tk) => {
        if (tk[1] === undefined || tk[1] === null || tk[1] === '') return;
        // with the text along the bar (inner side) the marks go on the outer side
        const fr = frameAt(geo.path, tk[0] * L, (geo.label === 'along' ? -(geo.side || 1) : 1) * (T + 10), pointAt);
        drawText(cv, String(tk[1]), fr.x, fr.y + 4, 11, [200, 210, 222, 230], { font: 'bold', align: 'center' });
    });
}

/** Label along the bar (turned with it, never upside down), the value upright past the bar's middle. */
function paintAlong(cv, geo, m, T, ctx, pointAt, icon) {
    const L = geo.path.all, o = geo.off || [0, 0, 0, 0];
    const sd = geo.side || 1;              // the side facing the map's middle (geometry)
    const mid = frameAt(geo.path, L * 0.36, sd * (T + 14), pointAt);
    let ang = mid.ang;
    if (Math.cos(ang) < -0.01 || (Math.abs(Math.cos(ang)) <= 0.01 && Math.sin(ang) > 0)) ang += Math.PI;
    const ts = geo.ts || 1;
    if (geo.detail !== 'min') rotText(cv, m.label, mid.x + o[0], mid.y + o[1], ang, Math.round(15 * ts), ctx.COL.tagBlue, ctx.drawText, { font: 'bold', spacing: 1 });
    if (icon) {
        const e = frameAt(geo.path, L * 0.95, sd * (T + 15), pointAt);
        icon(cv, e.x - 9 + o[0], e.y - 9 + o[1], 18, ctx.COL.tagBlue);
    }
    const v = frameAt(geo.path, L * 0.78, sd * (T + 32), pointAt);
    ctx.drawText(cv, m.value, v.x + o[2], v.y + 8 * ts + o[3], Math.round(22 * ts), m.col, { font: 'bold', align: 'center' });
}

/** Boxed gear cells: the stage letter, then 1..8 shaded green to red, the current one lit. */
function paintGearBoxes(cv, geo, g, ctx, state, pointAt) {
    const path = geo.path, L = path.all;
    const cells = [g.stageLetter, '1', '2', '3', '4', '5', '6', '7', '8'];
    const n = cells.length, pitch = L / (n - 1);
    const blink = Math.floor((ctx.now || 0) / 90) % 2 === 0;
    let anim = false;
    for (let i = 0; i < n; i++) {
        const p = pointAt(path, i * pitch);
        const gearNo = i;                       // 0 = stage letter
        const cur = i === 0 ? g.gearIdx < 0 : g.gearIdx === 3 + i;
        const shade = i === 0 ? rgba('#9aa4b2') : rampAt(RAMPS.shift, (i - 1) / 7);
        let fill = cur ? (g.electric ? rgba('#3d9bff') : shade) : [shade[0], shade[1], shade[2], 70];
        let border = cur ? [255, 255, 255, 255] : [shade[0], shade[1], shade[2], 150];
        if (g.hintIdx === 3 + gearNo && gearNo > 0) { anim = true; border = blink ? rgba('#ef4444') : [239, 68, 68, 80]; fill = blink ? [239, 68, 68, 140] : fill; }
        const bw = Math.min(30, pitch - 3), bh = 30;
        cv.roundRect(p[0] - bw / 2, p[1] - bh / 2, bw, bh, 4, [2, 6, 12, 200]);
        cv.roundRect(p[0] - bw / 2 + 1.5, p[1] - bh / 2 + 1.5, bw - 3, bh - 3, 3, fill);
        cv.strokeRoundRect(p[0] - bw / 2, p[1] - bh / 2, bw, bh, 4, cur ? 2 : 1.2, border);
        ctx.drawText(cv, cells[i], p[0], p[1] + 7, cur ? 20 : 17, cur ? [255, 255, 255, 255] : [235, 240, 246, 220], { font: 'bold', align: 'center' });
    }
    // caption under the row (the asset sheet's "SHIFT <> M4"): arrows are drawn, the font may not have them
    const mid = pointAt(path, L / 2), cy = mid[1] + 34;
    const now = g.gearIdx >= 4 ? (g.electric ? 'EV ' : g.stageLetter) + (g.gearIdx - 3) : g.stageLetter;
    const capCol = [158, 197, 235, 220], hot = g.hintIdx > 0 && blink;
    ctx.drawText(cv, 'SHIFT', mid[0] - 16, cy, 12, capCol, { font: 'bold', align: 'right', spacing: 1 });
    const tri = (x, dir, col) => { for (let k = 0; k <= 5; k++) { const h = 1 + k * 1.6; cv.fillRect(x + (dir < 0 ? k : 5 - k), cy - 4.5 - h / 2, 1, h, col); } };
    tri(mid[0] - 11, -1, capCol);
    tri(mid[0] + 3, 1, hot ? rgba('#ef4444') : capCol);
    ctx.drawText(cv, now, mid[0] + 16, cy, 13, hot ? rgba('#ef4444') : [255, 255, 255, 240], { font: 'bold', align: 'left' });
    return anim;
}

module.exports = { RAMPS, ICONS, paintSegments, rotText, paintTicks, paintAlong, paintGearBoxes, cutSlope, rampAt, frameAt };
