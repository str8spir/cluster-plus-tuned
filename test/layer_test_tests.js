'use strict';
/**
 * Layer test app tests: node test/layer_test_tests.js (after python3 scripts/mgu_build.py --stub-sdk layer_test).
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');

const ROOT = path.join(__dirname, '..');
const APP = path.join(ROOT, 'apps', 'layer_test');
const HUD = path.join(ROOT, 'apps', 'hud_ramp');

let passed = 0;
async function test(name, fn) { await fn(); passed++; console.log('PASS ' + name); }
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function fakeCr() {
    const made = [];
    class FakeCr extends EventEmitter {
        constructor(app) { super(); this.app = app; this.ready = false; this.backend = 'test'; this.targets = 'map,panel,hud'; this.ops = []; this.n = 0; made.push(this); }
        connect() { setImmediate(() => { this.ready = true; this.emit('ready'); }); }
        close() { this.ready = false; }
        image(o) { this.n++; this.ops.push(['image', this.n, o]); return this.n; }
        effect(o) { this.ops.push(['effect', o]); return 0; }
        pixels(ref, rects, px) { this.ops.push(['pixels', ref, rects, px.length]); return true; }
        set(ref, o) { this.ops.push(['set', ref, o]); }
        drop(ref) { this.ops.push(['drop', ref]); }
        status() { this.ops.push(['status']); }
    }
    return { FakeCr, made };
}

function makeRt(over) {
    const { createBackground } = require(path.join(APP, 'layer_test'));
    const { Settings } = require(path.join(APP, 'lib', 'runtime'));
    const spec = JSON.parse(fs.readFileSync(path.join(APP, 'app.json'), 'utf8'));
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lyrt-'));
    const log = { info() {}, warn() {}, error() {}, debug() {} };
    const settings = new Settings(spec.settings, dir, log, { memoryOnly: true });
    Object.keys(over || {}).forEach((k) => { settings.values[k] = over[k]; });
    const { FakeCr, made } = fakeCr();
    const rt = createBackground({ settings, log, dataDir: dir, spec, signals: null }, { ClusterRender: FakeCr });
    return { rt, settings, made };
}

(async () => {
    await test('Shares its library files with HUD ramp (no drift)', () => {
        ['bmw_font.js', 'lib/canvas.js', 'lib/runtime.js', 'lib/signals.js', 'lib/upstream/cluster_render_client.js', 'lib/upstream/condition.js'].forEach((f) => {
            assert.strictEqual(fs.readFileSync(path.join(APP, f), 'utf8'), fs.readFileSync(path.join(HUD, f), 'utf8'), f + ' differs from apps/hud_ramp');
        });
    });

    await test('Settings: off by default, short lists, auto-off', () => {
        const spec = JSON.parse(fs.readFileSync(path.join(APP, 'app.json'), 'utf8'));
        spec.settings.forEach((x) => assert(!x.steps || x.steps.length <= 25, x.key));
        assert.strictEqual(spec.settings.find((x) => x.key === 'enabled').default, false);
        assert.strictEqual(spec.settings.find((x) => x.key === 'where').default, 'panel');
        assert(spec.settings.find((x) => x.key === 'autoOff').default > 0);
        assert(spec.id === 'layer_test' && spec.requires['cluster-render']);
    });

    await test('Comes up off even if it was left on before the head unit restarted', async () => {
        const { rt, made } = makeRt({ enabled: true });
        try {
            await wait(400);
            assert(!made[0].ops.some((o) => o[0] === 'image'), 'nothing drawn after a start');
            assert.strictEqual(rt.st.status, 'Off');
        } finally { rt.cleanup(); }
    });

    await test('Panel: one picture above the dials at the map edge, no shader, changed part only; both = panel + map', async () => {
        const { rt, settings, made } = makeRt();
        try {
            await wait(100);
            const cr = made[0];
            settings.set('enabled', true);
            await wait(800);
            const im = cr.ops.filter((o) => o[0] === 'image');
            assert.strictEqual(im.length, 1);
            assert.strictEqual(im[0][2].target, 'panel');
            const L = require(path.join(APP, 'layer_test'));
            const r0 = L.rectFor('panel', settings.values);
            assert.strictEqual(im[0][2].x, r0.x);
            assert.strictEqual(r0.x, Math.round(254 - r0.w / 2 + 416), 'upper left edge of the map, in panel coordinates');
            assert.strictEqual(r0.a, -56, 'along the edge');
            assert(!cr.ops.some((o) => o[0] === 'effect'), 'never a shader');
            const px = cr.ops.filter((o) => o[0] === 'pixels');
            assert(px.length >= 2);
            assert.strictEqual(px[0][2], null);
            assert(px.slice(1).every((o) => Array.isArray(o[2]) && o[2].length === 1));
            assert(/On: PANEL/.test(rt.st.status), rt.st.status);
            settings.set('where', 'both');
            await wait(400);
            const im2 = cr.ops.filter((o) => o[0] === 'image');
            assert.strictEqual(im2.length, 2);
            assert.strictEqual(im2[1][2].target, 'map');
            const rm = L.rectFor('map', settings.values), rp = L.rectFor('panel', settings.values);
            assert.strictEqual(im2[1][2].x, rm.x);
            assert(rm.x + rm.w / 2 > rp.x - 416 + rp.w / 2, 'the map one sits further into the map');
            settings.set('where', 'map');
            await wait(300);
            assert(cr.ops.some((o) => o[0] === 'drop' && o[1] === 1), 'panel bar dropped');
            settings.set('enabled', false);
            await wait(300);
            assert(cr.ops.some((o) => o[0] === 'drop' && o[1] === 2), 'map bar dropped');
            assert.strictEqual(rt.st.status, 'Off');
        } finally { rt.cleanup(); }
    });

    await test('Turns itself off after the set minutes', async () => {
        const { rt, settings, made } = makeRt();
        try {
            await wait(100);
            settings.set('enabled', true);
            await wait(300);
            rt.st.onSince = Date.now() - 11 * 60000;
            await wait(400);
            assert.strictEqual(settings.values.enabled, false);
            assert(made[0].ops.some((o) => o[0] === 'drop'));
        } finally { rt.cleanup(); }
    });

    await test('Status: reads the panel scene, the fallback and BMW\'s widget slot', () => {
        const { parseStatus } = require(path.join(APP, 'layer_test'));
        const txt = 'target map: slot 0x100 scene 0x10004f0 1088x480: shown\n' +
            'target panel: slot 0x203 scene 0x10004f8 1920x720: shown\n' +
            'target hud: slot 0x323 scene 0x1000400 800x480: shown\n' +
            'slot 0x200 status 2: 0x1000210 class 0 map 1';
        const p = parseStatus(txt);
        assert.strictEqual(p.panelScene, '0x10004f8');
        assert.strictEqual(p.fallback, false);
        assert(/map 1/.test(p.slot200));
        assert.strictEqual(parseStatus('target panel: slot 0x203 scene 0x1000400 1920x720: waiting').fallback, true);
    });

    await test('Bars stay inside each target when pushed out', () => {
        const { rectFor } = require(path.join(APP, 'layer_test'));
        const r = rectFor('map', { place: 'left_out', nudgeX: 0, nudgeY: 0, where: 'map' });
        assert.strictEqual(r.x, 0);
        const p = rectFor('panel', { place: 'left_out', nudgeX: 0, nudgeY: 0, where: 'panel' });
        assert(p.x > 0 && p.x < 416);
        const q = rectFor('panel', { place: 'lower_r', nudgeX: 200, nudgeY: 160, where: 'panel' });
        assert(q.x + q.w <= 1920 && q.y + q.h <= 720);
    });

    console.log(passed + ' tests passed');
    process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
