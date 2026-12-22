'use strict';
/**
 * hud_ramp.js - Hybrid Ramp: a HUD gauge in the shape of the G80 M3's head-up rev display (a rail that climbs
 * from bottom left, bends round a knee and runs flat), made for plug-in hybrids. cluster-plus-tuned only.
 *
 * Idea and the ramp's shape after Redline's "Ramp" HUD layout (cauliflowermossgrape/idrive7-apps,
 * apps/redline/hud-m.js, MIT licence, Copyright (c) 2026 cauliflowermossgrape, HUD by @biscotit); the squared
 * digits (sqText) and the knee's construction are ported from it under that licence.
 * The drawing itself is new: every pixel of the gauge knows where it sits along the rail (s) and how far
 * under it (d), worked out once per size, so a band is one pass with no seams round the knee.
 *
 * What it shows (the knee is the zero):
 *   - the flat part, from the knee to the right, is DRIVE:
 *       power   engine power (cream), electric power stacked after it (blue): the system's power
 *       rpm     engine rpm (cream); electric power as a thin blue strip under the band
 *       auto    rpm while the engine runs, power while it is off
 *   - the climb, from the knee down to bottom left, is CHARGE: regen braking or the engine charging the
 *     battery fills it green from the knee down (BMW's own recuperation needle, or the battery's kW).
 *   - the gear (squared digits), a mode tag (EV, BOOST, REGEN, CHARGE), one big readout and the
 *     battery's charge / power on a small line.
 *
 * Draws on lib/canvas.js Canvas. Never throws into the renderer: callers wrap it.
 */
const { withAlpha } = require('./lib/canvas');

const W = 420, H = 100;
// the rail's top edge at 100 %: from P0 up to the knee corner K (rounded with radius KR), then flat to X1
const G = { x0: 40, y0: 84, kx: 108, ky: 18, x1: 408, kr: 40 };
// depths under the rail's top edge (px at 100 %): the rail, the band, the electric strip, the labels
const DP = { rail0: 0, rail1: 3, band0: 5, band1: 17, strip0: 19.5, strip1: 22.5, tab: 3.6 };

const PALETTES = {
    classic: { rail: '#f4f1e6', engine: '#f4f1e6', elec: '#3d9bff', charge: '#3ee08c', red: '#ff4636', yellow: '#ffd84a', text: '#f4f1e6', dim: '#f4f1e6' },
    bmwi: { rail: '#ffffff', engine: '#ffffff', elec: '#2b7bff', charge: '#22d3ff', red: '#ff4636', yellow: '#ffd84a', text: '#ffffff', dim: '#ffffff' },
    amber: { rail: '#ffb340', engine: '#ffb340', elec: '#3d9bff', charge: '#3ee08c', red: '#ff4636', yellow: '#ffe066', text: '#ffb340', dim: '#ffb340' },
};

const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const c01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const isNum = (x) => typeof x === 'number' && isFinite(x);

/** The rail's path at scale k: points, cumulative lengths, and where the knee (the zero) is. */
function buildPath(k) {
    const P0 = [G.x0 * k, G.y0 * k], K = [G.kx * k, G.ky * k], E = [G.x1 * k, G.ky * k], R = G.kr * k;
    const cl = Math.hypot(K[0] - P0[0], K[1] - P0[1]);
    const u = [(K[0] - P0[0]) / cl, (K[1] - P0[1]) / cl];
    const turn = Math.acos(u[0]);
    const dk = R * Math.tan(turn / 2);
    const T1 = [K[0] - u[0] * dk, K[1] - u[1] * dk];
    const C = [K[0] + dk, K[1] + R];
    const pts = [P0, T1];
    const a0 = Math.atan2(T1[1] - C[1], T1[0] - C[0]), a1 = -Math.PI / 2, N = 18;
    for (let i = 1; i <= N; i++) {
        const a = a0 + (a1 - a0) * i / N;
        pts.push([C[0] + R * Math.cos(a), C[1] + R * Math.sin(a)]);
    }
    pts.push(E);
    const len = [0];
    for (let i = 1; i < pts.length; i++) len.push(len[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    return { pts, len, all: len[len.length - 1], zero: (len[1] + len[N + 1]) / 2, k };
}

/**
 * For every pixel near the rail: s (px along it, past its ends too) and d (px under its top edge, signed).
 * Kept per size; only pixels with d in [-6, 40 k] are listed.
 */
function buildField(path, w, h) {
    const n = w * h, S = new Float32Array(n), D = new Float32Array(n), list = [];
    const pts = path.pts, len = path.len, last = pts.length - 1, k = path.k;
    const dMin = -6 * k, dMax = 40 * k;
    for (let py = 0; py < h; py++) {
        for (let px = 0; px < w; px++) {
            const qx = px + 0.5, qy = py + 0.5;
            let best = Infinity, bs = 0, bd = 0;
            for (let i = 1; i <= last; i++) {
                const ax = pts[i - 1][0], ay = pts[i - 1][1];
                const vx = pts[i][0] - ax, vy = pts[i][1] - ay;
                const l2 = vx * vx + vy * vy || 1, l = Math.sqrt(l2);
                let t = ((qx - ax) * vx + (qy - ay) * vy) / l2;
                // the first and last segments run on past the ends (square ends, cut by s)
                if (i > 1) t = Math.max(0, t);
                if (i < last) t = Math.min(1, t);
                const ex = qx - (ax + vx * t), ey = qy - (ay + vy * t);
                const dist = Math.hypot(ex, ey);
                if (dist < best) {
                    best = dist;
                    bs = len[i - 1] + t * l;
                    // under the rail: the side of the normal (-vy, vx)
                    const side = (-vy * ex + vx * ey) >= 0 ? 1 : -1;
                    bd = side * dist;
                }
            }
            if (bd >= dMin && bd <= dMax) {
                const idx = py * w + px;
                S[idx] = bs;
                D[idx] = bd;
                list.push(idx);
            }
        }
    }
    // sorted along the rail, so a strip only visits the pixels between its two ends (strip: a binary search)
    list.sort((a, b) => S[a] - S[b]);
    const idx = Int32Array.from(list), SS = new Float32Array(idx.length);
    for (let j = 0; j < idx.length; j++) SS[j] = S[idx[j]];
    return { S, D, idx, SS };
}

/** The point at s px along the rail, d px under it. */
function pointAt(path, s, d) {
    const L = path.len, P = path.pts;
    let i = 1;
    while (i < L.length - 1 && L[i] < s) i++;
    const a = P[i - 1], b = P[i], l = (L[i] - L[i - 1]) || 1, t = clamp((s - L[i - 1]) / l, 0, 1);
    const nx = -(b[1] - a[1]) / l, ny = (b[0] - a[0]) / l;
    return [a[0] + (b[0] - a[0]) * t + nx * d, a[1] + (b[1] - a[1]) * t + ny * d];
}

/** Paints the strip from s0 to s1 along the rail, d0 to d1 under it, in one pass (anti-aliased on all four sides). */
function strip(cv, f, s0, s1, d0, d1, col) {
    if (!(s1 - s0 > 0.05)) return;
    const S = f.S, D = f.D, idx = f.idx, SS = f.SS, w = cv.w, c = typeof col === 'string' ? hex(col) : col;
    let lo = 0, hi = SS.length;
    const from = s0 - 0.5, to = s1 + 0.5;
    while (lo < hi) { const m = (lo + hi) >> 1; if (SS[m] < from) lo = m + 1; else hi = m; }
    for (let j = lo; j < idx.length && SS[j] <= to; j++) {
        const i = idx[j];
        const d = D[i];
        if (d < d0 - 0.5 || d > d1 + 0.5) continue;
        const s = S[i];
        const cov = c01(d - d0 + 0.5) * c01(d1 - d + 0.5) * c01(s - s0 + 0.5) * c01(s1 - s + 0.5);
        if (cov > 0) cv._blend(i % w, (i / w) | 0, c, cov);
    }
}

const hexCache = Object.create(null);
function hex(c) {
    if (hexCache[c]) return hexCache[c];
    const s = c.replace('#', '');
    const v = [parseInt(s.slice(0, 2), 16), parseInt(s.slice(2, 4), 16), parseInt(s.slice(4, 6), 16), s.length >= 8 ? parseInt(s.slice(6, 8), 16) : 255];
    hexCache[c] = v;
    return v;
}

/* ---------- squared digits (ported from Redline's hud-m.js sqText, MIT) ---------- */
const SQ = { 0: 'abcdef', 2: 'abged', 3: 'abgcd', 4: 'g', 5: 'afgcd', 6: 'afgedc', 7: 'abc', 8: 'abcdefg', 9: 'abfgcd', '-': 'g', '+': 'g', S: 'afgcd', P: 'abfge', N: 'efbc', R: 'abfge', M: 'efabc', D: 'abcdef', E: 'afged', V: 'fedcb' };
const sqT = (h) => Math.max(1.9, h * 0.25);
const sqAdv = (ch, h) => (ch === '.' ? sqT(h) : ch === '1' ? h * 0.55 : h * 1.0);
const SQ_GAP = 0.22;
function sqGlyph(cv, ch, x, y, h, c) {
    const w = sqAdv(ch, h), t = sqT(h), hh = h / 2;
    if (ch === '1') { cv.fillRect(x + w - t, y, t, h, c); cv.fillRect(x + w * 0.15, y, w * 0.85, t, c); return; }
    const on = SQ[ch];
    if (on === undefined) return;
    const R = {
        a: [x, y, w, t], g: [x, y + hh - t / 2, w, t], d: [x, y + h - t, w, t],
        f: [x, y, t, hh + t / 2], b: [x + w - t, y, t, hh + t / 2], e: [x, y + hh - t / 2, t, hh + t / 2], c: [x + w - t, y + hh - t / 2, t, hh + t / 2],
    };
    if (ch === 'D') { R.a = [x, y, w - t, t]; R.d = [x, y + h - t, w - t, t]; R.b = [x + w - t, y + t, t, hh]; R.c = [x + w - t, y + hh - t / 2, t, hh - t / 2]; }
    if (ch === 'V') { R.d = [x + t * 0.6, y + h - t, w - t * 1.2, t]; }
    for (const key of on) { const r = R[key]; cv.fillRect(r[0], r[1], r[2], r[3], c); }
    if (ch === 'D') {
        cv.quad([[x + w - t, y], [x + w, y + t], [x + w - t, y + t]], c);
        cv.quad([[x + w - t, y + h - t], [x + w, y + h - t], [x + w - t, y + h]], c);
    }
    const diag = (x0, y0, x1, y1) => cv.quad([[x0, y0], [x0 + t * 1.1, y0], [x1, y1], [x1 - t * 1.1, y1]], c);
    if (ch === 'N') diag(x + t * 0.4, y, x + w - t * 0.4, y + h);
    if (ch === 'R') diag(x + w * 0.35, y + hh, x + w + t * 0.45, y + h);
    if (ch === 'M') cv.fillRect(x + w / 2 - t / 2, y, t, hh, c);
    if (ch === '+') cv.fillRect(x + w / 2 - t / 2, y + t, t, h - 2 * t, c);
    if (ch === '4') {
        const sx = x + w * 0.8 - t;
        cv.fillRect(sx, y, t, h, c);
        cv.quad([[sx - t * 0.9, y], [sx + t * 0.6, y], [x + t * 1.6, y + hh - t / 2], [x, y + hh - t / 2]], c);
    }
}
function sqWidth(str, h) {
    let w = 0;
    for (const ch of str) w += sqAdv(ch, h);
    return str.length ? w + (str.length - 1) * h * SQ_GAP : 0;
}
/** str in squared digits, top at y, h tall; align 'left' | 'center' | 'right'. Returns the width. */
function sqText(cv, str, x, y, h, c, align) {
    str = String(str);
    const wAll = sqWidth(str, h);
    let px = align === 'center' ? x - wAll / 2 : align === 'right' ? x - wAll : x;
    for (const ch of str) {
        if (ch === '.') cv.fillRect(px, y + h - sqT(h), sqT(h), sqT(h), c);
        else sqGlyph(cv, ch, px, y, h, c);
        px += sqAdv(ch, h) + h * SQ_GAP;
    }
    return wAll;
}

/* ---------- settings ---------- */
const DEFAULTS = {
    hudRamp: 'off', rampShows: 'power', rampPowerUnit: 'kw', rampPowerMax: 0, rampRpmMax: 7000, rampRedline: 6500,
    rampChargeMax: 0, rampReadout: 'auto', rampBattery: 'soc_kw', rampModeTag: true, rampGear: true,
    rampSocIcon: true, rampPalette: 'classic', rampTrack: 'dim', rampNeedle: true, rampDuringNav: 'hide', rampX: 0, rampY: 0, rampSize: 100,
    rampFps: 20, rampTest: false, rampShiftLights: 'manual', rampShiftRpm: 6000, rampChargeKw: true, rampPeak: true,
    rampScale: 'car', rampEvHybrid: 20, rampEvElectric: 40, rampChargeGain: 150,
};
/** The ramp's settings from the app's settings values, defaults filled in. */
function optsFrom(s) {
    const o = {};
    Object.keys(DEFAULTS).forEach((key) => { o[key] = s && s[key] !== undefined && s[key] !== null ? s[key] : DEFAULTS[key]; });
    o.size = clamp(Number(o.rampSize) || 100, 50, 180);
    o.k = o.size / 100;
    return o;
}

/** Where the layer goes on the HUD's 800x480 scene: centred at 100 % with no offsets, kept on the scene. */
const SCENE = { w: 800, h: 480 }, BASE_TOP = 100;
function rectOf(o) {
    const w = Math.round(W * o.k), h = Math.round(H * o.k);
    const x = Math.round(SCENE.w / 2 - w / 2 + (Number(o.rampX) || 0));
    const y = Math.round(BASE_TOP + (Number(o.rampY) || 0));
    return { x: clamp(x, 0, SCENE.w - w), y: clamp(y, 0, SCENE.h - h), w, h };
}

/* ---------- the data ---------- */
const ENGINE_ON_RPM = 350;
/**
 * What the ramp shows, from the telemetry snapshot (signals.js): engine kW from crank torque x rpm, electric
 * drive kW and charge kW from BMW's own power needle (fast) when it is fresh, else the battery's kW.
 * Returns plain numbers; nothing here throws on missing values.
 */
/** No reading above this (kW): an X5 45e's whole system is 290 kW. */
const MAX_KW = 400;

function dataFrom(t, o) {
    t = t || {};
    const rpm = isNum(t.rpm) ? Math.max(0, t.rpm) : 0;
    const engineOn = rpm >= ENGINE_ON_RPM;
    const tq = isNum(t.torqueNm) ? t.torqueNm : null;
    const engKw = engineOn && tq !== null ? clamp(tq * rpm / 9549, 0, MAX_KW) : 0;
    // the learned kW per needle % (FastKw) can run away while coasting with the regen needle up (a 38,000 hp reading
    // in Sport, 2026-12-18): only believable factors are used, and every kW is kept to what the car can do
    const kq = Array.isArray(t.kwPerPct) ? t.kwPerPct : [];
    const kpp = [isNum(kq[0]) && kq[0] >= 0.3 && kq[0] <= 2 ? kq[0] : 0.85, isNum(kq[1]) && kq[1] >= 0.15 && kq[1] <= 1.5 ? kq[1] : 0.55];
    const drivePct = isNum(t.drivePct) ? clamp(t.drivePct, 0, 100) : null;
    const recupPct = isNum(t.recupPct) ? clamp(t.recupPct, 0, 100) : 0;
    const hvKw = isNum(t.hvKw) && Math.abs(t.hvKw) <= 400 ? t.hvKw : null;
    let elecKw = 0;
    if (drivePct !== null) elecKw = drivePct * kpp[0];
    else if (hvKw !== null && hvKw > 0) elecKw = hvKw;
    elecKw = clamp(elecKw, 0, MAX_KW);
    // charge: regen (the needle) or the engine charging the battery (the battery's kW below zero)
    const chargeKw = clamp(Math.max(recupPct * kpp[1], hvKw !== null && hvKw < 0 ? -hvKw : 0), 0, MAX_KW);
    const chargeMax = Number(o.rampChargeMax) > 0 ? Number(o.rampChargeMax) : Math.max(20, 100 * kpp[1]);
    const regen = recupPct > 1 || t.pureRegen === true;
    // 1.1.3 'car' scale: the flat is the car's own power gauge, 0..100 % of the system's power. The electric drive goes
    // as far as the car lets it before the engine starts: rampEvHybrid % (20) in Hybrid / Sport / Battery Control,
    // rampEvElectric % (40) in Electric; the car's eDRIVE needle (its share of that) sets how far. The charge follows
    // the car's charge needle, rampChargeGain % of it, so moderate braking goes as far down as on the cluster.
    const powerMax = Number(o.rampPowerMax) > 0 ? Number(o.rampPowerMax) : 300;
    const evLim = clamp(Number(t.phevMode === 'electric' ? o.rampEvElectric : o.rampEvHybrid) || (t.phevMode === 'electric' ? 40 : 20), 5, 100) / 100;
    const carElec = drivePct !== null ? drivePct / 100 * evLim : c01(elecKw / powerMax);
    const carEng = c01(engKw / powerMax);
    const gain = clamp(Number(o.rampChargeGain) || 150, 50, 400) / 100;
    const carCharge = c01(Math.max(recupPct / 100, hvKw !== null && hvKw < 0 ? -hvKw / chargeMax : 0) * gain);
    let mode = '';
    if (chargeKw > 1.5) mode = regen || !engineOn ? 'REGEN' : 'CHARGE';
    else if (!engineOn && elecKw > 1) mode = 'EV';
    else if (engineOn && elecKw > 5) mode = 'BOOST';
    else if (engineOn) mode = 'ENGINE';
    else if (t.stage && t.stage !== 'P') mode = 'EV';
    return {
        rpm, engineOn, engKw, elecKw, chargeKw, chargeFrac: o.rampScale === 'car' ? carCharge : c01(chargeKw / chargeMax),
        carElec, carEng, evLim, phevMode: t.phevMode || null,
        hvKw, soc: isNum(t.soc) ? t.soc : null, mode, gear: gearOf(t), program: t.program || 'D', electric: isNum(t.soc) || drivePct !== null || hvKw !== null,
    };
}

function gearOf(t) {
    const st = t.stage;
    // (rampGear: the gear also while driving electric, signals.js _rampGear)
    if (isNum(t.rampGear) && t.rampGear >= 1) t = Object.assign({}, t, { gear: t.rampGear });
    if (st === 'P' || st === 'R' || st === 'N') return { big: st, small: '' };
    if (isNum(t.gear) && t.gear >= 1 && t.gear <= 10) {
        const prog = t.program === 'S' || t.program === 'M' ? t.program : 'D';
        return { big: String(Math.round(t.gear)), small: prog };
    }
    if (st === 'D') return { big: 'D', small: '' };
    return { big: '', small: '' };
}

/** A sweep for placing the gauge while parked (setting rampTest): charge, EV, boost, then the engine to the top. */
function testData(now, o) {
    const T = 9000, p = (now % T) / T;
    const t = { stage: 'D', program: 'D', soc: 64, kwPerPct: [0.85, 0.55], phevMode: p < 0.4 ? 'electric' : 'hybrid' };
    if (p < 0.2) { const k = Math.sin(p / 0.2 * Math.PI); Object.assign(t, { rpm: 0, gear: 4, recupPct: 90 * k, drivePct: 0, hvKw: -45 * k, pureRegen: true }); }
    else if (p < 0.4) { const k = Math.sin((p - 0.2) / 0.2 * Math.PI); Object.assign(t, { rpm: 0, gear: 3, recupPct: 0, drivePct: 95 * k, hvKw: 80 * k }); }
    else if (p < 0.55) { const k = (p - 0.4) / 0.15; Object.assign(t, { rpm: 1200 + 2000 * k, torqueNm: 250 + 200 * k, gear: 3, drivePct: 60, hvKw: 50 }); }
    else if (p < 0.85) { const k = (p - 0.55) / 0.3; Object.assign(t, { rpm: 3200 + 3600 * k, torqueNm: 450, gear: 3, program: 'M', drivePct: 100 * (1 - k * 0.3), hvKw: 80 }); }
    else if (p < 0.92) Object.assign(t, { rpm: 2100, torqueNm: 180, gear: 6, recupPct: 0, drivePct: 0, hvKw: 0 });
    else { const k = (p - 0.92) / 0.08; Object.assign(t, { rpm: 1800, torqueNm: 140, gear: 6, recupPct: 0, drivePct: 0, hvKw: -18 * Math.sin(k * Math.PI) }); }
    return dataFrom(t, o);
}

/* ---------- drawing ---------- */
const POWER_UNITS = { kw: { f: 1, label: 'kW' }, hp: { f: 1.34102, label: 'hp' }, ps: { f: 1.35962, label: 'PS' } };

/**
 * A renderer for one size: keeps the rail's field so each frame is a few passes over the gauge's pixels.
 * paint(cv, data, o): cv is the layer's Canvas, (W x H) x k.
 */
class RampPainter {
    constructor(k) {
        this.k = k;
        this.w = Math.round(W * k);
        this.h = Math.round(H * k);
        this.path = buildPath(k);
        this.field = buildField(this.path, this.w, this.h);
        // the shift lights: 8 slanted bars over the flat part (the last twice as wide), as on the G80's glass
        const x0 = 142 * k, x1 = G.x1 * k, y0 = 2 * k, y1 = 13 * k, gap = 3 * k, slant = 8 * k, n = 8;
        const unit = (x1 - x0 - slant - (n - 1) * gap) / (n + 1);
        this.bars = [];
        let x = x0;
        for (let i = 0; i < n; i++) {
            const w = i === n - 1 ? 2 * unit : unit;
            this.bars.push([[x, y1], [x + w, y1], [x + w + slant, y0], [x + slant, y0]]);
            x += w + gap;
        }
        this.peakS = null;
        this.peakT = 0;
        this.animating = false;
    }

    paint(cv, d, o) {
        const k = this.k, path = this.path, f = this.field, P = PALETTES[o.rampPalette] || PALETTES.classic;
        const Z = path.zero, END = path.all, START = 0;
        const rail0 = DP.rail0 * k, rail1 = DP.rail1 * k, b0 = DP.band0 * k, b1 = DP.band1 * k, st0 = DP.strip0 * k, st1 = DP.strip1 * k;
        const shows = o.rampShows === 'auto' ? (d.engineOn ? 'rpm' : 'power') : (o.rampShows === 'rpm' ? 'rpm' : 'power');
        const pu = POWER_UNITS[o.rampPowerUnit] || POWER_UNITS.kw;
        const powerMax = Number(o.rampPowerMax) > 0 ? Number(o.rampPowerMax) : 300;     // kW (an X5 45e: 290 kW system)
        const rpmMax = clamp(Number(o.rampRpmMax) || 7000, 4000, 9000);
        const flat = END - Z;
        const atFrac = (x) => Z + flat * c01(x);
        // 1.0.6: a progressive power scale (default), so everyday pedal use fills a good part of the flat: 25 % of the
        // power = 43 % of the flat, 50 % = 66 %. Linear: as before.
        const car = o.rampScale === 'car', lin = o.rampScale === 'linear' || car;
        const pf = (kw) => { const x = c01(kw / powerMax); return lin ? x : Math.pow(x, 0.6); };
        const evLim = car && isNum(d.evLim) ? d.evLim : null;

        // the marks along the flat: every 1000 rpm, or every 50 kW / 50 hp
        let marks = [], labels = [];
        if (shows === 'rpm') {
            for (let r = 1000; r < rpmMax; r += 1000) marks.push(atFrac(r / rpmMax));
            for (let r = 0; r <= rpmMax; r += 2000) labels.push([atFrac(r / rpmMax), String(r / 1000)]);
        } else if (car) {
            // as on the car's gauge: 0..100 %, a mark every 10 %, numbers every 20 %
            for (let v = 10; v < 100; v += 10) marks.push(atFrac(v / 100));
            for (let v = 0; v <= 100; v += 20) labels.push([atFrac(v / 100), String(v)]);
        } else {
            const maxU = powerMax * pu.f, step = maxU > 350 ? 100 : 50;
            for (let v = step; v < maxU; v += step) marks.push(atFrac(pf(v / pu.f)));
            for (let v = 0; v <= maxU + 0.1; v += 100) labels.push([atFrac(pf(v / pu.f)), String(v)]);
            // squeezed at the top end of the progressive scale: drop a label too close to the last one
            for (let i = labels.length - 2; i > 0; i--) if (labels[labels.length - 1][0] - labels[i][0] < flat * 0.2) labels.splice(i, 1);
        }
        // the climb: a mark half way down (half the charge scale)
        const chargeMarks = [Z - (Z - START) * 0.5];

        // a band split at the marks (a hairline gap), from s0 to s1
        const splits = marks.concat(chargeMarks).concat([Z]).sort((a, b) => a - b);
        const band = (s0, s1, col, dd0, dd1) => {
            let a = s0;
            const gap = (s) => (Math.abs(s - Z) < 0.01 ? 2.2 * k : 0.7 * k);
            splits.forEach((s) => {
                if (s <= a || s >= s1) return;
                strip(cv, f, a, s - gap(s), dd0, dd1, col);
                a = s + gap(s);
            });
            strip(cv, f, a, s1, dd0, dd1, col);
        };
        const lim0 = START + 3 * k, lim1 = END - 3 * k;
        // the parts that don't move (rail, tabs, dim track, scale) drawn once per look, then copied in each frame
        const sk = [shows, pu.label, powerMax, rpmMax, o.rampPalette, o.rampTrack, o.rampScale, evLim].join('|');
        if (this.bgKey !== sk || !this.bg) {
            cv.clear([0, 0, 0, 0]);
            // the rail: solid, with a tab hanging at each mark and a taller one at the zero
            strip(cv, f, START, END, rail0, rail1, P.rail);
            marks.concat(chargeMarks).forEach((s) => strip(cv, f, s - 1.1 * k, s + 1.1 * k, rail1 - 0.2, rail1 + DP.tab * k, P.rail));
            strip(cv, f, Z - 1.3 * k, Z + 1.3 * k, rail1 - 0.2, st1 + 1.5 * k, P.rail);
            strip(cv, f, START, START + 2 * k, rail1 - 0.2, b1, P.rail);
            strip(cv, f, END - 2 * k, END, rail1 - 0.2, b1, P.rail);
            // the eDRIVE limit (car scale): where the engine starts, a blue tab under the rail as on the cluster
            if (evLim !== null && shows !== 'rpm') { const sL = atFrac(evLim); strip(cv, f, sL - 1.6 * k, sL + 1.6 * k, rail1 - 0.2, b1, P.elec); }

            if (o.rampTrack === 'dim') {
                band(lim0, Z, withAlpha(P.charge, 0.16), b0, b1);
                band(Z, lim1, withAlpha(P.dim, 0.14), b0, b1);
            }

            // the scale under the flat
            const ly = Math.round(G.ky * k + DP.strip1 * k + 2.5 * k), lh = Math.max(6, Math.round(8 * k));
            labels.forEach((l) => {
                // each label under its mark (x from the rail); the 0 just right of the zero tick, clear of the bend
                let x = pointAt(path, l[0], 0)[0];
                if (Math.abs(l[0] - Z) < 0.5) x += sqWidth(l[1], lh) / 2 + 4 * k;
                if (l[0] > END - 2) x = pointAt(path, END, 0)[0] - sqWidth(l[1], lh) / 2 - 1;
                sqText(cv, l[1], x, ly, lh, P.text, 'center');
            });

            this.bg = Uint8Array.from(cv.d);
            this.bgKey = sk;
        } else cv.d.set(this.bg);

        // CHARGE: from the zero down the climb
        if (d.chargeFrac > 0.005) band(Z - (Z - lim0) * d.chargeFrac, Z, P.charge, b0, b1);

        // DRIVE
        let tip = null;
        if (shows === 'rpm') {
            const redS = atFrac(clamp(Number(o.rampRedline) || 6500, 3000, rpmMax) / rpmMax);
            if (d.engineOn) {
                tip = Math.min(atFrac(d.rpm / rpmMax), lim1);
                band(Z, tip, d.rpm >= (Number(o.rampRedline) || 6500) ? P.red : P.engine, b0, b1);
            }
            // the red zone: a thin red line from the redline on, ahead of the band
            const from = Math.max(redS, tip !== null ? tip + 1 : 0);
            if (from < lim1) strip(cv, f, from, lim1, b0 + 1.2 * k, b0 + 2.8 * k, P.red);
            // electric power as a strip under the band (its own scale: the e-motor's power, ~100 kW)
            if (d.elecKw > 0.5) strip(cv, f, Z + 1.3 * k, Z + 1.3 * k + (lim1 - Z) * c01(car && evLim ? d.carElec / evLim : d.elecKw / 100), st0, st1, P.elec);
        } else {
            const e = car ? c01(d.carEng || 0) : pf(d.engKw);
            const el = car ? Math.max(0, Math.min(1, e + (d.carElec || 0)) - e) : Math.max(0, pf(d.engKw + d.elecKw) - e);
            if (e > 0.003) band(Z, atFrac(e), P.engine, b0, b1);
            if (el > 0.003) band(atFrac(e), atFrac(e + el), P.elec, b0, b1);
            if (e + el > 0.003) tip = Math.min(atFrac(e + el), lim1);
        }
        if (o.rampNeedle && tip !== null && tip - Z > 3 * k) strip(cv, f, tip - 2.4 * k, tip, b0, b1, P.red);

        const now = isNum(d.now) ? d.now : Date.now();
        this.animating = false;
        // the peak: a white tick where the drive band last topped out, held 1.2 s, then sliding back down
        if (this.peakShows !== shows) { this.peakS = null; this.peakShows = shows; }
        if (o.rampPeak) {
            const cur = tip !== null ? tip : Z;
            if (this.peakS === null || cur >= this.peakS) { this.peakS = cur; this.peakT = now; }
            else if (now - this.peakT > 1200) {
                this.peakS = Math.max(cur, this.peakS - flat * 0.6 * Math.min(0.2, (now - (this.peakDropT || now)) / 1000));
            }
            this.peakDropT = now;
            if (this.peakS - cur > 3 * k) {
                strip(cv, f, this.peakS - 1.1 * k, this.peakS + 1.1 * k, b0 - 1, b1 + 1, '#ffffff');
                this.animating = true;
            }
        }

        // the shift lights: count in over the last 2000 rpm before the shift point, all red and blinking at it
        // (setting rampShiftLights: in M (manual) only, in S or M, always, off)
        const sl = o.rampShiftLights, prog = d.program;
        const lightsOn = d.engineOn && (sl === 'always' || (sl === 'sport' && (prog === 'S' || prog === 'M')) || (sl === 'manual' && prog === 'M'));
        let shiftNow = false;
        if (lightsOn) {
            const at = clamp(Number(o.rampShiftRpm) || 6000, 3000, 8000), from = at - 2000;
            if (d.rpm >= from) {
                shiftNow = d.rpm >= at;
                const blinkOn = Math.floor(now / 90) % 2 === 0;
                const lit = shiftNow ? (blinkOn ? this.bars.length : 0) : Math.max(1, Math.ceil(clamp((d.rpm - from) / (at - from), 0, 1) * this.bars.length));
                const colOf = (i) => (shiftNow ? P.red : i < 2 ? '#5fe05a' : i < 6 ? P.yellow : P.red);
                this.bars.forEach((q, i) => {
                    if (i < lit) cv.quad(q, colOf(i));
                    else cv.polyline(q.concat([q[0]]), Math.max(1, 0.9 * k), withAlpha(i >= 6 ? P.red : P.rail, 0.45));
                });
                if (shiftNow) this.animating = true;
            }
        }

        // charging kW beside the slope (outside it), while regen or the engine charges the battery
        if (o.rampChargeKw && d.chargeKw > 1.5) {
            const p = pointAt(path, Z * 0.5, -7 * k);
            cv.text(Math.round(d.chargeKw) + ' kW', p[0], p[1], Math.round(14 * k), P.charge, { font: 'bold', align: 'right' });
        }

        // the battery at the foot of the slope (where the charge runs to), filled to its charge
        if (o.rampSocIcon !== false && d.electric && isNum(d.soc)) {
            // (left of the slope's foot, clear of the rail's end and of the image's edges)
            const bw = 22 * k, bh = 10 * k, bx = Math.max(1 * k, G.x0 * k - bw - 6 * k), by = G.y0 * k - bh / 2 + 4 * k;
            const lw = Math.max(1, 1.4 * k);
            cv.fillRect(bx, by, bw, lw, P.text); cv.fillRect(bx, by + bh - lw, bw, lw, P.text);
            cv.fillRect(bx, by, lw, bh, P.text); cv.fillRect(bx + bw - lw, by, lw, bh, P.text);
            cv.fillRect(bx + bw, by + bh * 0.3, 2 * k, bh * 0.4, P.text);
            const inner = (bw - 2 * lw - 2 * k) * c01(d.soc / 100);
            if (inner > 0.3) cv.fillRect(bx + lw + k, by + lw + k, inner, bh - 2 * lw - 2 * k, d.chargeFrac > 0.005 ? P.charge : P.elec);
        }

        // the gear: big squared digits under the flat, the programme letter before it
        const gx = Math.round(160 * k), gy = Math.round(54 * k), gh = Math.round(30 * k);
        if (o.rampGear && d.gear && d.gear.big) {
            // the gear: blue while driving electric, red and blinking at the shift point
            const gc = shiftNow ? (Math.floor(now / 90) % 2 === 0 ? P.red : withAlpha(P.red, 0.35)) : (!d.engineOn && d.electric && d.mode === 'EV' ? P.elec : P.text);
            sqText(cv, d.gear.big, gx, gy, gh, gc, 'center');
            if (d.gear.small) cv.text(d.gear.small, gx - sqWidth(d.gear.big, gh) / 2 - 4 * k, gy + 13 * k, Math.round(13 * k), withAlpha(P.text, 0.85), { font: 'bold', align: 'right' });
        }
        // the mode tag next to the gear
        if (o.rampModeTag && d.mode) {
            const mc = d.mode === 'REGEN' || d.mode === 'CHARGE' ? P.charge : (d.mode === 'EV' || d.mode === 'BOOST' ? P.elec : P.text);
            cv.text(d.mode, gx + 24 * k, gy + 13 * k, Math.round(13 * k), mc, { font: 'bold', align: 'left' });
        }

        // the big readout, right
        const ro = this._readout(d, o, shows, pu);
        if (ro) {
            const rh = Math.round(22 * k), rx = Math.round(G.x1 * k);
            const uw = ro.unit ? cv.textWidth(ro.unit, Math.round(12 * k), { font: 'bold' }) + 4 * k : 0;
            sqText(cv, ro.value, rx - uw, gy, rh, ro.col || P.text, 'right');
            if (ro.unit) cv.text(ro.unit, rx, gy + rh, Math.round(12 * k), withAlpha(P.text, 0.85), { font: 'bold', align: 'right' });
        }
        // the battery line under it
        const bl = this._battery(d, o);
        if (bl) {
            const by = Math.round(94 * k), bh = Math.round(13 * k);
            cv.text(bl.text, Math.round(G.x1 * k), by, bh, bl.col === 'charge' ? P.charge : bl.col === 'elec' ? P.elec : withAlpha(P.text, 0.9), { font: 'bold', align: 'right' });
        }
    }

    _readout(d, o, shows, pu) {
        let which = o.rampReadout;
        if (which === 'off') return null;
        if (which === 'auto') which = shows === 'rpm' ? 'rpm' : 'power';
        if (which === 'rpm') return d.engineOn ? { value: String(Math.round(d.rpm / 50) * 50) } : { value: '0' };
        if (which === 'power') {
            const drive = d.engKw + d.elecKw;
            // charging with nothing driving: the charge, as a minus, in the charge colour
            if (d.chargeKw > 1.5 && drive < 1) return { value: '-' + Math.round(d.chargeKw * pu.f), unit: pu.label, col: (PALETTES[o.rampPalette] || PALETTES.classic).charge };
            return { value: String(Math.round(drive * pu.f)), unit: pu.label };
        }
        if (which === 'battery') {
            if (!isNum(d.hvKw)) return null;
            const v = Math.round(d.hvKw * pu.f);
            return { value: (v > 0 ? '+' : '') + v, unit: pu.label, col: v < 0 ? (PALETTES[o.rampPalette] || PALETTES.classic).charge : null };
        }
        return null;
    }

    _battery(d, o) {
        const m = o.rampBattery;
        if (m === 'off' || !d.electric) return null;
        const soc = isNum(d.soc) ? Math.round(d.soc) + '%' : '';
        const kw = isNum(d.hvKw) ? ((d.hvKw > 0.5 ? '+' : '') + Math.round(d.hvKw) + ' kW') : '';
        if (m === 'soc') return soc ? { text: 'HV ' + soc } : null;
        if (m === 'kw') return kw ? { text: kw, col: d.hvKw < -0.5 ? 'charge' : 'elec' } : null;
        const txt = [soc ? 'HV ' + soc : '', kw].filter(Boolean).join('   ');
        return txt ? { text: txt, col: isNum(d.hvKw) && d.hvKw < -0.5 ? 'charge' : null } : null;
    }
}

/**
 * Smooths the moving values a little between frames (signals arrive at 2-20 Hz, the gauge draws at 10-20 fps),
 * so the band glides instead of stepping. tau ms.
 */
class Smoother {
    constructor(tau) { this.tau = tau || 110; this.v = null; this.t = 0; }
    step(d, now) {
        if (!this.v || now - this.t > 1000) { this.v = Object.assign({}, d, { now }); this.t = now; return this.v; }
        const a = 1 - Math.exp(-(now - this.t) / this.tau);
        this.t = now;
        const out = Object.assign({}, d);
        ['rpm', 'engKw', 'elecKw', 'chargeFrac', 'carElec', 'carEng'].forEach((key) => { if (!isNum(d[key]) || !isNum(this.v[key])) return; out[key] = this.v[key] + (d[key] - this.v[key]) * a; });
        // the rpm drops to zero at once when the engine stops (no slow fall through the scale)
        if (!d.engineOn) { out.rpm = 0; out.engKw = 0; out.carEng = 0; }
        out.now = now;
        this.v = out;
        return out;
    }
}

/** A key for what the frame would show (unchanged: nothing is drawn or sent). */
function frameKey(d, o) {
    return [Math.round(d.rpm / 10), Math.round(d.engKw * 2), Math.round(d.elecKw * 2), Math.round(d.chargeFrac * 400), Math.round((d.carElec || 0) * 400), Math.round((d.carEng || 0) * 400), d.evLim,
        d.mode, d.gear && d.gear.big, d.gear && d.gear.small, isNum(d.soc) ? Math.round(d.soc) : '', isNum(d.hvKw) ? Math.round(d.hvKw) : '',
        o.rampShows, o.rampPowerUnit, o.rampPowerMax, o.rampRpmMax, o.rampRedline, o.rampReadout, o.rampBattery, o.rampModeTag,
        o.rampGear, o.rampSocIcon, o.rampPalette, o.rampTrack, o.rampNeedle, o.size, d.program, d.engineOn, Math.round(d.chargeKw || 0),
        o.rampShiftLights, o.rampShiftRpm, o.rampChargeKw, o.rampPeak, o.rampScale].join('|');
}

module.exports = { W, H, PALETTES, DEFAULTS, optsFrom, rectOf, dataFrom, testData, RampPainter, Smoother, frameKey, sqText, buildPath, ENGINE_ON_RPM };
