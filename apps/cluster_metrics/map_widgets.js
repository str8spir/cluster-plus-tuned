'use strict';

/**
 * cluster-plus-tuned: individual map widgets for Center Map Area Only mode.
 *
 * Each widget is its own cluster-render image layer on the 1088x480 map slot, with its own settings:
 *   mw_<id>_show (bool), mw_<id>_x / mw_<id>_y (top-left in map pixels), mw_<id>_size (percent).
 * The widget is painted at its base size and scaled by cluster-render, so size costs no upload.
 */

const icons = require('./map_icons');

// id, title, base w/h, default x/y, shown by default, PHEV group
const WIDGETS = [
    { id: 'speed', title: 'Efficiency and power', w: 204, h: 84, x: 16, y: 325, on: true },
    { id: 'oil', title: 'Oil temperature', w: 150, h: 36, x: 186, y: 380, on: true },
    { id: 'cool', title: 'Coolant temperature', w: 150, h: 36, x: 186, y: 414, on: true },
    { id: 'gbx', title: 'Gearbox oil temperature', w: 150, h: 36, x: 336, y: 414, on: false },
    { id: 'brake', title: 'Brake force', w: 236, h: 30, x: 672, y: 372, on: true },
    { id: 'gear', title: 'Gear', w: 70, h: 40, x: 690, y: 410, on: true },
    { id: 'v12', title: '12V battery', w: 150, h: 36, x: 790, y: 412, on: true },
    { id: 'iat', title: 'Intake air temperature', w: 150, h: 36, x: 336, y: 380, on: false },
    { id: 'cabin', title: 'Cabin temperature', w: 150, h: 36, x: 40, y: 24, on: false },
    { id: 'soc', title: 'PHEV: battery charge', w: 150, h: 36, x: 900, y: 24, on: false, phev: true },
    { id: 'hvkw', title: 'PHEV: battery power', w: 190, h: 44, x: 880, y: 64, on: false, phev: true },
    { id: 'btemp', title: 'PHEV: battery temperature', w: 150, h: 36, x: 900, y: 112, on: false, phev: true },
    { id: 'erange', title: 'PHEV: electric range', w: 150, h: 36, x: 40, y: 64, on: false, phev: true },
    { id: 'frange', title: 'PHEV: fuel range', w: 150, h: 36, x: 40, y: 104, on: false, phev: true },
    { id: 'engine', title: 'PHEV: drive status', w: 330, h: 30, x: 379, y: 10, on: false, phev: true },
    { id: 'icechg', title: 'PHEV: engine charging', w: 170, h: 36, x: 880, y: 152, on: false, phev: true },
];

const MAP_W = 1088;
const MAP_H = 480;

function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }

function settingKey(id, field) { return 'mw_' + id + '_' + field; }

/** Display rect of a widget from its settings (top-left position, size %), kept inside the map. */
function widgetRect(spec, s) {
    const num = (v, d) => { const n = Number(v); return isFinite(n) ? n : d; };
    const scale = clamp(num(s[settingKey(spec.id, 'size')], 100), 50, 200) / 100;
    const w = Math.max(1, Math.round(spec.w * scale));
    const h = Math.max(1, Math.round(spec.h * scale));
    const x = clamp(Math.round(num(s[settingKey(spec.id, 'x')], spec.x)), 0, MAP_W - w);
    const y = clamp(Math.round(num(s[settingKey(spec.id, 'y')], spec.y)), 0, MAP_H - h);
    return { x, y, w, h, iw: spec.w, ih: spec.h };
}

function isShown(spec, s) {
    const v = s[settingKey(spec.id, 'show')];
    return v === undefined ? spec.on : v === true;
}

/** Settings schema entries (absolute position, so the menu shows where the widget is). */
function settingsSchema() {
    const out = [];
    const xs = [];
    for (let v = 0; v <= MAP_W; v += 8) xs.push(v);
    const ys = [];
    for (let v = 0; v <= MAP_H; v += 4) ys.push(v);
    const sizes = [];
    for (let v = 50; v <= 200; v += 10) sizes.push(v);
    WIDGETS.forEach((w) => {
        out.push({ key: settingKey(w.id, 'show'), label: 'Show', type: 'bool', default: w.on });
        out.push({ key: settingKey(w.id, 'x'), label: 'Position X', type: 'number', unit: 'px', default: Math.round(w.x / 8) * 8, steps: xs });
        out.push({ key: settingKey(w.id, 'y'), label: 'Position Y', type: 'number', unit: 'px', default: Math.round(w.y / 4) * 4, steps: ys });
        out.push({ key: settingKey(w.id, 'size'), label: 'Size', type: 'number', unit: '%', default: 100, steps: sizes });
    });
    return out;
}

/**
 * One reading: icon (or a text tag) on the left, the value on the right.
 * h is the canvas height; the value is drawn about 70% of it tall.
 */
function paintMetric(cv, H, iconFn, tag, valText, valCol, iconOpts) {
    cv.clear(H.COL.clear);
    const ih = cv.h - 6;
    const vSize = Math.round(cv.h * 0.72);
    const base = Math.round(cv.h * 0.8);
    let vx;
    if (iconOpts && iconFn) {
        iconFn(3, 3, ih, iconOpts.col(valCol));
        vx = ih + 10;
    } else {
        const tw = H.drawTextOutline(cv, tag, 4, base - 2, Math.round(vSize * 0.66), H.COL.tagBlue, { font: 'bold', align: 'left' });
        vx = Math.round(tw) + 12;
    }
    H.drawTextOutline(cv, valText, vx, base, vSize, valCol, { font: 'bold', align: 'left' });
}

function distText(km, units) {
    if (typeof km !== 'number' || !isFinite(km)) return '--';
    if (units && units.distUnit === 'mi') return Math.round(km * 0.621371) + ' mi';
    return Math.round(km) + ' km';
}

/**
 * Paint one widget. ctx carries what the renderer already computed this frame:
 * { t, units, lang, thresh, icons (iconOpts or null), profile, eff, gearText, brake: {...}, iceChargeKw, paintSpeed(cv) }
 */
function paintWidget(id, cv, ctx, H) {
    const t = ctx.t || {};
    const units = ctx.units;
    const io = ctx.icons;
    const th = ctx.thresh;
    const COL = H.COL;
    const temp = (c) => H.formatTemp(c, units).text;
    const ic = (fn, extra) => (x, y, s, col) => fn(cv, x, y, s, col, extra);

    if (id === 'speed') return ctx.paintSpeed(cv);

    if (id === 'oil') {
        const v = t.oilTempC;
        const col = typeof v !== 'number' ? COL.dim
            : (v < th.coldOilC ? COL.icyBlue : (v >= th.oilWarnC + 14 ? COL.red : (v >= th.oilWarnC ? COL.amber : COL.white)));
        return paintMetric(cv, H, ic(icons.oilCan), H.tr(ctx.lang, 'ov.tag.oil', 'OIL'), temp(v), col, io);
    }
    if (id === 'cool') {
        const v = t.coolantTempC;
        const col = typeof v !== 'number' ? COL.dim : (v >= th.coolantWarnC ? COL.red : COL.white);
        return paintMetric(cv, H, ic(icons.coolant), H.tr(ctx.lang, 'ov.tag.cl', 'CL'), temp(v), col, io);
    }
    if (id === 'gbx') {
        const v = t.gearboxOilC;
        const col = typeof v !== 'number' ? COL.dim
            : (v >= th.gearboxWarnC + 10 ? COL.red : (v >= th.gearboxWarnC ? COL.amber : COL.white));
        return paintMetric(cv, H, ic(icons.gearbox), H.tr(ctx.lang, 'ov.tag.gbx', 'GBX'), temp(v), col, io);
    }
    if (id === 'iat') {
        const v = t.iatC;
        return paintMetric(cv, H, ic(icons.intakeAir), H.tr(ctx.lang, 'ov.tag.iat', 'IAT'), temp(v), typeof v === 'number' ? COL.white : COL.dim, io);
    }
    if (id === 'cabin') {
        const v = t.cabinTempC;
        const pal = H.cabinHvacPalette(t.cabinHvacMode);
        return paintMetric(cv, H, ic(icons.seat), H.tr(ctx.lang, 'ov.cabin', 'CABIN'), temp(v), typeof v === 'number' ? pal.val : COL.dim, io);
    }
    if (id === 'v12') {
        let txt = '--';
        let col = COL.dim;
        if (typeof t.soc12 === 'number' && isFinite(t.soc12)) {
            const p = clamp(Math.round(t.soc12), 0, 100);
            txt = p + '%';
            col = p < 40 ? COL.red : (p < 55 ? COL.amber : COL.white);
        } else if (typeof t.v12 === 'number' && isFinite(t.v12)) {
            txt = t.v12.toFixed(1) + 'V';
            col = t.v12 < 12.1 ? COL.amber : COL.white;
        }
        return paintMetric(cv, H, ic(icons.battery, { terminals: true }), '12V', txt, col, io);
    }
    if (id === 'soc') {
        const has = typeof t.soc === 'number' && isFinite(t.soc);
        const p = has ? clamp(Math.round(t.soc), 0, 100) : null;
        const col = !has ? COL.dim : (p <= 10 ? COL.red : (p <= 20 ? COL.amber : COL.white));
        return paintMetric(cv, H, ic(icons.battery, { level: has ? p / 100 : null, fillCol: col === COL.white ? COL.cyan : col }),
            H.tr(ctx.lang, 'ov.soc', 'SOC'), has ? p + '%' : '--%', col, io);
    }
    if (id === 'btemp') {
        const v = t.battTempC;
        const col = typeof v !== 'number' ? COL.dim
            : (v < 18 ? COL.icyBlue : (v > 32 ? (v >= 40 ? COL.red : COL.amber) : COL.white));
        return paintMetric(cv, H, ic(icons.battery, { thermo: true }), H.tr(ctx.lang, 'ov.tag.batt', 'BAT'), temp(v), col, io);
    }
    if (id === 'erange') {
        return paintMetric(cv, H, ic(icons.plug), 'EV', distText(t.erangeKm, units), typeof t.erangeKm === 'number' ? COL.cyan : COL.dim, io);
    }
    if (id === 'frange') {
        return paintMetric(cv, H, ic(icons.fuelPump), 'FUEL', distText(t.frangeKm, units), typeof t.frangeKm === 'number' ? COL.white : COL.dim, io);
    }
    if (id === 'icechg') {
        const kw = ctx.iceChargeKw;
        const on = typeof kw === 'number' && isFinite(kw) && kw > 0;
        return paintMetric(cv, H, ic(icons.engine), 'ICE', on ? ('+' + kw.toFixed(1) + ' kW') : '--', on ? COL.cyan : COL.dim, io);
    }
    if (id === 'hvkw') {
        cv.clear(COL.clear);
        const kw = typeof t.hvKw === 'number' && isFinite(t.hvKw) ? t.hvKw : null;
        const regen = kw !== null && kw < -0.3;
        const col = kw === null ? COL.dim : (regen ? COL.cyan : COL.white);
        const txt = kw === null ? '-- kW' : ((regen ? '+' : '') + Math.abs(kw).toFixed(kw !== null && Math.abs(kw) < 10 ? 1 : 0) + ' kW');
        const ih = 32;
        let vx = 8;
        if (io) {
            icons.bolt(cv, 4, 2, ih, io.col(col));
            vx = ih + 10;
        }
        H.drawTextOutline(cv, txt, vx, 30, 28, col, { font: 'bold', align: 'left' });
        // centre-zero bar: regen to the left (cyan), draw to the right (white), +-100 kW full scale
        const bx = vx;
        const bw = cv.w - vx - 6;
        const mid = bx + Math.round(bw * 0.35);
        cv.fillRect(bx - 1, 35, bw + 2, 7, COL.outline);
        cv.fillRect(bx, 36, bw, 5, COL.mapRailDim);
        if (kw !== null) {
            if (regen) {
                const len = Math.round(Math.min(1, -kw / 60) * (mid - bx));
                cv.fillRect(mid - len, 36, len, 5, COL.cyan);
            } else if (kw > 0.3) {
                const len = Math.round(Math.min(1, kw / 100) * (bx + bw - mid));
                cv.fillRect(mid, 36, len, 5, COL.white);
            }
        }
        cv.fillRect(mid - 1, 33, 2, 10, COL.white);
        return null;
    }
    if (id === 'engine') {
        cv.clear(COL.clear);
        const st = ctx.status || { text: '', color: COL.white };
        const engineOn = Boolean(ctx.profile && ctx.profile.engineOn);
        let vx = 4;
        if (io) {
            if (engineOn) icons.engine(cv, 2, 2, 26, io.col(st.color));
            else icons.plug(cv, 2, 2, 26, io.col(st.color));
            vx = 34;
        }
        const fit = H.fitTextLine(cv, st.text || '', cv.w - vx - 4, [18, 16, 14, 12], 'bold');
        H.drawTextOutline(cv, fit.text, vx, 22, fit.size, st.color || COL.white, { font: 'bold', align: 'left' });
        return null;
    }
    if (id === 'gear') {
        cv.clear(COL.clear);
        const g = ctx.gearText || '';
        if (g) H.drawTextOutline(cv, g, cv.w / 2, 32, 30, COL.white, { font: 'bold', align: 'center' });
        return null;
    }
    if (id === 'brake') {
        cv.clear(COL.clear);
        const b = ctx.brake || {};
        const segN = 14;
        const fg = b.fg || 0;
        const lit = b.litCount > 0 ? (b.litCount === 1 && fg <= 0.02 ? 1 : clamp(Math.round((fg / 0.55) * segN), 1, segN)) : 0;
        const discCol = b.absActive || fg >= 0.36 ? COL.red : (lit >= 5 ? COL.orange : COL.amber);
        let rx = 4;
        if (io) {
            icons.brakeDisc(cv, 0, 0, 28, lit > 0 ? io.col(discCol) : COL.mapRailDim);
            rx = 32;
        }
        for (let i = 0; i < segN; i++) {
            const sx = rx + i * 10;
            let sc = COL.mapRailDim;
            if (i < lit) sc = i >= 9 ? COL.red : (i >= 4 ? COL.orange : COL.amber);
            cv.fillRect(sx - 1, 9, 9, 12, COL.outline);
            cv.fillRect(sx, 10, 7, 10, sc);
        }
        if (b.litCount > 0 && b.showNum) {
            const hasBar = typeof t.brakeBar === 'number' && isFinite(t.brakeBar) && t.brakeBar >= 1.5;
            const lbl = (b.absActive ? 'ABS ' : '') + (hasBar ? (Math.round(t.brakeBar) + ' bar') : (fg.toFixed(2) + 'g'));
            const tx = rx + segN * 10 + 4;
            const fit = H.fitTextLine(cv, lbl, cv.w - tx - 2, [17, 15, 13], 'bold');
            H.drawTextOutline(cv, fit.text, tx, 22, fit.size, b.absActive || fg >= 0.36 ? COL.red : COL.amber, { font: 'bold', align: 'left' });
        }
        return null;
    }
    return null;
}

module.exports = { WIDGETS, MAP_W, MAP_H, settingKey, widgetRect, isShown, settingsSchema, paintWidget };
