'use strict';
/**
 * legible.js - cluster-plus-tuned 0.9.46: text and icons on the map gauges that stay readable over the dark,
 * shaded sides of the cluster's map cut-out.
 *
 * Each string (and each icon) is drawn once into a small picture with a soft dark halo round it, then copied where
 * it goes. The halo is the shape grown by 2 px (dark, nearly opaque) and by 4 px (dark, faint), so the glyphs keep
 * their edges against any background. The pictures are kept (most recently used 400), so a value that comes back
 * costs a copy, not a new drawing: cheaper than the old 8-times outline as well.
 *
 * Modes (setting gaugeContrast):
 *   normal   the 0.9.45 look (1 px outline)
 *   strong   halo, 10 % larger text, brighter labels (default)
 *   backing  as strong, plus a dark rounded plate behind every label and value
 */
const { Canvas } = require('./lib/canvas');

const CACHE_MAX = 400;
const cache = new Map();
const fnIds = new WeakMap();
let fnSeq = 0;
const idOf = (fn) => { let i = fnIds.get(fn); if (!i) { i = ++fnSeq; fnIds.set(fn, i); } return i; };
const PAD = 5;

function rgbaOf(c) {
    if (Array.isArray(c)) return c.length === 4 ? c : [c[0], c[1], c[2], 255];
    const s = String(c).replace('#', '');
    return [parseInt(s.slice(0, 2), 16), parseInt(s.slice(2, 4), 16), parseInt(s.slice(4, 6), 16), s.length >= 8 ? parseInt(s.slice(6, 8), 16) : 255];
}

/** Grows an alpha mask by r px (square max filter, two passes). */
function dilate(a, w, h, r) {
    const t = new Uint8Array(a.length), o = new Uint8Array(a.length);
    for (let y = 0; y < h; y++) {
        const row = y * w;
        for (let x = 0; x < w; x++) {
            let m = 0;
            const x0 = x - r < 0 ? 0 : x - r, x1 = x + r >= w ? w - 1 : x + r;
            for (let k = x0; k <= x1; k++) { const v = a[row + k]; if (v > m) m = v; }
            t[row + x] = m;
        }
    }
    for (let x = 0; x < w; x++) {
        for (let y = 0; y < h; y++) {
            let m = 0;
            const y0 = y - r < 0 ? 0 : y - r, y1 = y + r >= h ? h - 1 : y + r;
            for (let k = y0; k <= y1; k++) { const v = t[k * w + x]; if (v > m) m = v; }
            o[y * w + x] = m;
        }
    }
    return o;
}

/**
 * A picture of draw(c, ox, oy) with a halo (and a plate) under it. w, h: the content's size; the picture is PAD px
 * larger on every side.
 */
function haloSprite(w, h, draw, mode) {
    const W = Math.max(1, Math.ceil(w) + 2 * PAD), H = Math.max(1, Math.ceil(h) + 2 * PAD);
    const c = new Canvas(W, H);
    draw(c, PAD, PAD);
    const d = c.d, n = W * H, a = new Uint8Array(n);
    for (let i = 0; i < n; i++) a[i] = d[i * 4 + 3];
    const near = dilate(a, W, H, 2), far = dilate(near, W, H, 2);
    const out = new Canvas(W, H), od = out.d;
    for (let i = 0; i < n; i++) {
        // the halo: dark blue-black, 92 % within 2 px, 45 % out to 4 px
        let ha = Math.max(near[i] * 0.92, far[i] * 0.45);
        const ca = d[i * 4 + 3] / 255;
        const hb = ha / 255 * (1 - ca);
        const oa = ca + hb;
        const j = i * 4;
        if (oa <= 0.004) continue;
        od[j] = Math.round((d[j] * ca + 3 * hb) / oa);
        od[j + 1] = Math.round((d[j + 1] * ca + 6 * hb) / oa);
        od[j + 2] = Math.round((d[j + 2] * ca + 12 * hb) / oa);
        od[j + 3] = Math.round(oa * 255);
    }
    return out;
}

function remember(key, make) {
    let s = cache.get(key);
    if (s) { cache.delete(key); cache.set(key, s); return s; }
    s = make();
    cache.set(key, s);
    if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
    return s;
}

/** Copies sprite s onto cv with its top-left at x, y (alpha blended). */
function blit(cv, s, x, y) {
    x = Math.round(x); y = Math.round(y);
    const d = s.d, w = s.w, h = s.h;
    for (let py = 0; py < h; py++) {
        const ty = y + py;
        if (ty < 0 || ty >= cv.h) continue;
        for (let px = 0; px < w; px++) {
            const tx = x + px;
            if (tx < 0 || tx >= cv.w) continue;
            const j = (py * w + px) * 4, al = d[j + 3];
            if (al < 2) continue;
            cv._blend(tx, ty, [d[j], d[j + 1], d[j + 2], al], 1);
        }
    }
}

/** A dark rounded plate (mode backing) behind a text box. */
function plate(cv, x, y, w, h) {
    cv.roundRect(x, y, w, h, Math.min(8, h / 2), [4, 8, 14, 150]);
}

/**
 * drawText for the gauges in mode `mode`, with outline(cv, ...) the old 1 px outline text for 'normal'.
 * Same arguments as Canvas.text (y is the baseline); returns the width.
 */
function textDrawer(mode, outline) {
    if (mode !== 'strong' && mode !== 'backing') return outline;
    const scale = 1.1;
    const fn = function drawText(cv, str, x, y, size, col, opts) {
        str = String(str);
        if (!str) return 0;
        const o = Object.assign({ literal: true }, opts || {});
        const sz = Math.round(size * scale * 2) / 2;
        const tw = cv.textWidth(str, sz, o);
        const asc = Math.ceil(sz * 1.05), th = Math.ceil(sz * 1.35);
        const c = rgbaOf(col);
        const key = mode + '|' + str + '|' + sz + '|' + c.join(',') + '|' + (o.font || '') + '|' + (o.spacing || 0);
        const s = remember(key, () => haloSprite(tw + 2, th, (t, ox, oy) => t.text(str, ox + 1, oy + asc, sz, c, Object.assign({}, o, { align: 'left' })), mode));
        const left = o.align === 'right' ? x - tw : o.align === 'center' ? x - tw / 2 : x;
        if (mode === 'backing') plate(cv, left - 5, y - asc - 3, tw + 10, th + 4);
        blit(cv, s, left - 1 - PAD, y - asc - PAD);
        return tw;
    };
    fn.id = 'legible-' + mode;      // gauge_style.rotText keeps turned text per drawer
    return fn;
}

/** An icon (fn(cv, x, y, size, col)) with the halo, for the strong modes; the icon itself otherwise. */
function iconDrawer(fn, mode) {
    if (!fn || (mode !== 'strong' && mode !== 'backing')) return fn;
    return function icon(cv, x, y, size, col) {
        const c = rgbaOf(col);
        const sz = Math.round(size * 1.1);
        const key = 'icon|' + mode + '|' + idOf(fn) + '|' + sz + '|' + c.join(',');
        const s = remember(key, () => haloSprite(sz + 2, sz + 2, (t, ox, oy) => fn(t, ox + 1, oy + 1, sz, c), mode));
        if (mode === 'backing') plate(cv, x - 3 - (sz - size) / 2, y - 3 - (sz - size) / 2, sz + 6, sz + 6);
        blit(cv, s, x - 1 - PAD - (sz - size) / 2, y - 1 - PAD - (sz - size) / 2);
    };
}

/** Colours for the strong modes: labels and dim text brighter. */
function colours(COL, mode) {
    if (mode !== 'strong' && mode !== 'backing') return COL;
    return Object.assign({}, COL, { tagBlue: '#b4dcff', dim: '#b8c4d2' });
}

module.exports = { textDrawer, iconDrawer, colours, haloSprite, blit, dilate, MODES: ['normal', 'strong', 'backing'] };
