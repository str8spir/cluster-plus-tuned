'use strict';
/**
 * test/run_tests.js - Automated verification suite for idrive7-cluster-plus (Cluster+).
 */

const assert = require('assert');
const EventEmitter = require('events');
const fs = require('fs');
const Module = require('module');
const net = require('net');
const os = require('os');
const path = require('path');
const vm = require('vm');
const zlib = require('zlib');

const ROOT = path.resolve(__dirname, '..');
const APP_DIR = path.join(ROOT, 'apps', 'cluster_metrics');

const visible = require(path.join(ROOT, 'shared', 'visible'));
const unitsMod = require(path.join(APP_DIR, 'units'));
const { EfficiencyTracker } = require(path.join(APP_DIR, 'efficiency'));
const { VehicleProfile, coldRevCeilingRpm, detectAnomaly } = require(path.join(APP_DIR, 'vehicle_profile'));
const {
    OverlayRenderer, inspectClusterSlotConfig, resolveCornerRightMode, formatLeadHeadwayParts, cabinHvacPalette, CLUSTER_LAYER_NAMES,
} = require(path.join(APP_DIR, 'overlay_renderer'));
const { ClusterRender } = require(path.join(APP_DIR, 'lib', 'upstream', 'cluster_render_client'));
const {
    SignalHub, FastKw, LeadVehicleTracker, decodeStatusBattery2, decodeCabinTemp,
    createHvacState, feedHvacClimate2, feedHvacClimateMaster, resolveHvacMode,
    calcCarClockOffsetMin,
    computeFrictionBrake, computeChargingState, computeIceBatteryCharge, decodeIceStartReason,
    decodeDscPressure, decodeDscPedal, decodeDscRegen, flagActive,
} = require(path.join(APP_DIR, 'signals'));
const { NavTracker, parseHudStatusText, parseWazeHudShowing } = require(path.join(APP_DIR, 'nav_tracker'));
const {
    NW: HUD_NAV_W, NH: HUD_NAV_H, ROAD_W: HUD_ROAD_W, ROAD_H: HUD_ROAD_H,
    drawHudNav, drawHudRoadBanner, hudNavKey, hudRoadKey,
} = require(path.join(APP_DIR, 'hud_nav_renderer'));
const { MediaTracker, parseHmiPlayerMetadata, paginateTitle } = require(path.join(APP_DIR, 'media_tracker'));
const { decodeCoverThumb, buildStockBackdrop } = require(path.join(APP_DIR, 'image_decode'));
const { Canvas } = require(path.join(APP_DIR, 'lib', 'canvas'));
const { check: diagCheck } = require(path.join(APP_DIR, 'lib', 'upstream', 'readonly-diag'));
const { headUnit } = require(path.join(ROOT, 'test', 'hu_mock.js'));

let passed = 0;
async function test(name, fn) {
    await fn();
    passed++;
    console.log('PASS ' + name);
}

function stripCommentsAndStrings(src) {
    return src
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/.*$/gm, '')
        .replace(/'([^'\\]|\\.)*'/g, "''")
        .replace(/"([^"\\]|\\.)*"/g, '""');
}

function inBox(x, y, box) {
    return x >= box[0] && x < box[2] && y >= box[1] && y < box[3];
}

(async () => {
    /* 1. ES2017 / Node 8.16.2 Syntax & Font Charset Check */
    await test('Node 8.16.2 (ES2017) syntax & baked font ASCII+degree check', () => {
        const files = fs.readdirSync(APP_DIR).filter((f) => f.endsWith('.js'));
        assert(files.length >= 6);
        assert(!files.includes('shoulder_graphs.js'), 'shoulder_graphs.js must be retired');
        for (let i = 0; i < files.length; i++) {
            const p = path.join(APP_DIR, files[i]);
            const code = fs.readFileSync(p, 'utf8');
            new vm.Script(code, { filename: files[i] });
            const stripped = stripCommentsAndStrings(code);
            assert(!/\?\./.test(stripped), files[i] + ': forbidden optional chaining ?.');
            assert(!/\?\?/.test(stripped), files[i] + ': forbidden nullish coalescing ??');
            assert(!/Object\.fromEntries/.test(stripped), files[i] + ': forbidden Object.fromEntries');
            assert(!/\.flat\s*\(/.test(stripped), files[i] + ': forbidden Array.prototype.flat');
            const reText = /\.text\([^;\n]+\)/g;
            let m;
            while ((m = reText.exec(code)) !== null) {
                for (let j = 0; j < m[0].length; j++) {
                    const cp = m[0].codePointAt(j);
                    assert(cp <= 0x7e || cp === 0x00b0, files[i] + ' unsupported glyph codepoint in: ' + m[0]);
                }
            }
        }
    });

    /* 2. ReadOnlyDiag Enforcement */
    await test('ReadOnlyDiag security audit (no raw diag import, write UDS blocked)', () => {
        const files = fs.readdirSync(APP_DIR).filter((f) => f.endsWith('.js'));
        for (let i = 0; i < files.length; i++) {
            const code = fs.readFileSync(path.join(APP_DIR, files[i]), 'utf8');
            assert(!/require\(['"]\.\/(?:kit|lib\/upstream)\/diag['"]\)/.test(code), files[i] + ' must not require raw diag');
        }
        diagCheck(0x12, 0x22, [0xF4, 0x0C], false);
        diagCheck(0x12, 0x01, [0x5E], false);
        diagCheck(0x12, 0x09, [0x02], false);
        diagCheck(0xDF, 0x22, [0xF1, 0x50], true);
        [0x10, 0x11, 0x14, 0x27, 0x28, 0x2C, 0x2E, 0x2F, 0x31, 0x34, 0x3E, 0x85].forEach((sid) => {
            assert.throws(() => diagCheck(0x12, sid, [0x01], false), /not allowed/);
        });
        assert.throws(() => diagCheck(0xDF, 0x22, [0x56, 0x56], true), /22 F1 50/);
    });

    /* 3. Units Decoding, Auto Sync & Overrides */
    await test('Units decode BMW signals + support Auto/US/Metric/UK overrides', () => {
        const metricDet = unitsMod.decodeCarUnits({
            unitOfMeasurementTemperature: 1,
            unitOfMeasurementAirPressure: 1,
            unitOfMeasurementDistance: 1,
            unitOfMeasurementConsumptionFuel: 1,
            unitOfMeasurementConsumptionElectric: 'KWH_100KM',
        });
        const autoMetric = unitsMod.resolveUnits({ unitSystem: 'auto' }, metricDet);
        assert.strictEqual(autoMetric.tempUnit, 'C');
        assert.strictEqual(autoMetric.pressUnit, 'bar');
        assert.strictEqual(autoMetric.fuelEffUnit, 'l_100km');
        assert.strictEqual(autoMetric.evEffUnit, 'kwh_100km');

        const usOverride = unitsMod.resolveUnits({ unitSystem: 'us' }, metricDet);
        assert.strictEqual(usOverride.tempUnit, 'F');
        assert.strictEqual(usOverride.fuelEffUnit, 'mpg_us');
        assert.strictEqual(usOverride.evEffUnit, 'mi_kwh');
        assert.strictEqual(usOverride.pressUnit, 'psi');

        assert.strictEqual(unitsMod.formatEvEff(6.11, unitsMod.US_PRESET).value, '3.8');
        assert.strictEqual(unitsMod.formatEvEff(6.11, unitsMod.METRIC_PRESET).value, '16.4');
        assert.strictEqual(unitsMod.formatFuelEff(7.0, false, unitsMod.US_PRESET).value, '33.6');
        assert.strictEqual(unitsMod.formatFuelEff(7.0, true, unitsMod.US_PRESET).value, '99+');
        assert.strictEqual(unitsMod.formatFuelEff(7.0, true, unitsMod.METRIC_PRESET).value, '0.0');
        assert.strictEqual(unitsMod.formatTemp(23.5, unitsMod.US_PRESET).text, '74\u00B0F');

        // Partial signals: Celsius or L/100km or statusUnitOfMeasurementSpeedBC without distance must infer km/kmh (never US mph)
        const partialMetric = unitsMod.decodeCarUnits(null, { temperature: 1 }, { statusUnitOfMeasurementConsumptionBC: 'L_100KM' });
        assert.strictEqual(partialMetric.distUnit, 'km');
        assert.strictEqual(partialMetric.speedUnit, 'kmh');
        assert.strictEqual(partialMetric.pressUnit, 'bar');
        const speedBcOnly = unitsMod.decodeCarUnits(null, null, { statusUnitOfMeasurementSpeedBC: 'KM_H' });
        assert.strictEqual(speedBcOnly.speedUnit, 'kmh');
        assert.strictEqual(speedBcOnly.distUnit, 'km');
        // UK mix (Celsius + MPG_UK) stays miles/mph
        const partialUk = unitsMod.decodeCarUnits({ unitOfMeasurementTemperature: 1, unitOfMeasurementConsumptionFuel: 2 });
        assert.strictEqual(partialUk.distUnit, 'mi');
        assert.strictEqual(partialUk.speedUnit, 'mph');
        assert.strictEqual(partialUk.tempUnit, 'C');
    });

    /* 4. Efficiency Raw Instantaneous (Shows '---' at 0 mph) & DFCO */
    await test('Efficiency reports raw instant mi/kWh when moving, returns null (---) at 0 mph & handles DFCO', () => {
        const eff = new EfficiencyTracker();
        let t = 100000;
        const cruising = eff.update({ speedKmh: 72, rpm: 0, engineOn: false, hvKw: 12.0 }, t + 1000);
        assert(Math.abs(cruising.evKmPerKwh - 6.0) < 0.05, 'expected 6.0 km/kWh, got ' + cruising.evKmPerKwh);

        const stopped = eff.update({ speedKmh: 0, rpm: 0, engineOn: false, hvKw: 1.6 }, t + 2000);
        assert.strictEqual(stopped.evKmPerKwh, null, 'stopped at 0 mph must return null so UI shows --- mi/kWh');

        const renderer = new OverlayRenderer({ allowPanel: true });
        const profile = { vehicleType: 'phev', engineOn: false, mode: 'ev_drive', isEv: true, isCold: false, coldCeilingRpm: null, alert: null };
        renderer.render({
            telemetry: { speedKmh: 0, rpm: 0, hvKw: 1.6, soc: 68, battTempC: 23.5, stage: 'D', program: 'D', gear: 1 },
            units: unitsMod.US_PRESET,
            profile,
            efficiency: stopped,
        }, { enabled: true, gearDisplay: 'next_to_d' }, t + 2000);
        assert.strictEqual(renderer.lastSummary.hero.value, '---');
        assert.strictEqual(renderer.lastSummary.hero.unit, 'mi/kWh');
        assert.strictEqual(renderer.lastSummary.subText, '1.6 kW');
        assert.strictEqual(renderer.lastSummary.subBolt, false);

        const gasRes = eff.update({ speedKmh: 95, rpm: 1800, engineOn: true, dmeFuelLh: 0.0 }, t + 3000);
        assert.strictEqual(gasRes.isDfco, true);
    });

    /* 5. VehicleProfile Hysteresis, Cold Ceiling & Smart Alerts */
    await test('VehicleProfile auto PHEV/ICE detection, 1.5s hysteresis, cold ceiling & alerts', () => {
        const vp = new VehicleProfile();
        let t = 50000;
        let p = vp.evaluate({ speedKmh: 60, rpm: 0, hvKw: 14, soc: 70, oilTempC: 45 }, { vehicle: 'auto', coldOilC: 75 }, unitsMod.US_PRESET, t);
        assert.strictEqual(p.isEv, true);
        assert.strictEqual(p.mode, 'ev_drive');
        p = vp.evaluate({ speedKmh: 85, rpm: 2200, hvKw: 2, soc: 70, oilTempC: 48 }, { vehicle: 'auto', coldOilC: 75 }, unitsMod.US_PRESET, t + 500);
        assert.strictEqual(p.engineOn, true);
        assert.strictEqual(p.mode, 'gas_cold');
        assert.strictEqual(coldRevCeilingRpm(48, 75), 3900);
        p = vp.evaluate({ speedKmh: 80, rpm: 0, hvKw: 10, soc: 70, oilTempC: 48 }, { vehicle: 'auto', coldOilC: 75 }, unitsMod.US_PRESET, t + 1000);
        assert.strictEqual(p.engineOn, true);
        p = vp.evaluate({ speedKmh: 80, rpm: 0, hvKw: 10, soc: 70, oilTempC: 48 }, { vehicle: 'auto', coldOilC: 75 }, unitsMod.US_PRESET, t + 2600);
        assert.strictEqual(p.engineOn, false);
        assert.strictEqual(p.mode, 'ev_drive');

        const ast = { _v12LowSince: 0, _soc12LowSince: 0 };
        assert.strictEqual(detectAnomaly({ tpms: { FL: { pressureBar: 2.4, targetBar: 2.4 } }, gearboxOilC: 85, v12: 14.1, soc12: 84 }, unitsMod.US_PRESET, ast, 1000), null);
        const lowTire = detectAnomaly({ tpms: { FL: { pressureBar: 1.9, targetBar: 2.4 } } }, unitsMod.US_PRESET, ast, 2000);
        assert(lowTire && lowTire.id === 'tpms' && lowTire.label.indexOf('FL') === 0);
        const hotGbx = detectAnomaly({ gearboxOilC: 110 }, unitsMod.US_PRESET, ast, 3000);
        assert(hotGbx && hotGbx.id === 'gbox');
        assert.strictEqual(detectAnomaly({ soc12: 48 }, unitsMod.US_PRESET, ast, 3200), null);
        const lowSoc12 = detectAnomaly({ soc12: 48 }, unitsMod.US_PRESET, ast, 8500);
        assert(lowSoc12 && lowSoc12.id === 'soc12' && lowSoc12.severity === 'amber' && lowSoc12.label === '12V 48%');
        const critSoc12 = detectAnomaly({ soc12: 35 }, unitsMod.US_PRESET, ast, 9000);
        assert(critSoc12 && critSoc12.id === 'soc12' && critSoc12.severity === 'red');
        assert.strictEqual(detectAnomaly({ soc12: 82, v12: 11.9 }, unitsMod.US_PRESET, ast, 10000), null);
        const lowV12 = detectAnomaly({ soc12: 82, v12: 11.9 }, unitsMod.US_PRESET, ast, 16000);
        assert(lowV12 && lowV12.id === 'v12');
    });

    /* 6. Gear Digit Strictly Clear of KOMBI4 GEAR_WIN (1380..1460) & Baseline Aligned (664..698) */
    await test('SignalHub + DidReader + FastKw decode UDS bytes, write eDrive wanted IPC & auto-recover from silent SME', async () => {
        // Verify FastKw RLS needle-to-kW interpolation bridges UDS gaps smoothly
        const fkw = new FastKw();
        fkw.needle(20, 0, 1000);
        fkw.reading(15.6, 1250);
        fkw.needle(0, 40, 1500);
        fkw.reading(-21.4, 1750);
        fkw.needle(10, 0, 2000);
        fkw.reading(8.1, 2250);
        fkw.needle(20, 0, 2600);
        const estKw = fkw.now(2700);
        assert(typeof estKw === 'number' && estKw > 12 && estKw < 19, 'FastKw expected ~15.6 kW, got ' + estKw);

        const tmpWanted = path.join(os.tmpdir(), 'edrive-wanted-' + process.pid + '.json');
        const appSpec = JSON.parse(fs.readFileSync(path.join(APP_DIR, 'app.json'), 'utf8'));
        let smeSilent = false;
        let wokeCount = 0;
        const fakeDiag = {
            available: true,
            busy: 0,
            stats: { sent: 0, replies: 0, missed: 0, blocked: 0 },
            silent: (ecu) => (ecu === 7 ? smeSilent : false),
            wake: (ecu) => { if (ecu === undefined || ecu === 7) { smeSilent = false; wokeCount++; } },
            cancel: () => {},
            async physical(ecu, sid, payload) {
                if (ecu === 7 && smeSilent) return null;
                fakeDiag.stats.sent++;
                fakeDiag.stats.replies++;
                if (sid === 0x22) {
                    const did = ((payload[0] << 8) | payload[1]).toString(16).toUpperCase().padStart(4, '0');
                    // SME 0x07: DDBC = 73.5% (735 = 0x02DF), DDB4 = 355.00V (35500 = 0x8AAC), DD69 = -40.00A (-4000 = 0xFFFFF060) => +14.20 kW
                    if (ecu === 7 && did === 'DDBC') return [0x62, 0xDD, 0xBC, 0x02, 0xDF];
                    if (ecu === 7 && did === 'DDB4') return [0x62, 0xDD, 0xB4, 0x8A, 0xAC];
                    if (ecu === 7 && did === 'DD69') return [0x62, 0xDD, 0x69, 0xFF, 0xFF, 0xF0, 0x60];
                    if (ecu === 7 && did === 'DDC0') return [0x62, 0xDD, 0xC0, 0x09, 0x60, 0x09, 0xC4, 0x09, 0x92]; // avg = 24.50C
                    if (ecu === 18 && did === 'F442') return [0x62, 0xF4, 0x42, 0x37, 0x14]; // 14.100V
                    if (ecu === 24 && did === '6000') return [0x62, 0x60, 0x00, 122]; // 82C
                    if (ecu === 18 && did === 'F40F') return [0x62, 0xF4, 0x0F, 68]; // 28C
                }
                return null;
            },
        };

        const ctxStub = {
            log: { info: () => {}, warn: () => {}, error: () => {} },
            spec: appSpec,
            settings: { values: { demo: 'off', vehicle: 'auto' }, get: (k) => (k === 'demo' ? 'off' : (k === 'enabled' ? true : 'auto')) },
            signals: null,
        };
        const hub = new SignalHub(ctxStub, {
            diagLink: fakeDiag,
            ipcDir: path.join(os.tmpdir(), 'nonexistent-ipc-' + process.pid),
            edriveWantedPath: tmpWanted,
        });
        hub.start();
        await hub.pollNow();
        const snap = hub.snapshot(Date.now());

        // Simulate transient gateway contention muting SME, then verify pollNow() / wakeUds() un-silences SME
        smeSilent = true;
        await hub.pollNow();
        assert.strictEqual(smeSilent, false, 'pollNow/wakeUds must clear silent SME state');
        assert(wokeCount >= 2);
        const wantedJson = JSON.parse(fs.readFileSync(tmpWanted, 'utf8'));
        assert.strictEqual(wantedJson.power, true);
        assert.strictEqual(wantedJson.soc, true);

        hub.stop();
        try { fs.unlinkSync(tmpWanted); } catch (e) { /* ignore */ }

        assert.strictEqual(snap.demo, false);
        assert.strictEqual(snap.smeAnswered, true);
        assert(Math.abs(snap.soc - 73.5) < 0.05, 'expected UDS SoC 73.5%, got ' + snap.soc);
        assert(Math.abs(snap.hvKw - 14.2) < 0.05, 'expected UDS HV power +14.2 kW, got ' + snap.hvKw);
        assert(Math.abs(snap.battTempC - 24.5) < 0.05, 'expected UDS cellT avg 24.5C, got ' + snap.battTempC);
        assert(Math.abs(snap.v12 - 14.1) < 0.05, 'expected UDS 12V 14.1V, got ' + snap.v12);
        assert.strictEqual(snap.gearboxOilC, 82);
        assert.strictEqual(snap.iatC, 28);
    });

    /* 10. Live Binary Socket Protocol: Default 0x203 Active + Legacy 0x202 Power-Gauge Conflict Guard */
    await test('End-to-end built app runtime in hu_mock.js (0.9.48 slot pages, General + DIAG screen)', async () => {
        const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cluster-metrics-hu-'));
        const dataDir = path.join(tmpDir, 'data');
        const ipcDir = path.join(tmpDir, 'ipc');
        fs.mkdirSync(dataDir, { recursive: true });
        fs.mkdirSync(ipcDir, { recursive: true });

        // Verify built uiDescription.json uses BMW's native full-width LT_State_Wide across all 5 screens
        const uiXml = fs.readFileSync(path.join(ROOT, 'dist', 'cluster_metrics', 'rhmiData', 'uiDescription', 'application.xml'), 'utf8');
        const wideMatches = uiXml.match(/widget="LT_State_Wide"/g) || [];
        assert(wideMatches.length >= 5, 'MAIN, GENERAL, CLUSTER, HUD, and DIAG must all use native LT_State_Wide');
        assert(uiXml.indexOf('widget="LT_CheckBox_1Row"') >= 0, 'GENERAL must include native BMW checkbox switches');
        const uiDesc = JSON.parse(fs.readFileSync(path.join(ROOT, 'dist', 'cluster_metrics', 'rhmiData', 'uiDescription', 'uiDescription.json'), 'utf8'));
        const names = Object.values(uiDesc.containers || {}).map((c) => c.name);
        ['MAIN', 'UL', 'LL', 'UR', 'LR', 'TOP', 'BOTTOM', 'LOOK', 'GENERAL', 'DIAG'].forEach((n) => assert(names.indexOf(n) >= 0, 'screen ' + n));
        ['CLUSTER', 'HUD', 'ALERTS', 'EDITOR', 'EDITOR_ITEM', 'BACKDROP_CAL', 'WIDGET_ORDER'].forEach((n) => assert(names.indexOf(n) < 0, 'no screen ' + n + ' (0.9.48)'));
        // short BMW lists only: a long list of values breaks the rotary (m-logo-overlay on an X5 45e)
        const specJ = JSON.parse(fs.readFileSync(path.join(ROOT, 'apps', 'cluster_metrics', 'app.json'), 'utf8'));
        const shownKeys = [].concat.apply([], specJ.screens.map((sc) => (Array.isArray(sc.settings) ? sc.settings : []).filter((x) => typeof x === 'string')));
        shownKeys.forEach((k) => {
            const it = specJ.settings.find((x) => x.key === k);
            assert(it, 'setting ' + k);
            assert(!it.steps || it.steps.length <= 25, k + ' has ' + (it.steps || []).length + ' steps');
        });

        const enStrings = fs.readFileSync(path.join(ROOT, 'dist', 'cluster_metrics', 'rhmiData', 'strings', 'en_GB.json'), 'utf8');
        assert(enStrings.indexOf('github.com/chyiz/mgu-apps') >= 0, 'Settings footer must link to github.com/chyiz/mgu-apps');
        assert.strictEqual(enStrings.toLowerCase().indexOf('cauliflowermossgrape'), -1, 'No cauliflowermossgrape link in UI strings');

        const prevIpc = process.env.CLUSTER_INFO_DIR;
        const prevSock = process.env.CLUSTER_METRICS_SOCKET;
        const prevBench = process.env.CLUSTER_METRICS_BENCH;
        process.env.CLUSTER_INFO_DIR = ipcDir;
        process.env.CLUSTER_METRICS_SOCKET = path.join(tmpDir, 'unused.sock');
        process.env.CLUSTER_METRICS_BENCH = '1';

        const errors = [];
        const cellsUpdated = {};
        const log = { info: () => {}, warn: () => {}, error: (...a) => errors.push(a.join(' ')), debug: () => {} };
        const hu = headUnit(path.join(ROOT, 'dist', 'cluster_metrics'), { live: true, dataDir, log });
        const origCells = hu.ui.cells;
        hu.ui.cells = (name, row, obj) => {
            cellsUpdated[name] = obj;
            return origCells(name, row, obj);
        };

        const wait = (ms) => new Promise((r) => setTimeout(r, ms));
        try {
            hu.start();
            await wait(120);
            assert.strictEqual(errors.length, 0, 'startup must produce zero errors: ' + errors.join('; '));
            assert(cellsUpdated.STATUS_SUMMARY, 'STATUS_SUMMARY native row must populate on MAIN');
            const appVer = JSON.parse(fs.readFileSync(path.join(ROOT, 'apps', 'cluster_metrics', 'app.json'), 'utf8')).version;
            assert(cellsUpdated.STATUS_SUMMARY.Text1stRow.indexOf('v' + appVer) >= 0,
                'STATUS_SUMMARY must display running app version v' + appVer + ', got: ' + cellsUpdated.STATUS_SUMMARY.Text1stRow);
            assert(cellsUpdated.TAB_GENERAL && cellsUpdated.TAB_UL && cellsUpdated.TAB_LR && cellsUpdated.TAB_BOTTOM,
                'MAIN tabs must populate');
            assert(/Power/.test(cellsUpdated.TAB_UL.Text2ndRow), 'the upper left page lists its gauges: ' + cellsUpdated.TAB_UL.Text2ndRow);

            hu.ui.comp('TAB_GENERAL').emit('action', {});
            await wait(20);
            assert(hu.stack.includes('GENERAL'), 'TAB_GENERAL must open GENERAL page');
            hu.ui.comp('SET_ENABLED').emit('action', {});
            await wait(15);
            assert.strictEqual(hu.settings.get('enabled'), false);
            hu.ui.comp('SET_ENABLED').emit('action', {});
            await wait(15);
            assert.strictEqual(hu.settings.get('enabled'), true);

            hu.ui.comp('TAB_UL').emit('action', {});
            await wait(20);
            assert(hu.stack.includes('UL'), 'TAB_UL must open the upper left page');
            const regenRow = 1 + ['g_brake', 'g_regen'].indexOf('g_regen');   // row 0 = Empty
            hu.ui.comp('SET_SLOT_UPPER_L_2').emit('action', { row: regenRow });
            await wait(15);
            assert.strictEqual(hu.settings.get('slot_upper_l_2'), 'g_regen');
            hu.ui.comp('TAB_LR').emit('action', {});
            await wait(20);
            assert(hu.stack.includes('LR'));
            hu.ui.comp('TAB_LOOK').emit('action', {});
            await wait(20);
            assert(hu.stack.includes('LOOK'));
            hu.ui.comp('SET_GEARSTRIP').emit('action', { row: 1 });
            await wait(15);
            assert.strictEqual(hu.settings.get('gearStrip'), 'top');

            // Open native DIAG screen via BTN_DIAG and verify all diagnostic rows populate including DIAG_HEADWAY & DIAG_CHARGING
            hu.ui.comp('BTN_DIAG').emit('action', {});
            await wait(80);
            assert(hu.stack.includes('DIAG'), 'BTN_DIAG must open native DIAG screen');
            ['DIAG_RENDER', 'DIAG_BRAKE_ECU', 'DIAG_POWERTRAIN', 'DIAG_BATTERY', 'DIAG_TEMPS', 'DIAG_CHASSIS', 'DIAG_UDS'].forEach((k) => {
                assert(cellsUpdated[k] && cellsUpdated[k].Text2ndRow, 'DIAG must populate ' + k);
            });
            assert(cellsUpdated.DIAG_RENDER.Text1stRow.indexOf('v' + appVer) >= 0,
                'DIAG_RENDER must display running app version v' + appVer);

            // Trigger on-demand UDS read button & 30s brake+nav probe button
            const prevProbeLog = process.env.CLUSTER_METRICS_PROBE_LOG;
            process.env.CLUSTER_METRICS_PROBE_LOG = path.join(tmpDir, 'ui-probe.log');
            hu.ui.comp('BTN_READ_NOW').emit('action', {});
            await wait(60);
            hu.ui.comp('BTN_PROBE_BRAKE').emit('action', {});
            await wait(80);
            if (prevProbeLog !== undefined) process.env.CLUSTER_METRICS_PROBE_LOG = prevProbeLog;
            else delete process.env.CLUSTER_METRICS_PROBE_LOG;

            // Feed live SOME/IP + IPC data
            fs.writeFileSync(path.join(ipcDir, 'edrive.json'), JSON.stringify({
                t: Date.now(), app: 'edrive_test', power: { kw: 15.5, old: false }, values: { soc: { pct: 74 } },
            }));
            hu.feed('de.bmw.infotainment.vehicle.Vehicle2', 'statusCarSpeed2', { speedVehicleCentreOfGravity: Math.round(72 / 0.015625) });
            hu.feed('de.bmw.infotainment.vehicle.CDS', 'statusEngineSpeed2', { actualValueRPMEngineCrankshaft: 0 });
            hu.feed('de.bmw.infrastructure.VehicleInformation', 'statusGearboxDrive', { statusActualGearDrive: 'G5', statusActualStageDrive: 'D' });
            hu.feed('de.bmw.infotainment.vehicle.CDS', 'statusEngineTemperature', { temperatureEngineDrive: 74 + 48, temperatureEngineOilDrive: 52 + 48 });
            await wait(620);
            assert(cellsUpdated.DIAG_BATTERY.Text2ndRow.indexOf('74.0%') >= 0, 'DIAG_BATTERY must show live 74.0% SoC');
            assert.strictEqual(errors.length, 0, 'runtime interactions must produce zero errors: ' + errors.join('; '));
        } finally {
            if (hu.ctx && typeof hu.ctx.stop === 'function') hu.ctx.stop();
            if (prevIpc !== undefined) process.env.CLUSTER_INFO_DIR = prevIpc; else delete process.env.CLUSTER_INFO_DIR;
            if (prevSock !== undefined) process.env.CLUSTER_METRICS_SOCKET = prevSock; else delete process.env.CLUSTER_METRICS_SOCKET;
            if (prevBench !== undefined) process.env.CLUSTER_METRICS_BENCH = prevBench; else delete process.env.CLUSTER_METRICS_BENCH;
            fs.rmSync(tmpDir, { recursive: true, force: true });
        }
    });

    /* 12. SOME/IP Signal Flag Compatibility Audit */
    await test('SOME/IP signal flags match MGU /etc/oap/someip/someip-interfaces.json (no getter requested on event-only fields)', () => {
        const appJson = JSON.parse(fs.readFileSync(path.join(ROOT, 'apps', 'cluster_metrics', 'app.json'), 'utf8'));
        const sigs = appJson.signals || {};
        const EVENT_ONLY = {
            'de.bmw.chassis.VehicleStabilizationManagement': ['StabilizationManagement'],
            'de.bmw.powertrain.AcceleratorPedal': ['AngleAcceleratorPedal'],
            'de.bmw.infotainment.vehicle.Vehicle2': ['highVoltageStorageInfoToExternal'],
            'de.bmw.infrastructure.VehicleInformation': ['statusGearboxDrive', 'DataPowerTrain2'],
            'de.bmw.infotainment.misc.MDrive': ['dataDisplayGearbox'],
            'de.bmw.infrastructure.analytics.BasicDataSet': ['basicDataSet'],
            'de.bmw.infrastructure.EnvironmentalInformation': ['ExteriorTemperature'],
            'de.bmw.infotainment.lsc.LSCDataSink': ['statusHighVoltageStorage'],
            'de.bmw.infrastructure.VehicleCondition': ['VehicleCondition', 'vehicleConditionNoCrc'],
            'de.bmw.body.Light': ['IndicatorSteeringColumn', 'IndicatorSteeringColumnComplete', 'StatusFunctionsIndicators'],
            'de.bmw.dass.GapVehicleAhead': ['GapVehicleDrivingAhead', 'DataFrontVehicle', 'DataFrontVehicleExtended'],
        };
        Object.keys(EVENT_ONLY).forEach((iface) => {
            const group = sigs[iface] || {};
            EVENT_ONLY[iface].forEach((field) => {
                if (field in group) {
                    assert.strictEqual(group[field], 's', iface + '.' + field + ' has no getter on MGU and must be "s"');
                }
            });
        });

        // When the local G30 master SOME/IP catalog dump is present (gitignored), audit every single
        // interface, instance, attribute (r/w/s), method, and broadcast in app.json against it!
        const g30CatPath = path.join(ROOT, 'design', 'resources', 'g30-someip-interfaces.json');
        if (fs.existsSync(g30CatPath)) {
            const rawLines = fs.readFileSync(g30CatPath, 'utf8').split(/\r?\n/);
            const jsonLine = rawLines.find((l) => l.trim().indexOf('{') === 0);
            const cat = JSON.parse(jsonLine);
            const ifaces = cat.interfaces || {};
            const instMap = cat.instanceIDs || {};
            Object.keys(sigs).forEach((iname) => {
                const inf = ifaces[iname];
                assert(inf, 'G30 catalog missing interface ' + iname);
                const spec = sigs[iname];
                const wantInst = spec._instances || '1';
                const availInsts = instMap[iname] || {};
                if (wantInst !== '*') {
                    const wantList = Array.isArray(wantInst) ? wantInst : [wantInst];
                    wantList.forEach((wi) => {
                        if (wi !== '*') assert(wi in availInsts, iname + ' instance "' + wi + '" missing in G30 catalog: ' + JSON.stringify(availInsts));
                    });
                } else {
                    assert(Object.keys(availInsts).length > 0, iname + ' has no instances in G30 catalog');
                }
                const catFields = inf.fields || {};
                const catMethods = inf.methods || {};
                const catEvents = inf.events || {};
                Object.keys(spec).forEach((k) => {
                    if (k === '_optional' || k === '_instances') return;
                    if (k === '_methods') {
                        spec._methods.forEach((m) => {
                            const md = catMethods[m];
                            assert(md && (md.id || md.methodId), iname + ' missing or zero-ID method ' + m);
                        });
                        return;
                    }
                    if (k === '_broadcasts') {
                        spec._broadcasts.forEach((b) => {
                            const ev = catEvents[b];
                            assert(ev && (ev.id || ev.eventId), iname + ' missing or zero-ID broadcast ' + b);
                        });
                        return;
                    }
                    const cf = catFields[k];
                    assert(cf, iname + ' missing field ' + k);
                    const flags = String(spec[k]);
                    // CRITICAL: MainApp's generateSomeipInterfaces treats { id: 0 } as NO getter/notifier/setter!
                    if (flags.indexOf('r') >= 0) {
                        assert(cf.getter && cf.getter.id, iname + '.' + k + ' requested "r" but getter.id is 0/missing on G30: ' + JSON.stringify(cf));
                    }
                    if (flags.indexOf('s') >= 0) {
                        assert(cf.notifier && cf.notifier.id, iname + '.' + k + ' requested "s" but notifier.id is 0/missing on G30: ' + JSON.stringify(cf));
                    }
                    if (flags.indexOf('w') >= 0) {
                        assert(cf.setter && cf.setter.id, iname + '.' + k + ' requested "w" but setter.id is 0/missing on G30: ' + JSON.stringify(cf));
                    }
                });
            });

            // Also audit the built source/manifest.json (with ${userId} -> 12252) exactly as MainApp's generateSomeipInterfaces does
            const builtManPath = path.join(ROOT, 'dist', 'cluster_metrics', 'source', 'manifest.json');
            if (fs.existsSync(builtManPath)) {
                const rawMan = fs.readFileSync(builtManPath, 'utf8').split('${userId}').join('12252');
                const builtMan = JSON.parse(rawMan);
                ['proxies', 'services'].forEach((sec) => {
                    const map = builtMan[sec] || {};
                    Object.keys(map).forEach((iname) => {
                        const inf = ifaces[iname];
                        assert(inf, 'built manifest ' + sec + ' missing interface in G30 catalog: ' + iname);
                        const spec = map[iname];
                        if (spec === '*') return;
                        const insts = Array.isArray(spec.instances) ? spec.instances : (spec.instances ? [spec.instances] : []);
                        insts.forEach((inst) => {
                            if (inst === '*') return;
                            assert(instMap[iname] && (inst in instMap[iname]), 'built manifest bad instance ' + iname + '[' + inst + ']');
                        });
                        Object.keys(spec.attributes || {}).forEach((attr) => {
                            const f = inf.fields && inf.fields[attr];
                            assert(f, 'built manifest missing field ' + iname + '.' + attr);
                            const fl = String(spec.attributes[attr]);
                            if (fl.indexOf('r') >= 0) assert(f.getter && f.getter.id, 'built manifest zero/missing getter.id on ' + iname + '.' + attr);
                            if (fl.indexOf('s') >= 0) assert(f.notifier && f.notifier.id, 'built manifest zero/missing notifier.id on ' + iname + '.' + attr);
                            if (fl.indexOf('w') >= 0) assert(f.setter && f.setter.id, 'built manifest zero/missing setter.id on ' + iname + '.' + attr);
                        });
                    });
                });
            }
        }
    });

    /* 13. HUD Navigation Re-Renderer + Non-Distance Intersection Mini-Map Auto-Yield */
    await test('DSC 0x29 hydraulic brake UDS separates pedal EV regen from caliper friction, fills 20/20 at 0 mph & writes probe log', async () => {
        // Unit-check SGBD DSC_G30N 0xDBE5 (6x s16 * 0.1 bar), 0xDBF5 (pedal mm), and 0xDBF6 (regen Nm)
        // K1 = 12.0 bar (120 = 0x0078), K2 = 11.8 bar (0x0076), VA(@4) = 0.0 bar (0xFFFF = -0.1 noise -> 0), HA(@8) = 0.0 bar
        const regenOnlyFrame = [0x62, 0xDB, 0xE5, 0x00, 0x78, 0x00, 0x76, 0xFF, 0xFF, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00];
        const decRegen = decodeDscPressure(0xDBE5, regenOnlyFrame);
        assert.strictEqual(decRegen.k1, 12.0);
        assert.strictEqual(decRegen.wheelMax, 0, 'negative zero-offset noise 0xFFFF (-0.1 bar) must clamp to 0 bar');

        // Hard stop / floor pedal: K1 = 52.0 bar (520 = 0x0208), VA(@4) = 50.0 bar (500 = 0x01F4), HA(@8) = 38.0 bar (380 = 0x017C)
        const hardClampFrame = [0x62, 0xDB, 0xE5, 0x02, 0x08, 0x02, 0x08, 0x01, 0xF4, 0x00, 0x00, 0x01, 0x7C, 0x00, 0x00];
        const decClamp = decodeDscPressure(0xDBE5, hardClampFrame);
        assert.strictEqual(decClamp.wheelMax, 50.0);

        const pedDec = decodeDscPedal([0x62, 0xDB, 0xF5, 0x09, 0xC4, 0x00, 0x00, 0x00, 0x32, 0x03, 0xE8]); // 25.00mm, null=0.50mm, leer=10.00mm
        assert(Math.abs(pedDec.wegIstMm - 25.0) < 0.01 && Math.abs(pedDec.wegLeerMm - 10.0) < 0.01);
        const regDec = decodeDscRegen([0x62, 0xDB, 0xF6, 0xFE, 0x70, 0xFE, 0x7A]); // -400 Nm, -390 Nm
        assert.strictEqual(regDec.regenSollNm, -400);
        assert.strictEqual(regDec.regenIstNm, -390);

        // Live SignalHub + OverlayRenderer test:
        //   Step 1: Stopped at 0 mph pressing brake to floor (50 bar) -> fills 20/20 segments and renders "50 bar"
        //   Step 2: Moving at 55 km/h pressing brake lightly in Eco Pro (K1=12 bar simulator, VA=0 bar, EV regen -18 kW) -> 0/20 segments!
        //   Step 3: Pressing deeper past regen limit (VA=18 bar) -> lights 8/20 segments + "18 bar"!
        const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsc-probe-test-'));
        const probeFile = path.join(tmpDir, 'probe.log');
        const appSpec = JSON.parse(fs.readFileSync(path.join(APP_DIR, 'app.json'), 'utf8'));
        let currentDbe5 = hardClampFrame;

        const fakeDiag = {
            available: true,
            busy: 0,
            stats: { sent: 0, replies: 0, missed: 0, blocked: 0 },
            silent: () => false,
            wake: () => {},
            cancel: () => {},
            async physical(ecu, sid, payload) {
                fakeDiag.stats.sent++;
                fakeDiag.stats.replies++;
                if (sid !== 0x22) return null;
                const did = ((payload[0] << 8) | payload[1]);
                if (ecu === 0x29 && did === 0xF150) return [0x62, 0xF1, 0x50, 0x0F, 0x28, 0x50]; // DSC_G30N = 0F2850
                if (ecu === 0x29 && did === 0xDBE5) return currentDbe5;
                if (ecu === 0x29 && did === 0xDBF5) return [0x62, 0xDB, 0xF5, 0x09, 0xC4, 0x00, 0x00, 0x00, 0x00, 0x03, 0xE8];
                if (ecu === 0x29 && did === 0xDBF6) return [0x62, 0xDB, 0xF6, 0xFE, 0x70, 0xFE, 0x7A];
                if (ecu === 0x07 && did === 0xDDBC) return [0x62, 0xDD, 0xBC, 0x02, 0xBC]; // 70.0%
                if (ecu === 0x07 && did === 0xDDB4) return [0x62, 0xDD, 0xB4, 0x8C, 0xA0]; // 360.0V
                if (ecu === 0x07 && did === 0xDD69) return [0x62, 0xDD, 0x69, 0x00, 0x00, 0x13, 0x88]; // +50.0A => -18.0 kW regen
                return null;
            },
        };

        const ctxStub = {
            dataDir: tmpDir,
            log: { info: () => {}, warn: () => {}, error: () => {} },
            spec: appSpec,
            settings: { values: { demo: 'off', vehicle: 'phev' }, get: (k) => (k === 'demo' ? 'off' : (k === 'enabled' ? true : 'phev')) },
            signals: null,
        };
        const hub = new SignalHub(ctxStub, {
            diagLink: fakeDiag,
            ipcDir: path.join(tmpDir, 'no-ipc'),
            edriveWantedPath: path.join(tmpDir, 'wanted.json'),
            probeLogPath: probeFile,
        });
        hub.live.stage = 'D';
        hub.live.gear = 1;
        hub.live.speedKmh = 0;
        hub.live.driverBraking = true;
        hub.start();
        await hub.pollNow();

        const r = new OverlayRenderer({ allowPanel: true });
        const prof = { vehicleType: 'phev', engineOn: false, mode: 'ev_drive', isEv: true, isCold: false, coldCeilingRpm: null, alert: null };
        const eff = { evKmPerKwh: 6.0, fuelLPer100km: null, isDfco: false };

        // Step 1: 0 mph stopped in D, pedal to floor (50 bar) -> 20/20 segments lit!
        const snapFloor = hub.snapshot(Date.now());
        assert.strictEqual(snapFloor.dscBrake.sgbd, '0F2850');
        assert.strictEqual(snapFloor.brakeBar, 50.0);
        assert.strictEqual(snapFloor.brakeHold, false, '50 bar floor press must show full hydraulic bar, not 1-seg hold');
        r.render({ units: unitsMod.US_PRESET, profile: prof, efficiency: eff, telemetry: snapFloor }, { enabled: true, brakeIndicator: 'bar_num' }, Date.now());
        assert.strictEqual(r.lastSummary.brakeLit, 20, 'depressing brake to floor at 0 mph (50 bar) must fill all 20/20 segments');

        // Step 2: Moving at 55 km/h, pure brake-pedal EV regen (K1=12 bar simulator, wheel VA=0 bar, -18 kW) -> 0/20 segments!
        hub.live.speedKmh = 55;
        hub.live.gear = 4;
        currentDbe5 = regenOnlyFrame;
        await hub.startProbe(180);
        await new Promise((res) => setTimeout(res, 220));
        const snapPurePedalRegen = hub.snapshot(Date.now());
        assert.strictEqual(snapPurePedalRegen.probeRemainingSec, 0, 'probe must be finished before Step 3');
        assert.strictEqual(snapPurePedalRegen.brakeBar, 0, 'decoupled wheel caliper 0 bar during pedal EV regen must report 0 bar');
        assert.strictEqual(snapPurePedalRegen.frictionG, 0, 'pure brake-pedal EV regen must keep frictionG = 0');
        assert.strictEqual(snapPurePedalRegen.pureRegen, true);
        r.render({ units: unitsMod.US_PRESET, profile: prof, efficiency: eff, telemetry: snapPurePedalRegen }, { enabled: true, brakeIndicator: 'bar_num' }, Date.now());
        assert.strictEqual(r.lastSummary.brakeLit, 0, 'pure brake-pedal EV regen must light 0 friction segments');

        // Step 3: Pressing deeper past regen limit at 55 km/h WITH driverBraking=false & NO probe running ->
        // dedicated 260ms dscTimer reads VA = 18.0 bar = 0x00B4 automatically and lights friction segments!
        hub.live.driverBraking = false;
        hub.live.pedalPct = 0;
        currentDbe5 = [0x62, 0xDB, 0xE5, 0x00, 0xDC, 0x00, 0xDC, 0x00, 0xB4, 0x00, 0x00, 0x00, 0x78, 0x00, 0x00];
        await new Promise((res) => setTimeout(res, 380));
        const snapBlend = hub.snapshot(Date.now());
        assert.strictEqual(snapBlend.brakeBar, 18.0, 'dedicated 260ms dscTimer must update brakeBar at 55 km/h even when driverBraking=false');
        r.render({ units: unitsMod.US_PRESET, profile: prof, efficiency: eff, telemetry: snapBlend }, { enabled: true, brakeIndicator: 'bar_num' }, Date.now());
        assert(r.lastSummary.brakeLit >= 7 && r.lastSummary.brakeLit <= 9, '18 bar blended braking expected ~8/20 segments, got ' + r.lastSummary.brakeLit);

        // Step 4: Stepping back onto accelerator pedal (pedalPct = 12%) immediately clears caliperBar to 0!
        hub.live.pedalPct = 12;
        await new Promise((res) => setTimeout(res, 300));
        assert.strictEqual(hub.snapshot(Date.now()).brakeBar, 0, 'accelerating must zero caliperBar immediately');

        // Verify probe log file was written to both /tmp path and dataDir/brake-probe.log
        const logTxt = fs.readFileSync(probeFile, 'utf8');
        assert(logTxt.indexOf('0F2850') >= 0 && logTxt.indexOf('"regenIstNm":-390') >= 0, 'probe log must contain SGBD + DSC channels');
        assert(fs.existsSync(path.join(tmpDir, 'brake-probe.log')), 'probe log must also mirror to dataDir/brake-probe.log');

        hub.stop();
        fs.rmSync(tmpDir, { recursive: true, force: true });
    });

    /* 15. TPMS Display-Unit Scaling (No "FL 479psi"), Pure-JS PNG Cover Art, Right-Wing Media Widget & BC Stalk Cycling */
    await test('OAP package manifest, RHMI XML/JSON parity, and JS entry validation (MainApp installer rules)', () => {
        const srcDir = path.join(ROOT, 'dist', 'cluster_metrics', 'source');
        assert(fs.existsSync(srcDir), 'dist/cluster_metrics/source must exist (run npm run build first)');

        const appSpec = JSON.parse(fs.readFileSync(path.join(APP_DIR, 'app.json'), 'utf8'));
        const pkg = JSON.parse(fs.readFileSync(path.join(srcDir, 'package.json'), 'utf8'));

        // MainApp package.json manifest schema & JS entry point requirements
        assert.strictEqual(pkg.name, 'cluster_metrics');
        assert.strictEqual(pkg.version, appSpec.version);
        assert(/^\d+\.\d+\.\d+$/.test(pkg.version), 'package.json version must be strict x.y.z semver');
        assert.strictEqual(pkg.main, 'javascript/app.js', 'package.json MUST declare main: "javascript/app.js" for MainApp');
        assert(fs.statSync(path.join(srcDir, pkg.main)).isFile(), 'package.json main entry file must exist in package');
        assert.strictEqual(pkg.private, false, 'package.json must set private: false');
        assert(typeof pkg.author === 'string' && pkg.author.length > 0, 'package.json must carry string author');
        assert(typeof pkg.license === 'string' && pkg.license.length > 0, 'package.json must carry string license');
        assert(pkg.engines && typeof pkg.engines.node === 'string', 'package.json must carry engines.node');
        assert.strictEqual(pkg.mguAppStartType, 'autostart', 'cluster_metrics must declare mguAppStartType: "autostart"');
        assert.deepStrictEqual(pkg.mguHmi, ['ID7']);

        const oap = pkg.oapAppSettings;
        assert(oap && typeof oap === 'object', 'oapAppSettings must be present');
        assert.strictEqual(oap.someipManifest, 'manifest.json');
        assert(/^[A-Z0-9]{4}$/.test(oap.loggingId), 'oapAppSettings.loggingId must be 4 uppercase chars');

        // permissions.json & npm-shrinkwrap.json
        const perms = JSON.parse(fs.readFileSync(path.join(srcDir, 'permissions.json'), 'utf8'));
        assert(Array.isArray(perms.masterAccessTable) && Array.isArray(perms.masterRegistrationTable),
            'permissions.json must define masterAccessTable and masterRegistrationTable');
        const shrink = JSON.parse(fs.readFileSync(path.join(srcDir, 'npm-shrinkwrap.json'), 'utf8'));
        assert.strictEqual(shrink.name, pkg.name);
        assert.strictEqual(shrink.version, pkg.version);

        // SOME/IP manifest.json (+ local G30 interface catalog check when available)
        const manifest = JSON.parse(fs.readFileSync(path.join(srcDir, 'manifest.json'), 'utf8'));
        assert(manifest.proxies && typeof manifest.proxies === 'object');
        assert(manifest.services && typeof manifest.services === 'object');

        const g30CatalogPath = path.join(ROOT, 'design', 'resources', 'g30-someip-interfaces.json');
        if (fs.existsSync(g30CatalogPath)) {
            const rawCat = fs.readFileSync(g30CatalogPath, 'utf8');
            const db = JSON.parse(rawCat.slice(rawCat.indexOf('{')));
            const problems = [];
            const members = (ifData, key, depth) => {
                const base = ifData.extends && depth < 20 ? db.interfaces[ifData.extends] : null;
                return Object.assign({}, base ? members(base, key, depth + 1) : {}, ifData[key]);
            };
            Object.keys(manifest.proxies).forEach((id) => {
                const ifData = db.interfaces[id];
                if (!ifData) { problems.push(id + ': missing interface'); return; }
                const cfg = manifest.proxies[id];
                if (cfg === '*') return;
                const inst = cfg.instances;
                if (inst && inst !== '*') {
                    (Array.isArray(inst) ? inst : [inst]).forEach((n) => {
                        if (!/\$\{userId\}/.test(n) && !(db.instanceIDs[id] && db.instanceIDs[id][n])) {
                            problems.push(id + ': missing instance ' + n);
                        }
                    });
                }
                const fields = members(ifData, 'fields', 0);
                Object.keys(cfg.attributes || {}).forEach((fn) => {
                    const fd = fields[fn];
                    if (!fd) { problems.push(id + ': missing field ' + fn); return; }
                    const mode = String(cfg.attributes[fn]);
                    [['r', 'getter'], ['w', 'setter'], ['s', 'notifier']].forEach((pair) => {
                        if (mode.indexOf(pair[0]) >= 0 && !fd[pair[1]]) {
                            problems.push(id + '.' + fn + ': missing ' + pair[1]);
                        }
                    });
                });
                const methods = members(ifData, 'methods', 0);
                (cfg.methods || []).forEach((mn) => { if (!methods[mn]) problems.push(id + ': missing method ' + mn); });
                const events = members(ifData, 'events', 0);
                (cfg.broadcasts || []).forEach((bn) => { if (!events[bn]) problems.push(id + ': missing broadcast ' + bn); });
            });
            assert.deepStrictEqual(problems, [], 'SOME/IP manifest problems against G30 catalog: ' + problems.join('; '));
        }

        // RHMI application.xml <-> uiDescription.json parity
        const id7Dir = path.join(srcDir, 'rhmiData', 'uiDescriptions', 'ID7');
        const xml = fs.readFileSync(path.join(id7Dir, 'application.xml'), 'utf8');
        const uiDesc = JSON.parse(fs.readFileSync(path.join(id7Dir, 'uiDescription.json'), 'utf8'));
        assert.strictEqual(uiDesc.schemaVersion, '1.3.0');
        assert(xml.indexOf('<property id="1"') < 0, 'application.xml should not emit custom property id="1" on stock widgets');

        // Compile-check every packaged .js file as a CommonJS module (as oap_link.nodeCheck does)
        const walkJs = (dir, acc) => {
            fs.readdirSync(dir).forEach((n) => {
                const p = path.join(dir, n);
                if (fs.statSync(p).isDirectory()) walkJs(p, acc);
                else if (n.endsWith('.js')) acc.push(p);
            });
            return acc;
        };
        const packagedJs = walkJs(srcDir, []);
        assert(packagedJs.length >= 20);
        packagedJs.forEach((f) => {
            const text = fs.readFileSync(f, 'utf8');
            new vm.Script(Module.wrap(text), { filename: f });
        });
    });

    /* 19. v0.8.2: Cabin Temp Option A + HVAC Mode Color Coding & Non-Redundant Charging Widget */
    await test('v0.8.6: Two-level stacked HUD lane guidance (rows[0]+rows[1]), dtd ordering & promotion animation', () => {
        const { NavTracker, decodeLanes } = require(path.join(APP_DIR, 'nav_tracker'));
        const { drawHudNav, hudNavKey, NW, NH } = require(path.join(APP_DIR, 'hud_nav_renderer'));
        const { Canvas } = require(path.join(APP_DIR, 'lib', 'canvas'));

        const rowImmediate = {
            uid: '10',
            distanceToDestination: 5200,
            lanes: [
                { directionToFollow: 'NONE', otherDirections: [], isHighlighted: false, additionalLaneInfo: 'HOV' },
                { directionToFollow: 'STRAIGHT_ON', otherDirections: [], isHighlighted: true, additionalLaneInfo: 'NONE' },
                { directionToFollow: 'STRAIGHT_ON', otherDirections: [], isHighlighted: true, additionalLaneInfo: 'NONE' },
                { directionToFollow: 'STRAIGHT_ON', otherDirections: ['RIGHT'], isHighlighted: true, additionalLaneInfo: 'NONE' },
            ],
            laneMarkers: ['SOLID', 'SOLID', 'DASHED', 'DASHED', 'SOLID'],
            recommendedCarPositionLaneIndex: 2,
        };
        const rowUpcoming = {
            uid: '11',
            distanceToDestination: 4700,
            lanes: [
                { directionToFollow: 'NONE', otherDirections: ['STRAIGHT_ON'], isHighlighted: false, additionalLaneInfo: 'NONE' },
                { directionToFollow: 'NONE', otherDirections: ['STRAIGHT_ON'], isHighlighted: false, additionalLaneInfo: 'NONE' },
                { directionToFollow: 'SLIGHT_RIGHT', otherDirections: [], isHighlighted: true, additionalLaneInfo: 'NONE' },
                { directionToFollow: 'RIGHT', otherDirections: [], isHighlighted: true, additionalLaneInfo: 'NONE' },
            ],
            laneMarkers: ['SOLID', 'DASHED', 'DASHED', 'DASHED', 'SOLID'],
            recommendedCarPositionLaneIndex: 3,
        };

        // A. Multi-row decoding self-orders by distanceToDestination (larger dtd = immediate lower row) & decodes carPositionLaneIndex
        const decReversed = decodeLanes({ rows: [rowUpcoming, rowImmediate], carPositionLaneIndex: 2 });
        assert(decReversed && decReversed.uid === '10' && decReversed.next && decReversed.next.uid === '11',
            'decodeLanes must place larger dtd row in primary lower slot and smaller dtd row in upper next slot');
        assert.strictEqual(decReversed.carPos, 2, 'carPositionLaneIndex=2 must decode to carPos=2');
        const decUnknownCarPos = decodeLanes({ rows: [rowImmediate], carPositionLaneIndex: 255 });
        assert.strictEqual(decUnknownCarPos.carPos, null, 'carPositionLaneIndex=255 (unavailable) must decode to carPos=null');

        // A2. Ego-lane blue chevron draws ONLY under carPos (no redundant blue bar under highlighted lanes)
        const { windowLanes } = require(path.join(APP_DIR, 'hud_nav_renderer'));
        const laneTestCv = new Canvas(NW, NH);
        const countBlueUnder = (cv, x0, x1) => {
            let n = 0;
            for (let y = 219; y < NH; y++) {
                for (let x = x0; x < x1; x++) {
                    const o = (y * NW + x) * 4;
                    if (cv.d[o + 3] > 180 && cv.d[o + 2] > 200 && cv.d[o + 2] > cv.d[o] + 100) n++;
                }
            }
            return n;
        };
        const baseTurnNoCar = {
            kind: 'turn', dir: 'RIGHT', dist: '500', unit: 'ft',
            lanes: {
                lanes: [
                    { follow: 'NONE', follows: [], others: ['STRAIGHT_ON'], hi: false, info: 'NONE' },
                    { follow: 'STRAIGHT_ON', follows: ['STRAIGHT_ON'], others: [], hi: true, info: 'NONE' },
                    { follow: 'RIGHT', follows: ['RIGHT'], others: [], hi: true, info: 'NONE' },
                ],
                rec: 2,
                carPos: null,
                markers: ['SOLID', 'DASHED', 'DASHED', 'SOLID'],
            },
        };
        drawHudNav(laneTestCv, baseTurnNoCar, { hideRoad: true });
        assert.strictEqual(countBlueUnder(laneTestCv, 0, NW), 0,
            'when carPos is null, NO redundant blue underline bar may appear under highlighted lanes');

        const baseTurnWithCar = Object.assign({}, baseTurnNoCar, {
            lanes: Object.assign({}, baseTurnNoCar.lanes, { carPos: 1 }),
        });
        assert.notStrictEqual(hudNavKey(baseTurnNoCar), hudNavKey(baseTurnWithCar), 'hudNavKey must change when carPos changes');
        drawHudNav(laneTestCv, baseTurnWithCar, { hideRoad: true });
        // 3 lanes of width 40 centered at x=132 -> x = 72..192: lane 0 [72..112], lane 1 [112..152], lane 2 [152..192]
        assert(countBlueUnder(laneTestCv, 112, 152) > 35, 'ego-lane blue chevron must draw centered beneath lane 1 (carPos=1)');
        assert.strictEqual(countBlueUnder(laneTestCv, 72, 112), 0, 'no blue chevron under unoccupied lane 0');
        assert.strictEqual(countBlueUnder(laneTestCv, 152, 192), 0, 'no blue chevron under unoccupied highlighted lane 2');

        // A3. 8-lane windowing preserves and offsets carPos cleanly
        const eightLanes = {
            lanes: [0, 1, 2, 3, 4, 5, 6, 7].map((i) => ({ follow: i >= 5 ? 'RIGHT' : 'NONE', follows: i >= 5 ? ['RIGHT'] : [], others: ['STRAIGHT_ON'], hi: i >= 5, info: 'NONE' })),
            rec: 6,
            carPos: 4,
            markers: ['SOLID', 'DASHED', 'DASHED', 'DASHED', 'DASHED', 'DASHED', 'DASHED', 'DASHED', 'SOLID'],
        };
        const w8 = windowLanes(eightLanes);
        assert.strictEqual(w8.lanes.length, 6);
        assert.strictEqual(w8.carPos, 2, '8-lane window [2..7] must remap carPos=4 -> 2');

        // B. NavTracker tracks 2 stacked rows and fires promotion animation when upper row promotes into lower row
        const nt = new NavTracker({ crStatusPath: '/nonexistent/cr', wazeStatusPath: '/nonexistent/woc' });
        nt.feedField('guidance', 'guidanceState', 'ACTIVE', 1000);
        nt.feedField('guidance', 'conclusiveDart', {
            maneuver: {
                branch: {
                    branchType: 'HIGHWAY_OUT_RIGHT',
                    formattedDistance: { distance: '0.4', unit: 'MILE_US' },
                    description: { elements: [{ text: 'Exit 399A US-101 N Bayshore Fwy' }] },
                },
            },
        }, 1050);
        nt.feedField('guidance', 'currentLaneGuiding', { rows: [rowImmediate, rowUpcoming] }, 1100);
        const snapStacked = nt.snapshot(20000, 1150);
        assert.strictEqual(snapStacked.hasStackedLanes, true);
        assert.strictEqual(snapStacked.laneAnimating, false);
        assert(snapStacked.summary.indexOf('[4+4 lanes]') >= 0, 'summary should note stacked lane counts, got ' + snapStacked.summary);

        // Drive past first split: rowImmediate disappears, rowUpcoming promotes to rows[0]!
        nt.feedField('guidance', 'currentLaneGuiding', { rows: [rowUpcoming] }, 2000);
        const snapAnimMid = nt.snapshot(20200, 2210);
        assert.strictEqual(snapAnimMid.laneAnimating, true, 'promotion must trigger laneAnimating=true');
        assert(snapAnimMid.show.lanes.anim && snapAnimMid.show.lanes.anim.t > 0.4 && snapAnimMid.show.lanes.anim.t < 0.6);
        assert(snapAnimMid.show.lanes.anim.droppedRow && snapAnimMid.show.lanes.anim.droppedRow.lanes.length === 4);

        // After 420 ms, promotion animation finishes cleanly
        const snapAnimDone = nt.snapshot(20600, 2500);
        assert.strictEqual(snapAnimDone.laneAnimating, false, 'promotion animation must finish cleanly after 420ms');
        assert.strictEqual(snapAnimDone.hasStackedLanes, false);

        // C. Stacked renderer paints both upper tucked tier (y=137..167) and lower primary tier (y=175..225)
        const cvStacked = new Canvas(NW, NH);
        drawHudNav(cvStacked, snapStacked.show, { hideRoad: true });
        let upperLit = 0, lowerLit = 0;
        for (let py = 136; py <= 167; py++) {
            for (let px = 20; px < NW - 20; px++) {
                if (cvStacked.d[(py * NW + px) * 4 + 3] > 80) upperLit++;
            }
        }
        for (let py = 175; py <= 226; py++) {
            for (let px = 20; px < NW - 20; px++) {
                if (cvStacked.d[(py * NW + px) * 4 + 3] > 140) lowerLit++;
            }
        }
        assert(upperLit > 80, 'upper tucked lane row must render visible pixels (got ' + upperLit + ')');
        assert(lowerLit > 200, 'lower primary lane row must render visible pixels (got ' + lowerLit + ')');

        // D. Animation frames produce distinct hudNavKey values & render cleanly
        const kMid = hudNavKey(snapAnimMid.show);
        const kDone = hudNavKey(snapAnimDone.show);
        assert.notStrictEqual(kMid, kDone, 'mid-animation and steady-state must produce distinct hudNavKey');
        const cvAnim = new Canvas(NW, NH);
        drawHudNav(cvAnim, snapAnimMid.show, { hideRoad: true });
        assert(cvAnim.d.some((v, idx) => idx % 4 === 3 && v > 120), 'mid-animation frame must render visible pixels');
    });

    /* 23. Timezone UTC-1.5 Fix (KombiIF/AutoTime/HMIContext), Right-Wing TPMS+Alert Auto-Switch & BC Dismiss, and Stock BMW TTF */
    await test('Passive ZF 8HP gearbox engagement, shift timing, EV/ICE shaft RPM, sailing, ResetLogic3 extras & regen recovery %', () => {
        const {
            GearboxTracker, RegenTracker,
            decodePositiveEngagement, decodeSailingState, decodeSportPowertrain, decodeBasicDataSetExtras, decodeResetLogicData,
        } = require(path.join(APP_DIR, 'signals'));

        // 1. Powertrain.WheelMomentDrive4 engagement & rear-axle RPM
        assert.strictEqual(decodePositiveEngagement({ statusPositiveEngagementPowerTrain: 4 }).state, 'locked');
        assert.strictEqual(decodePositiveEngagement({ statusPositiveEngagementPowerTrain: 'VOLLER_KRAFTSCHLUSS_ANTRIEB_RAD' }).state, 'locked');
        assert.strictEqual(decodePositiveEngagement({ statusPositiveEngagementPowerTrain: 8 }).state, 'shifting');
        assert.strictEqual(decodePositiveEngagement({ statusPositiveEngagementPowerTrain: 'TEILWEISER_KRAFTSCHLUSS_ANTRIEB_RAD__MANUELLER_SCHALTVORGANG_AKTIV' }).state, 'shifting');
        assert.strictEqual(decodePositiveEngagement({ statusPositiveEngagementPowerTrain: 12 }).state, 'open');
        assert.strictEqual(decodePositiveEngagement({ statusPositiveEngagementPowerTrain: 14 }).state, 'parked');
        assert.strictEqual(decodePositiveEngagement({ statusPositiveEngagementPowerTrain: 15 }).state, null);
        assert.strictEqual(decodePositiveEngagement({ statusPositiveEngagementPowerTrain: 4, actualValueRPMBackAxleRedundant: 720, qualifierActualValueRPMBackAxleRedundant: 1 }).rearAxleRpm, 720);
        assert.strictEqual(decodePositiveEngagement({ actualValueRPMBackAxleRedundant: 65535, qualifierActualValueRPMBackAxleRedundant: 15 }).rearAxleRpm, null);

        // 2. Efficiencytainment.statusPowerTrainSailing
        assert.strictEqual(decodeSailingState({ statusSailingDrive: 'SEGELN_AKTIV' }), true);
        assert.strictEqual(decodeSailingState({ statusSailingDrive: 5 }), true);
        assert.strictEqual(decodeSailingState({ statusSailingDrive: 0 }), false);
        assert.strictEqual(decodeSailingState({ statusSailingDrive: 15 }), null);

        // 3. FES.displaySportPowertrain & BasicDataSet extras (sentinel-safe)
        const sp = decodeSportPowertrain({ displaySportRpmEmachine: 1920, displaySportTorquePowertrain: 245, displaySportPowerPowertrain: 92 });
        assert.strictEqual(sp.emotorRpm, 1920);
        assert.strictEqual(sp.torqueNm, 245);
        assert.strictEqual(sp.powerKw, 92);
        assert.strictEqual(decodeSportPowertrain({ displaySportRpmEmachine: 65535, displaySportTorquePowertrain: 4095, displaySportPowerPowertrain: 4095 }), null);

        const bds = decodeBasicDataSetExtras({
            qualifierRpmEmETractSys1ActualValue: 1,
            rpmEmETractSys1ActualValue: 32768 + 1850,
            torquerpmEmETractSys1ActualValue: 2547, // 2547*0.5 - 1023.5 = 250 Nm
            mueEstimatedTyresStreet: 92,
            statusVoltageIntelligentBoardnetSensor: 142,
            qualifierValueDistributionLongitudinalTorqueRearAxisFrontAxis: 1,
            valueDistributionLongitudinalTorqueRearAxisFrontAxis: 7000,
        });
        assert.strictEqual(bds.emotorRpm, 1850);
        assert.strictEqual(bds.emotorTorqueNm, 250);
        assert.strictEqual(bds.roadGripMu, 0.92);
        assert(Math.abs(bds.ibsV12 - 14.2) < 0.01);
        assert(Math.abs(bds.xdriveFrontPct - 30) < 0.01);
        { const est = require(path.join(APP_DIR, 'signals.js')).estimateXdriveFront;
          assert.strictEqual(est(3, { gear: 3, torqueNm: 300 }), 0);                       // clutch open: all rear
          assert(Math.abs(est(257.16, { gear: 3, torqueNm: 300 }) - 40) < 0.1);            // 300 Nm x 2.143 -> 40 % front
          assert.strictEqual(est(100, { gear: 0, torqueNm: 300 }), null);                  // no gear: can't tell
          assert(Math.abs(est(300, { gear: 6, torqueNm: 400, bdsEmotorTorqueNm: 200, bdsEmotorT: Date.now() }) - 50) < 0.1); }
        // 0.01 % rear-share encoding (xDrive Studio): 6200 = 62 % rear, 38 % front
        { const fn = decodeBasicDataSetExtras;
          assert(Math.abs(fn({ qualifierValueDistributionLongitudinalTorqueRearAxisFrontAxis: 1, valueDistributionLongitudinalTorqueRearAxisFrontAxis: 6200 }).xdriveFrontPct - 38) < 0.01); }

        // 4. Extended ResetLogic3 BCData3 fields (coasting, tripDist, avgSpeed, tripMinutes)
        const rl = decodeResetLogicData({
            activeResetLogic: 3,
            bcUnits: { tachoDigital: 'MILES', averageConsumptionElectric: 3 },
            bcData3: [{
                resetOption: 3,
                consumptionElectricAverageDigit: 36,
                counterDistance: 184,         // 18.4 mi
                counterDistanceEDrive: 142,   // 14.2 mi
                counterDistanceCoasting: 34,  // 3.4 mi
                speedAverage: 410,            // 41.0 mph
                dateTimeTrip: { hour: 1, minute: 12 },
            }],
        }, unitsMod.US_PRESET);
        assert(Math.abs(rl.tripDistKm / 1.609344 - 18.4) < 0.05);
        assert(Math.abs(rl.edriveDistKm / 1.609344 - 14.2) < 0.05);
        assert(Math.abs(rl.coastingDistKm / 1.609344 - 3.4) < 0.05);
        assert(Math.abs(rl.avgSpeedKmh / 1.609344 - 41.0) < 0.1);
        assert.strictEqual(rl.tripMinutes, 72);

        // 5. GearboxTracker: EV bellhousing RPM, hardware shift timing, torque & peak G
        const gt = new GearboxTracker();
        // Steady locked EV cruise in 6th gear (1.000:1) at 80 km/h with e-motor at 1835 rpm
        const s1 = gt.update({ gear: 6, stage: 'D', speedKmh: 80, iceRpm: 0, emotorRpm: 1835, hvKw: 22, engagement: 'locked', gLat: 0.45, gLong: -0.20 }, 1000);
        assert.strictEqual(s1.clutchState, 'locked');
        assert.strictEqual(s1.shaftSource, 'emotor');
        assert.strictEqual(s1.shaftRpm, 1835);
        assert.strictEqual(s1.ratioText, '1.00:1');
        assert(s1.inputTorqueNm > 80 && s1.inputTorqueNm < 130, 'EV physics torque fallback expected ~103 Nm, got ' + s1.inputTorqueNm);
        assert(s1.peakG >= 0.49, 'peakG should capture hypot(0.45, -0.20)');

        // Downshift 6 -> 4 via hardware engagement shifting -> locked over 165ms
        gt.update({ gear: 6, stage: 'D', speedKmh: 80, iceRpm: 3100, torqueNm: 385, engagement: 'shifting' }, 2000);
        gt.update({ gear: 4, stage: 'D', speedKmh: 80, iceRpm: 3250, torqueNm: 385, engagement: 'shifting' }, 2080);
        const s2 = gt.update({ gear: 4, stage: 'D', speedKmh: 80, iceRpm: 3060, torqueNm: 385, engagement: 'locked' }, 2165);
        assert(s2.lastShift && s2.lastShift.from === 6 && s2.lastShift.to === 4, 'must record 6->4 shift');
        assert.strictEqual(s2.lastShift.durationMs, 165, 'must time hardware shift precisely (165ms)');
        assert.strictEqual(s2.ratioText, '1.67:1');
        assert.strictEqual(s2.inputTorqueNm, 385);

        // Sub-250ms hardware event-edge shift (completed between render ticks) must still record exact duration
        const sHw = gt.update({
            gear: 8, stage: 'D', speedKmh: 110, iceRpm: 0, emotorRpm: null, hvKw: 14,
            engagement: 'locked', hwShift: { from: 7, to: 8, durationMs: 145, atMs: 3200 },
        }, 3250);
        assert(sHw.lastShift && sHw.lastShift.from === 7 && sHw.lastShift.to === 8 && sHw.lastShift.durationMs === 145,
            'event-edge hwShift must preserve sub-250ms hardware shift timing (145ms)');

        // Sailing overrides to 'sailing'
        const s3 = gt.update({ gear: 7, stage: 'D', speedKmh: 90, iceRpm: 0, sailing: true, engagement: 'open' }, 3000);
        assert.strictEqual(s3.clutchState, 'sailing');

        // Slip detection (+220 rpm above locked shaft speed)
        const s4 = gt.update({ gear: 4, stage: 'D', speedKmh: 80, iceRpm: 3320, engagement: 'locked' }, 4000);
        assert.strictEqual(s4.clutchState, 'slip', 'expected slip when measured shaft exceeds locked RPM by >120');

        // 6. RegenTracker: integrates EV regen vs hydraulic friction braking
        const rt = new RegenTracker();
        assert.strictEqual(rt.update(-20, 0, 50, 'D', 1000), null, 'first tick establishes baseline');
        rt.update(-30, 0, 45, 'D', 2000); // +30 kJ regen
        const pct = rt.update(0, 10, 40, 'D', 3000); // +10 kJ friction -> 30/(30+10) = 75%
        assert.strictEqual(pct, 75, 'regen recovery % must equal 75%');
    });

    /* 34. Drive-Mode-Matched Frameless Performance Widget (ZF 8HP EV/ICE Gearbox + G-Force + Limiters) */
    await test('Drive-mode-matched frameless Performance widget (Sport/Eco/Comfort palettes, EV/ICE gearbox & clearance)', () => {
        const { OverlayRenderer, performanceDrivePalette } = require(path.join(APP_DIR, 'overlay_renderer'));
        const { Canvas } = require(path.join(APP_DIR, 'lib', 'canvas'));

        // 1. Verify drive-mode palettes match BMW cluster themes & preserve neutral nominal thermal bars in Sport
        const pSport = performanceDrivePalette('sport', false, false);
        assert.strictEqual(pSport.mode, 'sport');
        assert(pSport.accentRgba[0] > 230 && pSport.accentRgba[2] < 90, 'Sport accent must be crimson-red');
        assert(pSport.nominalBar[0] > 190 && pSport.nominalBar[2] > 210, 'Sport nominal thermal bars must stay neutral silver so amber/red warnings pop');

        const pEco = performanceDrivePalette('eco', false, false);
        assert.strictEqual(pEco.mode, 'eco');
        assert(pEco.accentRgba[2] > 230 && pEco.accentRgba[0] < 90, 'Eco accent must be electric cyan-blue');

        const pComfEv = performanceDrivePalette('comfort', true, false);
        assert.strictEqual(pComfEv.mode, 'comfort_ev');
        assert(pComfEv.accentRgba[2] > 230, 'Comfort EV accent must use eDrive cyan');

        const pComfGas = performanceDrivePalette('comfort', false, false);
        assert.strictEqual(pComfGas.mode, 'comfort_gas');
        assert(pComfGas.accentRgba[0] > 220 && pComfGas.accentRgba[1] > 130 && pComfGas.accentRgba[2] < 90, 'Comfort Gas accent must use warm bronze-amber');

        // 2. Render Sport Red, Eco Cyan, Comfort Gas, Pure EV, and Cold Start states and verify colors + ry < 428
        const r = new OverlayRenderer({ allowPanel: true });
        const cv = new Canvas(536, 520);
        const baseT = {
            stage: 'D', program: 'M', gear: 4, driveMode: 'sport',
            rpm: 2840, oilTempC: 100, gearboxOilC: 90, battTempC: 31, iatC: 34,
            boostBar: 0.25, gLat: 0.56, gLong: -0.28, peakG: 0.78,
            brakeBar: 0, frictionG: 0, xdriveFrontPct: 30, roadGripMu: 0.94,
            tpms: { FL: { tempC: 48 }, FR: { tempC: 47 }, RL: { tempC: 44 }, RR: { tempC: 45 } },
            gearbox: {
                gear: 4, ratio: 1.667, ratioText: '1.67:1', shaftRpm: 2840, shaftSource: 'ice',
                slipRpm: 15, clutchState: 'locked', inputTorqueNm: 385,
                lastShift: { from: 6, to: 4, durationMs: 165, atMs: 1000 }, peakG: 0.78,
            },
        };
        const checkClear = (label) => {
            let below = 0, lit = 0;
            for (let y = 0; y < cv.h; y++) {
                for (let x = 0; x < cv.w; x++) {
                    const a = cv.d[(y * cv.w + x) * 4 + 3];
                    if (a > 0) {
                        lit++;
                        if (y >= 456) below++;
                    }
                }
            }
            assert(lit > 6000, label + ' must draw rich non-empty content, got ' + lit);
            assert.strictEqual(below, 0, label + ' must keep ry >= 456 completely clear above locked page dots, got ' + below);
        };

        // Sport Red (torque bar y=224..233 must render crimson-red pixels!)
        r._paintRightPerformance(cv, baseT, { vehicleType: 'phev', isEv: false, isCold: false, brakeHeatPct: 28 }, unitsMod.US_PRESET, 75);
        checkClear('Performance Sport');
        let sportRedBar = 0;
        for (let y = 224; y <= 233; y++) {
            for (let x = 26; x <= 280; x++) {
                const o = (y * cv.w + x) * 4;
                if (cv.d[o + 3] > 200 && cv.d[o] > 220 && cv.d[o + 2] < 100) sportRedBar++;
            }
        }
        assert(sportRedBar > 600, 'Sport mode torque bar must render crimson-red fill, got ' + sportRedBar);

        // Eco / Pure EV (torque bar y=224..233 must render electric cyan pixels!)
        const evT = Object.assign({}, baseT, {
            driveMode: 'eco', program: 'D', gear: 6, rpm: 0, xdriveFrontPct: 0, roadGripMu: 0.94,
            gearbox: Object.assign({}, baseT.gearbox, { gear: 6, ratioText: '1.00:1', shaftRpm: 1920, shaftSource: 'emotor', inputTorqueNm: 245 }),
        });
        r._paintRightPerformance(cv, evT, { vehicleType: 'phev', isEv: true, isCold: false, brakeHeatPct: 12 }, unitsMod.METRIC_PRESET, 75);
        checkClear('Performance EV/Eco (RWD Grip)');
        let ecoCyanBar = 0;
        for (let y = 224; y <= 233; y++) {
            for (let x = 26; x <= 220; x++) {
                const o = (y * cv.w + x) * 4;
                if (cv.d[o + 3] > 200 && cv.d[o + 2] > 220 && cv.d[o] < 100) ecoCyanBar++;
            }
        }
        assert(ecoCyanBar > 600, 'Eco/EV mode torque bar must render cyan fill, got ' + ecoCyanBar);

        // Non-xDrive without roadGripMu falls back to live Throttle % bar (0% = empty track, 68% = active crimson bar)
        const rwdNoGrip = Object.assign({}, baseT, { xdriveFrontPct: 0, roadGripMu: null, pedalPct: 0 });
        r._paintRightPerformance(cv, rwdNoGrip, { vehicleType: 'phev', isEv: false, isCold: false, brakeHeatPct: 14 }, unitsMod.US_PRESET, 75);
        checkClear('Performance RWD Throttle 0%');
        let pedLit0 = 0;
        for (let y = 342; y <= 350; y++) {
            for (let x = 232; x <= 394; x++) {
                const o = (y * cv.w + x) * 4;
                if (cv.d[o + 3] > 200 && cv.d[o] > 200 && cv.d[o + 2] < 100) pedLit0++;
            }
        }
        assert.strictEqual(pedLit0, 0, 'RWD fallback must show empty throttle track at 0% pedal (never static RWD 100% bar), got ' + pedLit0);

        r._paintRightPerformance(cv, Object.assign({}, rwdNoGrip, { pedalPct: 68 }), { vehicleType: 'phev', isEv: false, isCold: false, brakeHeatPct: 14 }, unitsMod.US_PRESET, 75);
        let pedLit68 = 0;
        for (let y = 342; y <= 350; y++) {
            for (let x = 232; x <= 394; x++) {
                const o = (y * cv.w + x) * 4;
                if (cv.d[o + 3] > 200 && cv.d[o] > 200 && cv.d[o + 2] < 100) pedLit68++;
            }
        }
        assert(pedLit68 > 400, 'RWD fallback must illuminate live throttle bar at 68% pedal, got ' + pedLit68);

        // Cold Start Warm-Up (icy-blue ceiling in top pocket) + ICE turbo pushing hard (Boost + Caliper + Slip)
        r._paintRightPerformance(cv, Object.assign({}, baseT, { driveMode: 'comfort', oilTempC: 44, gearboxOilC: 36 }),
            { vehicleType: 'ice', isEv: false, isCold: true, coldCeilingRpm: 3500, brakeHeatPct: 4 }, unitsMod.US_PRESET, 75);
        checkClear('Performance Cold Warm-Up');

        r._paintRightPerformance(cv, Object.assign({}, baseT, {
            driveMode: 'sport', boostBar: 1.2, brakeBar: 44, frictionG: 0.45, oilTempC: 122, gearboxOilC: 108,
            gearbox: Object.assign({}, baseT.gearbox, { clutchState: 'slip', slipRpm: 190 }),
        }), { vehicleType: 'ice', isEv: false, isCold: false, brakeHeatPct: 64 }, unitsMod.US_PRESET, 75);
        checkClear('Performance ICE At-The-Limit');
    });

    await test('MGU Store offline on-unit build contract (mgu-repo.json, standalone mgu_build.py, upstream.json & Node 8 guard)', async () => {
        const crypto = require('crypto');
        const cp = require('child_process');
        const sha256 = (fp) => crypto.createHash('sha256').update(fs.readFileSync(fp)).digest('hex');

        // 1. mgu-repo.json must declare a self-contained offline build with zero network access
        const repoCfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'mgu-repo.json'), 'utf8'));
        assert.strictEqual(repoCfg.schema, 1);
        const buildCfg = repoCfg.apps && repoCfg.apps.build;
        assert(buildCfg && buildCfg.python === 'scripts/mgu_build.py', 'mgu-repo.json must use scripts/mgu_build.py');
        assert(fs.existsSync(path.join(ROOT, buildCfg.python)), 'scripts/mgu_build.py must exist in repo');
        assert(!buildCfg.network, 'mgu-repo.json must NOT require network for self-contained offline builds');
        assert(Array.isArray(buildCfg.args) && buildCfg.args.includes('--omit-sdk') && buildCfg.args.includes('{id}'),
            'mgu-repo.json args must pass --omit-sdk and {id}');
        assert(Array.isArray(buildCfg.shared) && buildCfg.shared.includes('scripts/permissions.json') &&
            buildCfg.shared.includes('scripts/oapgen') && buildCfg.shared.includes('LICENSE'),
            'mgu-repo.json shared must include scripts/permissions.json, scripts/oapgen, and LICENSE');
        buildCfg.shared.forEach((rel) => {
            assert(fs.existsSync(path.join(ROOT, ...rel.split('/'))), 'mgu-repo.json shared path missing: ' + rel);
        });

        // 2. upstream.json provenance hashes must match all vendored files on disk
        const upstreamManifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'upstream.json'), 'utf8'));
        assert.strictEqual(upstreamManifest.schema, 1);
        assert(Array.isArray(upstreamManifest.vendored) && upstreamManifest.vendored.length >= 10);
        upstreamManifest.vendored.forEach((ent) => {
            const absPath = path.join(ROOT, ...ent.localPath.split('/'));
            assert(fs.existsSync(absPath), 'vendored upstream file missing: ' + ent.localPath);
            assert.strictEqual(sha256(absPath), ent.sha256,
                'upstream.json sha256 mismatch for ' + ent.localPath + ' — update via scripts/upstream.py');
        });

        // 2b. Verify truly isolated offline MGU Store on-unit build (copy ONLY app + build script + shared paths)
        const isoDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cm-mgu-offline-'));
        const copyTree = (srcPath, dstPath) => {
            const st = fs.statSync(srcPath);
            if (st.isDirectory()) {
                fs.mkdirSync(dstPath, { recursive: true });
                fs.readdirSync(srcPath).forEach((entry) => {
                    copyTree(path.join(srcPath, entry), path.join(dstPath, entry));
                });
            } else {
                fs.mkdirSync(path.dirname(dstPath), { recursive: true });
                fs.copyFileSync(srcPath, dstPath);
            }
        };
        try {
            copyTree(APP_DIR, path.join(isoDir, 'apps', 'cluster_metrics'));
            copyTree(path.join(ROOT, buildCfg.python), path.join(isoDir, buildCfg.python));
            buildCfg.shared.forEach((rel) => copyTree(path.join(ROOT, ...rel.split('/')), path.join(isoDir, ...rel.split('/'))));
            cp.execFileSync('python3', [buildCfg.python, '--omit-sdk', 'cluster_metrics'], {
                cwd: isoDir,
                env: Object.assign({}, process.env, { MGU_OUT: '1' }),
                stdio: ['ignore', 'pipe', 'pipe'],
            });
            const ver = JSON.parse(fs.readFileSync(path.join(APP_DIR, 'app.json'), 'utf8')).version;
            const isoTgz = path.join(isoDir, 'dist', 'cluster_metrics@' + ver + '.tgz');
            assert(fs.existsSync(isoTgz), 'isolated offline MGU Store build must emit .tgz');
            assert(!fs.existsSync(path.join(isoDir, 'dist', 'cluster_metrics')), 'MGU_OUT build must clean staging tree');
        } finally {
            const rmTree = (p) => {
                if (!fs.existsSync(p)) return;
                if (fs.statSync(p).isDirectory()) {
                    fs.readdirSync(p).forEach((e) => rmTree(path.join(p, e)));
                    fs.rmdirSync(p);
                } else {
                    fs.unlinkSync(p);
                }
            };
            rmTree(isoDir);
        }

        // 3. Node 8.16.2 compatibility guard across lib/**/*.js, scripts/oapgen/gen.js, and staged package JS
        const builtJsDir = path.join(ROOT, 'dist', 'cluster_metrics', 'source', 'javascript');
        if (fs.existsSync(builtJsDir)) {
            assert(!fs.existsSync(path.join(builtJsDir, 'kit')), 'built package must not bundle dead kit/ directory');
        }
        const node8Files = [];
        const collectJs = (dir, prefix) => {
            if (!fs.existsSync(dir)) return;
            fs.readdirSync(dir).forEach((entry) => {
                const full = path.join(dir, entry);
                const st = fs.statSync(full);
                if (st.isDirectory()) collectJs(full, prefix + entry + '/');
                else if (entry.endsWith('.js')) node8Files.push([prefix + entry, full]);
            });
        };
        collectJs(path.join(APP_DIR, 'lib'), 'lib/');
        node8Files.push(['scripts/oapgen/gen.js', path.join(ROOT, 'scripts', 'oapgen', 'gen.js')]);
        node8Files.forEach((pair) => {
            const label = pair[0], fp = pair[1];
            const src = fs.readFileSync(fp, 'utf8');
            new vm.Script(src, { filename: label });
            const codeNoComments = src.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/.*$/gm, ' ');
            assert(!/\\[pP]\{/.test(codeNoComments), label + ' uses Node 10+ RegExp Unicode property escape');
            assert(!/\(\?<(?![=!])[A-Za-z_$]/.test(codeNoComments), label + ' uses Node 10+ RegExp named capture group');
            assert(!/\bcatch\s*\{/.test(codeNoComments), label + ' uses Node 10.3+ optional catch binding');
            const stripped = stripCommentsAndStrings(src);
            assert(!/\?\.(?!\d)/.test(stripped), label + ' uses forbidden optional chaining ?.');
            assert(!/\?\?/.test(stripped), label + ' uses forbidden nullish coalescing ??');
            assert(!/\.finally\s*\(/.test(stripped), label + ' uses Node 10+ Promise.prototype.finally');
            assert(!/Object\.fromEntries\b/.test(stripped), label + ' uses Node 12+ Object.fromEntries');
            assert(!/\.(?:flat|flatMap)\s*\(/.test(stripped), label + ' uses Node 11+ Array.flat/flatMap');
            assert(!/mkdirSync\s*\([^;\n]*recursive/.test(stripped), label + ' uses Node 10.12+ mkdirSync recursive');
            assert(!/\bfs\.(?:rmSync|promises)\b/.test(stripped), label + ' uses Node 10+/14+ fs.rmSync/promises');
        });

        // 4. ReadOnlyDiag sleep-guard & vehicleConditionNoCrc lock/wake check
        const { ReadOnlyDiag } = require(path.join(APP_DIR, 'lib', 'upstream', 'readonly-diag'));
        const watches = {};
        const roSig = {
            calls: 0,
            proxy: async () => ({}),
            on: async () => {},
            onAvailable: async (_p, fn) => fn(true),
            call: async () => { roSig.calls++; return 'NO_ERROR'; },
            watch: async (iface, inst, handlers) => { watches[iface + '@' + inst] = handlers; return { shutdown() {} }; },
        };
        const roLog = { info() {}, warn() {}, error() {} };
        const realNow = Date.now;
        let fakeNow = realNow();
        Date.now = () => fakeNow;
        try {
            const ro = await new ReadOnlyDiag(roSig, roLog, { gapMs: 1, silentAfter: 3 }).init();
            watches['de.bmw.infrastructure.VehicleCondition@1'].vehicleConditionNoCrc({ statusConditionVehicle: 'STANDFUNKTIONEN_KUNDE_NICHT_IM_FZG' });
            fakeNow += 61000;
            assert.strictEqual(ro.parked, true, 'ReadOnlyDiag.parked must activate after 60s on vehicleConditionNoCrc');
            for (let i = 0; i < 5; i++) await ro.read(0x07, 0x4304, 10);
            assert.strictEqual(ro.stats.sent, 0, 'sleep-guard holds must not increment ReadOnlyDiag stats.sent');
            assert.strictEqual(ro.stats.missed, 0, 'sleep-guard holds must not increment ReadOnlyDiag stats.missed');
            assert.strictEqual(ro.silent(0x07), false, 'sleep-guard holds must never mark healthy ECUs silent');
        } finally {
            Date.now = realNow;
        }
    });

    /* 29. v0.9.9: Album art anti-wipe protection on BMW MGU track switches, empty getValue polls, multi-chunk & CarPlay COVER_FILE */
    await test('Health & TPMS widgets render abstract top-down vehicle schematic cleanly with clear front/rear cues and safe bounds', () => {
        const { getCarTopSchematic, CAR_SCHEMATIC_W, CAR_SCHEMATIC_H } = require(path.join(APP_DIR, 'car_schematic'));
        const sprite = getCarTopSchematic();
        assert(sprite && sprite.d && sprite.d.length === CAR_SCHEMATIC_W * CAR_SCHEMATIC_H * 4, 'car_schematic must render full RGBA buffer');
        assert.strictEqual(sprite.w, 108);
        assert.strictEqual(sprite.h, 216);
        assert.strictEqual(getCarTopSchematic(), sprite, 'getCarTopSchematic must cache rendered schematic across frames');

        // Transparent exterior corners + solid interior roof canopy
        const alphaAt = (x, y) => sprite.d[(y * sprite.w + x) * 4 + 3];
        assert.strictEqual(alphaAt(0, 0), 0, 'top-left corner must be transparent');
        assert.strictEqual(alphaAt(sprite.w - 1, 0), 0, 'top-right corner must be transparent');
        assert.strictEqual(alphaAt(0, sprite.h - 1), 0, 'bottom-left corner must be transparent');
        assert.strictEqual(alphaAt(sprite.w - 1, sprite.h - 1), 0, 'bottom-right corner must be transparent');
        assert(alphaAt(54, 120) >= 235, 'center roof of abstract vehicle schematic must be opaque');

        // Verify distinct visual front (cool-white headlight arcs at nose) vs rear (crimson taillight arcs at tail)
        let brightFront = 0;
        for (let y = 6; y <= 30; y++) {
            for (let x = 10; x < sprite.w - 10; x++) {
                const o = (y * sprite.w + x) * 4;
                if (sprite.d[o + 3] > 200 && sprite.d[o] > 195 && sprite.d[o + 1] > 205 && sprite.d[o + 2] > 215) brightFront++;
            }
        }
        let redRear = 0;
        for (let y = sprite.h - 28; y < sprite.h - 4; y++) {
            for (let x = 10; x < sprite.w - 10; x++) {
                const o = (y * sprite.w + x) * 4;
                if (sprite.d[o + 3] > 200 && sprite.d[o] > 140 && sprite.d[o] > sprite.d[o + 1] * 2.0 && sprite.d[o] > sprite.d[o + 2] * 2.0) redRear++;
            }
        }
        assert(brightFront >= 35, 'front nose must show bright cool-white headlight cues (got ' + brightFront + ')');
        assert(redRear >= 25, 'rear tail must show distinct red taillight cues (got ' + redRear + ')');

        const { OverlayRenderer: HealthRenderer, RIGHT_WIDGET_BASE: RW_BASE } = require(path.join(APP_DIR, 'overlay_renderer'));
        const { Canvas: HealthCanvas } = require(path.join(APP_DIR, 'lib', 'canvas'));
        const r = new HealthRenderer({ log: () => {} });
        const cv = new HealthCanvas(RW_BASE.w, RW_BASE.h);
        const checkBounds = (label) => {
            let belowCut = 0;
            for (let y = 456; y < cv.h; y++) {
                for (let x = 0; x < cv.w; x++) {
                    if (cv.d[(y * cv.w + x) * 4 + 3] > 0) belowCut++;
                }
            }
            assert.strictEqual(belowCut, 0, label + ' must keep y >= 456 completely transparent for page dots');
            assert(cv.d[(224 * cv.w + 212) * 4 + 3] >= 235, label + ' must blit opaque vehicle schematic center at (212, 224)');
        };

        const tpmsNominal = {
            FL: { pressureBar: 2.41, targetBar: 2.41, tempC: 25 },
            FR: { pressureBar: 2.41, targetBar: 2.41, tempC: 25 },
            RL: { pressureBar: 2.62, targetBar: 2.62, tempC: 24 },
            RR: { pressureBar: 2.62, targetBar: 2.62, tempC: 24 },
        };
        // 1. Nominal PHEV health: top-left CHECK pocket stays calm/empty, and healthy wheels stay monochrome (no neon cyan!)
        r._paintRightHealth(cv, { v12: 14.2, soc12: 88, hvVolts: 364, battTempC: 31, gearboxOilC: 90, tpms: tpmsNominal },
            { vehicleType: 'phev' }, unitsMod.US_PRESET);
        checkBounds('Health PHEV Nominal');
        let greenAllOkPx = 0;
        for (let y = 76; y <= 98; y++) {
            for (let x = 20; x <= 115; x++) {
                const o = (y * cv.w + x) * 4;
                if (cv.d[o + 3] > 200 && cv.d[o + 1] > 180 && cv.d[o] < 100) greenAllOkPx++;
            }
        }
        assert.strictEqual(greenAllOkPx, 0, 'nominal Health view must omit redundant green ALL OK badge');
        let neonCyanWheelPx = 0;
        for (let y = 132; y <= 172; y++) {
            for (let x = 160; x <= 176; x++) {
                const o = (y * cv.w + x) * 4;
                if (cv.d[o + 3] > 200 && cv.d[o + 2] > 220 && cv.d[o] < 90) neonCyanWheelPx++;
            }
        }
        assert.strictEqual(neonCyanWheelPx, 0, 'healthy wheel indicators must stay calm monochrome (no neon cyan)');

        // 2. Low-tire warning PHEV health: amber CHECK dot & warning glow appear
        r._paintRightHealth(cv, {
            v12: 14.1, soc12: 86, hvVolts: 362, battTempC: 30, gearboxOilC: 88,
            tpms: Object.assign({}, tpmsNominal, { FL: { pressureBar: 1.93, targetBar: 2.41, tempC: 27 } }),
        }, { vehicleType: 'phev' }, unitsMod.US_PRESET);
        checkBounds('Health PHEV Tire Warning');
        let amberCheckPx = 0;
        for (let y = 76; y <= 98; y++) {
            for (let x = 20; x <= 115; x++) {
                const o = (y * cv.w + x) * 4;
                if (cv.d[o + 3] > 200 && cv.d[o] > 220 && cv.d[o + 1] > 140 && cv.d[o + 2] < 110) amberCheckPx++;
            }
        }
        assert(amberCheckPx >= 25, 'Health view with low tire must surface amber CHECK badge in top-left pocket');

        // 3. ICE metric health + parked no-TPMS fallback
        r._paintRightHealth(cv, { v12: 13.9, soc12: 92, oilTempC: 58, gearboxOilC: 72, tpms: tpmsNominal },
            { vehicleType: 'ice' }, unitsMod.METRIC_PRESET);
        checkBounds('Health ICE Metric');
        r._paintRightHealth(cv, { v12: 12.6, soc12: 80, hvVolts: 360 }, { vehicleType: 'phev' }, unitsMod.US_PRESET);
        checkBounds('Health Parked No-TPMS');

        // 4. Critical TPMS alert view shares identical schematic anchor and safe bottom
        r._paintRightTpmsAlerts(cv, {
            tpms: Object.assign({}, tpmsNominal, { FL: { pressureBar: 1.31, targetBar: 2.41, tempC: 32 } }),
        }, { id: 'tpms', severity: 'red', corner: 'FL', title: 'FRONT LEFT TIRE LOW', detail: '19 psi (target 35 psi)' },
        unitsMod.US_PRESET, {});
        checkBounds('TPMS Critical Alert');
    });

    await test('HUD special-lane badges (HOV, BUS, BIKE, SCOOTER, TOLL_*) render across straight, turn, combo, hard-turn, standalone, and stacked rows', () => {
        const {
            NW,
            NH,
            drawHudNav,
            drawBoldLaneArrows,
            hasSpecialLaneBadge,
            hudNavKey,
        } = require(path.join(APP_DIR, 'hud_nav_renderer'));
        const { Canvas: LaneCanvas } = require(path.join(APP_DIR, 'lib', 'canvas'));

        const BADGES = ['HOV', 'BUS', 'BIKE', 'SCOOTER', 'TOLL_ETC', 'TOLL_CASH', 'TOLL_ETC_CASH'];
        BADGES.forEach((b) => assert.strictEqual(hasSpecialLaneBadge(b), true, b + ' must be recognized as special lane badge'));
        ['NONE', 'ELLIPSIS', 'BLOCKED', '', null, undefined].forEach((b) => {
            assert.strictEqual(hasSpecialLaneBadge(b), false, String(b) + ' must not be treated as special lane badge');
        });

        const COL = [245, 249, 255, 255];
        const DIM = [96, 126, 158, 255];
        const cellW = 42, cellH = 54, W = 72, H = 72, cx = 36, cy = 36;
        const renderCell = (lane) => {
            const cv = new LaneCanvas(W, H);
            drawBoldLaneArrows(cv, lane, cx, cy, cellW, cellH, COL, DIM);
            return cv;
        };
        const countLit = (cv, x0, y0, x1, y1) => {
            let n = 0;
            for (let y = Math.max(0, Math.floor(y0)); y <= Math.min(cv.h - 1, Math.ceil(y1)); y++) {
                for (let x = Math.max(0, Math.floor(x0)); x <= Math.min(cv.w - 1, Math.ceil(x1)); x++) {
                    if (cv.d[(y * cv.w + x) * 4 + 3] > 60) n++;
                }
            }
            return n;
        };
        const diffPixels = (a, b, x0, y0, x1, y1) => {
            let n = 0;
            for (let y = Math.max(0, Math.floor(y0)); y <= Math.min(a.h - 1, Math.ceil(y1)); y++) {
                for (let x = Math.max(0, Math.floor(x0)); x <= Math.min(a.w - 1, Math.ceil(x1)); x++) {
                    const o = (y * a.w + x) * 4;
                    if (Math.abs(a.d[o + 3] - b.d[o + 3]) > 40) n++;
                }
            }
            return n;
        };

        // 1. Straight HOV lane: shorter upper arrow + hollow diamond below (regression for old !hasArrows bypass)
        const regularStr = renderCell({ follow: 'STRAIGHT_ON', follows: ['STRAIGHT_ON'], others: [], hi: true, info: 'NONE' });
        const hovStr = renderCell({ follow: 'STRAIGHT_ON', follows: ['STRAIGHT_ON'], others: [], hi: true, info: 'HOV' });
        assert(Buffer.compare(Buffer.from(regularStr.d), Buffer.from(hovStr.d)) !== 0, 'HOV straight lane must differ from regular straight lane');
        assert(countLit(hovStr, cx - 14, cy - 28, cx + 14, cy - 2) >= 60, 'HOV straight lane must keep upper straight arrow visible');
        assert(countLit(hovStr, cx - 12, cy + 5, cx + 12, cy + 28) >= 24, 'HOV straight lane must draw diamond below arrow');
        // Center of hollow diamond at (cx, cy + 21*s) where s = min(54/78, 42/60) = 0.6923 -> y = 36 + 14.5 = 50..51 must stay hollow
        const sCell = Math.min(cellH / 78, cellW / 60);
        const dCy = Math.round(cy + 21 * sCell);
        assert(hovStr.d[(dCy * W + cx) * 4 + 3] < 40, 'HOV diamond interior must remain hollow');

        // 2. One-sided 90/45 turns & combos tuck badge on the turning side beside the stem
        const leftReg = renderCell({ follow: 'LEFT', follows: ['LEFT'], others: [], hi: true, info: 'NONE' });
        const leftHov = renderCell({ follow: 'LEFT', follows: ['LEFT'], others: [], hi: true, info: 'HOV' });
        assert(diffPixels(leftReg, leftHov, cx - 18, cy + 2, cx - 1, cy + 26) >= 18,
            'HOV LEFT turn must tuck diamond into the left-side pocket below the turn arm');

        const rightReg = renderCell({ follow: 'SLIGHT_RIGHT', follows: ['SLIGHT_RIGHT'], others: [], hi: true, info: 'NONE' });
        const rightHov = renderCell({ follow: 'SLIGHT_RIGHT', follows: ['SLIGHT_RIGHT'], others: [], hi: true, info: 'HOV' });
        assert(diffPixels(rightReg, rightHov, cx + 1, cy + 2, cx + 18, cy + 26) >= 18,
            'HOV SLIGHT_RIGHT turn must tuck diamond into the right-side pocket beside the stem');

        const comboReg = renderCell({ follow: 'RIGHT', follows: ['RIGHT', 'STRAIGHT_ON'], others: [], hi: true, info: 'NONE' });
        const comboHov = renderCell({ follow: 'RIGHT', follows: ['RIGHT', 'STRAIGHT_ON'], others: [], hi: true, info: 'HOV' });
        assert(diffPixels(comboReg, comboHov, cx + 1, cy + 4, cx + 19, cy + 27) >= 18,
            'HOV STRAIGHT+RIGHT combo must tuck diamond below the right branch');

        // 3. Hard turn / U-turn lifts arrow and centers compact diamond cleanly below
        const hardReg = renderCell({ follow: 'HARD_LEFT', follows: ['HARD_LEFT'], others: [], hi: true, info: 'NONE' });
        const hardHov = renderCell({ follow: 'HARD_LEFT', follows: ['HARD_LEFT'], others: [], hi: true, info: 'HOV' });
        assert(diffPixels(hardReg, hardHov, cx - 12, cy + 8, cx + 12, cy + 28) >= 16,
            'HOV HARD_LEFT must place diamond cleanly below lifted turn arrow');

        // 4. All international special-lane badges render non-empty, bounded, and distinct glyphs (both standalone & with straight arrow)
        const straightBufs = {};
        BADGES.forEach((badge) => {
            const solo = renderCell({ follow: 'NONE', follows: [], others: [], hi: true, info: badge });
            assert(countLit(solo, cx - 18, cy - 22, cx + 18, cy + 22) >= 24, badge + ' standalone badge must render crisp pixels');
            // Must stay within lane divider clearance
            assert.strictEqual(countLit(solo, 0, 0, cx - cellW / 2 - 2, H - 1), 0, badge + ' standalone must not overflow left lane divider');
            assert.strictEqual(countLit(solo, cx + cellW / 2 + 2, 0, W - 1, H - 1), 0, badge + ' standalone must not overflow right lane divider');

            const withStr = renderCell({ follow: 'STRAIGHT_ON', follows: ['STRAIGHT_ON'], others: [], hi: true, info: badge });
            assert(Buffer.compare(Buffer.from(regularStr.d), Buffer.from(withStr.d)) !== 0,
                badge + ' straight lane must render visibly different from regular straight lane');
            straightBufs[badge] = Buffer.from(withStr.d);
        });
        // Distinct badge designs (BIKE and SCOOTER intentionally share the universal bicycle silhouette)
        const distinctSet = ['HOV', 'BUS', 'BIKE', 'TOLL_ETC', 'TOLL_CASH', 'TOLL_ETC_CASH'];
        for (let i = 0; i < distinctSet.length; i++) {
            for (let j = i + 1; j < distinctSet.length; j++) {
                assert(Buffer.compare(straightBufs[distinctSet[i]], straightBufs[distinctSet[j]]) !== 0,
                    distinctSet[i] + ' and ' + distinctSet[j] + ' must render distinct pictograms');
            }
        }

        // 5. Full drawHudNav integration + stacked upper HOV row + hudNavKey cache invalidation
        const mkNav = (infoPrimary, infoNext) => ({
            kind: 'branch', dir: 'HIGHWAY_OUT_RIGHT', dist: '0.4', unit: 'mi',
            exitBadge: '20', road: 'Page Mill Rd',
            lanes: {
                lanes: [
                    { follow: 'NONE', follows: [], others: ['STRAIGHT_ON'], hi: false, info: infoPrimary },
                    { follow: 'STRAIGHT_ON', follows: ['STRAIGHT_ON'], others: [], hi: true, info: 'NONE' },
                    { follow: 'SLIGHT_RIGHT', follows: ['SLIGHT_RIGHT'], others: [], hi: true, info: 'NONE' },
                ],
                markers: ['SOLID', 'SOLID', 'DASHED', 'SOLID'],
                carPos: 1,
                next: {
                    lanes: [
                        { follow: 'NONE', follows: [], others: ['STRAIGHT_ON'], hi: false, info: infoNext },
                        { follow: 'NONE', follows: [], others: ['STRAIGHT_ON'], hi: false, info: 'NONE' },
                        { follow: 'RIGHT', follows: ['RIGHT'], others: [], hi: true, info: 'NONE' },
                    ],
                    markers: ['SOLID', 'SOLID', 'DASHED', 'SOLID'],
                },
            },
        });
        const navPlain = mkNav('NONE', 'NONE');
        const navHov = mkNav('HOV', 'HOV');
        assert.notStrictEqual(hudNavKey(navPlain), hudNavKey(navHov), 'hudNavKey must invalidate when lane info changes to HOV');
        const cvPlain = new LaneCanvas(NW, NH);
        const cvHov = new LaneCanvas(NW, NH);
        drawHudNav(cvPlain, navPlain);
        drawHudNav(cvHov, navHov);
        assert(diffPixels(cvPlain, cvHov, 40, 175, 130, 226) >= 20, 'primary foreground HOV lane must render diamond in drawHudNav');
        assert(diffPixels(cvPlain, cvHov, 60, 136, 130, 172) >= 12, 'stacked upper HOV lane must render compact diamond in drawHudNav');

        // 6. nav_tracker.decodeLanes decodes both numeric & string AdditionalLaneInfo values cleanly
        const { decodeLanes } = require(path.join(APP_DIR, 'nav_tracker'));
        const decLanes = decodeLanes({
            carPositionLaneIndex: 1,
            rows: [{
                uid: 'hov-test',
                recommendedCarPositionLaneIndex: 1,
                laneMarkers: ['SOLID', 'SOLID', 'DASHED', 'SOLID'],
                lanes: [
                    { directionToFollow: 'NONE', otherDirections: ['STRAIGHT_ON'], isHighlighted: false, additionalLaneInfo: 3 },
                    { directionToFollow: 'STRAIGHT_ON', otherDirections: [], isHighlighted: true, additionalLaneInfo: 'BUS' },
                    { directionToFollow: 'RIGHT', otherDirections: [], isHighlighted: true, additionalLaneInfo: 6 },
                ],
            }],
        });
        assert(decLanes && decLanes.lanes && decLanes.lanes.length === 3, 'decodeLanes must expose decoded lane row');
        assert.deepStrictEqual(decLanes.lanes.map((l) => l.info), ['HOV', 'BUS', 'TOLL_ETC'],
            'decodeLanes must decode both numeric (3->HOV, 6->TOLL_ETC) and string (BUS) AdditionalLaneInfo values');
    });

    await test('SignalHub watches vehicleConditionNoCrc and pauses eDrive wanted IPC & UDS timers while sleep guard is parked', async () => {
        const tmpWanted = path.join(os.tmpdir(), 'cm-sleep-wanted-' + process.pid + '.json');
        try { fs.unlinkSync(tmpWanted); } catch (e) { /* ignore */ }
        const watched = {};
        let wokeCount = 0;
        const fakeDiag = {
            available: true,
            busy: 0,
            parked: false,
            stats: { sent: 0, replies: 0, missed: 0, blocked: 0 },
            silent: () => false,
            wake: () => { wokeCount++; },
            cancel: () => {},
            async physical() { fakeDiag.stats.sent++; return null; },
        };
        const hub = new SignalHub({
            log: { info() {}, warn() {}, error() {} },
            spec: JSON.parse(fs.readFileSync(path.join(APP_DIR, 'app.json'), 'utf8')),
            settings: { values: { demo: 'off', vehicle: 'auto' }, get: (k) => (k === 'demo' ? 'off' : (k === 'enabled' ? true : 'auto')) },
            signals: {
                watch: async (iface, _inst, handlers) => { watched[iface] = handlers; return { shutdown() {} }; },
            },
        }, {
            diagLink: fakeDiag,
            ipcDir: path.join(os.tmpdir(), 'nonexistent-ipc-sleep-' + process.pid),
            edriveWantedPath: tmpWanted,
        });
        try {
            hub.start();
            const vc = watched['de.bmw.infrastructure.VehicleCondition'];
            assert(vc && typeof vc.VehicleCondition === 'function' && typeof vc.vehicleConditionNoCrc === 'function',
                'SignalHub must watch both VehicleCondition and vehicleConditionNoCrc');
            try { fs.unlinkSync(tmpWanted); } catch (e) { /* ignore */ }

            // Lock via vehicleConditionNoCrc alone -> carLocked=true, no wanted file written
            vc.vehicleConditionNoCrc({ statusConditionVehicle: 'STANDFUNKTIONEN_KUNDE_NICHT_IM_FZG' });
            assert.strictEqual(hub.live.carLocked, true, 'STANDFUNKTIONEN_KUNDE_NICHT_IM_FZG on vehicleConditionNoCrc must set carLocked=true');
            hub._lastWantedWrite = 0;
            hub._scanIpc();
            assert(!fs.existsSync(tmpWanted), 'must not write /tmp/mgu-edrive-wanted.json while carLocked');

            // Unlock via vehicleConditionNoCrc (WOHNEN), but ReadOnlyDiag.parked=true (head unit screen off) -> still suppressed
            const wokeBefore = wokeCount;
            fakeDiag.parked = true;
            vc.vehicleConditionNoCrc({ statusConditionVehicle: 'WOHNEN' });
            assert.strictEqual(hub.live.carLocked, false, 'WOHNEN on vehicleConditionNoCrc must clear carLocked');
            assert(wokeCount > wokeBefore, 'unlocking via vehicleConditionNoCrc must wake UDS');
            hub._lastWantedWrite = 0;
            hub._scanIpc();
            assert(!fs.existsSync(tmpWanted), 'must not write /tmp/mgu-edrive-wanted.json while ReadOnlyDiag.parked is true');

            // Sleep guard lifts -> wanted file resumes
            fakeDiag.parked = false;
            hub._lastWantedWrite = 0;
            hub._scanIpc();
            assert(fs.existsSync(tmpWanted), 'must resume writing /tmp/mgu-edrive-wanted.json once car and head unit are awake');
        } finally {
            hub.stop();
            try { fs.unlinkSync(tmpWanted); } catch (e) { /* ignore */ }
        }
    });

    await test('i18n.js decodes CommonTypes.Language enums, resolves auto/manual overrides & loads locales.pack + Spanish TTF glyphs', () => {
        const i18n = require(path.join(APP_DIR, 'i18n'));
        const esCat = JSON.parse(fs.readFileSync(path.join(APP_DIR, 'locales', 'es.json'), 'utf8'));

        const spEs = i18n.parseHmiLanguage('SPANISCH');
        assert(spEs && spEs.valid && spEs.locale === 'es-ES' && spEs.sdkFile === 'es_ES' && spEs.appLang === 'es');
        const spMx = i18n.parseHmiLanguage('SPANISCH__US');
        assert(spMx && spMx.valid && spMx.locale === 'es-MX' && spMx.sdkFile === 'es_MX' && spMx.appLang === 'es');
        const spMxNum = i18n.parseHmiLanguage(16);
        assert(spMxNum && spMxNum.valid && spMxNum.enumName === 'SPANISCH__US' && spMxNum.locale === 'es-MX' && spMxNum.appLang === 'es');
        const spMxObj = i18n.parseHmiLanguage({ value: 4 });
        assert(spMxObj && spMxObj.valid && spMxObj.enumName === 'SPANISCH' && spMxObj.sdkFile === 'es_ES');

        const enUk = i18n.parseHmiLanguage('ENGLISCH__UK');
        assert(enUk && enUk.valid && enUk.locale === 'en-GB' && enUk.appLang === 'en');
        const enUs = i18n.parseHmiLanguage('ENGLISCH__US');
        assert(enUs && enUs.valid && enUs.locale === 'en-US' && enUs.appLang === 'en');
        const de = i18n.parseHmiLanguage('DEUTSCH');
        assert(de && de.valid && de.locale === 'de-DE' && de.appLang === 'en');
        const inv = i18n.parseHmiLanguage('KEINE_SPRACHE');
        assert(inv && inv.valid === false && inv.appLang === '');
        assert.strictEqual(i18n.parseHmiLanguage(255).valid, false);

        assert.strictEqual(i18n.resolveLanguage('auto', spMx), 'es');
        assert.strictEqual(i18n.resolveLanguage('auto', enUs), 'en');
        assert.strictEqual(i18n.resolveLanguage('en', spMx), 'en');
        assert.strictEqual(i18n.resolveLanguage('es', enUs), 'es');
        assert.strictEqual(i18n.resolveLanguage('auto', null), 'en');

        assert.strictEqual(i18n.tr('es', 'ov.noMedia', 'No Media Playing'), esCat.runtime['ov.noMedia']);
        assert.strictEqual(i18n.tr('en', 'ov.noMedia', 'No Media Playing'), 'No Media Playing');
        assert.strictEqual(i18n.trRhmi('es', 'Display Language'), esCat.rhmi['Display Language']);

        const dWait = i18n.formatDiagLanguage(null, 'auto', 'en');
        assert(dWait.title.includes('Display Language') && dWait.detail.includes('Waiting for HMIContext'));
        const dMx = i18n.formatDiagLanguage(Object.assign({ source: 'HMIContext' }, spMx), 'auto', 'es');
        assert(dMx.detail.includes('SPANISCH__US -> es-MX') && dMx.detail.includes('HMIContext'));

        // Built locales/es.json loads directly & matches source locales/es.json (no locales.pack / kit/pack needed)
        const builtJsDir = path.join(ROOT, 'dist', 'cluster_metrics', 'source', 'javascript');
        const builtEsPath = path.join(builtJsDir, 'locales', 'es.json');
        assert(fs.existsSync(builtEsPath), 'built javascript/locales/es.json must exist');
        assert(!fs.existsSync(path.join(builtJsDir, 'locales.pack')), 'built package must not ship redundant locales.pack');
        const packedEs = JSON.parse(fs.readFileSync(builtEsPath, 'utf8'));
        assert.deepStrictEqual(packedEs, esCat, 'built locales/es.json must equal apps/cluster_metrics/locales/es.json');

        // Bundled latin_auto.pack TTF supports every Spanish diacritic/punctuation natively (zero new fonts added)
        const packBuf = fs.readFileSync(path.join(APP_DIR, 'latin_auto.pack'));
        assert.strictEqual(packBuf.toString('ascii', 0, 5), 'LAUT1');
        const ttf = require(path.join(APP_DIR, 'bmw_font')).parseTtf(zlib.inflateSync(packBuf.slice(12)));
        assert(ttf, 'latin_auto.pack must decode as valid TTF');
        const esChars = 'áéíóúüñÁÉÍÓÚÜÑ¿¡°';
        for (let i = 0; i < esChars.length; i++) {
            const cp = esChars.charCodeAt(i);
            assert(ttf.cmapLookup(cp) !== 0, 'latin_auto.pack missing native TTF glyph for U+' + cp.toString(16));
        }
        assert.deepStrictEqual(
            fs.readdirSync(path.join(APP_DIR)).filter((f) => /\.(ttf|otf|pack)$/i.test(f)).sort(),
            ['cjk_gothic.pack', 'latin_auto.pack'],
            'cluster_metrics must not ship extra font files beyond existing bundled packs'
        );
    });

    await test('Built multilingual package ships es_ES.json & es_MX.json with identical StringIds (<= 1024) and compact size inside .tgz', () => {
        const spec = JSON.parse(fs.readFileSync(path.join(APP_DIR, 'app.json'), 'utf8'));
        assert(!/-\w+\.\d+$/.test(spec.version), 'multilingual MGU Store version must remain plain x.y.z semver: ' + spec.version);
        const esCat = JSON.parse(fs.readFileSync(path.join(APP_DIR, 'locales', 'es.json'), 'utf8'));
        const distStage = path.join(ROOT, 'dist', 'cluster_metrics');
        const enStrings = JSON.parse(fs.readFileSync(path.join(distStage, 'rhmiData', 'strings', 'en_GB.json'), 'utf8'));
        const esEsStrings = JSON.parse(fs.readFileSync(path.join(distStage, 'rhmiData', 'strings', 'es_ES.json'), 'utf8'));
        const esMxStrings = JSON.parse(fs.readFileSync(path.join(distStage, 'rhmiData', 'strings', 'es_MX.json'), 'utf8'));
        const enPkgTexts = JSON.parse(fs.readFileSync(path.join(distStage, 'source', 'rhmiData', 'variantGroups', 'Common', 'texts', 'en_GB.json'), 'utf8'));
        const esEsPkgTexts = JSON.parse(fs.readFileSync(path.join(distStage, 'source', 'rhmiData', 'variantGroups', 'Common', 'texts', 'es_ES.json'), 'utf8'));
        const esMxPkgTexts = JSON.parse(fs.readFileSync(path.join(distStage, 'source', 'rhmiData', 'variantGroups', 'Common', 'texts', 'es_MX.json'), 'utf8'));

        const enKeys = Object.keys(enStrings).sort();
        assert(enKeys.length <= 1024, 'RHMI StringId table exceeds 1024 limit: ' + enKeys.length);
        assert.deepStrictEqual(Object.keys(esEsStrings).sort(), enKeys, 'es_ES strings keys must match en_GB');
        assert.deepStrictEqual(Object.keys(esMxStrings).sort(), enKeys, 'es_MX strings keys must match en_GB');
        assert.deepStrictEqual(esEsPkgTexts, esEsStrings, 'package variantGroups es_ES must match installed rhmiData');
        assert.deepStrictEqual(esMxPkgTexts, esMxStrings, 'package variantGroups es_MX must match installed rhmiData');
        assert.deepStrictEqual(Object.keys(enPkgTexts).sort(), enKeys);

        // Every non-empty non-offset string has Spanish translation matching locales/es.json
        for (let i = 0; i < enKeys.length; i++) {
            const k = enKeys[i];
            if (k.indexOf('SID_CN_DYNAMIC_') === 0 || !enStrings[k]) continue;
            if (/^-?\d+\s*px$/i.test(enStrings[k])) continue;
            assert(Object.prototype.hasOwnProperty.call(esCat.rhmi, enStrings[k]),
                'Missing Spanish rhmi translation for app.json string: ' + JSON.stringify(enStrings[k]));
            assert.strictEqual(esEsStrings[k], esCat.rhmi[enStrings[k]]);
            assert.strictEqual(esMxStrings[k], esCat.rhmi[enStrings[k]]);
        }

        // Verify .tgz archive itself (what MGU Store installs) carries es_ES.json, es_MX.json, locales.pack & fits << 20 MB maxDiskUsage
        const tgzPath = path.join(ROOT, 'dist', 'cluster_metrics@' + spec.version + '.tgz');
        assert(fs.existsSync(tgzPath), 'Expected MGU Store archive: ' + tgzPath);
        const tarBuf = zlib.gunzipSync(fs.readFileSync(tgzPath));
        const entries = Object.create(null);
        let extractedBytes = 0;
        let off = 0;
        while (off + 512 <= tarBuf.length) {
            const hdr = tarBuf.subarray(off, off + 512);
            if (hdr.every((b) => b === 0)) break;
            const rawName = hdr.subarray(0, 100).toString('utf8').replace(/\0.*$/, '');
            const prefix = hdr.subarray(345, 500).toString('utf8').replace(/\0.*$/, '');
            const fullName = prefix ? (prefix + '/' + rawName) : rawName;
            const sizeStr = hdr.subarray(124, 136).toString('utf8').replace(/\0.*$/, '').trim();
            const size = sizeStr ? parseInt(sizeStr, 8) : 0;
            const typeFlag = String.fromCharCode(hdr[156] || 48);
            off += 512;
            const data = tarBuf.subarray(off, off + size);
            off += Math.ceil(size / 512) * 512;
            if (typeFlag === '0' || typeFlag === '\0') {
                extractedBytes += size;
                entries[fullName] = data;
            }
        }
        assert(extractedBytes < 20 * 1024 * 1024, 'Uncompressed .tgz footprint must stay well below 20 MB: ' + extractedBytes);
        assert(entries['package/rhmiData/variantGroups/Common/texts/es_ES.json'], '.tgz must contain es_ES.json');
        assert(entries['package/rhmiData/variantGroups/Common/texts/es_MX.json'], '.tgz must contain es_MX.json');
        assert(entries['package/javascript/locales/es.json'], '.tgz must contain javascript/locales/es.json');
        assert(!entries['package/javascript/locales.pack'], '.tgz must not contain redundant locales.pack');
        assert.deepStrictEqual(
            JSON.parse(entries['package/rhmiData/variantGroups/Common/texts/es_MX.json'].toString('utf8')),
            esMxStrings
        );
    });

    await test('End-to-end hu_mock.js language auto-detection (SPANISCH__US / HMIContext2), live switcher, StringBundle & DIAG_LANG', async () => {
        const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cm-i18n-e2e-'));
        const dataDir = path.join(tmpDir, 'data');
        fs.mkdirSync(dataDir);
        const builtRoot = path.join(ROOT, 'dist', 'cluster_metrics');
        Object.keys(require.cache).forEach((k) => {
            if (k.indexOf(builtRoot) === 0) delete require.cache[k];
        });

        const prevIpc = process.env.CLUSTER_INFO_DIR;
        const prevSock = process.env.CLUSTER_METRICS_SOCKET;
        const prevBench = process.env.CLUSTER_METRICS_BENCH;
        process.env.CLUSTER_INFO_DIR = path.join(tmpDir, 'no-ipc');
        process.env.CLUSTER_METRICS_SOCKET = path.join(tmpDir, 'unused.sock');
        process.env.CLUSTER_METRICS_BENCH = '1';
        const wait = (ms) => new Promise((res) => setTimeout(res, ms));
        const hu = headUnit(builtRoot, {
            live: true, dataDir, sets: { demo: 'on', enabled: true, language: 'auto' },
            log: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
        });
        const cellWrites = {};
        const textWrites = {};
        const bundlePatches = [];
        const origCells = hu.ui.cells;
        const origText = hu.ui.text;
        hu.ui.cells = (n, row, obj) => {
            cellWrites[n + ':' + row] = Object.assign({}, obj);
            return origCells(n, row, obj);
        };
        hu.ui.text = (n, txt, row, cell) => {
            textWrites[n + (row ? (':' + row) : '')] = txt;
            return origText(n, txt, row, cell);
        };
        const origBundle = hu.bundle;
        hu.ui.comp('GENERAL').getStringBundle = () => ({
            setStrings: (patch) => {
                bundlePatches.push(Object.assign({}, patch));
                return origBundle.setStrings(patch);
            },
        });

        try {
            hu.start();
            await wait(120);
            await hu.ui.open('DIAG');
            await wait(40);

            // Initial default before HMIContext arrives: fallback en
            let diagLang = cellWrites['DIAG_LANG:0'];
            assert(diagLang && diagLang.Text2ndRow.includes('Waiting for HMIContext'),
                'Initial DIAG_LANG must report waiting state, got: ' + JSON.stringify(diagLang));

            // Feed North America BMW Spanish (SPANISCH__US -> es-MX) on HMIContext
            hu.feed('de.bmw.infotainment.hmi.hmicontext.HMIContext', 'currentDisplayLanguage', 'SPANISCH__US');
            await wait(60);
            diagLang = cellWrites['DIAG_LANG:0'];
            assert(diagLang && diagLang.Text1stRow.includes('Idioma de pantalla') && diagLang.Text2ndRow.includes('SPANISCH__US -> es-MX'),
                'SPANISCH__US must trigger Spanish DIAG_LANG with es-MX detail, got: ' + JSON.stringify(diagLang));
            assert.strictEqual(textWrites.SET_ENABLED, 'Activar Cluster+',
                'SET_ENABLED button label must switch live to Spanish');
            assert(bundlePatches.some((p) => Object.keys(p).some((k) => p[k] === 'Abajo' || p[k] === 'Idioma')),
                'StringBundle.setStrings must receive Spanish RHMI strings');

            // Fallback to HMIContext2 ('1') when HMIContext yields KEINE_SPRACHE
            hu.feed('de.bmw.infotainment.hmi.hmicontext.HMIContext', 'currentDisplayLanguage', 'KEINE_SPRACHE');
            hu.feed('de.bmw.infotainment.hmi.hmicontext2.HMIContext2', 'currentDisplayLanguage', 4);
            await wait(60);
            diagLang = cellWrites['DIAG_LANG:0'];
            assert(diagLang && diagLang.Text2ndRow.includes('SPANISCH -> es-ES') && diagLang.Text2ndRow.includes('HMIContext2'),
                'HMIContext2 fallback must detect SPANISCH -> es-ES, got: ' + JSON.stringify(diagLang));

            // Manual override to English via SET_LANGUAGE row 1 even while iDrive stays Spanish
            bundlePatches.length = 0;
            hu.ui.comp('SET_LANGUAGE').emit('action', { row: 1 });
            await wait(60);
            assert.strictEqual(hu.settings.get('language'), 'en');
            assert.strictEqual(textWrites.SET_ENABLED, 'Enable Cluster+');
            diagLang = cellWrites['DIAG_LANG:0'];
            assert(diagLang && diagLang.Text1stRow.includes('Display Language (Manual: English)'),
                'Manual EN override must show Manual: English, got: ' + JSON.stringify(diagLang));
            assert(bundlePatches.some((p) => Object.keys(p).some((k) => p[k] === 'Bottom')),
                'Manual EN override must restore English StringBundle entries');

            // Feed car back to ENGLISCH__US, then manually switch SET_LANGUAGE row 2 ('es')
            hu.feed('de.bmw.infotainment.hmi.hmicontext.HMIContext', 'currentDisplayLanguage', 'ENGLISCH__US');
            await wait(40);
            hu.ui.comp('SET_LANGUAGE').emit('action', { row: 2 });
            await wait(60);
            assert.strictEqual(hu.settings.get('language'), 'es');
            assert.strictEqual(textWrites.SET_ENABLED, 'Activar Cluster+');
            diagLang = cellWrites['DIAG_LANG:0'];
            assert(diagLang && diagLang.Text1stRow.includes('Idioma de pantalla (Manual: Español)') && diagLang.Text2ndRow.includes('ENGLISCH__US -> en-US'),
                'Manual ES override must show Español UI while still reporting car ENGLISCH__US -> en-US, got: ' + JSON.stringify(diagLang));

            // Direct runtime dropdown localization: HeaderText + every ItemText must be written via static StringId (0 dynamic slots)
            const ddTarget = hu.ui.comp('SET_GEARSTRIP');
            const ddLang = hu.ui.comp('SET_LANGUAGE');
            assert.strictEqual(ddTarget.cellTypes.HeaderText, 'StringId');
            assert.strictEqual(ddTarget.cellTypes['1:ItemText'], 'StringId');
            assert.strictEqual(ddTarget.resolveCell('HeaderText'), 'Barra de marchas');
            assert.strictEqual(ddTarget.resolveCell('1:ItemText'), 'Arriba del mapa');
            assert.strictEqual(ddLang.resolveCell('HeaderText'), 'Idioma');
            assert.strictEqual(ddLang.resolveCell('0:ItemText'), 'Auto (seguir iDrive)');
            assert.strictEqual(hu.hmiText.slots.size, 0, 'Static dropdown localization must consume 0 dynamic StringId slots');
            assert.strictEqual(hu.settings.item('enabled').label, 'Enable Cluster+',
                'settings.schema English labels must remain immutable');

            // Switch back to English and verify dropdown HeaderText + ItemText restore live
            hu.ui.comp('SET_LANGUAGE').emit('action', { row: 1 });
            await wait(60);
            assert.strictEqual(ddTarget.resolveCell('HeaderText'), 'Gear strip');
            assert.strictEqual(ddTarget.resolveCell('1:ItemText'), 'Top of the map');
            assert.strictEqual(ddLang.resolveCell('HeaderText'), 'Language');
            assert.strictEqual(hu.hmiText.slots.size, 0, 'Restoring English dropdowns must consume 0 dynamic slots');

            // Back to Auto (row 0) follows ENGLISCH__US -> English, then SPANISCH__US -> Spanish
            hu.ui.comp('SET_LANGUAGE').emit('action', { row: 0 });
            await wait(60);
            assert.strictEqual(hu.settings.get('language'), 'auto');
            assert.strictEqual(textWrites.SET_ENABLED, 'Enable Cluster+');
            hu.feed('de.bmw.infotainment.hmi.hmicontext.HMIContext', 'currentDisplayLanguage', 'SPANISCH__US');
            await wait(60);
            assert.strictEqual(textWrites.SET_ENABLED, 'Activar Cluster+');
        } finally {
            try { await hu.stop(); } catch (e) { /* ignore */ }
            if (prevIpc === undefined) delete process.env.CLUSTER_INFO_DIR; else process.env.CLUSTER_INFO_DIR = prevIpc;
            if (prevSock === undefined) delete process.env.CLUSTER_METRICS_SOCKET; else process.env.CLUSTER_METRICS_SOCKET = prevSock;
            if (prevBench === undefined) delete process.env.CLUSTER_METRICS_BENCH; else process.env.CLUSTER_METRICS_BENCH = prevBench;
            try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (e) { /* ignore */ }
        }
    });

    await test('MediaTracker recovers cold-boot cover art when CarPlayMedia queues late or HmiMediaState needs one-shot re-subscribe', async () => {
        const { MediaTracker } = require(path.join(APP_DIR, 'media_tracker'));
        const iconPng = fs.readFileSync(path.join(APP_DIR, 'icon.png'));
        const tmpCover = path.join(os.tmpdir(), 'cm-coldboot-cover-' + process.pid + '.png');
        fs.writeFileSync(tmpCover, iconPng);
        const wait = (ms) => new Promise((r) => setTimeout(r, ms));

        try {
            // Case A: Cold-boot slow-queue CarPlayMedia — HmiMediaState metadata arrives BEFORE CarPlayMedia resolves,
            // mismatch timer fires while CarPlayMedia is still connecting; CarPlayMedia must NOT be killed or excluded!
            const mtA = new MediaTracker();
            let carplayShutdowns = 0;
            let carplayReady = null;
            const ctxA = {
                signals: {
                    watch(iface, inst, handlers) {
                        if (iface.indexOf('HmiMediaState') >= 0) {
                            const sub = { proxy: { getValue: () => Promise.resolve({ totalSize: 0 }) }, shutdown() {} };
                            setTimeout(() => {
                                handlers.playerMetadata({ firstLineText: 'Cold Boot Song', firstLineType: 'TITLE', secondLineText: 'The Artist', secondLineType: 'ARTIST' });
                            }, 5);
                            return Promise.resolve(sub);
                        }
                        if (iface.indexOf('MediaPlayer') >= 0 && inst === 'CarPlayMedia') {
                            return new Promise((resolve) => {
                                carplayReady = () => {
                                    const sub = {
                                        proxy: {
                                            getValue: (field) => {
                                                if (field === 'currentItemMetadata') {
                                                    return Promise.resolve([
                                                        { key: 3, value: 'Cold Boot Song' },
                                                        { key: 5, value: 'The Artist' },
                                                        { key: 17, value: tmpCover },
                                                    ]);
                                                }
                                                if (field === 'playerState') return Promise.resolve('PLAYER_STATE_PLAY');
                                                return Promise.resolve(null);
                                            },
                                        },
                                        shutdown() { carplayShutdowns++; },
                                    };
                                    resolve(sub);
                                };
                            });
                        }
                        return Promise.resolve({ proxy: { getValue: () => Promise.resolve(null) }, shutdown() {} });
                    },
                },
            };
            mtA.start(ctxA, null, { skipStalk: true, mismatchDelayMs: 30, probeStepMs: 25, coverRetryDelaysMs: [40, 80, 120] });
            await wait(70); // let mismatchDelayMs fire while CarPlayMedia is still queued (!this._mpSub)
            assert.strictEqual(carplayShutdowns, 0, 'cold-boot CarPlayMedia still connecting must NOT be killed by mismatch timer');
            assert.strictEqual(mtA.activeMpInstance, 'CarPlayMedia', 'CarPlayMedia must remain active while connecting');
            carplayReady();
            await wait(120);
            const snapA = mtA.snapshot(Date.now(), false);
            assert(snapA.cover && snapA.cover.w > 0, 'cold-boot CarPlayMedia COVER_FILE must load automatically once proxy resolves');
            assert.strictEqual(snapA.coverSource, 'file');
            mtA.stop();

            // Case B: HmiMediaState pushes empty coverArt on initial cold-boot subscribe and poll:empty on getValue,
            // then pushes real PNG cover bytes on fresh second subscription (mirrors manual off->on widget toggle)
            const mtB = new MediaTracker();
            let hmiWatchCount = 0;
            let hmiShutdownCount = 0;
            const ctxB = {
                signals: {
                    watch(iface, inst, handlers) {
                        if (iface.indexOf('HmiMediaState') >= 0) {
                            const n = ++hmiWatchCount;
                            const sub = {
                                proxy: { getValue: () => Promise.resolve({ totalSize: 0 }) },
                                shutdown() { hmiShutdownCount++; },
                            };
                            setTimeout(() => {
                                handlers.playerMetadata({ firstLineText: 'Bluetooth Jam', firstLineType: 'TITLE', secondLineText: 'BT Artist', secondLineType: 'ARTIST' });
                                if (n === 1) {
                                    handlers.coverArt({ totalSize: 0, offset: 0, coverArt: [] });
                                } else {
                                    handlers.coverArt({ totalSize: iconPng.length, offset: 0, coverArtId: 99, coverArt: iconPng });
                                }
                            }, 5);
                            return Promise.resolve(sub);
                        }
                        return Promise.resolve({ proxy: { getValue: () => Promise.resolve(null) }, shutdown() {} });
                    },
                },
            };
            mtB.start(ctxB, null, { skipStalk: true, mismatchDelayMs: 500, probeStepMs: 20, coverRetryDelaysMs: [25, 35, 80, 140] });
            await wait(240);
            const snapB = mtB.snapshot(Date.now(), false);
            assert.strictEqual(hmiWatchCount, 2, 'MediaTracker must perform exactly one silent HmiMediaState re-subscribe for missing cold-boot art');
            assert.strictEqual(hmiShutdownCount, 1, 'old HmiMediaState subscription must be cleanly shut down before re-subscribe');
            assert(snapB.cover && snapB.cover.w > 0, 'one-shot silent re-subscribe must recover HmiMediaState coverArt');
            assert.strictEqual(snapB.title, 'Bluetooth Jam', 'silent re-subscribe must never wipe visible track metadata');
            mtB.stop();
        } finally {
            try { fs.unlinkSync(tmpCover); } catch (e) { /* ignore */ }
        }

        // Paused state in media widget must render neutral silver (zero orange/amber pixels in label & progress bar)
        const { OverlayRenderer: PausedMediaRenderer, RIGHT_WIDGET_BASE: PM_BASE } = require(path.join(APP_DIR, 'overlay_renderer'));
        const { Canvas: PMCanvas } = require(path.join(APP_DIR, 'lib', 'canvas'));
        const pmr = new PausedMediaRenderer({ log: () => {} });
        const pmCv = new PMCanvas(PM_BASE.w, PM_BASE.h);
        pmr._paintRightMedia(pmCv, {
            active: true, playing: false, source: 'CarPlay', title: 'Midnight City', artist: 'M83',
            elapsedSec: 75, totalSec: 200, remainSec: 125, frac: 0.375, cover: null,
        }, null, 1244, 88, { lang: 'en', showAlbum: false });
        let orangePx = 0;
        let neutralBarPx = 0;
        for (let y = 402; y <= 454; y++) {
            for (let x = 40; x <= 402; x++) {
                const o = (y * pmCv.w + x) * 4;
                const rr = pmCv.d[o], gg = pmCv.d[o + 1], bb = pmCv.d[o + 2], aa = pmCv.d[o + 3];
                if (aa > 120 && rr > 210 && gg > 120 && bb < 110) orangePx++;
                if (y >= 440 && y <= 451 && aa > 180 && rr >= 135 && gg >= 155 && bb >= 175 && Math.abs(rr - bb) <= 55) neutralBarPx++;
            }
        }
        assert.strictEqual(orangePx, 0, 'paused media widget must use neutral color (zero orange/amber pixels)');
        assert(neutralBarPx >= 200, 'paused progress bar must render neutral cool-silver fill (got ' + neutralBarPx + ')');
    });

    await test('HUD traffic segments survive >30s RTTI gaps, 2nd-half route ccp, single-span jams & fallback time in traffic', () => {
        const {
            HudAlertTracker,
            decodeTrafficLine,
            matchTrafficLineDetails,
            decodeTrafficPopupArgs,
            decodeNaviDelaySec,
        } = require(path.join(APP_DIR, 'hud_alert_tracker'));
        const { NavTracker } = require(path.join(APP_DIR, 'nav_tracker'));
        const { measureHudTrafficPillHeight } = require(path.join(APP_DIR, 'hud_nav_renderer'));

        // 1. decodeNaviDelaySec handles 30..59s (1 min), wrapped {value}, and rejects 0xFFFFFF/0xFFFD sentinels
        assert.strictEqual(decodeNaviDelaySec(45), 45);
        assert.strictEqual(decodeNaviDelaySec({ value: 240 }), 240);
        assert.strictEqual(decodeNaviDelaySec(16777215), 0);
        assert.strictEqual(decodeNaviDelaySec(65533), 0);

        // 2. Second half of route (ccp=6000 <= totalLen*0.5=10000) countdown spans + TrafficWidgetPanel wrapper + tf.delay
        const panelLine = decodeTrafficLine({
            activeGuidedRoute: {
                trafficLine: {
                    ccpDistanceToHorizont: 6000,
                    length: 20000,
                    items: [
                        { trafficFlow: { startDistanceToHorizont: 6000, endDistanceToHorizont: 5300, levelOfService: 'FREE_TRAFFIC_FLOW' } },
                        {
                            trafficFlow: {
                                startDistanceToHorizont: 5300,
                                endDistanceToHorizont: 3800,
                                levelOfService: 'QUEUING_TRAFFIC',
                                delay: { valid: true, timebase: 'MINUTES', duration: 5 },
                            },
                        },
                        { trafficFlow: { startDistanceToHorizont: 3800, endDistanceToHorizont: 1000, levelOfService: 'FREE_TRAFFIC_FLOW' } },
                    ],
                },
            },
        });
        assert(panelLine && panelLine.spans.length === 3, '2nd-half countdown TrafficWidgetPanel must decode all 3 spans ahead');
        const singleDet = matchTrafficLineDetails(panelLine, 700, 1500);
        assert(singleDet && singleDet.segments.length === 1 && singleDet.segments[0].flow === 'red',
            'single-section real BMW jam must keep 1 red weighted segment instead of dropping <2');
        assert.strictEqual(singleDet.delaySec, 300, 'TrafficWidget TrafficFlow.delay must extract 5 min (300s)');

        // 3. TrafficWidget survives >30s RTTI gap (e.g. 2 min later) and enriches alert with ribbon + delay, then clears when route ends
        const hat = new HudAlertTracker({ logPath: '' });
        hat.feedTrafficLine({
            activeGuidedRoute: {
                trafficLine: {
                    ccpDistanceToHorizont: 6000,
                    length: 20000,
                    items: [
                        { trafficFlow: { startDistanceToHorizont: 5300, endDistanceToHorizont: 3800, levelOfService: 'QUEUING_TRAFFIC', delay: { valid: true, timebase: 'SECONDS', duration: 300 } } },
                    ],
                },
            },
        }, 10000);
        const rawSummaryAlert = {
            id: 'gel:traffic:I-280', source: 'guidance_traffic', icon: 'traffic', title: 'TRAFFIC AHEAD',
            dist: '0.4', unit: 'mi', metres: 640, severity: 'amber', presentation: 'pill_only', inside: false,
            traffic: { lengthM: 1500, lengthDist: '0.9', lengthUnit: 'mi', delaySec: 0, delayText: '', segments: null },
        };
        const snap2MinLater = hat.snapshot(130000, {
            units: unitsMod.US_PRESET,
            hudNav: { routeActive: true, navAlerts: [rawSummaryAlert], unknownEvents: [], hudSlots: '' },
        });
        assert(snap2MinLater.activeAlert && snap2MinLater.activeAlert.traffic.segments && snap2MinLater.activeAlert.traffic.segments.length === 1,
            'TrafficWidget data must remain valid 2 minutes later while route stays active');
        assert.strictEqual(snap2MinLater.activeAlert.traffic.delayText, '+5 min',
            'TrafficWidget TrafficFlow.delay must populate missing delayText');
        assert.strictEqual(measureHudTrafficPillHeight(snap2MinLater.activeAlert), 54,
            'single-span real BMW flow data must render 54px progress ribbon pill');

        // Ending route clears cached TrafficWidget line cleanly
        hat.snapshot(131000, { units: unitsMod.US_PRESET, hudNav: { routeActive: false, navAlerts: [], unknownEvents: [], hudSlots: '' } });
        const snapNoLine = hat.snapshot(132000, {
            units: unitsMod.US_PRESET,
            hudNav: {
                routeActive: true,
                navAlerts: [rawSummaryAlert],
                trafficMessageCount: 1,
                routeTrafficDelaySec: 360,
                unknownEvents: [],
                hudSlots: '',
            },
        });
        assert.strictEqual(snapNoLine.activeAlert.traffic.segments, null, 'cleared TrafficWidget falls back cleanly to text-only pill');
        assert.strictEqual(measureHudTrafficPillHeight(snapNoLine.activeAlert), 42, 'fallback text-only pill remains compact 42px');
        assert.strictEqual(snapNoLine.activeAlert.traffic.delayText, '+6 min',
            'single-jam fallback pill must pull estimated time from Guidance.nextDestinationInfo.delayTime');

        // 4. TrafficInformation2 fallback estimates time in traffic from length + averageSpeed when eventDelay is 0
        const popEst = decodeTrafficPopupArgs([{
            showPopup: true,
            popupType: 'WARNING',
            trafficMessage: {
                eventName: 'Traffic jam',
                distanceToEvent: { rawDistance: 800, displayLength: 0.5, unit: 'MILE_US' },
                eventLength: { rawDistance: 1600, displayLength: 1.0, unit: 'MILE_US' },
                eventDelay: { valid: false, duration: 0 },
                averageSpeed: { valid: true, value: 12, unit: 'KMH' },
            },
        }], 'traffic_popup2');
        assert(popEst && popEst.alert && popEst.alert.traffic && popEst.alert.traffic.delaySec === 480,
            'TrafficInformation2 must compute 480s (8 min) from 1.6 km @ 12 km/h when eventDelay is missing');

        // 5. NavTracker exposes flowItems & nextDestinationInfo.delayTime for currentTrafficSituation enrichment
        const nt = new NavTracker({ log: () => {} });
        nt.feedField('guidance', 'guidanceState', 'ACTIVE', 1000);
        nt.feedField('guidance', 'guidingProvider', 'BMW', 1000);
        nt.feedField('guidance', 'nextDestinationInfo', { delayTime: 420 }, 1000);
        nt.feedField('guidance', 'currentTrafficSituation', {
            numberOfTrafficMessages: 1,
            trafficFlow: 'RED',
            trafficEvent: {
                uid: 77,
                distanceToDestination: 8000,
                formattedDistance: { rawDistance: 500, distance: '0.3', unit: 'MILE_US' },
                formattedLength: { rawDistance: 1200, distance: '0.7', unit: 'MILE_US' },
                length: 1200,
                description: { elements: [{ text: 'Traffic jam' }] },
                delay: 0,
            },
        }, 1050);
        nt.feedEvents({
            GuidanceEventListError: 'NO_ERROR',
            viewContent: [{
                eventsInView: [
                    { trafficFlowItem: { distanceToDestination: 8000, length: 700, flowStatus: 'YELLOW' } },
                    { trafficFlowItem: { distanceToDestination: 7300, length: 500, flowStatus: 'RED' } },
                ],
            }],
        }, 1060, 1055);
        const navSnap = nt.snapshot(1100, 1100);
        assert.strictEqual(navSnap.trafficMessageCount, 1);
        assert.strictEqual(navSnap.routeTrafficDelaySec, 420);
        assert.strictEqual(navSnap.flowItems.length, 2, 'NavTracker must expose live GuidanceEventList flowItems');

        const hatFlow = new HudAlertTracker({ disableFileLog: true });
        const snapEnriched = hatFlow.snapshot(1100, { units: unitsMod.US_PRESET, hudNav: navSnap });
        assert(snapEnriched.activeAlert && snapEnriched.activeAlert.traffic &&
            Array.isArray(snapEnriched.activeAlert.traffic.segments) && snapEnriched.activeAlert.traffic.segments.length === 2,
            'currentTrafficSituation alert must be enriched with GuidanceEventList flowItems segments');
        assert.strictEqual(snapEnriched.activeAlert.traffic.delayText, '+7 min',
            'currentTrafficSituation alert without per-event delay must fall back to nextDestinationInfo.delayTime');
        assert.strictEqual(measureHudTrafficPillHeight(snapEnriched.activeAlert), 54,
            'enriched currentTrafficSituation alert must render 54px segmented progress pill');
    });

    /* 49. Standalone lib/ runtime, HmiText, carclock, SafeBoot & zero kit/* app imports */
    await test('Owned lib/ runtime (Settings, HmiText, carclock, SafeBoot) works cleanly with zero ./kit/* app imports', async () => {
        const appFiles = fs.readdirSync(APP_DIR).filter((f) => f.endsWith('.js'));
        appFiles.forEach((f) => {
            const code = fs.readFileSync(path.join(APP_DIR, f), 'utf8');
            assert(!/require\(['"]\.\/kit\//.test(code), f + ' must not require ./kit/*');
        });

        const { HmiText, SLOT_COUNT } = require(path.join(APP_DIR, 'lib', 'hmi_text'));
        assert.strictEqual(SLOT_COUNT, 128);
        const written = [];
        const bundleStrings = {};
        const fakeComp = {
            getStringBundle: () => ({ setStrings: (s) => { Object.assign(bundleStrings, s); return Promise.resolve(); } }),
            setValue: (a, b, c, d) => { written.push([a, b, c, d]); return Promise.resolve(); },
        };
        const ht = new HmiText();
        await ht.set(fakeComp, 'ROW1', 0, 'Text', 'Plain ASCII');
        await ht.set(fakeComp, 'ROW2', 0, 'Text', 'Español 中文');
        await ht.set(fakeComp, 'DD1', null, 'HeaderText', 'Idioma');
        assert.deepStrictEqual(written[0], [0, 'Text', 'Plain ASCII', 'Text']);
        assert.strictEqual(written[1][3], 'StringId');
        assert.strictEqual(bundleStrings[written[1][2]], 'Español 中文');
        assert.deepStrictEqual(written[2], ['HeaderText', 'Idioma', 'Text', undefined]);

        const carclock = require(path.join(APP_DIR, 'lib', 'carclock'));
        assert.strictEqual(carclock.tzOf(-480), 'CAR8');
        assert.strictEqual(carclock.tzOf(120), 'CAR-2');
        assert.strictEqual(carclock.tzOf(330), 'CAR-5:30');
        const utcNoon = Date.UTC(2026, 5, 1, 12, 0, 0);
        assert.strictEqual(carclock.offsetOf({ statusDisplayClockTimeDate: 1, displayHour: 5, displayMinute: 0, displaySecond: 0 }, utcNoon), -420);
        assert.strictEqual(carclock.offsetOf({ statusDisplayClockTimeDate: 15, displayHour: 5, displayMinute: 0 }, utcNoon), null);

        const { SafeBoot } = require(path.join(APP_DIR, 'lib', 'safeboot'));
        const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cm-lib-rt-'));
        try {
            const sb = new SafeBoot(tmpDir);
            assert.strictEqual(sb.begin().safe, false);
            sb.fail(new Error('boom 1'));
            assert.strictEqual(sb.begin().safe, false);
            sb.fail(new Error('boom 2'));
            assert.strictEqual(sb.begin().safe, true);
            sb.retry();
            assert.strictEqual(sb.ok(), true);
            assert.strictEqual(sb.begin().safe, false);
            sb.stopped();
            assert.strictEqual(sb.begin().fails, 0);

            const { Settings } = require(path.join(APP_DIR, 'lib', 'runtime'));
            const st = new Settings([
                { key: 'a', type: 'bool', default: true },
                { key: 'b', type: 'choice', default: 'x', options: [['x', 'X'], ['y', 'Y']], aliases: { old: 'y' } },
            ], tmpDir, { info: () => {}, warn: () => {}, error: () => {} });
            assert.strictEqual(st.get('a'), true);
            st.set('b', 'y', 'user');
            const st2 = new Settings(st.schema, tmpDir, { info: () => {}, warn: () => {}, error: () => {} });
            assert.strictEqual(st2.get('b'), 'y');
        } finally {
            fs.readdirSync(tmpDir).forEach((f) => { try { fs.unlinkSync(path.join(tmpDir, f)); } catch (e) {} });
            try { fs.rmdirSync(tmpDir); } catch (e) {}
        }
    });

    /* 50. Native BMW iDrive 7 RHMI Sliders (LT_Slider_LeftJustified_Fill_Steps) */
    await test('Native RHMI sliders build cleanly, respond to step turns, format live units & localize cleanly', async () => {
        const id7Dir = path.join(ROOT, 'dist', 'cluster_metrics', 'source', 'rhmiData', 'uiDescriptions', 'ID7');
        const xml = fs.readFileSync(path.join(id7Dir, 'application.xml'), 'utf8');
        const uiDesc = JSON.parse(fs.readFileSync(path.join(id7Dir, 'uiDescription.json'), 'utf8'));

        const sliderMatches = xml.match(/type="slider" widget="LT_Slider_LeftJustified_Fill_Steps"/g) || [];
        assert.strictEqual(sliderMatches.length, 89, 'Expected 89 numeric settings (4 temperatures + 12 edge nudges + 72 row settings + gauge size, 0.9.49) as native LT_Slider_LeftJustified_Fill_Steps');

        const byName = {};
        Object.values(uiDesc.containers).forEach((cont) => {
            Object.values(cont.components || {}).forEach((c) => { byName[c.name] = c; });
        });
        [
            ['SET_COLDOILC', 4, false],
            ['SET_OILWARNC', 7, false],
            ['SET_COOLANTWARNC', 6, false],
            ['SET_GEARBOXWARNC', 7, false],
            ['SET_EDGE_UPPER_L_IN', 20, true],
            ['SET_EDGE_UPPER_L_ALONG', 20, true],
            ['SET_GAUGESIZE', 6, false],
        ].forEach((row) => {
            const c = byName[row[0]];
            assert(c && c.type === 'slider', row[0] + ' must be native slider in uiDescription.json');
            assert.strictEqual(c.rows[0].MinValue.value, 0);
            assert.strictEqual(c.rows[0].MaxValue.value, row[1]);
            assert.strictEqual(c.rows[0].NumberOfSteps.value, row[1]);
            assert.strictEqual(c.rows[0].MiddleIndicatorVisible.value, row[2]);
            assert.strictEqual(c.rows[0].TextDescriptionVisible.value, true);
        });

        const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cm-slider-e2e-'));
        const dataDir = path.join(tmpDir, 'data');
        fs.mkdirSync(dataDir);
        const builtRoot = path.join(ROOT, 'dist', 'cluster_metrics');
        const prevIpc = process.env.CLUSTER_INFO_DIR;
        const prevSock = process.env.CLUSTER_METRICS_SOCKET;
        const prevBench = process.env.CLUSTER_METRICS_BENCH;
        process.env.CLUSTER_INFO_DIR = path.join(tmpDir, 'no-ipc');
        process.env.CLUSTER_METRICS_SOCKET = path.join(tmpDir, 'unused.sock');
        process.env.CLUSTER_METRICS_BENCH = '1';

        const hu = headUnit(builtRoot, {
            live: true, dataDir, sets: { demo: 'on', enabled: true, unitSystem: 'us', language: 'en' },
            log: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
        });
        const wait = (ms) => new Promise((res) => setTimeout(res, ms));
        try {
            hu.start();
            await wait(120);

            // Initial US-unit coldOilC slider (75°C -> 167°F, step 2) and centered HUD offset (0 px, step 4)
            const oilComp = hu.ui.comp('SET_COLDOILC');
            const hudXComp = hu.ui.comp('SET_EDGE_UPPER_L_IN');
            assert.strictEqual(oilComp.cells['0:Value'], 2, 'coldOilC default 75C must map to step 2');
            assert.strictEqual(oilComp.cells['0:TextDescription'], 'Warm oil threshold: 167\u00b0F');
            assert.strictEqual(hudXComp.cells['0:Value'], 10, 'edge nudge default 0 must map to center step 10');
            assert.strictEqual(hudXComp.cells['0:TextDescription'], 'Both rows: move in / out: 0 px');

            // Turn HUD horizontal slider right (+10 px -> step 5) and left twice (-10 px -> step 3)
            hudXComp.turn(+1);
            await wait(30);
            assert.strictEqual(hu.settings.get('edge_upper_l_in'), 2);
            assert.strictEqual(hudXComp.cells['0:TextDescription'], 'Both rows: move in / out: +2 px');
            hudXComp.turn(-1);
            hudXComp.turn(-1);
            await wait(30);
            assert.strictEqual(hu.settings.get('edge_upper_l_in'), -2);
            assert.strictEqual(hudXComp.cells['0:TextDescription'], 'Both rows: move in / out: -2 px');

            // Switch units to Metric and turn warm oil threshold slider to 80°C (step 3)
            hu.ui.comp('SET_UNITSYSTEM').emit('action', { row: 2 }); // metric
            await wait(30);
            assert.strictEqual(oilComp.cells['0:TextDescription'], 'Warm oil threshold: 75\u00b0C');
            oilComp.turn(+1);
            await wait(30);
            assert.strictEqual(hu.settings.get('coldOilC'), 80);
            assert.strictEqual(oilComp.cells['0:TextDescription'], 'Warm oil threshold: 80\u00b0C');

            // Switch language to Spanish -> slider TextDescription updates live to Spanish
            hu.ui.comp('SET_LANGUAGE').emit('action', { row: 2 }); // es
            await wait(50);
            assert.strictEqual(oilComp.cells['0:TextDescription'], 'Umbral de aceite caliente: 80\u00b0C');
            assert.strictEqual(hudXComp.cells['0:TextDescription'], 'Ambas filas: dentro / fuera: -2 px');
        } finally {
            if (hu.ctx && typeof hu.ctx.stop === 'function') hu.ctx.stop();
            if (prevIpc === undefined) delete process.env.CLUSTER_INFO_DIR; else process.env.CLUSTER_INFO_DIR = prevIpc;
            if (prevSock === undefined) delete process.env.CLUSTER_METRICS_SOCKET; else process.env.CLUSTER_METRICS_SOCKET = prevSock;
            if (prevBench === undefined) delete process.env.CLUSTER_METRICS_BENCH; else process.env.CLUSTER_METRICS_BENCH = prevBench;
            try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (e) {}
        }
    });

    await test('BasicDataSet gearbox temp applies -48C BN2020 offset, ignores 255 sentinel, and prioritizes fresh EGS UDS', async () => {
        const watchers = {};
        const fakeSignals = {
            watch(iface, _inst, handlers) {
                watchers[iface] = handlers;
                return { close() {} };
            },
        };
        let egsReply = [0x62, 0x60, 0x00, 122]; // 82C
        const fakeDiag = {
            available: true,
            busy: 0,
            parked: false,
            stats: { sent: 0, replies: 0, missed: 0, blocked: 0 },
            init: async () => {},
            silent: () => false,
            wake: () => {},
            cancel: () => {},
            physical: async (ecu, sid, data) => {
                if (ecu === 24 && sid === 0x22 && data[0] === 0x60 && data[1] === 0x00) return egsReply;
                return null;
            },
        };
        const appSpecGbx = JSON.parse(fs.readFileSync(path.join(APP_DIR, 'app.json'), 'utf8'));
        const ctxStub = {
            log: { info: () => {}, warn: () => {}, error: () => {} },
            spec: appSpecGbx,
            settings: { values: { demo: 'off', vehicle: 'auto' }, get: (k) => (k === 'demo' ? 'off' : (k === 'enabled' ? true : 'auto')) },
            signals: fakeSignals,
        };
        const hub = new SignalHub(ctxStub, {
            diagLink: fakeDiag,
            ipcDir: path.join(os.tmpdir(), 'nonexistent-gbx-ipc-' + process.pid),
            edriveWantedPath: path.join(os.tmpdir(), 'nonexistent-gbx-wanted-' + process.pid + '.json'),
        });
        hub.start();
        try {
            const bds = watchers['de.bmw.infrastructure.analytics.BasicDataSet'];
            assert(bds && typeof bds.basicDataSet === 'function', 'BasicDataSet watcher must be registered');

            // Sentinel 255 must be ignored
            bds.basicDataSet({ valueTemperatureTransmissionOil: 255 });
            assert.strictEqual(hub.snapshot(Date.now()).gearboxOilC, null, '255 sentinel must not populate gearboxOilC');

            // Raw 128 -> 128 - 48 = 80C when EGS has not answered yet
            bds.basicDataSet({ valueTemperatureTransmissionOil: 128 });
            assert.strictEqual(hub.snapshot(Date.now()).gearboxOilC, 80, 'raw 128 must decode to 80C (raw - 48)');

            // Fresh EGS UDS (82C) overrides BDS (even when BDS updates to 138 -> 90C)
            await hub.pollNow();
            bds.basicDataSet({ valueTemperatureTransmissionOil: 138 });
            assert.strictEqual(hub.snapshot(Date.now()).gearboxOilC, 82, 'fresh EGS UDS reading must take priority over BDS');

            // Once EGS goes stale (> 20s) and BDS has moved, BDS fallback (90C) applies
            assert.strictEqual(hub.snapshot(Date.now() + 25000).gearboxOilC, 90, 'moving BDS fallback must apply after EGS ages out');
        } finally {
            hub.stop();
        }
    });

    await test('bmw_font async CJK pre-warming resolves cleanly and glyph cache uses true LRU eviction', async () => {
        const bf = require(path.join(APP_DIR, 'bmw_font'));
        assert.strictEqual(typeof bf.warmupCjkAsync, 'function');

        // 1. Async CJK warmup resolves cleanly and is idempotent
        const cjkRes = await new Promise((resolve) => {
            bf.warmupCjkAsync({ info() {}, warn() {} }, (ttf) => resolve(ttf));
        });
        const packExists = fs.existsSync(path.join(APP_DIR, bf.CJK_PACK_FILENAME));
        if (packExists) {
            assert(cjkRes && cjkRes.numGlyphs > 1000, 'warmupCjkAsync must parse bundled CJK pack asynchronously');
            assert.strictEqual(bf.getFontStatus().cjk, 'vector_cjk');
            const cjkRes2 = await new Promise((resolve) => {
                bf.warmupCjkAsync(null, (ttf) => resolve(ttf));
            });
            assert.strictEqual(cjkRes2, cjkRes, 'repeat warmupCjkAsync calls must return cached TTF immediately');
        }

        // 2. True LRU promotion: accessing oldest key moves it to tail so next eviction drops the 2nd key
        const cache = bf._glyphCache;
        const saved = Array.from(cache.entries());
        try {
            cache.clear();
            const fakeTtf = {
                unitsPerEm: 1000, ascent: 800, descent: -200,
                cmapLookup: () => 0, advanceUnits: () => 500, decodeContours: () => [],
            };
            const firstKey = 'lru_t:20:65';
            const secondKey = 'lru_t:20:66';
            cache.set(firstKey, { font: { size: 20 }, g: [0, 0, 0, 0, 0, 0, 10] });
            cache.set(secondKey, { font: { size: 20 }, g: [0, 0, 0, 0, 0, 0, 10] });
            for (let i = 2; i < bf.GLYPH_CACHE_MAX; i++) {
                cache.set('lru_fill:20:' + i, { font: { size: 20 }, g: [0, 0, 0, 0, 0, 0, 10] });
            }
            assert.strictEqual(cache.size, bf.GLYPH_CACHE_MAX);

            // Touch firstKey via getOrRasterizeGlyph -> promotes it to most-recent tail!
            bf._getOrRasterizeGlyph(fakeTtf, 'lru_t', 20, 0, 65);
            // Insert one new glyph -> must evict secondKey (oldest untouched), NOT firstKey!
            bf._getOrRasterizeGlyph(fakeTtf, 'lru_new', 20, 0, 67);
            assert.strictEqual(cache.size, bf.GLYPH_CACHE_MAX);
            assert.strictEqual(cache.has(firstKey), true, 'recently promoted glyph must survive LRU eviction');
            assert.strictEqual(cache.has(secondKey), false, 'least-recently-used glyph must be evicted');
        } finally {
            cache.clear();
            for (let i = 0; i < saved.length; i++) cache.set(saved[i][0], saved[i][1]);
        }
    });

    /* 58. Customizable oil / coolant / gearbox warning temperature thresholds */
    await test('Simplified Chinese (zh-CN) catalog parity, 100% CJK glyph coverage & .tgz RHMI bundles (zh_CN + zh_yue_Hans_CN)', () => {
        const i18n = require(path.join(APP_DIR, 'i18n'));
        const fontsMod = require(path.join(APP_DIR, 'lib', 'fonts'));
        const { installStockBmwFonts } = require(path.join(APP_DIR, 'bmw_font'));
        const esCat = JSON.parse(fs.readFileSync(path.join(APP_DIR, 'locales', 'es.json'), 'utf8'));
        const zhCat = JSON.parse(fs.readFileSync(path.join(APP_DIR, 'locales', 'zh-CN.json'), 'utf8'));

        // 1. Enum & ISO decoding + active-language resolution
        const zhSimple = i18n.parseHmiLanguage('CHINESISCH_SIMPLE');
        assert(zhSimple && zhSimple.valid && zhSimple.locale === 'zh-CN' && zhSimple.sdkFile === 'zh_CN' && zhSimple.appLang === 'zh-CN');
        const zhNum = i18n.parseHmiLanguage(11);
        assert(zhNum && zhNum.valid && zhNum.enumName === 'CHINESISCH_SIMPLE' && zhNum.appLang === 'zh-CN');
        const yueSimple = i18n.parseHmiLanguage('KANTONESISCH_SIMPLE');
        assert(yueSimple && yueSimple.valid && yueSimple.sdkFile === 'zh_yue_Hans_CN' && yueSimple.appLang === 'zh-CN');
        const yueNum = i18n.parseHmiLanguage(26);
        assert(yueNum && yueNum.valid && yueNum.enumName === 'KANTONESISCH_SIMPLE' && yueNum.appLang === 'zh-CN');
        const zhIso = i18n.parseHmiLanguage('zh-Hans');
        assert(zhIso && zhIso.valid && zhIso.appLang === 'zh-CN');
        const zhTw = i18n.parseHmiLanguage('zh-TW');
        assert(zhTw && zhTw.valid && zhTw.appLang === 'en');

        assert.strictEqual(i18n.normalizeActiveLang('zh-cn'), 'zh-CN');
        assert.strictEqual(i18n.normalizeLanguageSetting('zh_CN'), 'zh-CN');
        assert.strictEqual(i18n.resolveLanguage('auto', zhSimple), 'zh-CN');
        assert.strictEqual(i18n.resolveLanguage('auto', yueSimple), 'zh-CN');
        assert.strictEqual(i18n.resolveLanguage('zh-CN', i18n.parseHmiLanguage('ENGLISCH__US')), 'zh-CN');
        assert.strictEqual(i18n.tr('zh-CN', 'ov.noMedia', 'No Media Playing'), zhCat.runtime['ov.noMedia']);
        assert.strictEqual(i18n.trRhmi('zh-CN', 'Enable Cluster+'), zhCat.rhmi['Enable Cluster+']);

        const diagZh = i18n.formatDiagLanguage(Object.assign({ source: 'HMIContext' }, zhSimple), 'auto', 'zh-CN');
        assert(diagZh.title.includes('显示语言') && diagZh.title.includes('简体中文'), 'DIAG_LANG title must localize to zh-CN: ' + diagZh.title);
        assert(diagZh.detail.includes('CHINESISCH_SIMPLE -> zh-CN'), 'DIAG_LANG detail must report CHINESISCH_SIMPLE: ' + diagZh.detail);

        // 2. 100% key parity with es.json & 100% glyph coverage in bundled latin_auto.pack + cjk_gothic.pack
        assert.deepStrictEqual(Object.keys(zhCat.rhmi).sort(), Object.keys(esCat.rhmi).sort(), 'zh-CN rhmi keys must match es.json');
        assert.deepStrictEqual(Object.keys(zhCat.runtime).sort(), Object.keys(esCat.runtime).sort(), 'zh-CN runtime keys must match es.json');

        installStockBmwFonts(fontsMod, {});
        const f = fontsMod.get('bold', 22);
        const qg = fontsMod.resolveGlyph(f, 63);
        const missing = [];
        ['rhmi', 'runtime'].forEach((sec) => {
            Object.keys(zhCat[sec]).forEach((k) => {
                const str = zhCat[sec][k];
                for (const ch of str) {
                    const cp = ch.codePointAt(0);
                    const rg = fontsMod.resolveGlyph(f, cp);
                    if (!rg || !rg.g || (cp !== 63 && qg && rg.g === qg.g)) {
                        missing.push(sec + '.' + k + ':' + ch + '(U+' + cp.toString(16) + ')');
                    }
                }
            });
        });
        assert.strictEqual(missing.length, 0, 'Every zh-CN glyph must resolve in bundled font packs; missing: ' + missing.slice(0, 10).join(', '));
        assert.deepStrictEqual(
            fs.readdirSync(APP_DIR).filter((fn) => /\.(ttf|otf|pack)$/i.test(fn)).sort(),
            ['cjk_gothic.pack', 'latin_auto.pack'],
            'zh-CN must reuse existing bundled font packs with zero new font files'
        );

        // 3. Built RHMI bundles & .tgz package carry zh_CN.json, zh_yue_Hans_CN.json & locales/zh-CN.json
        const spec = JSON.parse(fs.readFileSync(path.join(APP_DIR, 'app.json'), 'utf8'));
        const distStage = path.join(ROOT, 'dist', 'cluster_metrics');
        const enStrings = JSON.parse(fs.readFileSync(path.join(distStage, 'rhmiData', 'strings', 'en_GB.json'), 'utf8'));
        const zhStrings = JSON.parse(fs.readFileSync(path.join(distStage, 'rhmiData', 'strings', 'zh_CN.json'), 'utf8'));
        const yueStrings = JSON.parse(fs.readFileSync(path.join(distStage, 'rhmiData', 'strings', 'zh_yue_Hans_CN.json'), 'utf8'));
        const enKeys = Object.keys(enStrings).sort();
        assert(enKeys.length <= 1024, 'RHMI StringId table exceeds 1024 limit: ' + enKeys.length);
        assert.deepStrictEqual(Object.keys(zhStrings).sort(), enKeys, 'zh_CN StringIds must match en_GB');
        assert.deepStrictEqual(Object.keys(yueStrings).sort(), enKeys, 'zh_yue_Hans_CN StringIds must match en_GB');
        assert.deepStrictEqual(yueStrings, zhStrings, 'zh_yue_Hans_CN must match zh_CN');

        for (let i = 0; i < enKeys.length; i++) {
            const k = enKeys[i];
            if (k.indexOf('SID_CN_DYNAMIC_') === 0 || !enStrings[k]) continue;
            if (/^-?\d+\s*px$/i.test(enStrings[k])) continue;
            assert(Object.prototype.hasOwnProperty.call(zhCat.rhmi, enStrings[k]),
                'Missing zh-CN rhmi translation for app.json string: ' + JSON.stringify(enStrings[k]));
            assert.strictEqual(zhStrings[k], zhCat.rhmi[enStrings[k]]);
        }

        const tgzPath = path.join(ROOT, 'dist', 'cluster_metrics@' + spec.version + '.tgz');
        const tarBuf = zlib.gunzipSync(fs.readFileSync(tgzPath));
        const entries = Object.create(null);
        let off = 0;
        while (off + 512 <= tarBuf.length) {
            const hdr = tarBuf.subarray(off, off + 512);
            if (hdr.every((b) => b === 0)) break;
            const rawName = hdr.subarray(0, 100).toString('utf8').replace(/\0.*$/, '');
            const prefix = hdr.subarray(345, 500).toString('utf8').replace(/\0.*$/, '');
            const fullName = prefix ? (prefix + '/' + rawName) : rawName;
            const sizeStr = hdr.subarray(124, 136).toString('utf8').replace(/\0.*$/, '').trim();
            const size = sizeStr ? parseInt(sizeStr, 8) : 0;
            const typeFlag = String.fromCharCode(hdr[156] || 48);
            off += 512;
            const data = tarBuf.subarray(off, off + size);
            off += Math.ceil(size / 512) * 512;
            if (typeFlag === '0' || typeFlag === '\0') entries[fullName] = data;
        }
        assert(entries['package/rhmiData/variantGroups/Common/texts/zh_CN.json'], '.tgz must contain zh_CN.json');
        assert(entries['package/rhmiData/variantGroups/Common/texts/zh_yue_Hans_CN.json'], '.tgz must contain zh_yue_Hans_CN.json');
        assert(entries['package/javascript/locales/zh-CN.json'], '.tgz must contain javascript/locales/zh-CN.json');
        assert.deepStrictEqual(JSON.parse(entries['package/rhmiData/variantGroups/Common/texts/zh_CN.json'].toString('utf8')), zhStrings);
    });

    await test('End-to-end hu_mock.js zh-CN auto-detect, manual switcher, static dropdowns, sliders & CJK HUD/Cluster rendering', async () => {
        const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cm-zh-e2e-'));
        const dataDir = path.join(tmpDir, 'data');
        fs.mkdirSync(dataDir);
        const builtRoot = path.join(ROOT, 'dist', 'cluster_metrics');
        Object.keys(require.cache).forEach((k) => {
            if (k.indexOf(builtRoot) === 0) delete require.cache[k];
        });

        const prevIpc = process.env.CLUSTER_INFO_DIR;
        const prevSock = process.env.CLUSTER_METRICS_SOCKET;
        const prevBench = process.env.CLUSTER_METRICS_BENCH;
        process.env.CLUSTER_INFO_DIR = path.join(tmpDir, 'no-ipc');
        process.env.CLUSTER_METRICS_SOCKET = path.join(tmpDir, 'unused.sock');
        process.env.CLUSTER_METRICS_BENCH = '1';
        const wait = (ms) => new Promise((res) => setTimeout(res, ms));
        const hu = headUnit(builtRoot, {
            live: true, dataDir, sets: { demo: 'on', enabled: true, language: 'auto', units: 'metric' },
            log: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
        });
        const cellWrites = {};
        const textWrites = {};
        const origCells = hu.ui.cells;
        const origText = hu.ui.text;
        hu.ui.cells = (n, row, obj) => {
            cellWrites[n + ':' + row] = Object.assign({}, obj);
            return origCells(n, row, obj);
        };
        hu.ui.text = (n, txt, row, cell) => {
            textWrites[n + (row ? (':' + row) : '')] = txt;
            return origText(n, txt, row, cell);
        };

        try {
            hu.start();
            await wait(120);
            await hu.ui.open('DIAG');
            await wait(40);

            // Auto-detect CHINESISCH_SIMPLE (11) -> live zh-CN across checkboxes, dropdowns (0 dynamic slots), sliders & DIAG_LANG
            hu.feed('de.bmw.infotainment.hmi.hmicontext.HMIContext', 'currentDisplayLanguage', 11);
            await wait(60);
            assert.strictEqual(textWrites.SET_ENABLED, '启用 Cluster+', 'CHINESISCH_SIMPLE must switch SET_ENABLED to zh-CN');
            const ddTarget = hu.ui.comp('SET_GEARSTRIP');
            const ddLang = hu.ui.comp('SET_LANGUAGE');
            assert.strictEqual(ddTarget.resolveCell('HeaderText'), '挡位条');
            assert.strictEqual(ddTarget.resolveCell('1:ItemText'), '地图顶部');
            assert.strictEqual(ddLang.resolveCell('HeaderText'), '界面语言');
            assert.strictEqual(ddLang.resolveCell('3:ItemText'), '简体中文');
            assert(hu.ui.comp('SET_COLDOILC').resolveCell('0:TextDescription').indexOf('机油暖机阈值: ') === 0,
                'Slider TextDescription must localize to zh-CN: ' + hu.ui.comp('SET_COLDOILC').resolveCell('0:TextDescription'));
            assert(cellWrites['DIAG_LANG:0'] && cellWrites['DIAG_LANG:0'].Text1stRow.includes('显示语言 (自动 -> 简体中文)'),
                'DIAG_LANG must report zh-CN auto-detect: ' + JSON.stringify(cellWrites['DIAG_LANG:0']));

            // Switch iDrive to ENGLISCH__US, then manually select SET_LANGUAGE row 3 ('zh-CN')
            hu.feed('de.bmw.infotainment.hmi.hmicontext.HMIContext', 'currentDisplayLanguage', 'ENGLISCH__US');
            await wait(50);
            assert.strictEqual(textWrites.SET_ENABLED, 'Enable Cluster+');
            hu.ui.comp('SET_LANGUAGE').emit('action', { row: 3 });
            await wait(60);
            assert.strictEqual(hu.settings.get('language'), 'zh-CN');
            assert.strictEqual(textWrites.SET_ENABLED, '启用 Cluster+');
            assert.strictEqual(ddTarget.resolveCell('HeaderText'), '挡位条');
            assert(cellWrites['DIAG_LANG:0'].Text1stRow.includes('显示语言 (手动: 简体中文)')
                && cellWrites['DIAG_LANG:0'].Text2ndRow.includes('ENGLISCH__US -> en-US'),
                'Manual zh-CN on US English car must show Chinese UI while reporting ENGLISCH__US: ' + JSON.stringify(cellWrites['DIAG_LANG:0']));
        } finally {
            try { await hu.stop(); } catch (e) { /* ignore */ }
            if (prevIpc === undefined) delete process.env.CLUSTER_INFO_DIR; else process.env.CLUSTER_INFO_DIR = prevIpc;
            if (prevSock === undefined) delete process.env.CLUSTER_METRICS_SOCKET; else process.env.CLUSTER_METRICS_SOCKET = prevSock;
            if (prevBench === undefined) delete process.env.CLUSTER_METRICS_BENCH; else process.env.CLUSTER_METRICS_BENCH = prevBench;
            try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (e) { /* ignore */ }
        }

        // Render & CJK preservation verification across VehicleProfile, hud_nav_renderer & OverlayRenderer
        const { detectAnomalies } = require(path.join(APP_DIR, 'vehicle_profile'));
        const { formatEfficiencyStatus, performanceDrivePalette } = require(path.join(APP_DIR, 'overlay_renderer'));
        const {
            prepareHudText, shortAlertLabel, drawHudRoadBanner, drawHudAlertCard, drawHudAlertStandalonePill, drawHudAlertPill,
        } = require(path.join(APP_DIR, 'hud_nav_renderer'));

        assert.strictEqual(prepareHudText('延安高架路（东段）'), '延安高架路(东段)', 'prepareHudText must preserve CJK characters');
        assert.strictEqual(shortAlertLabel({ title: 'SPEED CAMERA' }, 'zh-CN'), '测速');
        assert.strictEqual(shortAlertLabel({ title: '前方道路施工' }, 'zh-CN'), '前方道路施工');

        const vp = new VehicleProfile();
        const alertSettings = { tpmsAlert: true, thermalAlert: true, electricalAlert: true, brakeAlert: true, coldRpmAlert: true };
        const sample = {
            speedKmh: 72, rpm: 0, engineTorqueNm: 0, edrivePowerKw: 12,
            oilTempC: 75, coolantTempC: 85, battTempC: 25,
            tpms: { FL: { pressureBar: 1.4, targetBar: 2.3, tempC: 35 } },
            gearboxOilC: 118, soc12: 32, v12: 11.4,
        };
        vp.evaluate(sample, alertSettings, unitsMod.METRIC_PRESET, 1000, 'zh-CN');
        const evResp = vp.evaluate(sample, alertSettings, unitsMod.METRIC_PRESET, 7000, 'zh-CN');
        assert(evResp.alerts.some((a) => a.title === '胎压严重过低'), 'TPMS critical alert must render in zh-CN');
        assert(evResp.alerts.some((a) => a.title === '变速箱温度过高'), 'Gearbox critical alert must render in zh-CN');
        assert(evResp.alerts.some((a) => a.title === '12V 蓄电池电压过低'), '12V voltage alert must render in zh-CN');

        const socState = { tpmsHist: {}, tpmsCooldown: {}, alertSince: {} };
        detectAnomalies(
            { speedKmh: 60, soc12: 30, v12: 12.7 },
            alertSettings, unitsMod.METRIC_PRESET, socState,
            1000, { lang: 'zh-CN', vehicleType: 'ice', isCold: false, brakeHeatPct: 0 }
        );
        const socOnly = detectAnomalies(
            { speedKmh: 60, soc12: 30, v12: 12.7 },
            alertSettings, unitsMod.METRIC_PRESET, socState,
            7000, { lang: 'zh-CN', vehicleType: 'ice', isCold: false, brakeHeatPct: 0 }
        );
        assert(socOnly.alerts.some((a) => a.title === '12V 蓄电池电量严重不足'), '12V SoC critical alert must distinguish SoC from voltage');

        assert.strictEqual(
            formatEfficiencyStatus({ sailing: true }, {}, { vehicleType: 'phev', isEv: true }, unitsMod.METRIC_PRESET, 'zh-CN').text,
            '滑行模式 - 空挡滑行'
        );
        assert.strictEqual(performanceDrivePalette('sport', false, false, 'zh-CN').headerText, '性能 - SPORT');

        const countPix = (cv) => {
            let n = 0;
            for (let i = 3; i < cv.d.length; i += 4) if (cv.d[i] > 10) n++;
            return n;
        };
        const cvRoad = new Canvas(HUD_ROAD_W, HUD_ROAD_H);
        drawHudRoadBanner(cvRoad, { road: '中山北路', exitBadge: '出口 14B' });
        assert(countPix(cvRoad) > 120, 'Chinese HUD road banner must render crisp CJK pixels');
        const cvCard = new Canvas(HUD_NAV_W, HUD_NAV_H);
        drawHudAlertCard(cvCard, { id: 'foresight:SPEED_BUMB', icon: 'bump', title: 'SPEED BUMP', severity: 'amber', dist: '200', unit: 'm' }, { lang: 'zh-CN' });
        assert(countPix(cvCard) > 100, 'Chinese HUD alert card must draw pixels');
        const cvPill = new Canvas(HUD_NAV_W, HUD_NAV_H);
        drawHudAlertStandalonePill(cvPill, { icon: 'traffic', severity: 'amber', dist: '500', unit: 'm', traffic: { lengthDist: '1.2', lengthUnit: 'km', delayText: '+5 min' } }, { lang: 'zh-CN' });
        assert(countPix(cvPill) > 60, 'Chinese HUD traffic pill must draw pixels');
        const cvRoadPill = new Canvas(220, 44);
        drawHudAlertPill(cvRoadPill, { icon: 'camera', title: 'SPEED CAMERA', severity: 'amber', dist: '300', unit: 'm' }, 10, 4, { lang: 'zh-CN' });
        assert(countPix(cvRoadPill) > 30, 'Chinese inline HUD alert pill must draw pixels');

    });

    /* cluster-plus-tuned: HUD ramp gauge (hud_ramp.js) */
    await test('Map gauges: every gauge paints straight and curved, stays on the map, gear strip lights the right cell', () => {
        const mapGauges = require(path.join(APP_DIR, 'map_gauges'));
        const hudRamp = require(path.join(APP_DIR, 'hud_ramp'));
        const COLm = { outline: [2, 6, 12, 242], mapRailDim: [38, 62, 92, 185], white: '#f2f5fa', cyan: '#38c7ff', icyBlue: '#5bc8ff', amber: '#ffb347', orange: '#f97316', red: '#ef4444', green: '#34d399', dim: '#9ec5eb', tagBlue: '#7fb8f0' };
        const t = { rpm: 3000, torqueNm: 300, stage: 'D', gear: 4, program: 'D', hvKw: 20, drivePct: 20, soc: 60, oilTempC: 100, coolantTempC: 95, gearboxOilC: 80, battTempC: 25, brakeBar: 20 };
        const ctxOf = (tt) => ({
            t: tt, units: unitsMod.METRIC_PRESET, thresh: { coldOilC: 75, oilWarnC: 118, coolantWarnC: 108, gearboxWarnC: 105 },
            brake: { fg: 0.2, absActive: false }, ramp: Object.assign(hudRamp.dataFrom(tt, hudRamp.optsFrom({})), {}), now: 1000, rpm: tt.rpm,
            COL: COLm, formatTemp: unitsMod.formatTemp, drawText: (cv, str, x, y, size, col, o) => cv.text(str, x, y, size, col, o), shiftRpm: 6000, rampOpts: {},
        });
        const count = (cv) => { let n = 0; for (let i = 3; i < cv.d.length; i += 4) if (cv.d[i] > 0) n++; return n; };
        mapGauges.GAUGES.forEach((spec) => {
            [{}, { style: 'curved', bend: 40, angle: -30 }, { style: 'curved', bend: -90, angle: 90 }].forEach((look) => {
                const s = {};
                Object.keys(look).forEach((k) => { s['mw_' + spec.id + '_' + k] = look[k]; });
                const geo = mapGauges.geometry(spec, s);
                const cv = new Canvas(geo.w, geo.h);
                mapGauges.paintGauge(spec, cv, geo, ctxOf(t), {});
                assert(count(cv) > 400, spec.id + ' ' + JSON.stringify(look) + ' paints too little');
                [[0, 0, 50], [1088, 480, 200], [500, 200, 100]].forEach((pl) => {
                    s['mw_' + spec.id + '_x'] = pl[0]; s['mw_' + spec.id + '_y'] = pl[1]; s['mw_' + spec.id + '_size'] = pl[2];
                    s['mw_' + spec.id + '_fx'] = 8; s['mw_' + spec.id + '_fy'] = -8;
                    const r = mapGauges.gaugeRect(spec, s, geo);
                    if (r.w <= 1088 && r.h <= 480) assert(r.x >= 0 && r.y >= 0 && r.x + r.w <= 1088 && r.y + r.h <= 480, spec.id + ' off the map ' + JSON.stringify(r));
                });
            });
        });
        // the fine nudge moves by single pixels
        const sp = mapGauges.BY_ID.g_oil, geo = mapGauges.geometry(sp, {});
        assert.strictEqual(mapGauges.gaugeRect(sp, { mw_g_oil_x: 200, mw_g_oil_fx: 3 }, geo).x - mapGauges.gaugeRect(sp, { mw_g_oil_x: 200 }, geo).x, 3);
        // gear strip: which cell is lit
        const gs = (tt) => mapGauges.gearState(ctxOf(Object.assign({}, t, tt)));
        assert.strictEqual(gs({ stage: 'P' }).index, 0);
        assert.strictEqual(gs({ stage: 'R' }).index, 1);
        assert.strictEqual(gs({ stage: 'D', gear: 1 }).index, 4);
        assert.strictEqual(gs({ stage: 'D', gear: 8 }).index, 11);
        assert.strictEqual(gs({ stage: 'D', gear: null, rampGear: 6 }).index, 9, 'the electric gear');
        assert.strictEqual(gs({ program: 'M' }).prog, 'M');
        // the shift hint: in M at the shift point the strip animates (the next gear blinks)
        const g = mapGauges.BY_ID.g_gears, gg = mapGauges.geometry(g, {}), gcv = new Canvas(gg.w, gg.h);
        const st = {};
        assert.strictEqual(mapGauges.paintGauge(g, gcv, gg, Object.assign(ctxOf(Object.assign({}, t, { program: 'M', rpm: 6300 })), { rpm: 6300 }), st), true);

        // the renderer: gauges show only in the map-area mode with the map showing, each its own layer, and the fast
        // path redraws the quick ones
        const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cpt-g-'));
        fs.writeFileSync(path.join(tmp, 'status.json'), JSON.stringify({ state: 'showing', target: 'map' }));
        const r = new OverlayRenderer({ allowPanel: true, wazeStatusPath: path.join(tmp, 'status.json') });
        const s = { enabled: true, gearStrip: 'top', slot_upper_l_1: 'g_oil', slot_upper_l_2: 'none', slot_lower_l_1: 'none', slot_upper_r_1: 'none', slot_lower_r_1: 'none' };
        const model = { lang: 'en', units: unitsMod.METRIC_PRESET, profile: { vehicleType: 'phev', engineOn: true, alerts: [] }, efficiency: {}, telemetry: t };
        r.render(model, s, 1000);
        assert(r.layers.mw_g_gears && r.layers.mw_g_gears.visible && r.layers.mw_g_gears.target === 'map');
        assert(r.layers.mw_g_oil && r.layers.mw_g_oil.visible);
        assert(!r.layers.mw_g_power || !r.layers.mw_g_power.visible, 'only the gauges in a slot');
        assert.strictEqual(r.rampFps(), 10, 'the gear strip asks for fast frames (10 a second since 0.9.43)');
        assert.strictEqual(r.renderRamp({ rpm: 2000, stage: 'D', gear: 5 }, 1100), true);
        // 0.9.48: never the panel or the HUD, whatever old settings say
        r.render(model, Object.assign({}, s, { clusterSlotMode: 'panel_only', displayTarget: 'both', hudRamp: 'on' }), 1300);
        assert(r.layers.mw_g_oil.visible, 'map area only');
        Object.keys(r.layers).forEach((n) => assert(r.layers[n].target === 'map' || !r.layers[n].visible, n + ' on ' + r.layers[n].target));
    });

    await test('Slots 0.9.48: gauges by edge and lane, parallel stacking, edge nudges, short lists only', () => {
        const slots = require(path.join(APP_DIR, 'slots'));
        const MG = require(path.join(APP_DIR, 'map_gauges'));
        const spec = JSON.parse(fs.readFileSync(path.join(APP_DIR, 'app.json'), 'utf8'));
        assert(!spec.settings.some((x) => /^mw_/.test(x.key)), 'no per-gauge X / Y / angle settings any more');
        ['displayTarget', 'clusterSlotMode', 'editorFirst', 'homeWidget', 'gaugeDraw'].forEach((k) => assert(!spec.settings.some((x) => x.key === k), k + ' gone'));
        assert(!spec.startWidget, 'no home widget');
        spec.settings.forEach((x) => assert(!x.steps || x.steps.length <= 25, x.key + ' list too long'));
        // defaults: a hybrid's first layout
        const d = slots.apply({});
        assert(d.mw_g_power_show && d.mw_g_brake_show && d.mw_g_soc_show && d.mw_g_hvkw_show && !d.mw_g_oil_show);
        // every gauge in every slot: on the edge's angle, inside the map, text along slants and inline on flats
        slots.EDGES.forEach((e) => {
            [1, 2].forEach((lane) => {
                slots.SLOT_GAUGES.forEach((g) => {
                    const o = {}; slots.EDGES.forEach((x) => { o[slots.slotKey(x, 1)] = 'none'; o[slots.slotKey(x, 2)] = 'none'; });
                    o[slots.slotKey(e, lane)] = g.id;
                    const v = MG.effective(slots.apply(o));
                    assert.strictEqual(v['mw_' + g.id + '_angle'], MG.EDGES[e].a);
                    assert.strictEqual(v['mw_' + g.id + '_label'], MG.EDGES[e].a !== 0 ? 'along' : 'inline');
                    const geo = MG.geometry(g, v), rc = MG.gaugeRect(g, v, geo);
                    assert(rc.x >= 0 && rc.y >= 0 && rc.x + rc.w <= MG.MAP_W && rc.y + rc.h <= MG.MAP_H);
                });
            });
        });
        // two lanes on a slant: parallel, the 2nd further in, and the edge's nudge moves both the same
        const startOf = (v, id) => {
            const g = MG.BY_ID[id], geo = MG.geometry(g, v), rc = MG.gaugeRect(g, v, geo);
            const sc = (v['mw_' + id + '_size'] || 100) / 100;
            return [rc.x + geo.origin[0] * sc, rc.y + geo.origin[1] * sc];
        };
        const base = { slot_lower_l_1: 'g_brake', slot_lower_l_2: 'g_regen' };
        const v0 = MG.effective(slots.apply(base));
        const a = startOf(v0, 'g_brake'), b = startOf(v0, 'g_regen');
        const E = MG.EDGES.lower_l, ang = E.a * Math.PI / 180;
        const along = (b[0] - a[0]) * Math.cos(ang) + (b[1] - a[1]) * Math.sin(ang);
        assert(Math.abs(along - 36) <= 2, 'lane 2 sits beside lane 1, moved 36 px away from the corner (' + along.toFixed(1) + ' px)');
        assert(Math.hypot(b[0] - a[0], b[1] - a[1]) > 20, 'lane 2 is one bar further in');
        const v1 = MG.effective(slots.apply(Object.assign({}, base, { edge_lower_l_in: 10, edge_lower_l_along: 20 })));
        const a1 = startOf(v1, 'g_brake'), b1 = startOf(v1, 'g_regen');
        assert(Math.abs((a1[0] - a[0]) - (b1[0] - b[0])) <= 1 && Math.abs((a1[1] - a[1]) - (b1[1] - b[1])) <= 1, 'both lanes move together');
        assert(Math.hypot(a1[0] - a[0], a1[1] - a[1]) > 15, 'the nudge moves them');
        // one gauge in two slots: the first one only
        const twice = slots.apply({ slot_upper_l_1: 'g_oil', slot_upper_r_1: 'g_oil' });
        assert.strictEqual(twice.mw_g_oil_edge, 'upper_l');
    });

    await test('Rows 0.9.49: each row turns about its start, moves, fine-moves and resizes on its own', () => {
        const slots = require(path.join(APP_DIR, 'slots'));
        const MG = require(path.join(APP_DIR, 'map_gauges'));
        const startOf = (v, id) => {
            const g = MG.BY_ID[id], geo = MG.geometry(g, v), rc = MG.gaugeRect(g, v, geo);
            const sc = (v['mw_' + id + '_size'] || 100) / 100;
            return [rc.x + geo.origin[0] * sc, rc.y + geo.origin[1] * sc];
        };
        const base = { slot_lower_l_1: 'g_brake', slot_lower_l_2: 'g_regen' };
        const v0 = MG.effective(slots.apply(base));
        const s0 = startOf(v0, 'g_brake'), r0 = startOf(v0, 'g_regen');
        // angle tweak: angle changes, start stays, other row untouched
        const va = MG.effective(slots.apply(Object.assign({}, base, { row_lower_l_1_ang: -20 })));
        assert.strictEqual(va.mw_g_brake_angle, MG.EDGES.lower_l.a - 20);
        assert.strictEqual(va.mw_g_regen_angle, MG.EDGES.lower_l.a);
        const sa = startOf(va, 'g_brake');
        assert(Math.hypot(sa[0] - s0[0], sa[1] - s0[1]) <= 3, 'turns about its start');
        // move + fine move
        const vm = MG.effective(slots.apply(Object.assign({}, base, { row_lower_l_2_mx: 16, row_lower_l_2_fy: 3 })));
        const rm = startOf(vm, 'g_regen');
        assert(Math.abs(rm[0] - r0[0] - 16) <= 1 && Math.abs(rm[1] - r0[1] - 3) <= 1, 'row 2 moved 16/3 px');
        const sm = startOf(vm, 'g_brake');
        assert(Math.abs(sm[0] - s0[0]) <= 1 && Math.abs(sm[1] - s0[1]) <= 1, 'row 1 untouched');
        // size
        const up = { slot_upper_r_1: 'g_soc' };
        const u0 = MG.effective(slots.apply(up)), us = MG.effective(slots.apply(Object.assign({}, up, { row_upper_r_1_size: 80 })));
        assert(us.mw_g_soc_size < u0.mw_g_soc_size, 'row 1 smaller');
        const a0 = startOf(u0, 'g_soc'), ss = startOf(us, 'g_soc');
        assert(Math.hypot(ss[0] - a0[0], ss[1] - a0[1]) <= 3, 'shrinks toward its start');
        // all inside the map at the extremes
        [{ row_lower_l_1_ang: 45, row_lower_l_1_size: 140, row_lower_l_1_mx: -80 }, { row_lower_l_2_ang: -45, row_lower_l_2_my: 80 }].forEach((o) => {
            const v = MG.effective(slots.apply(Object.assign({}, base, o)));
            ['g_brake', 'g_regen'].forEach((id) => {
                const g = MG.BY_ID[id], rc = MG.gaugeRect(g, v, MG.geometry(g, v));
                assert(rc.x >= 0 && rc.y >= 0 && rc.x + rc.w <= MG.MAP_W && rc.y + rc.h <= MG.MAP_H, id + ' inside');
            });
        });
    });

    await test('Widgets 0.9.50: free layout, start point kept, detail drops with size, saved and loaded', () => {
        const W = require(path.join(APP_DIR, 'widgets'));
        const MG = require(path.join(APP_DIR, 'map_gauges'));
        const lay = [{ g: 'g_oil', x: 300, y: 200, len: 200, thick: 20 }, { g: 'g_cool', x: 300, y: 260, len: 110, thick: 14 },
            { g: 'g_gbx', x: 300, y: 320, len: 90, thick: 12 }, { g: 'g_soc', look: 'arc', x: 800, y: 150 }, { g: 'g_oil', x: 10, y: 10 }, { g: 'nope' }];
        const v = MG.effective(W.apply({}, lay));
        assert(v.mw_g_oil_show && v.mw_g_cool_show && v.mw_g_soc_show && !v.mw_g_power_show);
        const startOf = (id) => { const g = MG.BY_ID[id], geo = MG.geometry(g, v), rc = MG.gaugeRect(g, v, geo); return [rc.x + geo.origin[0], rc.y + geo.origin[1], geo]; };
        const o = startOf('g_oil');
        assert(Math.abs(o[0] - 300) <= 1 && Math.abs(o[1] - 200) <= 1, 'bar starts where the widget says ' + o);
        assert.strictEqual(o[2].detail, 'full');
        assert.strictEqual(startOf('g_cool')[2].detail, 'compact');
        assert.strictEqual(startOf('g_gbx')[2].detail, 'min');
        assert(!startOf('g_gbx')[2].ticks && !startOf('g_gbx')[2].icon);
        assert.strictEqual(v.mw_g_soc_style, 'curved');
        assert.strictEqual(v.mw_g_soc_bend, 180);
        const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'wid-'));
        assert.strictEqual(W.load(dir), null, 'no layout yet: the slots apply');
        W.save(dir, lay);
        const back = W.load(dir);
        assert.strictEqual(back.length, 5, 'unknown gauges dropped');
        assert.strictEqual(back[1].len, 110);
    });

    console.log('\nAll ' + passed + ' tests passed.');
    process.exit(0);
})().catch((err) => {
    console.error('\nTEST FAILED:', err && err.stack ? err.stack : err);
    process.exit(1);
});
