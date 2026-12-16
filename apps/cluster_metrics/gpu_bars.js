'use strict';
/**
 * gpu_bars.js - cluster-plus-tuned 0.9.46: the lit part of the segmented map gauges drawn by the cluster's own GPU.
 *
 * Up to 0.9.45 a bar was a picture drawn here and sent to the cluster on every change, out of the same upload budget
 * as the map (5.5 MB/s), at 10 frames a second. Now each segmented bar is two layers on the cluster:
 *   - the picture (frame, unlit segments, label, icon, value), sent again only when its text changes (at most 4 x a
 *     second);
 *   - over it an effect layer (cluster-render: a fragment shader on a quad) that lights the segments. It samples two
 *     pictures sent once per shape: the bar fully lit (colours, glow) and, per pixel, which segment it belongs to.
 *     The value is one uniform message of a few bytes, so the fill can move 25 times a second at no upload cost.
 *
 * Model: map_gauges.barModel ({ segs: [[from, to, colour]], family, ramp, warnCol, blink }). Up to two lit ranges
 * (a third and more are joined into the second); a range with a colour of its own (two-sided bars, no ramp) says so
 * in its colour's alpha.
 */
const design = require('./design');
const style = require('./gauge_style');

const c01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);

const FS = [
    'precision mediump float;',
    'varying vec2 v_uv;',
    'uniform sampler2D u_lit;',
    'uniform sampler2D u_pos;',
    'uniform vec4 u_r;',
    'uniform vec4 u_c0;',
    'uniform vec4 u_c1;',
    'uniform vec4 u_warn;',
    'uniform float u_dim;',
    'void main() {',
    '    vec4 t = texture2D(u_lit, v_uv);',
    '    float p = texture2D(u_pos, v_uv).r;',
    '    float a0 = step(u_r.x, p) * step(p, u_r.y);',
    '    float a1 = step(u_r.z, p) * step(p, u_r.w);',
    '    float on = max(a0, a1);',
    '    vec3 c = a0 > 0.5 ? mix(t.rgb, u_c0.rgb, u_c0.a) : mix(t.rgb, u_c1.rgb, u_c1.a);',
    '    c = mix(c, u_warn.rgb, u_warn.a);',
    '    c *= 1.0 - 0.65 * u_dim;',
    '    gl_FragColor = vec4(c, t.a * on);',
    '}',
].join('\n');

function rgba(c) {
    if (Array.isArray(c)) return c.length === 4 ? c : [c[0], c[1], c[2], 255];
    const s = String(c).replace('#', '');
    return [parseInt(s.slice(0, 2), 16), parseInt(s.slice(2, 4), 16), parseInt(s.slice(4, 6), 16), s.length >= 8 ? parseInt(s.slice(6, 8), 16) : 255];
}

/** The base colours of a bar: the ramp it is drawn with, or null (its ranges bring their own colours). */
function baseRamp(m) {
    const fam = design.FAMILY[m.family] || null;
    return m.ramp ? style.RAMPS[m.ramp] : (fam && fam.ramp) || null;
}

/**
 * The two pictures for a bar of geometry geo (map_gauges.geometry), half thickness T: lit (RGBA, straight alpha:
 * every segment lit, with the glow round it) and pos (one byte a pixel: the middle of the pixel's segment along the
 * bar, 0..255). n: the segment count. Same cuts as gauge_style.paintSegments.
 */
function maps(geo, m, T, strong) {
    const w = geo.w, h = geo.h, f = geo.field, path = geo.path, L = path.all, S = f.S, D = f.D, idx = f.idx;
    const k = geo.cut === undefined ? (geo.cut = style.cutSlope(path)) : geo.cut;
    const tk = design.TOKENS;
    const n = Math.max(6, Math.round(L / tk.segPitch)), segLen = L / n, gap = Math.max(2, segLen * tk.segGap);
    const base = baseRamp(m);
    const fr0 = T + tk.frame.gap, fr1 = fr0 + (strong ? tk.frame.width + 0.6 : tk.frame.width), g1 = fr1 + tk.glow.width + (strong ? 1 : 0);
    const lit = Buffer.alloc(w * h * 4), pos = Buffer.alloc(w * h);
    const colAt = (p) => (base ? style.rampAt(base, p) : [255, 255, 255, 255]);
    const glowA = tk.glow.alpha * (strong ? 1.4 : 1);
    for (let j = 0; j < idx.length; j++) {
        const i = idx[j], d = D[i], ad = Math.abs(d), sp = S[i] + d * k;
        if (ad > g1 + 0.5 || sp < -g1 || sp > L + g1) continue;
        const seg = Math.min(n - 1, Math.max(0, Math.floor(c01(sp / L) * n - 1e-9)));
        const mid = (seg + 0.5) / n;
        const inner = ad <= T && sp >= 0 && sp <= L;
        let a;
        if (inner) {
            const r = sp - Math.floor(sp / segLen) * segLen;
            if (r > segLen - gap) continue;
            a = c01(T + 0.5 - ad);
        } else {
            if (ad <= fr1 && sp >= -fr1 && sp <= L + fr1) continue;          // frame and the dark under it: the picture's
            const out = Math.max(ad - fr1, sp < 0 ? -sp - fr1 : 0, sp > L ? sp - L - fr1 : 0);
            a = glowA / 255 * c01(1 - out / tk.glow.width);
        }
        if (a <= 0.01) continue;
        if (m.center && Math.abs(sp - L / 2) <= 1 && ad <= T + 1) continue;     // the zero mark stays the picture's
        const c = colAt(mid);
        lit[i * 4] = c[0]; lit[i * 4 + 1] = c[1]; lit[i * 4 + 2] = c[2]; lit[i * 4 + 3] = Math.round(a * 255);
        pos[i] = Math.round(mid * 255);
    }
    return { w, h, lit, pos, n };
}

/** The uniforms for model m on a bar of n segments, blinkOn: the blink phase. { name: [numbers] } */
function uniforms(m, n, blinkOn) {
    const ranges = (m.segs || []).filter((q) => q[1] - q[0] > 0.002);
    const base = baseRamp(m);
    const half = 0.5 / n, q = 0.6 / 255;
    const r = [2, -1, 2, -1], c0 = [1, 1, 1, 0], c1 = [1, 1, 1, 0];
    const solid = (sg) => {
        if (base && m.family !== 'balance') return [1, 1, 1, 0];
        const c = rgba(sg[2]);
        return [c[0] / 255, c[1] / 255, c[2] / 255, 1];
    };
    if (ranges[0]) { r[0] = ranges[0][0] - half - q; r[1] = ranges[0][1] + half + q; const s = solid(ranges[0]); c0[0] = s[0]; c0[1] = s[1]; c0[2] = s[2]; c0[3] = s[3]; }
    if (ranges[1]) {
        let lo = ranges[1][0], hi = ranges[1][1];
        ranges.slice(2).forEach((x) => { lo = Math.min(lo, x[0]); hi = Math.max(hi, x[1]); });
        r[2] = lo - half - q; r[3] = hi + half + q;
        const s = solid(ranges[1]); c1[0] = s[0]; c1[1] = s[1]; c1[2] = s[2]; c1[3] = s[3];
    }
    const wc = m.warnCol ? rgba(m.warnCol) : null;
    const warn = wc ? [wc[0] / 255, wc[1] / 255, wc[2] / 255, 1] : [0, 0, 0, 0];
    const round = (a) => a.map((v) => Math.round(v * 1000) / 1000);
    return { u_r: round(r), u_c0: round(c0), u_c1: round(c1), u_warn: round(warn), u_dim: [m.blink && !blinkOn ? 1 : 0] };
}

/**
 * The cluster side of one bar: effect layer + two assets on cr (cluster_render_client), made for one shape (key).
 * update() sends only the uniforms that changed.
 */
class GpuBar {
    constructor(cr, opts) {
        this.cr = cr;
        this.key = opts.key;
        this.n = opts.maps.n;
        this.sent = {};
        const mp = opts.maps;
        this.lit = cr.asset({ target: opts.target, format: 'rgba8', w: mp.w, h: mp.h, sampling: 'bilinear' });
        this.pos = cr.asset({ target: opts.target, format: 'r8', w: mp.w, h: mp.h, sampling: 'nearest' });
        this.ref = cr.effect({ target: opts.target, klass: opts.klass || 'overlay', z: opts.z, x: opts.x, y: opts.y, w: opts.w, h: opts.h,
            visible: opts.visible !== false, contend: false, fs: FS });
        this.ok = !!(this.lit && this.pos && this.ref);
        if (!this.ok) return;
        cr.pixels(this.lit, null, mp.lit);
        cr.pixels(this.pos, null, mp.pos);
        cr.bind(this.ref, 'u_lit', this.lit);
        cr.bind(this.ref, 'u_pos', this.pos);
        this.rect = { x: opts.x, y: opts.y, w: opts.w, h: opts.h };
        this.visible = opts.visible !== false;
    }
    place(r, visible) {
        if (!this.ok) return;
        const patch = {};
        ['x', 'y', 'w', 'h'].forEach((k) => { if (r[k] !== this.rect[k]) { patch[k] = r[k]; this.rect[k] = r[k]; } });
        if (visible !== undefined && visible !== this.visible) { patch.visible = visible; this.visible = visible; }
        if (Object.keys(patch).length) this.cr.set(this.ref, patch);
    }
    /** Returns true when something was sent. */
    update(u) {
        if (!this.ok) return false;
        let any = false;
        Object.keys(u).forEach((name) => {
            const v = u[name], s = v.join(' ');
            if (this.sent[name] === s) return;
            this.sent[name] = s;
            this.cr.uniform(this.ref, name, v);
            any = true;
        });
        return any;
    }
    drop() {
        if (!this.ok) return;
        try { this.cr.drop(this.ref); this.cr.drop(this.lit); this.cr.drop(this.pos); } catch (e) { /* gone with the connection */ }
        this.ok = false;
    }
}

module.exports = { FS, maps, uniforms, GpuBar, baseRamp };
