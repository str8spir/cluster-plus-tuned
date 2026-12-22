'use strict';
/**
 * hud_app.js - HUD ramp (hybrid): the ramp gauge of Cluster+ (tuned), on the head-up display, as its own app.
 *
 * Drawn the way Redline (cauliflowermossgrape/idrive7-apps, MIT) draws its HUD, which works on the car:
 *   - one picture layer on cluster-render's `hud` target (class overlay, z 0), never a shader: the HUD is drawn by
 *     the instrument cluster's chip, and a heavy shader restarted a cluster (Redline 1.16);
 *   - only the changed part of the picture is sent, and only when it changed;
 *   - no new HUD layer while the car is off (vehicle state 5 or lower) or its drive readiness is starting (8) or
 *     ending (12), and the layer is dropped at 12 / 5 and lower: cluster-render's mapping guard counts the cluster
 *     going away within 10 s of the HUD being mapped as a strike, and two turn the HUD off for good;
 *   - nothing on cluster-render's `panel` target (it can share the HUD's scene) and nothing on `map`;
 *   - a test pattern (frame over the whole HUD + a sample gauge) to check the HUD while parked.
 *
 * Strict Node 8.16.2 (ES2017): no optional chaining, no ??, no dependencies.
 */

const fontsMod = require('./lib/fonts');
const { Canvas } = require('./lib/canvas');
const { installStockBmwFonts } = require('./bmw_font');
const { SignalHub } = require('./signals');
const hudRamp = require('./hud_ramp');
const hudNav = require('./hud_nav_renderer');
const blindSpot = require('./blind_spot');

let ClusterRender = null;
try { ClusterRender = require('./lib/upstream/cluster_render_client'); } catch (e) { ClusterRender = null; }
if (ClusterRender && ClusterRender.ClusterRender) ClusterRender = ClusterRender.ClusterRender;

const SCENE = { w: 800, h: 480 };
const isNum = (x) => typeof x === 'number' && isFinite(x);
const FPS = 15;
const SMOOTH_MS = 40;        // 1.1.7: the ramp's own smoothing (was 90 ms): less lag, still no jitter
const HZ = [10, 15, 20, 25, 30];  // 1.1.7: rampHz, the ramp's frames a second (15 = as before)
const hzOf = (s) => (HZ.indexOf(Number(s && s.rampHz)) >= 0 ? Number(s.rampHz) : FPS);
const DELAY_MAX = 1000;      // 1.1.7: rampDelay, ms (0 = off)

/** 1.1.7: the delay as shown ('Off' or '0.25 s'). */
const delayText = (v) => (Number(v) > 0 ? (Number(v) / 1000).toFixed(2) + ' s' : 'Off');
/** 1.1.7: the delay a press away: Off <-> 0.10 s, 10 or 100 ms steps, at most 1 s. */
function stepDelay(settings, d) {
    const v = Number(settings.get('rampDelay')) || 0;
    let n = v + d;
    if (v === 0 && d > 0) n = Math.max(100, d);
    if (n < 100) n = 0;
    n = Math.min(1000, Math.round(n / 10) * 10);
    if (n !== v) settings.set('rampDelay', n);
}

/** 1.1.7: the reading as it was delayMs ago, numbers blended between the two samples around then. */
function delayed(hist, now, delayMs) {
    const at = now - delayMs;
    while (hist.length > 2 && hist[1].t <= at) hist.shift();
    const a = hist[0], b = hist[1];
    if (!a) return null;
    if (!b || at <= a.t) return a.d;
    const f = Math.max(0, Math.min(1, (at - a.t) / ((b.t - a.t) || 1))), out = Object.assign({}, a.d);
    Object.keys(b.d).forEach((k) => { if (typeof a.d[k] === 'number' && typeof b.d[k] === 'number' && isFinite(a.d[k]) && isFinite(b.d[k])) out[k] = a.d[k] + (b.d[k] - a.d[k]) * f; });
    return out;
}

/** The rectangle of one frame that changed (rows and columns), or null. */
function changedRect(prev, now, w, h) {
    let y0 = -1, y1 = -1, x0 = w, x1 = -1;
    const row = w * 4;
    for (let y = 0; y < h; y++) {
        const o = y * row;
        let same = true;
        for (let i = 0; i < row; i += 4) {
            if (prev[o + i] !== now[o + i] || prev[o + i + 1] !== now[o + i + 1] || prev[o + i + 2] !== now[o + i + 2] || prev[o + i + 3] !== now[o + i + 3]) {
                same = false;
                const x = i / 4;
                if (x < x0) x0 = x;
                if (x > x1) x1 = x;
            }
        }
        if (!same) { if (y0 < 0) y0 = y; y1 = y; }
    }
    if (y0 < 0) return null;
    return { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

function packRect(buf, w, r) {
    const out = Buffer.alloc(r.w * r.h * 4);
    for (let y = 0; y < r.h; y++) buf.copy(out, y * r.w * 4, ((r.y + y) * w + r.x) * 4, ((r.y + y) * w + r.x + r.w) * 4);
    return out;
}

/** The test pattern: a bright frame round the whole HUD, a cross, and the words HUD TEST. */
function drawTestPattern(cv) {
    cv.clear([0, 0, 0, 0]);
    const c = [255, 255, 255, 255], g = [62, 224, 140, 255];
    for (let t = 0; t < 4; t++) {
        cv.fillRect(t, t, SCENE.w - 2 * t, 1, c); cv.fillRect(t, SCENE.h - 1 - t, SCENE.w - 2 * t, 1, c);
        cv.fillRect(t, t, 1, SCENE.h - 2 * t, c); cv.fillRect(SCENE.w - 1 - t, t, 1, SCENE.h - 2 * t, c);
    }
    cv.fillRect(SCENE.w / 2 - 1, 0, 2, SCENE.h, g);
    cv.fillRect(0, SCENE.h / 2 - 1, SCENE.w, 2, g);
    cv.text('HUD TEST', SCENE.w / 2, 76, 34, c, { font: 'bold', align: 'center' });
}

function createBackground(bg, opts) {
    const CR = (opts && opts.ClusterRender) || ClusterRender;
    const { settings, log, dataDir } = bg;
    try { installStockBmwFonts(fontsMod, { cacheDir: dataDir, log }); } catch (e) { log.warn('fonts: ' + (e.message || e)); }
    const hub = new SignalHub(bg);
    // 1.0.1: with any layer on the HUD the cluster hides BMW's direction card (and the phone's turns in it), so
    // while a route runs the ramp gives the HUD back. Read the route state only when that is wanted.
    const routeMode = () => { const m = settings.values.onRoute || 'arrow'; return m === 'yield' || m === 'keep' ? m : 'arrow'; };
    const demandOpts = () => ({ diagVisible: false, nav: routeMode() !== 'keep' });
    hub.start();
    hub.syncDemand(settings.values, demandOpts());
    const blind = new blindSpot.BlindSpot(bg.signals, log).start();
    blind.onChange(() => { try { tick(); } catch (e) { /* next tick */ } });

    const st = {
        cr: null, layer: 0, kind: '', rect: null, cur: null, prev: null, target: null, status: 'Starting',
        painter: null, smooth: new hudRamp.Smoother(SMOOTH_MS), hist: [], key: '', timer: null, bytes: 0, lastCond: undefined,
        // 1.0.2: our own directions (the HUD turn card Cluster+ drew, built on Redline's arrows), a 2nd picture
        nav: { layer: 0, rect: null, cv: null, prev: null, key: '' },
        // 1.1.4: the blind spot warning, a small picture on each side (made at the first warning, then kept)
        blind: { L: { layer: 0, rect: null, cv: null, prev: null, key: '' }, R: { layer: 0, rect: null, cv: null, prev: null, key: '' } },
    };

    const setStatus = (s) => { if (s !== st.status) { st.status = s; log.info('hud: ' + s); } };

    function condition() {
        const c = hub.live ? hub.live.carCondition : undefined;
        return isNum(c) ? c : null;
    }
    /** Redline's rule: no new HUD layer while the car is off, or its drive readiness starts or ends. */
    function holdOff() {
        const c = condition();
        return c !== null && (c <= 5 || c === 8 || c === 12);
    }
    function switchingOff() {
        const c = condition();
        return c !== null && (c <= 5 || c === 12);
    }

    function dropNav() {
        const n = st.nav;
        if (st.cr && n.layer) st.cr.drop(n.layer);
        n.layer = 0; n.rect = null; n.prev = null; n.key = '';
    }
    function dropBlind() {
        ['L', 'R'].forEach((k) => {
            const b = st.blind[k];
            if (st.cr && b.layer) st.cr.drop(b.layer);
            b.layer = 0; b.rect = null; b.prev = null; b.key = '';
        });
    }
    /** Where each side's warning goes (1.1.5): anywhere on the HUD, each side its own X / Y (top left) and size. */
    function blindRectFor(side, r, s) {
        const n = (v, d) => (isNum(Number(v)) && v !== null && v !== '' ? Number(v) : d);
        const sc = Math.max(40, Math.min(250, n(side === 'L' ? s.blindLSize : s.blindRSize, 100))) / 100;
        const w = Math.round(blindSpot.S * sc), h = w;
        const x = n(side === 'L' ? s.blindLX : s.blindRX, side === 'L' ? 40 : 700);
        const y = n(side === 'L' ? s.blindLY : s.blindRY, 120);
        return { x: Math.max(0, Math.min(SCENE.w - w, Math.round(x))), y: Math.max(0, Math.min(SCENE.h - h, Math.round(y))), w, h };
    }
    function paintBlind(r, s) {
        if (s.blindSpot === 'off') { dropBlind(); return; }
        ['L', 'R'].forEach((k) => {
            const now = Date.now(), b = st.blind[k], level = blind.shown(k, now);
            if (!b.layer && !level) return;             // no layer until a warning has been seen on this side
            const nr = blindRectFor(k, r, s);
            if (!b.layer || !b.rect || b.rect.w !== nr.w) {
                if (b.layer) st.cr.drop(b.layer);
                b.layer = st.cr.image({ target: 'hud', klass: 'overlay', z: 2, x: nr.x, y: nr.y, w: nr.w, h: nr.h, iw: blindSpot.S, ih: blindSpot.S, fps: 5 });
                if (!b.layer) return;
                b.rect = nr; b.prev = null; b.key = ''; b.vis = true;
                if (!b.cv) b.cv = new Canvas(blindSpot.S, blindSpot.S);
            } else if (b.rect.x !== nr.x || b.rect.y !== nr.y) { st.cr.set(b.layer, { x: nr.x, y: nr.y }); b.rect = nr; }
            // flashing ('fast' amber, 'acute' red): the layer shown / hidden, no new pixels
            const vis = blindSpot.flashOn(level, now);
            if (vis !== b.vis) { st.cr.set(b.layer, { visible: vis }); b.vis = vis; }
            const key = String(level);
            if (key === b.key && b.prev) return;
            blindSpot.draw(b.cv, k, level);
            b.key = key;
            const px = Buffer.from(b.cv.d.buffer, b.cv.d.byteOffset, b.cv.d.length);
            st.cr.pixels(b.layer, null, px); b.prev = true; st.bytes += px.length;
        });
    }
    function drop() {
        dropBlind();
        dropNav();
        if (st.cr && st.layer) st.cr.drop(st.layer);
        st.layer = 0; st.kind = ''; st.prev = null; st.key = '';
    }

    /** Where the turn card goes: under the ramp's right end, or over it when the ramp sits low. */
    function navRectFor(r, s) {
        const sc = Math.max(40, Math.min(100, Number(s.navSize) || 60)) / 100;
        const w = Math.round(hudNav.NW * sc), h = Math.round(hudNav.NH * sc);
        const nx = isNum(Number(s.navX)) ? Number(s.navX) : 0, ny = isNum(Number(s.navY)) ? Number(s.navY) : 0;
        let x = Math.min(680, r.x + r.w) - w;
        let y = r.y + r.h + 2;
        if (y + h > 380 && r.y - h - 6 >= 0) y = r.y - h - 6;
        x = Math.max(0, Math.min(SCENE.w - w, x + nx));
        y = Math.max(0, Math.min(SCENE.h - h, y + ny));
        return { x, y, w, h };
    }

    /** The directions: drawn only when the turn changes, only the changed part sent. */
    function paintNav(show, r, s) {
        const n = st.nav;
        if (!show) { if (n.layer) dropNav(); return false; }
        const nr = navRectFor(r, s);
        if (!n.layer || !n.rect || n.rect.w !== nr.w || n.rect.h !== nr.h) {
            dropNav();
            n.layer = st.cr.image({ target: 'hud', klass: 'overlay', z: 1, x: nr.x, y: nr.y, w: nr.w, h: nr.h, iw: hudNav.NW, ih: hudNav.NH, fps: 5 });
            if (!n.layer) return false;
            n.rect = nr; n.prev = null; n.key = '';
            if (!n.cv) n.cv = new Canvas(hudNav.NW, hudNav.NH);
        } else if (n.rect.x !== nr.x || n.rect.y !== nr.y) {
            st.cr.set(n.layer, { x: nr.x, y: nr.y }); n.rect = nr;
        }
        // 1.1.2: street names larger (navText %, default 130) and heavier (navBold), kept inside the card
        const roadScale = Math.max(100, Math.min(160, Number(s.navText) || 130)) / 100, roadBold = s.navBold !== false;
        const key = hudNav.hudNavKey(show) + '|' + roadScale + roadBold;
        if (key === n.key && n.prev) return true;
        hudNav.drawHudNav(n.cv, show, { lang: 'en', roadScale, roadBold });
        n.key = key;
        const now = Buffer.from(n.cv.d.buffer, n.cv.d.byteOffset, n.cv.d.length);
        if (!n.prev) { st.cr.pixels(n.layer, null, now); n.prev = Buffer.from(now); st.bytes += now.length; return true; }
        const cr = changedRect(n.prev, now, hudNav.NW, hudNav.NH);
        if (cr) { const packed = packRect(now, hudNav.NW, cr); st.cr.pixels(n.layer, [cr], packed); st.bytes += packed.length; now.copy(n.prev); }
        return true;
    }

    function navSnapshot(now) {
        try { return hub.navTracker && hub.navTracker.snapshot ? hub.navTracker.snapshot(now) : null; } catch (e) { return null; }
    }

    function makeLayer(kind, r) {
        drop();
        st.layer = st.cr.image({ target: 'hud', klass: 'overlay', z: 0, x: r.x, y: r.y, w: r.w, h: r.h, iw: r.w, ih: r.h, fps: kind === 'test' ? 1 : hzOf(settings.values) });
        if (!st.layer) { setStatus('Layer refused by the client'); return false; }
        st.kind = kind; st.rect = r;
        st.cur = new Canvas(r.w, r.h); st.prev = null; st.key = '';
        return true;
    }

    function send() {
        const now = Buffer.from(st.cur.d.buffer, st.cur.d.byteOffset, st.cur.d.length);
        if (!st.prev) {
            st.cr.pixels(st.layer, null, now);
            st.prev = Buffer.from(now);
            st.bytes += now.length;
            return;
        }
        const r = changedRect(st.prev, now, st.rect.w, st.rect.h);
        if (!r) return;
        const packed = packRect(now, st.rect.w, r);
        st.cr.pixels(st.layer, [r], packed);
        st.bytes += packed.length;
        now.copy(st.prev);
    }

    // Like Redline: once let go, the HUD slot shows BMW's card after ~3 s and a new ask would only be parked behind
    // it, so the ramp stays off for the whole route and comes back 5 s after it ends.
    function routeYield(s) {
        const mode = routeMode();
        if (mode === 'keep') { st.yieldUntil = 0; return false; }
        const now = Date.now();
        let route = false;
        const n = navSnapshot(now);
        const map = Boolean(n && n.wocHudShowing);
        try { route = Boolean(hub.isNavRouteActive && hub.isNavRouteActive()); } catch (e) { route = false; }
        if (n && n.routeActive) route = true;
        // 'arrow' (default) keeps the ramp and draws the turns itself; it gives way only to the HUD map
        if (map || (mode === 'yield' && route)) {
            st.yieldUntil = now + 5000;
            st.yieldWhy = map ? 'Given way to the HUD map' : 'Given way to the route directions';
        }
        return now < (st.yieldUntil || 0);
    }

    function tick() {
        try {
            if (!st.cr || !st.cr.ready) return;
            const s = settings.values;
            const on = s.enabled !== false;
            const test = s.hudTest === true;
            if (!on && !test) { if (st.layer) drop(); setStatus('Off'); return; }
            if (switchingOff()) { if (st.layer) drop(); setStatus('Waiting for the car to be switched on'); return; }
            if (!st.layer && holdOff()) { setStatus('Waiting for the car to be switched on'); return; }
            if (hub.isSleepActive && hub.isSleepActive(Date.now())) { if (st.layer) drop(); setStatus('Car asleep'); return; }
            const t = st.target;
            if (!test && routeYield(s)) { if (st.layer) drop(); setStatus(st.yieldWhy); return; }
            if (t && t.disabled) { if (st.layer) drop(); setStatus('HUD turned off by cluster-render (after display errors)'); return; }
            if (test) {
                if (st.kind !== 'test' && !makeLayer('test', { x: 0, y: 0, w: SCENE.w, h: SCENE.h })) return;
                const tsig = [s.rampX, s.rampY, s.rampSize, s.rampShows, s.onRoute, s.navSize, s.navX, s.navY, s.navText, s.navBold, s.blindSpot, s.blindLX, s.blindLY, s.blindLSize, s.blindRX, s.blindRY, s.blindRSize].join(',');
                if (!st.prev || tsig !== st.testSig) { st.testSig = tsig; drawTestPattern(st.cur); const o = hudRamp.optsFrom(s), r = hudRamp.rectOf(o); const tc = new Canvas(r.w, r.h); new hudRamp.RampPainter(o.k).paint(tc, hudRamp.testData(Date.now(), o), o); st.cur.blit ? st.cur.blit(tc, r.x, r.y) : blit(st.cur, tc, r.x, r.y); if (routeMode() === 'arrow') { const q = navRectFor(r, s), a = [120, 200, 255, 255]; st.cur.fillRect(q.x, q.y, q.w, 2, a); st.cur.fillRect(q.x, q.y + q.h - 2, q.w, 2, a); st.cur.fillRect(q.x, q.y, 2, q.h, a); st.cur.fillRect(q.x + q.w - 2, q.y, 2, q.h, a); st.cur.text('DIRECTIONS', q.x + q.w / 2, q.y + q.h / 2 + 6, 18, a, { font: 'bold', align: 'center' }); } if (s.blindSpot !== 'off') { const bc = new Canvas(blindSpot.S, blindSpot.S); ['L', 'R'].forEach((k) => { const q = blindRectFor(k, r, s); blindSpot.draw(bc, k, k === 'L' ? 'warn' : 'acute'); const sc2 = new Canvas(q.w, q.h); for (let yy = 0; yy < q.h; yy++) for (let xx = 0; xx < q.w; xx++) { const si = (Math.floor(yy * blindSpot.S / q.h) * blindSpot.S + Math.floor(xx * blindSpot.S / q.w)) * 4, di = (yy * q.w + xx) * 4; for (let c = 0; c < 4; c++) sc2.d[di + c] = bc.d[si + c]; } blit(st.cur, sc2, q.x, q.y); }); } send(); }
                setStatus(targetText('Test pattern'));
                return;
            }
            const o = hudRamp.optsFrom(s);
            const r = hudRamp.rectOf(o);
            if (st.kind !== 'ramp' || !st.rect || st.rect.w !== r.w || st.rect.h !== r.h) {
                if (!makeLayer('ramp', r)) return;
                st.painter = new hudRamp.RampPainter(o.k);
            } else if (st.rect.x !== r.x || st.rect.y !== r.y) {
                st.cr.set(st.layer, { x: r.x, y: r.y }); st.rect = r;
            }
            const paused = t && (t.state === 'parked' || t.state === 'waiting' || t.state === 'unavailable');
            if (paused) { setStatus(targetText('Ramp')); return; }
            const now = Date.now();
            let raw = s.rampTest === true ? hudRamp.testData(now, o) : hudRamp.dataFrom(hub.rampSnapshot(now), o);
            // 1.1.7: an optional delay, so the ramp can be lined up with what the car shows / does
            const delayMs = Math.max(0, Math.min(DELAY_MAX, Number(s.rampDelay) || 0));
            if (delayMs > 0) {
                st.hist.push({ t: now, d: raw });
                raw = delayed(st.hist, now, delayMs) || raw;
            } else if (st.hist.length) st.hist = [];
            const d = st.smooth.step(raw, now);
            const key = hudRamp.frameKey(d, o);
            if (key !== st.key || !st.prev || st.painter.animating) {
                st.painter.paint(st.cur, d, o);
                st.key = key;
                send();
            }
            let navOn = false;
            if (routeMode() === 'arrow') {
                const n = navSnapshot(now);
                navOn = paintNav(n && n.routeActive && !n.wocHudShowing ? n.show : null, st.rect, s);
            } else if (st.nav.layer) dropNav();
            paintBlind(st.rect, s);
            const bl = blind.left || blind.right ? ' + blind spot ' + [blind.left ? 'left' : '', blind.right ? 'right' : ''].filter(Boolean).join(' / ') : '';
            setStatus(targetText((navOn ? 'Ramp + directions' : 'Ramp') + bl));
        } catch (e) {
            if (!st.err) { st.err = true; log.warn('hud tick: ' + ((e && e.stack) || e)); }
        }
    }

    function blit(dst, src, x, y) {
        for (let yy = 0; yy < src.h; yy++) {
            for (let xx = 0; xx < src.w; xx++) {
                const i = (yy * src.w + xx) * 4;
                if (src.d[i + 3] > 0) dst._blend(x + xx, y + yy, [src.d[i], src.d[i + 1], src.d[i + 2], 255], src.d[i + 3] / 255);
            }
        }
    }

    function targetText(what) {
        const t = st.target;
        if (!t) return what + ': waiting for the HUD';
        return what + ': HUD ' + t.state + (t.holder ? ' behind ' + t.holder : '') + (t.reason ? ' (' + t.reason + ')' : '');
    }

    function connect() {
        if (!CR) { setStatus('cluster_render_client.js missing'); return; }
        const cr = st.cr = new CR('hud_ramp');
        cr.on('ready', () => {
            st.layer = 0; st.kind = ''; st.prev = null;
            log.info('hud: connected to cluster-render (' + cr.backend + ', targets ' + cr.targets + ')');
        });
        cr.on('disconnected', () => { st.layer = 0; st.kind = ''; st.prev = null; setStatus('cluster-render went away, reconnecting'); });
        cr.on('target', (name, state, holder, reason, guideDisabled, disabled) => {
            if (name !== 'hud') return;
            st.target = { state, holder, reason, disabled: !!disabled };
            log.info('hud: target ' + state + (holder ? ' behind ' + holder : '') + (reason ? ' (' + reason + ')' : '') + (disabled ? ' DISABLED by the mapping guard' : ''));
        });
        cr.on('layer', (ref, state, reason) => { if (ref === st.layer) log.info('hud: layer ' + state + (reason ? ' (' + reason + ')' : '')); });
        cr.on('refused', (op, ref, reason) => log.warn('hud: refused ' + op + ' ' + ref + ': ' + reason));
        cr.on('quarantine', (reason) => setStatus('Kept off the display by cluster-render: ' + reason));
        cr.connect();
    }

    connect();
    st.hz = hzOf(settings.values);
    st.timer = setInterval(tick, Math.round(1000 / st.hz));
    settings.onChange(() => {
        hub.syncDemand(settings.values, demandOpts());
        // 1.1.7: a new frame rate: the timer and the layer (its fps) anew
        const hz = hzOf(settings.values);
        if (hz !== st.hz) {
            st.hz = hz; clearInterval(st.timer); st.timer = setInterval(tick, Math.round(1000 / hz));
            if (st.kind === 'ramp') drop();
            log.info('hud: ' + hz + ' frames a second');
        }
        tick();
    });

    return {
        st, hub, blind,
        cleanup() {
            clearInterval(st.timer);
            try { drop(); } catch (e) { /* ignore */ }
            blind.stop();
            if (st.cr) { st.cr.removeAllListeners(); st.cr.close(); st.cr = null; }
            hub.stop();
        },
    };
}

module.exports = { createBackground, changedRect, packRect, drawTestPattern, delayed, hzOf, HZ, stepDelay, delayText, SCENE, FPS, SMOOTH_MS, DELAY_MAX };
