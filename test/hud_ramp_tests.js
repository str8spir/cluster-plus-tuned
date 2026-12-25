'use strict';
/**
 * HUD ramp (hybrid) app tests: node test/hud_ramp_tests.js (after python3 scripts/mgu_build.py --stub-sdk hud_ramp).
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');

const ROOT = path.join(__dirname, '..');
const APP = path.join(ROOT, 'apps', 'hud_ramp');
const CM = path.join(ROOT, 'apps', 'cluster_metrics');
const { headUnit } = require(path.join(ROOT, 'test', 'hu_mock.js'));

let passed = 0;
async function test(name, fn) { await fn(); passed++; console.log('PASS ' + name); }
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** A stand-in cluster-render: ready at once, records every op. */
function fakeCr() {
    const made = [];
    class FakeCr extends EventEmitter {
        constructor(app) { super(); this.app = app; this.ready = false; this.backend = 'test'; this.targets = 'map,hud'; this.ops = []; this.n = 0; made.push(this); }
        connect() { setImmediate(() => { this.ready = true; this.emit('ready'); }); }
        close() { this.ready = false; }
        image(o) { this.n++; this.ops.push(['image', this.n, o]); return this.n; }
        effect(o) { this.ops.push(['effect', o]); return 0; }
        pixels(ref, rects, px) { this.ops.push(['pixels', ref, rects, px.length]); return true; }
        set(ref, o) { this.ops.push(['set', ref, o]); }
        drop(ref) { this.ops.push(['drop', ref]); }
    }
    return { FakeCr, made };
}

(async () => {
    await test('Shares its car-signal and drawing code with Cluster+ (same files, no drift)', () => {
        ['signals.js', 'hud_ramp.js', 'units.js', 'bmw_font.js', 'lib/canvas.js', 'lib/runtime.js', 'lib/upstream/cluster_render_client.js'].forEach((f) => {
            assert.strictEqual(fs.readFileSync(path.join(APP, f), 'utf8'), fs.readFileSync(path.join(CM, f), 'utf8'), f + ' differs from apps/cluster_metrics');
        });
    });

    await test('Settings: short lists only, on by default, test pattern off', () => {
        const spec = JSON.parse(fs.readFileSync(path.join(APP, 'app.json'), 'utf8'));
        spec.settings.forEach((x) => assert(!x.steps || x.steps.length <= 25, x.key));
        assert.strictEqual(spec.settings.find((x) => x.key === 'enabled').default, true);
        assert.strictEqual(spec.settings.find((x) => x.key === 'hudTest').default, false);
        assert(spec.id === 'hud_ramp' && spec.requires['cluster-render']);
    });

    await test('Draws like Redline: one picture on the HUD target, no shader, changed rows only, test pattern, held at switch-on / off', async () => {
        const { createBackground, changedRect } = require(path.join(APP, 'hud_app'));
        const { Settings } = require(path.join(APP, 'lib', 'runtime'));
        const spec = JSON.parse(fs.readFileSync(path.join(APP, 'app.json'), 'utf8'));
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hudr-'));
        const log = { info() {}, warn() {}, error() {}, debug() {} };
        const settings = new Settings(spec.settings, dir, log, { memoryOnly: true });
        const { FakeCr, made } = fakeCr();
        const rt = createBackground({ settings, log, dataDir: dir, spec, signals: null }, { ClusterRender: FakeCr });
        try {
            await wait(150);
            const cr = made[0];
            assert(cr && cr.ready);
            cr.emit('target', 'hud', 'shown', '', '', false, false);
            settings.set('rampTest', true);      // the demo sweep: moving data with no car
            await wait(300);
            const images = cr.ops.filter((o) => o[0] === 'image');
            assert.strictEqual(images.length, 1, 'one layer');
            assert.strictEqual(images[0][2].target, 'hud');
            assert.strictEqual(images[0][2].klass, 'overlay');
            assert(!cr.ops.some((o) => o[0] === 'effect'), 'never a shader on the HUD');
            const px = cr.ops.filter((o) => o[0] === 'pixels');
            assert(px.length >= 2, 'frames sent');
            assert.strictEqual(px[0][2], null, 'the first frame whole');
            assert(px.slice(1).every((o) => Array.isArray(o[2]) && o[2].length === 1), 'then only the changed part');
            assert(/Ramp: HUD shown/.test(rt.st.status), rt.st.status);
            // the test pattern: the whole HUD scene, once
            settings.set('hudTest', true);
            await wait(200);
            const im2 = cr.ops.filter((o) => o[0] === 'image');
            assert.strictEqual(im2.length, 2);
            assert.deepStrictEqual([im2[1][2].x, im2[1][2].y, im2[1][2].w, im2[1][2].h], [0, 0, 800, 480]);
            assert(/Test pattern/.test(rt.st.status));
            settings.set('hudTest', false);
            await wait(150);
            // the car switching off (12): the layer dropped, none made until it's on again
            rt.hub.live.carCondition = 12;
            await wait(150);
            const nImg = cr.ops.filter((o) => o[0] === 'image').length;
            assert(cr.ops[cr.ops.length - 1][0] === 'drop' || cr.ops.slice(-3).some((o) => o[0] === 'drop'), 'dropped at switch-off');
            assert(/switched on/.test(rt.st.status));
            rt.hub.live.carCondition = 8;           // drive readiness starting: still held
            await wait(150);
            assert.strictEqual(cr.ops.filter((o) => o[0] === 'image').length, nImg);
            rt.hub.live.carCondition = 13;          // ready
            await wait(150);
            assert.strictEqual(cr.ops.filter((o) => o[0] === 'image').length, nImg + 1, 'back once the car is on');
            // the mapping guard turned the HUD off: said so, nothing drawn
            cr.emit('target', 'hud', 'idle', '', '', false, true);
            await wait(120);
            assert(/turned off by cluster-render/.test(rt.st.status));
            // parked behind BMW's content: no frames sent meanwhile
            cr.emit('target', 'hud', 'shown', '', '', false, false);
            await wait(120);
            cr.emit('target', 'hud', 'parked', 'bmw', '', false, false);
            const before = cr.ops.filter((o) => o[0] === 'pixels').length;
            await wait(200);
            assert.strictEqual(cr.ops.filter((o) => o[0] === 'pixels').length, before, 'no frames while parked behind BMW');
            assert(/parked behind bmw/.test(rt.st.status));
            // 1.0.1: a route runs -> the HUD goes back to BMW's directions for the whole route, +5 s
            cr.emit('target', 'hud', 'shown', '', '', false, false);
            await wait(120);
            assert(rt.hub._demand.nav, 'route state read by default (directions drawn)');
            settings.set('onRoute', 'yield');
            await wait(60);
            const imgR = cr.ops.filter((o) => o[0] === 'image').length;
            rt.hub.isNavRouteActive = () => true;
            await wait(150);
            assert.strictEqual(cr.ops[cr.ops.length - 1][0], 'drop', 'dropped on a route');
            assert(/Given way to the route/.test(rt.st.status), rt.st.status);
            rt.hub.isNavRouteActive = () => false;
            await wait(150);
            assert.strictEqual(cr.ops.filter((o) => o[0] === 'image').length, imgR, 'not back at once');
            rt.st.yieldUntil = Date.now();
            await wait(150);
            assert.strictEqual(cr.ops.filter((o) => o[0] === 'image').length, imgR + 1, 'back after the route');
            settings.set('onRoute', 'keep');
            await wait(60);
            assert(!rt.hub._demand.nav, 'no route reads with Keep');
            rt.hub.isNavRouteActive = () => true;
            await wait(150);
            assert.notStrictEqual(cr.ops[cr.ops.length - 1][0], 'drop', 'Keep the ramp: stays');
            rt.hub.isNavRouteActive = () => false;
            // 1.0.2 default: the ramp stays and our own turn card is drawn beside it (Redline's way)
            settings.set('onRoute', 'arrow');
            const turn = { kind: 'turn', dir: 'RIGHT', geom: null, exit: null, exitAngle: null, side: null, dist: '450', unit: 'm', uk: false, road: 'Example Street', lanes: null, then: null };
            let snap = { routeActive: true, show: turn, wocHudShowing: false };
            rt.hub.navTracker.snapshot = () => snap;
            rt.hub.isNavRouteActive = () => true;
            await wait(200);
            const navImg = cr.ops.filter((o) => o[0] === 'image' && o[2].iw === 264);
            assert.strictEqual(navImg.length, 1, 'one directions layer');
            assert.strictEqual(navImg[0][2].target, 'hud');
            assert(navImg[0][2].w < 264, 'shown scaled down');
            const rampRect = rt.st.rect, nr = rt.st.nav.rect;
            assert(nr.y >= rampRect.y + rampRect.h || nr.y + nr.h <= rampRect.y, 'clear of the ramp');
            assert(rt.st.layer, 'ramp still on');
            assert(/Ramp \+ directions/.test(rt.st.status), rt.st.status);
            const navPx = () => cr.ops.filter((o) => o[0] === 'pixels' && o[1] === navImg[0][1]).length;
            const p0 = navPx();
            await wait(200);
            assert.strictEqual(navPx(), p0, 'same turn: nothing sent');
            snap = { routeActive: true, show: Object.assign({}, turn, { dist: '400' }), wocHudShowing: false };
            await wait(200);
            assert.strictEqual(navPx(), p0 + 1, 'distance changed: one update');
            snap = { routeActive: false, show: null, wocHudShowing: false };
            rt.hub.isNavRouteActive = () => false;
            await wait(200);
            assert(cr.ops.some((o) => o[0] === 'drop' && o[1] === navImg[0][1]), 'card dropped after the route');
            assert(rt.st.layer, 'ramp stays');
            assert.strictEqual(require(path.join(APP, 'hud_nav_renderer')).prepareHudText('Str. Pope\u0219ti Vest'), 'Str. Popesti Vest', 'Romanian letters kept as plain ones');
            // off
            settings.set('enabled', false);
            await wait(120);
            assert.strictEqual(cr.ops[cr.ops.length - 1][0], 'drop');
            // changedRect
            const a = Buffer.alloc(10 * 5 * 4), b = Buffer.from(a);
            b[(2 * 10 + 3) * 4 + 3] = 255; b[(3 * 10 + 6) * 4] = 9;
            assert.deepStrictEqual(changedRect(a, b, 10, 5), { x: 3, y: 2, w: 4, h: 2 });
            assert.strictEqual(changedRect(a, a, 10, 5), null);
        } finally {
            rt.cleanup();
        }
    });

    await test('1.0.6: no runaway power readings, progressive scale', () => {
        const H = require(path.join(APP, 'hud_ramp'));
        const o = H.optsFrom({});
        // coasting in Sport with the regen needle up and a runaway learned factor
        const d = H.dataFrom({ rpm: 1500, torqueNm: -40, recupPct: 80, drivePct: 3, kwPerPct: [9000, 480], hvKw: -30, stage: 'D' }, o);
        assert(d.chargeKw <= 80 && d.elecKw <= 10 && d.engKw === 0, JSON.stringify(d));
        const d2 = H.dataFrom({ rpm: 2000, torqueNm: 300, drivePct: 1e6, hvKw: 1e7 }, o);
        assert(d2.elecKw <= 400 && d2.hvKw === null);
        assert.strictEqual(o.rampScale, 'car', '1.1.3: like the car by default');
        const { FastKw } = require(path.join(APP, 'signals'));
        if (FastKw) {
            const f = new FastKw();
            for (let i = 0; i < 200; i++) { f.needle(0, 60, i * 100); f.reading(i % 2 ? 5000 : -5000, i * 100 + 300); }
            assert(f.theta[0] <= 2 && f.theta[1] <= 1.5, 'fit stays believable ' + f.theta);
        }
    });

    await test('1.1.3 car scale: electric stops at 20 % in Hybrid and 40 % in Electric, charge follows the needle further', () => {
        const H = require(path.join(APP, 'hud_ramp'));
        const o = H.optsFrom({});
        const hy = H.dataFrom({ rpm: 0, drivePct: 100, stage: 'D', phevMode: 'hybrid' }, o);
        const ev = H.dataFrom({ rpm: 0, drivePct: 100, stage: 'D', phevMode: 'electric' }, o);
        const half = H.dataFrom({ rpm: 0, drivePct: 50, stage: 'D', phevMode: 'electric' }, o);
        assert(Math.abs(hy.carElec - 0.2) < 1e-9 && Math.abs(ev.carElec - 0.4) < 1e-9 && Math.abs(half.carElec - 0.2) < 1e-9, JSON.stringify([hy.carElec, ev.carElec, half.carElec]));
        assert.strictEqual(H.dataFrom({ rpm: 0, drivePct: 100, phevMode: 'sport' }, o).evLim, 0.2, 'Sport uses the Hybrid limit');
        const ch = H.dataFrom({ rpm: 0, recupPct: 40, drivePct: 0, stage: 'D' }, o);
        assert(Math.abs(ch.chargeFrac - 0.6) < 1e-9, 'charge 40 % x 150 % reach = 60 % of the slope: ' + ch.chargeFrac);
        assert.strictEqual(H.dataFrom({ rpm: 0, recupPct: 90 }, o).chargeFrac, 1);
        const eng = H.dataFrom({ rpm: 3000, torqueNm: 300, drivePct: 50, phevMode: 'hybrid' }, o);
        assert(eng.carEng > 0.3 && eng.carEng < 0.33, 'engine as a share of 300 kW: ' + eng.carEng);
        // paints in both shows without trouble
        const { Canvas } = require(path.join(APP, 'lib', 'canvas'));
        const p = new H.RampPainter(1), cv = new Canvas(Math.round(H.W), Math.round(H.H));
        p.paint(cv, eng, o); p.paint(cv, ev, Object.assign({}, o, { rampShows: 'rpm' }));
        assert.strictEqual(require(path.join(APP, 'signals')).phevModeOf(20), 'electric');
    });

    await test('1.1.4 blind spot: a triangle each side only once the car warns, amber / red, kept off at switch-off', async () => {
        const { createBackground } = require(path.join(APP, 'hud_app'));
        const B = require(path.join(APP, 'blind_spot'));
        const { Settings } = require(path.join(APP, 'lib', 'runtime'));
        const spec = JSON.parse(fs.readFileSync(path.join(APP, 'app.json'), 'utf8'));
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hudr-b-'));
        const log = { info() {}, warn() {}, error() {}, debug() {} };
        const settings = new Settings(spec.settings, dir, log, { memoryOnly: true });
        const handlers = {};
        const signals = { watch: async (iface, inst, h) => { handlers[iface] = h; return { shutdown() {} }; } };
        const { FakeCr, made } = fakeCr();
        const rt = createBackground({ settings, log, dataDir: dir, spec, signals }, { ClusterRender: FakeCr });
        try {
            await wait(150);
            const cr = made[0];
            cr.emit('target', 'hud', 'shown', '', '', false, false);
            settings.set('rampTest', true);
            await wait(200);
            const z2 = () => cr.ops.filter((o) => o[0] === 'image' && o[2].z === 2);
            assert.strictEqual(z2().length, 0, 'no blind spot layer before a warning');
            const h = handlers[B.IFACE] && handlers[B.IFACE].lateralCollisionAvoidanceQualifiers;
            assert(typeof h === 'function', 'watches the lane change warning');
            h({ qualifierLaneChangeWarning: 'FUNCTION_ACTIVE', statusLaneChangeWarning: { statusLaneChangeWarningLeft: 'WARNING_LEFT', statusLaneChangeWarningRight: 'NO_WARNING' } });
            await wait(150);
            assert.strictEqual(z2().length, 1, 'left only');
            assert(z2()[0][2].x < 200, 'on the left');
            assert.strictEqual(rt.blind.left, 'warn');
            h({ qualifierLaneChangeWarning: 'FUNCTION_ACTIVE', statusLaneChangeWarning: { statusLaneChangeWarningLeft: 'NO_WARNING', statusLaneChangeWarningRight: 2 } });
            await wait(150);
            assert.strictEqual(z2().length, 2, 'right made too, left kept (empty)');
            assert(z2()[1][2].x > 600, 'on the right');
            assert(/blind spot right/.test(rt.st.status), rt.st.status);
            const cv = new (require(path.join(APP, 'lib', 'canvas')).Canvas)(B.S, B.S);
            B.draw(cv, 'R', 'acute'); const i = (50 * B.S + 20) * 4;
            assert(cv.d[i] > 200 && cv.d[i + 1] < 120, 'acute is red');
            B.draw(cv, 'L', 'warn');
            assert(cv.d[i] > 200 && cv.d[i + 1] > 150, 'warning is amber');
            B.draw(cv, 'L', null);
            assert(cv.d.every((x) => x === 0), 'nothing when no warning');
        } finally { rt.cleanup(); }
    });

    await test('1.1.6 blind spot: indicating towards a car = red + flashing, the car\'s urgent warning alone = amber flashing', async () => {
        const B = require(path.join(APP, 'blind_spot'));
        const b = new B.BlindSpot(null, null);
        const warnL = { qualifierLaneChangeWarning: 'FUNCTION_ACTIVE', statusLaneChangeWarning: { statusLaneChangeWarningLeft: 'WARNING_LEFT', statusLaneChangeWarningRight: 'NO_WARNING_RIGHT' } };
        b.update(warnL);
        assert.strictEqual(b.shown('L', 1000), 'warn', 'steady amber');
        assert.strictEqual(b.shown('R', 1000), null);
        b.update({ statusLaneChangeWarning: { statusLaneChangeWarningLeft: 2, statusLaneChangeWarningRight: 0 } });
        assert.strictEqual(b.shown('L', 1000), 'acute', 'no turn signals seen: the car\'s urgent warning stays red');
        b.updateTurn({ activeFunctionIndicateDirection: 'BLINKEN_AUS' }, 1000);
        assert.strictEqual(b.shown('L', 1000), 'fast', 'urgent warning without our indicator: amber flashing');
        b.update(warnL);
        b.updateTurn({ activeFunctionIndicateDirection: 'DAUERBLINKEN_LINKS' }, 2000);
        assert.strictEqual(b.shown('L', 2500), 'acute', 'indicating left towards the car: red');
        assert.strictEqual(b.shown('L', 2000 + B.TURN_HOLD_MS + 100), 'warn', 'indicator off: back to amber');
        b.updateTurn({ activeFunctionIndicateDirection: 8 }, 5000);
        assert.strictEqual(b.shown('L', 5100), 'warn', 'indicating right: left stays amber');
        assert.strictEqual(B.turnOf({ activeFunctionIndicateDirection: 'WARNBLINKEN_MANUELL' }), 'both', 'hazards are not a side');
        assert(B.flashOn('warn', B.FLASH_MS) && B.flashOn('acute', 0) && !B.flashOn('acute', B.FLASH_MS) && !B.flashOn('fast', B.FLASH_MS), 'flash beat');
        // the layer is shown / hidden for the flashing, no pixels re-sent
        const { createBackground } = require(path.join(APP, 'hud_app'));
        const { Settings } = require(path.join(APP, 'lib', 'runtime'));
        const spec = JSON.parse(fs.readFileSync(path.join(APP, 'app.json'), 'utf8'));
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hudr-b2-'));
        const log = { info() {}, warn() {}, error() {}, debug() {} };
        const settings = new Settings(spec.settings, dir, log, { memoryOnly: true });
        const handlers = {};
        const signals = { watch: async (iface, inst, h) => { handlers[iface] = h; return { shutdown() {} }; } };
        const { FakeCr, made } = fakeCr();
        const rt = createBackground({ settings, log, dataDir: dir, spec, signals }, { ClusterRender: FakeCr });
        try {
            await wait(150);
            const cr = made[0];
            cr.emit('target', 'hud', 'shown', '', '', false, false);
            settings.set('rampTest', true);
            await wait(100);
            assert(handlers['de.bmw.body.Light'] && typeof handlers['de.bmw.body.Light'].StatusFunctionsIndicators === 'function', 'watches the turn signals');
            handlers[B.IFACE].lateralCollisionAvoidanceQualifiers(warnL);
            handlers['de.bmw.body.Light'].StatusFunctionsIndicators({ activeFunctionIndicateDirection: 'DAUERBLINKEN_LINKS' });
            await wait(700);
            const ref = cr.ops.filter((o) => o[0] === 'image' && o[2].z === 2)[0][1];
            const vis = cr.ops.filter((o) => o[0] === 'set' && o[1] === ref && o[2].visible !== undefined).map((o) => o[2].visible);
            assert(vis.indexOf(false) >= 0 && vis.indexOf(true) >= 0, 'flashes: ' + vis);
            assert(cr.ops.filter((o) => o[0] === 'pixels' && o[1] === ref).length <= 2, 'flashing sends no new pixels');
        } finally { rt.cleanup(); }
    });

    await test('1.1.7 delay and frame rate: the ramp shows the reading of N ms ago, Hz changes the timer and layer', async () => {
        const A = require(path.join(APP, 'hud_app'));
        const hist = [];
        for (let t = 0; t <= 1000; t += 66) hist.push({ t, d: { carElec: t / 1000, mode: 'x' } });
        const v = A.delayed(hist.slice(), 1000, 300);
        assert(Math.abs(v.carElec - 0.7) < 0.01, 'reading of 300 ms ago: ' + v.carElec);
        assert.strictEqual(v.mode, 'x');
        assert.strictEqual(A.hzOf({ rampHz: 25 }), 25);
        assert.strictEqual(A.hzOf({ rampHz: 7 }), 15, 'unknown rate: 15');
        assert(A.SMOOTH_MS <= 50, 'less own smoothing');
        const M = A;
        const vals = { rampDelay: 0 }, st = { get: (k) => vals[k], set: (k, x) => { vals[k] = x; } };
        M.stepDelay(st, 10); assert.strictEqual(vals.rampDelay, 100, 'Off + 10 ms = 0.1 s');
        M.stepDelay(st, 10); assert.strictEqual(vals.rampDelay, 110);
        M.stepDelay(st, -100); assert.strictEqual(vals.rampDelay, 0, 'below 0.1 s = Off');
        for (let i = 0; i < 20; i++) M.stepDelay(st, 100);
        assert.strictEqual(vals.rampDelay, 1000, 'at most 1 s');
        assert.strictEqual(M.delayText(250), '0.25 s');
        // in the app: a delay holds the ramp back, a new rate makes a new layer with that fps
        const { Settings } = require(path.join(APP, 'lib', 'runtime'));
        const spec = JSON.parse(fs.readFileSync(path.join(APP, 'app.json'), 'utf8'));
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hudr-d-'));
        const log = { info() {}, warn() {}, error() {}, debug() {} };
        const settings = new Settings(spec.settings, dir, log, { memoryOnly: true });
        const { FakeCr, made } = fakeCr();
        const rt = A.createBackground({ settings, log, dataDir: dir, spec }, { ClusterRender: FakeCr });
        try {
            await wait(150);
            const cr = made[0];
            cr.emit('target', 'hud', 'shown', '', '', false, false);
            settings.set('rampTest', true);
            settings.set('rampDelay', 500);
            await wait(300);
            assert(rt.st.hist.length > 2, 'keeps the last readings');
            settings.set('rampHz', 25);
            await wait(200);
            const imgs = cr.ops.filter((o) => o[0] === 'image' && o[2].z === 0);
            assert.strictEqual(imgs[imgs.length - 1][2].fps, 25, 'the new layer runs at 25 fps');
            settings.set('rampDelay', 0);
            await wait(150);
            assert.strictEqual(rt.st.hist.length, 0, 'delay off: nothing kept');
        } finally { rt.cleanup(); }
    });

    await test('1.1.0 drawn screen (kit hu-stub): status page draws, presses switch the test pattern and move the ramp', async () => {
        const stage = path.join(ROOT, 'dist', 'hud_ramp');
        const { Recorder } = require(path.join(stage, 'source', 'javascript', 'kit', 'record'));
        let drawn = [], targets = {};
        const text = Recorder.prototype.text, clear = Recorder.prototype.clear;
        Recorder.prototype.clear = function () { this.own = true; return clear.apply(this, arguments); };
        Recorder.prototype.text = function (s) {
            drawn.push(String(s));
            (this.targets || []).forEach((g) => { targets[g.key] = g.run; });
            return text.apply(this, arguments);
        };
        const { headUnit: kitHu } = require(path.join(ROOT, 'kit', 'tools', 'hu-stub.js'));
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hudr-hu-'));
        const errors = [];
        const log = { info() {}, warn() {}, error: (...a) => errors.push(a.join(' ')), debug() {} };
        const hu = kitHu(stage, { dataDir: dir, fresh: true, log, image: () => {} });
        hu.start();
        await wait(300);
        const frame = async () => { drawn = []; targets = {}; await hu.loopFn(); return drawn.join(' | '); };
        try {
            assert.strictEqual(errors.length, 0, errors.join('; '));
            let page = await frame();
            assert(/HUD ramp \(hybrid\) v1/.test(page), page);
            assert(/Test pattern: off/.test(page), page);
            targets.test();
            assert.strictEqual(hu.settings.get('hudTest'), true);
            const x0 = hu.settings.get('rampX');
            targets.xr();
            assert(hu.settings.get('rampX') > x0, 'ramp moved right');
            page = await frame();
            assert(/Test pattern: on/.test(page), page);
        } finally {
            Recorder.prototype.text = text;
            Recorder.prototype.clear = clear;
        }
    });

    await test('sleep guard: silent once the head unit powers down, even with a stale "driving" state (idrive7-apps #348)', async () => {
        const { Diag } = require(path.join(ROOT, 'apps', 'hud_ramp', 'lib', 'upstream', 'diag.js'));
        const realNow = Date.now;
        let now = 1e12, cond, power, sent = 0;
        const signals = {
            watch: async (iface, inst, h) => { if (/VehicleCondition/.test(iface)) cond = h; else power = h; return { shutdown() {} }; },
            proxy: async () => ({}), on: async () => {}, onAvailable: async (p, fn) => fn(true), call: async () => { sent++; return 'NO_ERROR'; },
        };
        Date.now = () => now;
        try {
            const d = new Diag(signals, { info() {}, warn() {} });
            await d.init();
            await new Promise((r) => setImmediate(r));
            cond.VehicleCondition({ statusConditionVehicle: 10 });
            now += 600000;
            assert.strictEqual(d.parked(), false, 'driving: requests go out');
            power.powerStateDetailed('COMMUNICATION_MODE_USER_OFF');
            now += 600000;
            assert.strictEqual(d.parked(), false, 'only the screen off while driving: requests go out');
            power.powerStateDetailed('POWERDOWN_MODE_USER_OFF');
            now += 61000;
            assert.strictEqual(d.parked(), true, 'powering down: held');
            assert.strictEqual(await d.physical(0x07, 0x22, [0xDD, 0x68]), null);
            assert.strictEqual(sent, 0, 'nothing sent');
            power.powerStateDetailed('FULL_ON_USER_ON');
            assert.strictEqual(d.parked(), false, 'on again: requests go out');
        } finally { Date.now = realNow; }
    });

    console.log('\nAll ' + passed + ' HUD ramp tests passed.');
    process.exit(0);
})().catch((err) => {
    console.error('\nTEST FAILED:', err && err.stack ? err.stack : err);
    process.exit(1);
});
