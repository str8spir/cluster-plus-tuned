'use strict';
/**
 * layer_test.js - Layer test: one small test gauge drawn ABOVE BMW's dials (cluster-render's `panel` target), on
 * the map layer (`map`, where Cluster+ draws today), or both side by side, to see at the car:
 *   - whether a gauge on the layer above BMW's dials escapes the dials' shadow at the edges of the map,
 *   - whether BMW's own widgets stay up while it shows (slot 0x200 is BMW's media widget),
 *   - whether the HUD (HUD ramp) keeps working while it shows,
 *   - which scene cluster-render gave the panel (its own 0x010004f8, or the HUD's 0x01000400 as a fallback).
 *
 * Safety, as HUD ramp and Redline do it:
 *   - plain pictures only (one image layer per bar), never a shader;
 *   - nothing new while the car is off, starting (8) or switching off (12), and the bars go at 12 / 5 and lower;
 *   - off by default, off again after every head-unit start, and off by itself after a few minutes;
 *   - tiny: one small picture per bar (about 250x230 at most), only the changed part sent, 4 updates a second.
 * cluster-render picks the panel's scene by itself (own id, falling back to the HUD's when the cluster refuses it);
 * this app only reads which one it got from `cluster-render status`.
 *
 * Strict Node 8.16.2 (ES2017): no optional chaining, no ??, no dependencies.
 */

const { Canvas } = require('./lib/canvas');
const fontsMod = require('./lib/fonts');
const { installStockBmwFonts } = require('./bmw_font');
const condition = require('./lib/upstream/condition');

let ClusterRender = null;
try { ClusterRender = require('./lib/upstream/cluster_render_client'); } catch (e) { ClusterRender = null; }
if (ClusterRender && ClusterRender.ClusterRender) ClusterRender = ClusterRender.ClusterRender;

/** Where the map slot (0x100, 1088x480) sits on the whole cluster panel (0x203, 1920x720). */
const MAP_ON_PANEL = { x: 416, y: 120 };
const MAP = { w: 1088, h: 480 };
const PANEL = { w: 1920, h: 720 };
/** One bar: ten segments (SEG_N x SEG_W + gaps) SEG_H tall, a text row above it, turned to the edge's angle. */
const SEG = { n: 10, w: 19, gap: 3, h: 18 };
const STRIP = SEG.n * (SEG.w + SEG.gap) - SEG.gap;
const TEXT_H = 24;
/**
 * The places, as the bar's centre in map coordinates and the angle of the map's cut-out there: the same edges
 * Cluster+ (tuned) lays its rows along (map_gauges.js EDGES, measured on the car photo), centre = start + half a bar.
 */
const PLACES = {
    upper_l: { cx: 254, cy: 105, a: -56 },
    lower_l: { cx: 264, cy: 393, a: 52 },
    upper_r: { cx: 813, cy: 82, a: 28 },
    lower_r: { cx: 858, cy: 380, a: -48 },
    left_out: { cx: -130, cy: 240, a: 0 },
};
/** The picture's size for an angle: the turned strip's bounding box plus the text row. */
function sizeFor(angle) {
    const a = Math.abs((Number(angle) || 0) * Math.PI / 180);
    const w = Math.ceil(STRIP * Math.cos(a) + SEG.h * Math.sin(a)) + 16;
    const h = Math.ceil(STRIP * Math.sin(a) + SEG.h * Math.cos(a)) + TEXT_H + 12;
    return { w: Math.max(w, 120), h };
}
/** The angle a bar is drawn at. */
function angleOf(s) {
    if (s.angleMode === 'flat') return 0;
    const p = PLACES[s.place] || PLACES.upper_l;
    return p.a;
}
const FPS = 4;
const STATUS_MS = 3000;
const isNum = (x) => typeof x === 'number' && isFinite(x);

const WHITE = [255, 255, 255, 255];
const LIT = [86, 170, 255, 255];
const DIM = [86, 170, 255, 70];
const TAG = { panel: [255, 196, 64, 255], map: [140, 230, 160, 255] };

/** Draws one test bar into a canvas of sizeFor(angle): the tag (PANEL / MAP) and the number on top, the ten
 *  segments filled to `pct` below, turned about their middle. Transparent elsewhere, like a Cluster+ gauge. */
function drawBar(cv, which, pct, angle) {
    cv.clear([0, 0, 0, 0]);
    const tag = which === 'panel' ? 'PANEL' : 'MAP';
    const tw = cv.text(tag, 6, 18, 17, TAG[which] || WHITE, { font: 'bold' }) || 52;
    cv.text(String(Math.round(pct)), 6 + tw + 10, 18, 17, WHITE, { font: 'bold' });
    const a = (Number(angle) || 0) * Math.PI / 180;
    const ca = Math.cos(a), sa = Math.sin(a);
    const cx = cv.w / 2, cy = TEXT_H + (cv.h - TEXT_H) / 2;
    const x0 = cx - STRIP / 2, y0 = cy - SEG.h / 2;
    const rot = (x, y) => [cx + (x - cx) * ca - (y - cy) * sa, cy + (x - cx) * sa + (y - cy) * ca];
    const lit = Math.round(Math.max(0, Math.min(100, pct)) / 10);
    for (let i = 0; i < SEG.n; i++) {
        const x = x0 + i * (SEG.w + SEG.gap);
        cv.convex([rot(x, y0), rot(x + SEG.w, y0), rot(x + SEG.w, y0 + SEG.h), rot(x, y0 + SEG.h)], i < lit ? LIT : DIM);
    }
}

/** The rectangle of one frame that changed, or null. */
function changedRect(prev, now, w, h) {
    let y0 = -1, y1 = -1, x0 = w, x1 = -1;
    const row = w * 4;
    for (let y = 0; y < h; y++) {
        const o = y * row;
        for (let i = 0; i < row; i += 4) {
            if (prev[o + i] !== now[o + i] || prev[o + i + 1] !== now[o + i + 1] || prev[o + i + 2] !== now[o + i + 2] || prev[o + i + 3] !== now[o + i + 3]) {
                const x = i / 4;
                if (x < x0) x0 = x;
                if (x > x1) x1 = x;
                if (y0 < 0) y0 = y;
                y1 = y;
            }
        }
    }
    if (y0 < 0) return null;
    return { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

function packRect(buf, w, r) {
    const out = Buffer.alloc(r.w * r.h * 4);
    for (let y = 0; y < r.h; y++) buf.copy(out, y * r.w * 4, ((r.y + y) * w + r.x) * 4, ((r.y + y) * w + r.x + r.w) * 4);
    return out;
}

/** Which targets a setting draws on. */
function targetsFor(where) {
    if (where === 'map') return ['map'];
    if (where === 'both') return ['panel', 'map'];
    return ['panel'];
}

/** Where a bar goes on its target, in that target's coordinates. In 'both' the map one sits 56 px further into the
 *  map, across the bar, so the two can be compared side by side. */
function rectFor(target, s) {
    const p = PLACES[s.place] || PLACES.upper_l;
    const ang = angleOf(s);
    const sz = sizeFor(ang);
    const nx = isNum(Number(s.nudgeX)) ? Number(s.nudgeX) : 0;
    const ny = isNum(Number(s.nudgeY)) ? Number(s.nudgeY) : 0;
    let cx = p.cx + nx, cy = p.cy + ny;
    if (target === 'map' && s.where === 'both') {
        const r = ang * Math.PI / 180;
        let ux = -Math.sin(r), uy = Math.cos(r);
        if (ux * (MAP.w / 2 - cx) + uy * (MAP.h / 2 - cy) < 0) { ux = -ux; uy = -uy; }
        cx += ux * 56; cy += uy * 56;
    }
    let x = cx - sz.w / 2, y = cy - sz.h / 2;
    if (target === 'panel') {
        x += MAP_ON_PANEL.x; y += MAP_ON_PANEL.y;
        x = Math.max(0, Math.min(PANEL.w - sz.w, x)); y = Math.max(0, Math.min(PANEL.h - sz.h, y));
    } else {
        x = Math.max(0, Math.min(MAP.w - sz.w, x)); y = Math.max(0, Math.min(MAP.h - sz.h, y));
    }
    return { x: Math.round(x), y: Math.round(y), w: sz.w, h: sz.h, a: ang };
}

/** Picks the lines of `cluster-render status` this test cares about. */
function parseStatus(text) {
    const out = { panelScene: '', panelLine: '', mapLine: '', hudLine: '', slot200: '', fallback: false };
    String(text || '').split('\n').forEach((line) => {
        const l = line.trim();
        let m = /^target (panel|map|hud): slot (\S+) scene (\S+) [0-9x]+: ?(.*)$/.exec(l);
        if (m) {
            if (m[1] === 'panel') { out.panelScene = m[3]; out.panelLine = m[4]; }
            else if (m[1] === 'map') out.mapLine = m[4];
            else out.hudLine = m[4];
            return;
        }
        m = /^slot 0x200 status (\d+): ?(.*)$/.exec(l);
        if (m) out.slot200 = 'status ' + m[1] + (m[2] ? ': ' + m[2] : '');
    });
    const sc = out.panelScene.toLowerCase().replace(/^0x0*/, '');
    out.fallback = sc === '1000400';
    return out;
}

function createBackground(bg, opts) {
    const CR = (opts && opts.ClusterRender) || ClusterRender;
    const { settings, log, dataDir, signals } = bg;
    try { installStockBmwFonts(fontsMod, { cacheDir: dataDir, log }); } catch (e) { log.warn('fonts: ' + (e.message || e)); }

    // Off after every head-unit start: the test is something you switch on, at the car, on purpose.
    if (settings.values.enabled === true) settings.set('enabled', false, 'start');

    const st = {
        cr: null, bars: {}, targets: {}, cond: null, status: 'Off', statusMap: '', statusText: '', parsed: parseStatus(''),
        onSince: 0, bytes: 0, refused: '', timer: null, statusTimer: null, layerState: {},
    };
    const setStatus = (t) => { if (t !== st.status) { st.status = t; log.info('layer test: ' + t); } };

    if (signals && !(opts && opts.noSignals)) {
        condition.watchCondition(signals, log, (n) => { st.cond = n; tick(); });
    }
    const holdOff = () => st.cond !== null && st.cond !== undefined && (st.cond <= 5 || st.cond === 8 || st.cond === 12);
    const switchingOff = () => st.cond !== null && st.cond !== undefined && (st.cond <= 5 || st.cond === 12);

    function dropBar(t) {
        const b = st.bars[t];
        if (!b) return;
        if (st.cr && b.layer) st.cr.drop(b.layer);
        delete st.bars[t];
    }
    function dropAll() { Object.keys(st.bars).forEach(dropBar); }

    function paintBar(t, s, pct) {
        const r = rectFor(t, s);
        let b = st.bars[t];
        if (b && (b.rect.w !== r.w || b.rect.h !== r.h)) { dropBar(t); b = null; }
        if (!b) {
            const layer = st.cr.image({ target: t, klass: 'overlay', z: 40, x: r.x, y: r.y, w: r.w, h: r.h, iw: r.w, ih: r.h, fps: FPS });
            if (!layer) { st.refused = t + ': layer refused by the client'; return; }
            b = st.bars[t] = { layer, rect: r, cv: new Canvas(r.w, r.h), prev: null, key: '' };
        } else if (b.rect.x !== r.x || b.rect.y !== r.y) {
            st.cr.set(b.layer, { x: r.x, y: r.y });
            b.rect = r;
        }
        const key = Math.round(pct / 10) + '|' + Math.round(pct) + '|' + r.a;
        if (key === b.key && b.prev) return;
        b.key = key;
        drawBar(b.cv, t, pct, r.a);
        const now = Buffer.from(b.cv.d.buffer, b.cv.d.byteOffset, b.cv.d.length);
        if (!b.prev) { st.cr.pixels(b.layer, null, now); b.prev = Buffer.from(now); st.bytes += now.length; return; }
        const cr = changedRect(b.prev, now, r.w, r.h);
        if (!cr) return;
        const packed = packRect(now, r.w, cr);
        st.cr.pixels(b.layer, [cr], packed);
        st.bytes += packed.length;
        now.copy(b.prev);
    }

    function minutesLeft(s) {
        const lim = (Number(s.autoOff) || 10) * 60000;
        return Math.max(0, lim - (Date.now() - st.onSince));
    }

    function describe() {
        const p = st.parsed;
        const t = st.targets;
        const one = (name) => {
            const x = t[name];
            if (!x) return name + ': -';
            return name + ': ' + x.state + (x.holder ? ' behind ' + x.holder : '') + (x.reason ? ' (' + x.reason + ')' : '');
        };
        let scene = '';
        if (p.panelScene) scene = ' scene ' + p.panelScene + (p.fallback ? ' = HUD\'s (fallback)' : ' (own)');
        st.statusMap = one('panel') + scene + ' | ' + one('map') + ' | ' + one('hud') +
            (p.slot200 ? ' | BMW widget slot 0x200 ' + p.slot200 : '') + (st.refused ? ' | refused: ' + st.refused : '');
    }

    function tick() {
        try {
            const s = settings.values;
            if (s.enabled !== true) {
                if (Object.keys(st.bars).length) dropAll();
                st.onSince = 0;
                setStatus('Off');
                return;
            }
            if (!st.onSince) st.onSince = Date.now();
            if (minutesLeft(s) <= 0) {
                dropAll();
                settings.set('enabled', false, 'auto-off');
                setStatus('Off (turned itself off after ' + (Number(s.autoOff) || 10) + ' min)');
                return;
            }
            if (!st.cr || !st.cr.ready) { setStatus('Waiting for cluster-render'); return; }
            if (switchingOff()) { dropAll(); setStatus('Waiting for the car to be switched on'); return; }
            if (!Object.keys(st.bars).length && holdOff()) { setStatus('Waiting for the car to be switched on'); return; }
            const want = targetsFor(s.where);
            Object.keys(st.bars).forEach((t) => { if (want.indexOf(t) < 0) dropBar(t); });
            const pct = s.sweep === false ? 70 : (Math.sin(Date.now() / 1400) * 0.5 + 0.5) * 100;
            want.forEach((t) => paintBar(t, s, pct));
            const left = Math.ceil(minutesLeft(s) / 60000);
            setStatus('On: ' + want.map((t) => t.toUpperCase()).join(' + ') + ', off in ' + left + ' min');
        } catch (e) {
            if (!st.err) { st.err = true; log.warn('layer test tick: ' + ((e && e.stack) || e)); }
        }
    }

    function connect() {
        if (!CR) { setStatus('cluster_render_client.js missing'); return; }
        const cr = st.cr = new CR('layer_test');
        cr.on('ready', () => {
            st.bars = {};
            log.info('layer test: connected to cluster-render (' + cr.backend + ', targets ' + cr.targets + ')');
            cr.status();
            tick();
        });
        cr.on('disconnected', () => { st.bars = {}; });
        cr.on('target', (name, state, holder, reason) => {
            st.targets[name] = { state, holder, reason };
            log.info('layer test: target ' + name + ' ' + state + (holder ? ' behind ' + holder : '') + (reason ? ' (' + reason + ')' : ''));
            describe();
        });
        cr.on('layer', (ref, state, reason) => {
            Object.keys(st.bars).forEach((t) => {
                if (st.bars[t].layer === ref) { st.layerState[t] = state; log.info('layer test: ' + t + ' layer ' + state + (reason ? ' (' + reason + ')' : '')); }
            });
        });
        cr.on('refused', (op, ref, reason) => { st.refused = op + ' ' + reason; log.warn('layer test: refused ' + op + ' ' + ref + ': ' + reason); describe(); });
        cr.on('quarantine', (reason) => setStatus('Kept off the display by cluster-render: ' + reason));
        cr.on('status', (text) => {
            st.statusText = String(text || '');
            const p = parseStatus(st.statusText);
            const before = st.parsed;
            st.parsed = p;
            if (p.panelScene !== before.panelScene || p.slot200 !== before.slot200) {
                log.info('layer test: panel scene ' + (p.panelScene || '?') + ', slot 0x200 ' + (p.slot200 || '?'));
            }
            describe();
        });
        cr.connect();
    }

    connect();
    st.timer = setInterval(tick, Math.round(1000 / FPS));
    st.statusTimer = setInterval(() => { if (st.cr && st.cr.ready && (settings.values.enabled === true || !st.statusText)) st.cr.status(); }, STATUS_MS);
    settings.onChange(() => tick());
    describe();

    return {
        st,
        cleanup() {
            clearInterval(st.timer);
            clearInterval(st.statusTimer);
            try { dropAll(); } catch (e) { /* ignore */ }
            if (st.cr) { st.cr.removeAllListeners(); st.cr.close(); st.cr = null; }
        },
    };
}

module.exports = { createBackground, drawBar, rectFor, sizeFor, angleOf, parseStatus, targetsFor, changedRect, MAP_ON_PANEL, PLACES };
