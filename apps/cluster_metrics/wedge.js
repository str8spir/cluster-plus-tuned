'use strict';
/**
 * wedge.js - cluster-plus-tuned 0.9.53: the "corner wedge" look (Sorin's pick, 2026-12-23), angular, BMW M-like.
 *
 *   wedge   a gauge that fills one of the map's cut corners: bands parallel to the cutout's slanted edge light up
 *           from the corner outward as the value rises; the label, the value (big) and a state word sit upright
 *           inside the wedge, near the corner. Oil / coolant show their good range as two green marks and say
 *           COLD / WARMING / OPTIMAL / WARM / HOT. The battery says CHARGING (chevrons running) or the kW used.
 *   split   the xDrive front / rear split as one slanted tab: F 38 | 62 R (g_front with the wedge look).
 *   mbox    the gear as a big slanted box (P R N D / 1-8, M stripe under it), the programme beside it (g_gears).
 *
 * Every shape is drawn upright in its own picture: text never turns (Sorin's rule since 0.9.31).
 * Strict Node 8.16.2 (ES2017).
 */
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const isNum = (x) => typeof x === 'number' && isFinite(x);
const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

const CORNERS = ['tl', 'tr', 'bl', 'br'];
const BASE_W = 300, BASE_H = 176;          // at length 200: the map's top-left cut corner, measured on map_backdrop.jpg
const SLANT = 0.57;                        // where the slanted edge meets the wedge's inner side (of its width)
const BANDS = 10;
const M_BLUE = [0, 129, 198, 255], M_DARK = [30, 48, 140, 255], M_RED = [226, 30, 40, 255];
const GREEN = [50, 205, 110, 255], BACK = [8, 10, 16, 165], TRACK = [44, 52, 66, 200], EDGE = [236, 240, 246, 255];
const SPLIT_W = 220, SPLIT_H = 30, BOX_W = 236, BOX_H = 104;

/** The wedge's shape for a corner and a length (80..420; 200 = 300 x 176 px). */
function geometry(corner, len) {
    const c = CORNERS.indexOf(corner) >= 0 ? corner : 'tl';
    const sc = clamp(len, 80, 420) / 200;
    const w = Math.round(BASE_W * sc), h = Math.round(BASE_H * sc);
    // the top-left template, mirrored for the other corners: corner point, then the inner edge (slant, then flat)
    const tpl = [[0, 0], [1, 0], [SLANT, 1], [0, 1]];
    const fx = c[1] === 'r', fy = c[0] === 'b';
    const pts = tpl.map((p) => [(fx ? 1 - p[0] : p[0]) * w, (fy ? 1 - p[1] : p[1]) * h]);
    return { corner: c, w, h, sc, at: pts[0], edge: pts.slice(1), right: fx, bottom: fy };
}

/** The bands from the corner up to frac (0..1), each a run of convex quads along the edge. */
function bands(cv, g, frac, col, from) {
    const n = BANDS;
    for (let k = 0; k < n; k++) {
        const t0 = (k + 0.12) / n, t1 = (k + 0.88) / n;
        const lit = (k + 0.5) / n <= frac + 1e-6;
        if (from !== undefined && !lit && from === 'lit') continue;
        for (let i = 0; i < g.edge.length - 1; i++) {
            const a = g.edge[i], b = g.edge[i + 1];
            cv.convex([lerp(g.at, a, t0), lerp(g.at, b, t0), lerp(g.at, b, t1), lerp(g.at, a, t1)], lit ? col : TRACK);
        }
    }
}

/** A line across the wedge at frac (parallel to the edge). */
function mark(cv, g, frac, col, width) {
    for (let i = 0; i < g.edge.length - 1; i++) {
        const a = lerp(g.at, g.edge[i], frac), b = lerp(g.at, g.edge[i + 1], frac);
        cv.line(a[0], a[1], b[0], b[1], width, col);
    }
}

/** What a temperature means: COLD, WARMING, OPTIMAL, WARM, HOT, with its colour. */
function tempState(v, lo, ok0, ok1, hot, COL) {
    if (!isNum(v)) return { word: '', col: COL.dim };
    if (v < lo) return { word: 'COLD', col: COL.icyBlue };
    if (v < ok0) return { word: 'WARMING', col: COL.icyBlue };
    if (v <= ok1) return { word: 'OPTIMAL', col: GREEN };
    if (v < hot) return { word: 'WARM', col: COL.amber };
    return { word: 'HOT', col: COL.red };
}

/**
 * The wedge's extra meaning for a gauge: { frac, col, state, stateCol, zone: [a, b] | null, chevrons }.
 * m: map_gauges.barModel's model. ctx: the gauge context (t, thresh, COL, now).
 */
function meaning(id, m, ctx) {
    const t = ctx.t || {}, COL = ctx.COL, th = ctx.thresh || {};
    let frac = 0;
    (m.segs || []).forEach((sg) => { frac = Math.max(frac, m.center ? Math.abs((sg[0] < 0.5 ? sg[0] : sg[1]) - 0.5) * 2 : sg[1]); });
    let col = (m.segs && m.segs[0] && m.segs[0][2]) || m.col;
    const out = { frac: clamp(frac, 0, 1), col, state: '', stateCol: m.col, zone: null, chevrons: false };
    if (id === 'g_oil' || id === 'g_cool') {
        const oil = id === 'g_oil', v = oil ? t.oilTempC : t.coolantTempC, lo = oil ? 40 : 40, hi = oil ? 140 : 130;
        const ok0 = oil ? (th.oilOkLoC || 90) : (th.coolOkLoC || 85), ok1 = oil ? (th.oilOkHiC || 115) : (th.coolOkHiC || 105);
        const hot = oil ? (th.oilWarnC || 118) + 6 : (th.coolantWarnC || 108);
        const s = tempState(v, lo + 20, ok0, ok1, hot, COL);
        out.state = s.word; out.stateCol = s.col; out.zone = [(ok0 - lo) / (hi - lo), (ok1 - lo) / (hi - lo)];
        out.col = s.word === 'OPTIMAL' ? EDGE : s.col;
    } else if (id === 'g_soc') {
        const kw = isNum(t.hvKw) ? t.hvKw : null;
        if (kw !== null && kw < -0.5) { out.state = 'CHARGING +' + (-kw).toFixed(1) + ' kW'; out.stateCol = GREEN; out.chevrons = true; }
        else if (kw !== null && kw > 0.5) { out.state = 'USING ' + Math.round(kw) + ' kW'; out.stateCol = [200, 210, 222, 255]; }
    } else if (id === 'g_brake') {
        out.state = m.label === 'ABS' ? 'ABS' : '';
        out.stateCol = COL.red;
    }
    return out;
}

/** Paint a wedge gauge. Returns true while it animates (charging chevrons). */
function paint(cv, g, id, m, ctx) {
    const COL = ctx.COL, mm = meaning(id, m, ctx), sc = g.sc;
    cv.clear([0, 0, 0, 0]);
    cv.convex([g.at].concat(g.edge), BACK);
    bands(cv, g, mm.frac, mm.col);
    if (mm.zone) { mark(cv, g, clamp(mm.zone[0], 0, 1), GREEN, 2.5); mark(cv, g, clamp(mm.zone[1], 0, 1), GREEN, 2.5); }
    // the cutout's edge, bright, with the M colours where it meets the map's flat side
    for (let i = 0; i < g.edge.length - 1; i++) cv.line(g.edge[i][0], g.edge[i][1], g.edge[i + 1][0], g.edge[i + 1][1], 2.5, EDGE);
    let anim = false;
    if (mm.chevrons) {
        // three chevrons running outward along the wedge's middle
        const ph = ((ctx.now || 0) % 900) / 900;
        const mid = lerp(g.edge[0], g.edge[1], 0.5);
        for (let k = 0; k < 3; k++) {
            const tt = 0.25 + ((k / 3 + ph) % 1) * 0.6, p = lerp(g.at, mid, tt), q = lerp(g.at, mid, tt + 0.1);
            const dx = q[0] - p[0], dy = q[1] - p[1], nx = -dy, ny = dx, s = 1.3;
            cv.convex([[p[0] + nx * s, p[1] + ny * s], [q[0], q[1]], [p[0] - nx * s, p[1] - ny * s], [p[0] + dx * 0.4, p[1] + dy * 0.4]], [255, 255, 255, 220]);
        }
        anim = true;
    }
    // the text, upright, near the corner
    const pad = Math.round(14 * sc), al = g.right ? 'right' : 'left', x = g.right ? g.w - pad : pad;
    const big = Math.round(clamp(36 * sc, 20, 64)), small = Math.round(clamp(13 * sc, 10, 20));
    const top = g.bottom ? g.h - pad - small - big - (mm.state ? small + 4 : 0) - 6 : pad;
    // a dark plate behind the text, so it reads over lit bands
    const tw = (str, sz) => (typeof cv.textWidth === 'function' ? cv.textWidth(str, sz, { font: 'bold' }) : str.length * sz * 0.6);
    const pw = Math.max(tw(m.label, small) + 8, tw(m.value, big), mm.state ? tw(mm.state, small) + 8 : 0) + 14;
    const ph = small + big + 14 + (mm.state ? small + 6 : 0), py = top - 5, ps = Math.round(8 * sc);
    const px0 = g.right ? x - pw + 6 : x - 8, px1 = px0 + pw;
    cv.convex([[px0 + ps, py], [px1 + ps, py], [px1, py + ph], [px0, py + ph]], [6, 8, 12, 225]);
    ctx.drawText(cv, m.label, x, top + small, small, [170, 182, 196, 255], { font: 'bold', align: al, spacing: 1 });
    ctx.drawText(cv, m.value, x, top + small + 4 + big, big, m.col === COL.dim ? COL.dim : EDGE, { font: 'bold', align: al });
    if (mm.state) ctx.drawText(cv, mm.state, x, top + small + big + 10 + small, small, mm.stateCol, { font: 'bold', align: al, spacing: 1 });
    return anim;
}

/** A key for what the wedge shows (repaint only on a visible change). */
function key(g, id, m, ctx) {
    const mm = meaning(id, m, ctx);
    return [g.corner, g.w, Math.round(mm.frac * BANDS * 2), String(mm.col), m.label, m.value, mm.state, mm.chevrons ? Math.floor((ctx.now || 0) / 100) : ''].join('|');
}

/* ---------- the xDrive split tab ---------- */
function splitGeometry(len) { const sc = clamp(len, 80, 420) / 200; return { w: Math.round(SPLIT_W * sc), h: Math.round(SPLIT_H * sc), sc }; }
function paintSplit(cv, g, ctx) {
    const t = ctx.t || {}, COL = ctx.COL, sk = Math.round(10 * g.sc);
    const fp = isNum(t.xdriveFrontPct) && t.xdriveFrontPct >= 0 && t.xdriveFrontPct <= 100 ? t.xdriveFrontPct : null;
    cv.clear([0, 0, 0, 0]);
    const W = g.w - sk, H = g.h, f = fp === null ? 0.5 : fp / 100, sp = sk + W * f;
    cv.convex([[sk, 0], [g.w, 0], [g.w - sk, H], [0, H]], BACK);
    if (fp !== null) {
        if (f > 0.01) cv.convex([[sk, 0], [sp, 0], [sp - sk, H], [0, H]], M_BLUE);
        if (f < 0.99) cv.convex([[sp + 3, 0], [g.w, 0], [g.w - sk, H], [sp - sk + 3, H]], M_RED);
    }
    const sz = Math.round(clamp(16 * g.sc, 11, 30)), y = H / 2 + sz * 0.36, approx = t.xdriveSrc === 'lmv' ? '~' : '';
    ctx.drawText(cv, fp === null ? 'F --' : 'F ' + approx + Math.round(fp), sk + 6, y, sz, EDGE, { font: 'bold' });
    ctx.drawText(cv, fp === null ? '-- R' : approx + Math.round(100 - fp) + ' R', g.w - sk - 6, y, sz, EDGE, { font: 'bold', align: 'right' });
    return false;
}
function splitKey(g, ctx) { const t = ctx.t || {}; return [g.w, isNum(t.xdriveFrontPct) ? Math.round(t.xdriveFrontPct) : '', t.xdriveSrc].join('|'); }

/* ---------- the gear box ---------- */
function boxGeometry(len) { const sc = clamp(len, 80, 420) / 200; return { w: Math.round(BOX_W * sc), h: Math.round(BOX_H * sc), sc }; }
/** g: map_gauges.gearState(ctx). */
function paintBox(cv, geo, gs, ctx) {
    const sc = geo.sc, COL = ctx.COL;
    cv.clear([0, 0, 0, 0]);
    const bx = Math.round(70 * sc), bw = Math.round(92 * sc), bh = Math.round(86 * sc), sk = Math.round(14 * sc);
    cv.convex([[bx + sk, 0], [bx + bw + sk, 0], [bx + bw, bh], [bx, bh]], [8, 10, 16, 230]);
    const wl = Math.max(2, 2.5 * sc), o = [[bx + sk, 0], [bx + bw + sk, 0], [bx + bw, bh], [bx, bh], [bx + sk, 0]];
    for (let i = 0; i < 4; i++) cv.line(o[i][0], o[i][1], o[i + 1][0], o[i + 1][1], wl, gs.electric ? [61, 155, 255, 255] : EDGE);
    // the M stripe under it
    const sw = Math.round(bw / 3) - 2;
    [M_BLUE, M_DARK, M_RED].forEach((c, i) => {
        const x0 = bx + i * (sw + 3), y0 = bh + Math.round(6 * sc), hh = Math.max(3, Math.round(5 * sc));
        cv.convex([[x0 + 2, y0], [x0 + sw + 2, y0], [x0 + sw, y0 + hh], [x0, y0 + hh]], c);
    });
    // the big letter / gear
    const st = gs.index;
    const big = st === 0 ? 'P' : st === 1 ? 'R' : st === 2 ? 'N' : gs.gearIdx >= 4 ? String(gs.gearIdx - 3) : gs.prog;
    const bs = Math.round(66 * sc), shift = gs.hintIdx >= 0 && Math.floor((ctx.now || 0) / 90) % 2 === 0;
    ctx.drawText(cv, big, bx + sk / 2 + bw / 2, bh / 2 + bs * 0.36, bs, shift ? COL.red : EDGE, { font: 'bold', align: 'center' });
    // P R N D on the left, the programme on the right
    const ss = Math.round(clamp(15 * sc, 10, 28));
    ['P', 'R', 'N', 'D'].forEach((c, i) => {
        const lit = (i < 3 && st === i) || (i === 3 && st >= 3);
        ctx.drawText(cv, c, Math.round(4 * sc) + i * Math.round(15 * sc), bh - Math.round(10 * sc), ss, lit ? EDGE : [110, 120, 134, 255], { font: 'bold' });
    });
    const progTxt = gs.prog === 'M' ? 'M' : gs.prog === 'S' ? 'S' : gs.electric ? 'EV' : 'D';
    ctx.drawText(cv, progTxt, bx + bw + sk + Math.round(10 * sc), Math.round(34 * sc), Math.round(clamp(20 * sc, 11, 36)), gs.prog === 'M' || gs.prog === 'S' ? M_BLUE : gs.electric ? [61, 155, 255, 255] : [170, 182, 196, 255], { font: 'bold' });
    return gs.hintIdx >= 0;
}

module.exports = { CORNERS, geometry, paint, key, meaning, tempState, splitGeometry, paintSplit, splitKey, boxGeometry, paintBox, BASE_W, BASE_H };
