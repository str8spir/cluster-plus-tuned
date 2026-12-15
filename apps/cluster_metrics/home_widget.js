'use strict';

/**
 * home_widget.js - cluster-plus-tuned: the home-screen widget (app.json "startWidget", lib/runtime.js Widget).
 *
 * Big widget: a drawn picture (384 x 256 at 2x = 768 x 512 pixels) that the HMI scales and crops centred,
 * fading the edges (the top most), so the content keeps inside SAFE plus the user's margin (homeWidgetFit).
 * Small widget: the layout's own text cells and progress bar (BMW's Drive Recorder widget).
 *
 * Views (setting homeWidget):
 *   drive   the ramp gauge (power / rpm, regen and charging), the gear strip, battery charge and kW
 *   temps   bars for oil, coolant, gearbox oil and battery temperature
 *   phev    battery charge large, electric range, battery kW, what drives (EV / engine / charging)
 */

const { Canvas } = require('./lib/canvas');
const hudRamp = require('./hud_ramp');
const mapGauges = require('./map_gauges');
const { formatTemp } = require('./units');

const SW = 384, SH = 256, SCALE = 2;
const W = SW * SCALE, H = SH * SCALE;
const SAFE = [0.09, 0.17];
const FIT = { large: 0, medium: 0.03, small: 0.06 };

const WHITE = [240, 244, 250, 255];
const DIM = [150, 160, 175, 255];
const TRACK = [40, 48, 62, 255];
const BLUE = [61, 155, 255, 255];
const GREEN = [52, 211, 153, 255];
const AMBER = [255, 179, 71, 255];
const RED = [239, 68, 68, 255];
const isNum = (x) => typeof x === 'number' && isFinite(x);
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

function room(fit) {
    const f = FIT[fit] === undefined ? 0 : FIT[fit];
    const x0 = Math.round(W * (SAFE[0] + f)), y0 = Math.round(H * (SAFE[1] + f));
    return { x0, y0, x1: W - x0, y1: H - y0, w: W - 2 * x0, h: H - 2 * y0 };
}

function modeOf(t) {
    const d = hudRamp.dataFrom(t || {}, hudRamp.optsFrom({}));
    return d;
}

class HomeWidget {
    constructor() {
        this.cv = new Canvas(W, H);
        this.ramp = new hudRamp.RampPainter(1.2);
        this.rampCv = new Canvas(this.ramp.w, this.ramp.h);
        this.gearsGeo = null;
        this.gearsCv = null;
        this.gearsState = {};
        this.smooth = new hudRamp.Smoother(150);
    }

    /** Text cells for the small widget (and blank for the big one). */
    cells(big, t, s, units) {
        const d = modeOf(t);
        const deg = (c) => (isNum(c) ? formatTemp(c, units).text : '--');
        const view = s.homeWidget || 'drive';
        let line1 = '', line2 = '', line3 = '';
        if (view === 'temps') {
            line1 = 'Oil ' + deg(t.oilTempC) + '  Coolant ' + deg(t.coolantTempC);
            line2 = 'Gearbox ' + deg(t.gearboxOilC);
            line3 = 'Battery ' + deg(t.battTempC);
        } else {
            line1 = d.mode + (d.gear && d.gear.big ? '  ' + (d.gear.small || '') + d.gear.big : '') + (isNum(d.hvKw) ? '  ' + Math.round(d.hvKw) + ' kW' : '');
            line2 = isNum(t.soc) ? 'Battery ' + Math.round(t.soc) + ' %' : '';
            line3 = isNum(t.erangeKm) ? 'Electric ' + Math.round(t.erangeKm) + ' km' : '';
        }
        return {
            Title: [big ? '' : 'Cluster+', 'Text'],
            TextRecordings: [big ? '' : line1, 'Text'],
            TextCam: [big ? '' : line2, 'Text'],
            ProgressbarVisible: [!big && isNum(t.soc), 'Bool'],
            Progress: [!big && isNum(t.soc) ? Math.round(clamp(t.soc, 0, 100)) / 100 : 0, 'Float'],
            TimeElapsed: [big ? '' : line3, 'Text'],
            TimeRemaining: ['', 'Text'],
        };
    }

    /** The big widget's picture. */
    draw(t, s, units, now) {
        const cv = this.cv.clear([0, 0, 0, 0]);
        const r = room(s.homeWidgetFit);
        const view = s.homeWidget || 'drive';
        if (view === 'temps') this._temps(cv, r, t, units, s);
        else if (view === 'phev') this._phev(cv, r, t);
        else this._drive(cv, r, t, s, now);
        return cv;
    }

    _blitFit(cv, src, x, y, w, h) {
        // nearest-ish bilinear blend of a gauge image into the widget
        require('./layout_studio').blit(cv, src, x, y, w, h);
    }

    _drive(cv, r, t, s, now) {
        const o = hudRamp.optsFrom(Object.assign({}, s, { rampSize: 120, rampTrack: 'dim' }));
        const d = this.smooth.step(hudRamp.dataFrom(t, o), now);
        this.ramp.paint(this.rampCv, Object.assign({}, d, { now }), o);
        const k = Math.min(r.w / this.rampCv.w, (r.h * 0.62) / this.rampCv.h);
        const rw = this.rampCv.w * k, rh = this.rampCv.h * k;
        this._blitFit(cv, this.rampCv, r.x0 + (r.w - rw) / 2, r.y0, rw, rh);
        // the gear strip under it
        const spec = mapGauges.BY_ID.g_gears;
        if (!this.gearsGeo) {
            this.gearsGeo = mapGauges.geometry(spec, {});
            this.gearsCv = new Canvas(this.gearsGeo.w, this.gearsGeo.h);
        }
        const ctx = {
            t, ramp: d, now, rpm: d.rpm, shiftRpm: Number(s.rampShiftRpm) || 6000,
            COL: { white: '#f2f5fa', dim: '#9ec5eb', red: '#ef4444', outline: [2, 6, 12, 242], mapRailDim: [38, 62, 92, 185], cyan: '#38c7ff' },
            drawText: (c, str, x, y, size, col, op) => c.text(str, x, y, size, col, op),
        };
        mapGauges.paintGauge(spec, this.gearsCv, this.gearsGeo, ctx, this.gearsState);
        const gk = Math.min(r.w / this.gearsGeo.w, 1.8);
        const gw = this.gearsGeo.w * gk, gh = this.gearsGeo.h * gk;
        this._blitFit(cv, this.gearsCv, r.x0 + (r.w - gw) / 2, r.y1 - gh, gw, gh);
    }

    _temps(cv, r, t, units, s) {
        const th = { oil: [40, 140, 118], cool: [40, 130, 108], gbx: [40, 130, 105], batt: [-10, 50, 40] };
        const rows = [
            ['OIL', t.oilTempC, th.oil], ['COOLANT', t.coolantTempC, th.cool],
            ['GEARBOX', t.gearboxOilC, th.gbx], ['BATTERY', t.battTempC, th.batt],
        ];
        const rowH = r.h / rows.length;
        rows.forEach((row, i) => {
            const y = r.y0 + i * rowH;
            const v = row[1], lim = row[2];
            const col = !isNum(v) ? DIM : v >= lim[2] ? RED : v >= lim[2] - 10 ? AMBER : (row[0] === 'OIL' && v < 75 ? BLUE : WHITE);
            cv.text(row[0], r.x0, y + rowH * 0.42, 26, DIM, { font: 'bold', spacing: 1 });
            cv.text(isNum(v) ? formatTemp(v, units).text : '--', r.x1, y + rowH * 0.42, 34, col, { font: 'bold', align: 'right' });
            const by = y + rowH * 0.56, bh = 14;
            cv.roundRect(r.x0, by, r.w, bh, bh / 2, TRACK);
            if (isNum(v)) cv.roundRect(r.x0, by, Math.max(bh, r.w * clamp((v - lim[0]) / (lim[1] - lim[0]), 0, 1)), bh, bh / 2, col);
        });
    }

    _phev(cv, r, t) {
        const d = modeOf(t);
        const soc = isNum(t.soc) ? Math.round(t.soc) : null;
        const vw = cv.text(soc === null ? '--' : String(soc), r.x0, r.y0 + 130, 140, WHITE, { font: 'num' });
        cv.text('%', r.x0 + vw + 10, r.y0 + 130, 48, DIM, { font: 'bold' });
        const modeCol = d.mode === 'EV' ? BLUE : d.mode === 'REGEN' || d.mode === 'CHARGE' ? GREEN : d.mode === 'BOOST' ? AMBER : WHITE;
        cv.text(d.mode, r.x1, r.y0 + 60, 40, modeCol, { font: 'bold', align: 'right' });
        if (isNum(d.hvKw)) cv.text(Math.round(d.hvKw) + ' kW', r.x1, r.y0 + 128, 44, d.hvKw < 0 ? GREEN : WHITE, { font: 'bold', align: 'right' });
        const by = r.y0 + 160, bh = 22;
        cv.roundRect(r.x0, by, r.w, bh, bh / 2, TRACK);
        if (soc !== null) cv.roundRect(r.x0, by, Math.max(bh, r.w * clamp(soc / 100, 0, 1)), bh, bh / 2, soc < 15 ? AMBER : BLUE);
        const yb = r.y1 - 8;
        cv.text('ELECTRIC', r.x0, yb - 40, 24, DIM, { font: 'bold', spacing: 1 });
        cv.text(isNum(t.erangeKm) ? Math.round(t.erangeKm) + ' km' : '--', r.x0, yb, 36, WHITE, { font: 'bold' });
        cv.text('FUEL', r.x1, yb - 40, 24, DIM, { font: 'bold', spacing: 1, align: 'right' });
        cv.text(isNum(t.frangeKm) ? Math.round(t.frangeKm) + ' km' : '--', r.x1, yb, 36, WHITE, { font: 'bold', align: 'right' });
    }
}

module.exports = { HomeWidget, W, H, SW, SH, SCALE, room };
