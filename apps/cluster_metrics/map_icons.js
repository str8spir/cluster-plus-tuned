'use strict';

/**
 * cluster-plus-tuned: small vector icons for the Center Map Area Only blocks.
 *
 * Every icon is drawn with the app's own Canvas primitives inside an s x s box whose top-left is (x, y),
 * first as a dark outline pass (so it stays readable over a bright map), then in its colour. No bitmaps,
 * no fonts, nothing BMW: original simple shapes.
 */

const OUTLINE = [2, 6, 12, 235];

function P(x, y, s, fx, fy) { return [x + fx * s, y + fy * s]; }

// Draws a shape twice: a dark pass grown by `grow` px, then the coloured pass.
function twoPass(drawFn, col, grow) {
    drawFn(OUTLINE, grow === undefined ? 2 : grow);
    drawFn(col, 0);
}

function oilCan(cv, x, y, s, col) {
    twoPass((c, g) => {
        // body
        cv.roundRect(x + 0.06 * s - g / 2, y + 0.5 * s - g / 2, 0.56 * s + g, 0.32 * s + g, 0.05 * s, c);
        // lid
        cv.fillRect(x + 0.24 * s - g / 2, y + 0.4 * s - g / 2, 0.16 * s + g, 0.12 * s + g, c);
        // handle
        cv.line(x + 0.06 * s, y + 0.56 * s, x + 0.0 * s, y + 0.44 * s, 0.07 * s + g, c);
        // spout
        cv.line(x + 0.6 * s, y + 0.6 * s, x + 0.95 * s, y + 0.42 * s, 0.09 * s + g, c);
        // drop
        cv.circle(x + 0.93 * s, y + 0.68 * s, 0.07 * s + g / 2, c);
    }, col);
}

function coolant(cv, x, y, s, col) {
    twoPass((c, g) => {
        cv.line(x + 0.5 * s, y + 0.1 * s, x + 0.5 * s, y + 0.6 * s, 0.13 * s + g, c);
        cv.circle(x + 0.5 * s, y + 0.66 * s, 0.13 * s + g / 2, c);
        [0.2, 0.33, 0.46].forEach((fy) => cv.line(x + 0.6 * s, y + fy * s, x + 0.74 * s, y + fy * s, 0.06 * s + g, c));
        const wave = (fy) => {
            const pts = [];
            for (let i = 0; i <= 8; i++) pts.push(P(x, y, s, 0.04 + i * 0.115, fy + (i % 2 ? -0.05 : 0.05)));
            cv.polyline(pts, 0.06 * s + g, c);
        };
        wave(0.9);
    }, col);
}

function gearbox(cv, x, y, s, col) {
    twoPass((c, g) => {
        const w = 0.08 * s + g;
        [0.2, 0.5, 0.8].forEach((fx) => cv.line(x + fx * s, y + 0.18 * s, x + fx * s, y + 0.82 * s, w, c));
        cv.line(x + 0.2 * s, y + 0.5 * s, x + 0.8 * s, y + 0.5 * s, w, c);
        [0.2, 0.5, 0.8].forEach((fx) => {
            cv.circle(x + fx * s, y + 0.15 * s, 0.08 * s + g / 2, c);
            cv.circle(x + fx * s, y + 0.85 * s, 0.08 * s + g / 2, c);
        });
    }, col);
}

function brakeDisc(cv, x, y, s, col) {
    const cx = x + 0.5 * s;
    const cy = y + 0.55 * s;
    twoPass((c, g) => {
        cv.arc(cx, cy, 0.26 * s - g / 2, 0.4 * s + g / 2, 0, 360, c);
        cv.circle(cx, cy, 0.1 * s + g / 2, c);
        // caliper hugging the disc's upper-left
        cv.arc(cx, cy, 0.34 * s - g / 2, 0.5 * s + g / 2, 290, 370, c, { round: true });
    }, col);
}

function battery(cv, x, y, s, col, opts) {
    const o = opts || {};
    const bx = x + 0.04 * s;
    const by = y + 0.26 * s;
    const bw = 0.8 * s;
    const bh = 0.5 * s;
    twoPass((c, g) => {
        cv.strokeRoundRect(bx - g / 2, by - g / 2, bw + g, bh + g, 0.06 * s, 0.08 * s + g, c);
        cv.fillRect(bx + bw - g / 2, y + 0.4 * s - g / 2, 0.1 * s + g, 0.22 * s + g, c);
    }, col);
    const ix = bx + 0.12 * s;
    const iy = by + 0.11 * s;
    const iw = bw - 0.24 * s;
    const ih = bh - 0.22 * s;
    if (typeof o.level === 'number' && isFinite(o.level)) {
        const lv = Math.max(0, Math.min(1, o.level));
        if (lv > 0) cv.fillRect(ix, iy, Math.max(1, iw * lv), ih, o.fillCol || col);
    } else if (o.terminals) {
        // + and - for the 12V battery
        const my = by + bh / 2;
        const pw = 0.06 * s;
        cv.line(ix + 0.04 * s, my, ix + 0.2 * s, my, pw, col);
        cv.line(ix + 0.12 * s, my - 0.08 * s, ix + 0.12 * s, my + 0.08 * s, pw, col);
        cv.line(ix + iw - 0.2 * s, my, ix + iw - 0.04 * s, my, pw, col);
    } else if (o.thermo) {
        const mx = bx + bw / 2;
        cv.line(mx, by + 0.1 * s, mx, by + bh - 0.16 * s, 0.07 * s, col);
        cv.circle(mx, by + bh - 0.12 * s, 0.07 * s, col);
    }
}

function intakeAir(cv, x, y, s, col) {
    twoPass((c, g) => {
        [0.25, 0.5, 0.75].forEach((fy, i) => {
            const len = [0.75, 0.95, 0.6][i];
            cv.line(x + 0.04 * s, y + fy * s, x + len * s, y + fy * s, 0.08 * s + g, c);
        });
        cv.arc(x + 0.75 * s, y + 0.16 * s, 0.06 * s - g / 2, 0.14 * s + g / 2, 90, 300, c);
    }, col);
}

function seat(cv, x, y, s, col) {
    twoPass((c, g) => {
        // headrest, backrest, cushion
        cv.roundRect(x + 0.16 * s - g / 2, y + 0.02 * s - g / 2, 0.26 * s + g, 0.2 * s + g, 0.08 * s, c);
        cv.line(x + 0.28 * s, y + 0.3 * s, x + 0.38 * s, y + 0.68 * s, 0.22 * s + g, c);
        cv.line(x + 0.38 * s, y + 0.74 * s, x + 0.9 * s, y + 0.74 * s, 0.2 * s + g, c);
    }, col);
}

/** Icon for a bottom-right metric mode ('soc12', 'soc', 'batt', 'gbx', 'v12', 'iat'). */
function cornerRightIcon(cv, mode, x, y, s, col, t) {
    if (mode === 'soc') {
        const lv = t && typeof t.soc === 'number' ? t.soc / 100 : null;
        return battery(cv, x, y, s, col, { level: lv });
    }
    if (mode === 'soc12' || mode === 'v12') return battery(cv, x, y, s, col, { terminals: true });
    if (mode === 'batt') return battery(cv, x, y, s, col, { thermo: true });
    if (mode === 'gbx') return gearbox(cv, x, y, s, col);
    return intakeAir(cv, x, y, s, col);
}

module.exports = { oilCan, coolant, gearbox, brakeDisc, battery, intakeAir, seat, cornerRightIcon };
