'use strict';
/**
 * main.js - Cluster+ entry point for BMW iDrive 7 (MGU OAP).
 *
 * 0.9.50: one drawn screen (kit/, the idrive7-apps runtime M Vitals and Redline use): the gauge designer (free
 * map widgets, each with its own length, thickness, angle and look) and a status page; Settings are the kit's
 * drawn lists. The background (signals, the map overlay) is as before.
 *
 * Strict Node 8.16.2 (ES2017): no optional chaining, no ??, no dependencies.
 */

const fs = require('fs');
const path = require('path');
const mgu = require('./kit/mgu');
const G = require('./kit/gauges');
const P = require('./kit/ours/page');
const widgetsMod = require('./widgets');
const { Designer, draw: drawDesigner, STARTER } = require('./designer');
const fontsMod = require('./lib/fonts');
const { installStockBmwFonts, warmupCjkAsync, getFontStatus } = require('./bmw_font');
const { SignalHub } = require('./signals');
const slotsMod = require('./slots');
// 0.9.49: one page per place on the map cutout: [main menu row, page, edge]
const SLOT_PAGES = [['TAB_UL', 'UL', 'upper_l'], ['TAB_LL', 'LL', 'lower_l'], ['TAB_UR', 'UR', 'upper_r'], ['TAB_LR', 'LR', 'lower_r'],
    ['TAB_TOP', 'TOP', 'top'], ['TAB_BOTTOM', 'BOTTOM', 'bottom']];
const { EfficiencyTracker } = require('./efficiency');
const { VehicleProfile } = require('./vehicle_profile');
const { OverlayRenderer } = require('./overlay_renderer');
const {
    getWingGeometry,
    setWingGeometry,
    resetWingGeometry,
    loadWingGeometryFile,
    saveWingGeometryFile,
} = require('./image_decode');
const { formatTemp, formatSpeed, resolveUnits } = require('./units');
const { DEFAULT_WIDGET_ORDER, WIDGET_META, normalizeWidgetOrder, moveWidgetInOrder, isWidgetEnabled } = require('./media_tracker');
const { resolveLanguage, normalizeActiveLang, tr, trRhmi, formatDiagLanguage } = require('./i18n');

const CAL_CURVES = ['outer', 'inner', 'top', 'handleBottom', 'bottom'];
const CAL_CURVE_LABELS = {
    outer: 'Outer Right',
    inner: 'Inner Left',
    top: 'Top & Handle Top',
    handleBottom: 'Pan Handle Bottom',
    bottom: 'Bottom Edge',
};
const CAL_STEPS = [1, 2, 5, 15];
const CAL_MIRROR_PATH = '/tmp/cluster_metrics_backdrop.json';

const STATIC_BUTTON_EN_LABELS = {
    BTN_DIAG: 'Live Telemetry & Diagnostics',
    ALERT_TPMS_LOW: 'Preview: Tire Pressure Low (Amber)',
    ALERT_TPMS_CRIT: 'Preview: Tire Flat Critical (Red)',
    ALERT_TPMS_HOT: 'Preview: Tire Temp High (Amber)',
    ALERT_GBX_WARN: 'Preview: Gearbox Oil Hot (Amber)',
    ALERT_GBX_CRIT: 'Preview: Gearbox Temp Critical (Red)',
    ALERT_OIL_HOT: 'Preview: Engine Oil Hot (Amber)',
    ALERT_HV_HOT: 'Preview: HV Battery Hot (Amber)',
    ALERT_12V_SOC: 'Preview: 12V Battery Low % (Amber)',
    ALERT_12V_VOLT: 'Preview: 12V Voltage Critical (Red)',
    ALERT_BRAKE_HOT: 'Preview: Downhill Brakes Hot (Red)',
    ALERT_CLEAR: 'Clear Active Preview',
    WO_MOVE_UP: 'Move Selected Up',
    WO_MOVE_DOWN: 'Move Selected Down',
    WO_RESET: 'Reset to Default Order',
    CAL_PT_PREV: 'Previous Point',
    CAL_PT_NEXT: 'Next Point',
    CAL_ADD_PT: 'Add Control Point',
    CAL_DEL_PT: 'Remove Selected Point',
    CAL_SAVE: 'Save Calibration to File',
    CAL_RESET: 'Reset to Default Curves',
    BTN_READ_NOW: 'Read UDS Sensors Now',
    BTN_PROBE_BRAKE: 'Record 30s Brake & HUD Nav Probe',
};

function asciiOnly(str) {
    return String(str || '').replace(/\u00B0/g, ' ').replace(/[^\x20-\x7e]/g, '');
}

function cleanRhmiText(str) {
    return String(str || '').replace(/[\u0000-\u001f\x7f]/g, ' ');
}

function fmtTempAscii(tempC, units) {
    return asciiOnly(formatTemp(tempC, units).text);
}

function buildPreviewTpms(liveTpms, overrideCorner, overrideVal) {
    const base = {
        FL: { pressureBar: 2.41, targetBar: 2.41, tempC: 24 },
        FR: { pressureBar: 2.41, targetBar: 2.41, tempC: 24 },
        RL: { pressureBar: 2.62, targetBar: 2.62, tempC: 23 },
        RR: { pressureBar: 2.62, targetBar: 2.62, tempC: 23 },
    };
    const src = liveTpms && typeof liveTpms === 'object' ? liveTpms : {};
    ['FL', 'FR', 'RL', 'RR'].forEach((k) => {
        if (src[k] && typeof src[k].pressureBar === 'number') {
            base[k] = Object.assign({}, base[k], src[k]);
        }
    });
    if (overrideCorner && base[overrideCorner]) {
        base[overrideCorner] = Object.assign({}, base[overrideCorner], overrideVal);
    }
    return base;
}

function buildPreviewAlertByKey(key, units, seq, liveTpms, lang) {
    const isBar = units && units.pressUnit === 'bar';
    const isF = units && units.tempUnit === 'F';
    const l = normalizeActiveLang(lang);
    const flName = tr(l, 'cornerName.FL', 'Front Left');
    const frName = tr(l, 'cornerName.FR', 'Front Right');
    if (key === 'tpms_low') {
        const val = isBar ? '1.9 bar' : '28 psi';
        const tgtVal = isBar ? '2.4 bar' : '35 psi';
        const tgt = tr(l, 'alert.tpms.target', ' (Target {0})', tgtVal);
        return {
            id: 'tpms', severity: 'amber', corner: 'FL', seq,
            label: isBar ? 'FL 1.9b' : 'FL 28psi',
            hudText: tr(l, 'alert.tpms.hudLow', 'Tire Pressure Low'),
            title: tr(l, 'alert.tpms.titleLow', 'TIRE PRESSURE LOW'),
            heroVal: val,
            detail: tr(l, 'alert.tpms.detail', '{0}: {1}{2}', flName, val, tgt),
            advice: tr(l, 'alert.tpms.adviceLow', 'Inflate tire when safe'),
            previewTpms: buildPreviewTpms(liveTpms, 'FL', { pressureBar: 1.93, targetBar: 2.41 }),
            desc: trRhmi(l, 'Preview: Tire Pressure Low (Amber)'),
        };
    }
    if (key === 'tpms_crit') {
        const val = isBar ? '1.4 bar' : '21 psi';
        const tgtVal = isBar ? '2.4 bar' : '35 psi';
        const tgt = tr(l, 'alert.tpms.target', ' (Target {0})', tgtVal);
        return {
            id: 'tpms', severity: 'red', corner: 'FL', seq,
            label: isBar ? 'FL 1.4b' : 'FL 21psi',
            hudText: tr(l, 'alert.tpms.hudCrit', 'Tire Pressure Critical'),
            title: tr(l, 'alert.tpms.titleCrit', 'TIRE FLAT - CRITICAL'),
            heroVal: val,
            detail: tr(l, 'alert.tpms.detail', '{0}: {1}{2}', flName, val, tgt),
            advice: tr(l, 'alert.tpms.adviceCrit', 'Stop safely & inspect tire'),
            previewTpms: buildPreviewTpms(liveTpms, 'FL', { pressureBar: 1.44, targetBar: 2.41 }),
            desc: trRhmi(l, 'Preview: Tire Flat Critical (Red)'),
        };
    }
    if (key === 'tpms_hot') {
        const val = isF ? '187\u00B0F' : '86\u00B0C';
        const lim = isF ? '185\u00B0F' : '85\u00B0C';
        return {
            id: 'tpms_temp', severity: 'amber', corner: 'FR', seq,
            label: isF ? 'FR 187\u00B0F' : 'FR 86\u00B0C',
            hudText: tr(l, 'alert.tpmsTemp.hudHigh', 'Tire Temp High'),
            title: tr(l, 'alert.tpmsTemp.titleHigh', 'TIRE TEMP HIGH'),
            heroVal: val,
            detail: tr(l, 'alert.tpmsTemp.detail', '{0}: {1} (Limit {2})', frName, val, lim),
            advice: tr(l, 'alert.tpmsTemp.advice', 'Reduce speed & let tire cool'),
            previewTpms: buildPreviewTpms(liveTpms, 'FR', { tempC: 86 }),
            desc: trRhmi(l, 'Preview: Tire Temp High (Amber)'),
        };
    }
    if (key === 'gbx_warn') {
        const val = isF ? '226\u00B0F' : '108\u00B0C';
        const lim = isF ? '221\u00B0F' : '105\u00B0C';
        return {
            id: 'gbox', page: 'thermals', severity: 'amber', seq,
            label: tr(l, 'alert.gbx.label', 'GBX {0}', val),
            hudText: tr(l, 'alert.gbx.hudHot', 'Gearbox Hot'),
            title: tr(l, 'alert.gbx.titleHot', 'GEARBOX OIL HOT'),
            heroVal: val,
            detail: tr(l, 'alert.gbx.detail', 'Transmission oil > {0}', lim),
            advice: tr(l, 'alert.gbx.adviceHot', 'Reduce load & allow cooling'),
            desc: trRhmi(l, 'Preview: Gearbox Oil Hot (Amber)'),
        };
    }
    if (key === 'gbx_crit') {
        const val = isF ? '244\u00B0F' : '118\u00B0C';
        const lim = isF ? '239\u00B0F' : '115\u00B0C';
        return {
            id: 'gbox', page: 'thermals', severity: 'red', seq,
            label: tr(l, 'alert.gbx.label', 'GBX {0}', val),
            hudText: tr(l, 'alert.gbx.hudCrit', 'Gearbox Critical'),
            title: tr(l, 'alert.gbx.titleCrit', 'GEARBOX TEMP CRITICAL'),
            heroVal: val,
            detail: tr(l, 'alert.gbx.detail', 'Transmission oil > {0}', lim),
            advice: tr(l, 'alert.gbx.adviceCrit', 'Pull over safely & cool down'),
            desc: trRhmi(l, 'Preview: Gearbox Temp Critical (Red)'),
        };
    }
    if (key === 'oil_hot') {
        const val = isF ? '262\u00B0F' : '128\u00B0C';
        const lim = isF ? '257\u00B0F' : '125\u00B0C';
        return {
            id: 'oil_temp', page: 'thermals', severity: 'amber', seq,
            label: tr(l, 'alert.oil.label', 'OIL {0}', val),
            hudText: tr(l, 'alert.oil.hudHot', 'Engine Oil Hot'),
            title: tr(l, 'alert.oil.titleHot', 'ENGINE OIL HOT'),
            heroVal: val,
            detail: tr(l, 'alert.oil.detail', 'Engine oil temperature > {0}', lim),
            advice: tr(l, 'alert.oil.adviceHot', 'Reduce engine load to cool oil'),
            desc: trRhmi(l, 'Preview: Engine Oil Hot (Amber)'),
        };
    }
    if (key === 'hv_hot') {
        const val = isF ? '113\u00B0F' : '45\u00B0C';
        const lim = isF ? '108\u00B0F' : '42\u00B0C';
        return {
            id: 'hv_temp', page: 'thermals', severity: 'amber', seq,
            label: tr(l, 'alert.hvTemp.label', 'HV {0}', val),
            hudText: tr(l, 'alert.hvTemp.hudHot', 'HV Battery Hot'),
            title: tr(l, 'alert.hvTemp.titleHot', 'HV BATTERY HOT'),
            heroVal: val,
            detail: tr(l, 'alert.hvTemp.detailOver', 'HV pack temperature > {0}', lim),
            advice: tr(l, 'alert.hvTemp.adviceOver', 'EV power & regen may be reduced'),
            desc: trRhmi(l, 'Preview: HV Battery Hot (Amber)'),
        };
    }
    if (key === 'soc12') {
        return {
            id: 'soc12', page: 'electrical', severity: 'amber', seq,
            label: '12V 52%',
            hudText: tr(l, 'alert.soc12.hudLow', '12V Battery Low'),
            title: tr(l, 'alert.soc12.titleLow', '12V BATTERY LOW'),
            heroVal: '52%',
            detail: tr(l, 'alert.soc12.detail', '12V Aux State of Charge < {0}', '55%'),
            advice: tr(l, 'alert.soc12.advice', 'Drive or charge to replenish 12V'),
            desc: trRhmi(l, 'Preview: 12V Battery Low % (Amber)'),
        };
    }
    if (key === 'v12') {
        return {
            id: 'v12', page: 'electrical', severity: 'red', seq,
            label: '12V 11.5V',
            hudText: tr(l, 'alert.v12.hudCrit', '12V Battery Critical'),
            title: tr(l, 'alert.v12.titleCrit', '12V VOLTAGE CRITICAL'),
            heroVal: '11.5 V',
            detail: tr(l, 'alert.v12.detail', '12V Aux Voltage < {0}', '11.7 V'),
            advice: tr(l, 'alert.v12.adviceCrit', 'Check charging system / battery'),
            desc: trRhmi(l, 'Preview: 12V Voltage Critical (Red)'),
        };
    }
    if (key === 'brake_hot') {
        return {
            id: 'brake_heat', page: 'brakes', severity: 'red', seq,
            label: tr(l, 'alert.brake.label', 'BRK {0}%', 90),
            hudText: tr(l, 'alert.brake.hudCrit', 'Brakes Hot - Downshift'),
            title: tr(l, 'alert.brake.titleCrit', 'BRAKES HOT'),
            heroVal: '90%',
            detail: tr(l, 'alert.brake.detail', 'Estimated rotor heat > {0}', '85%'),
            advice: tr(l, 'alert.brake.advice', 'Use lower gear / coast to cool'),
            desc: trRhmi(l, 'Preview: Downhill Brakes Hot (Red)'),
        };
    }
    return null;
}

function createBackgroundRuntime(bg) {
    const { settings, log, dataDir } = bg;
    installStockBmwFonts(fontsMod, { cacheDir: dataDir, log });
    const cjkWarmupTimer = setTimeout(() => {
        try { warmupCjkAsync(log); } catch (e) { /* non-fatal */ }
    }, 1500);
    if (cjkWarmupTimer && typeof cjkWarmupTimer.unref === 'function') cjkWarmupTimer.unref();
    const calFilePath = dataDir ? path.join(dataDir, 'backdrop_calibration.json') : CAL_MIRROR_PATH;
    const loadedCal = loadWingGeometryFile(calFilePath);
    if (loadedCal && log && typeof log.info === 'function') {
        log.info('Loaded custom backdrop calibration from ' + calFilePath);
    }

    // Migrate legacy v0.6/v0.7.0 rightWidgetMode dropdown into widgetMedia + widgetTrip checkboxes once
    if (settings.values && settings.values.rightWidgetMode !== undefined) {
        const leg = settings.values.rightWidgetMode;
        delete settings.values.rightWidgetMode;
        if (leg === 'media') {
            settings.set('widgetMedia', true);
            settings.set('widgetTrip', false);
        } else if (leg === 'trip') {
            settings.set('widgetMedia', false);
            settings.set('widgetTrip', true);
        } else if (leg === 'off') {
            settings.set('widgetMedia', false);
            settings.set('widgetTrip', false);
        } else {
            settings.set('widgetMedia', true);
            settings.set('widgetTrip', true);
        }
    }

    // Migrate legacy single smartAlerts=false toggle into per-category alert checkboxes once
    if (settings.values && settings.values.smartAlerts !== undefined) {
        const legAlerts = settings.values.smartAlerts;
        delete settings.values.smartAlerts;
        if (legAlerts === false) {
            settings.set('alertTires', false);
            settings.set('alertThermals', false);
            settings.set('alertElectrical', false);
            settings.set('alertBrakes', false);
            settings.set('alertColdRpm', false);
        }
    }

    const hub = new SignalHub(bg);
    const effTracker = new EfficiencyTracker();
    const profileEval = new VehicleProfile();
    const renderer = new OverlayRenderer({ log, dataDir });
    let prevEnabled = settings.get('enabled') !== false;

    const state = {
        hub,
        effTracker,
        profileEval,
        renderer,
        diagVisible: false,
        calFilePath,
        backdropCal: {
            active: false,
            curve: 'outer',
            pointIdx: 0,
            step: 5,
            saved: Boolean(loadedCal),
            savedPath: loadedCal ? calFilePath : '',
        },
        alertPreviewKey: null,
        alertPreviewSeq: 0,
        alertPreviewUntilMs: 0,
        onUiTick: null,
        setAlertPreview(key, nowMs) {
            const now = typeof nowMs === 'number' ? nowMs : Date.now();
            if (!key) {
                state.alertPreviewKey = null;
                state.alertPreviewUntilMs = 0;
                return false;
            }
            state.alertPreviewKey = key;
            state.alertPreviewSeq = (state.alertPreviewSeq + 1) % 1000000;
            state.alertPreviewUntilMs = now + 30000;
            return true;
        },
        computeModel(nowMs) {
            const now = typeof nowMs === 'number' ? nowMs : Date.now();
            const telemetry = hub.snapshot(now);
            const units = hub.resolvedUnits();
            const lang = resolveLanguage(settings.get('language'), telemetry.displayLanguage);
            const profile = profileEval.evaluate(telemetry, settings.values, units, now, lang);
            const efficiency = effTracker.update({
                speedKmh: telemetry.speedKmh,
                rpm: telemetry.rpm,
                engineOn: profile.engineOn,
                hvKw: telemetry.hvKw,
                dmeFuelLh: telemetry.dmeFuelLh,
                injVolumeRaw: telemetry.injVolumeRaw,
                bcFuelLPer100km: telemetry.bcFuelLPer100km,
            }, now);
            let previewAlert = null;
            let alertPreviewRemSec = 0;
            if (state.alertPreviewKey && state.alertPreviewUntilMs > now) {
                previewAlert = buildPreviewAlertByKey(state.alertPreviewKey, units, state.alertPreviewSeq, telemetry.tpms, lang);
                alertPreviewRemSec = Math.ceil((state.alertPreviewUntilMs - now) / 1000);
            } else if (state.alertPreviewUntilMs > 0) {
                state.alertPreviewKey = null;
                state.alertPreviewUntilMs = 0;
            }
            return { telemetry, units, profile, efficiency, previewAlert, alertPreviewRemSec, backdropCal: state.backdropCal, lang };
        },
        tick(nowMs, forceUi) {
            const now = typeof nowMs === 'number' ? nowMs : Date.now();
            const model = state.computeModel(now);
            renderer.render(model, settings.values, now);
            syncRampTimer();
            const animating = Boolean(
                (model.telemetry && model.telemetry.hudNav && model.telemetry.hudNav.laneAnimating) ||
                (typeof renderer.isPageDotsFading === 'function' && renderer.isPageDotsFading(now))
            );
            syncLaneAnimTimer(animating);
            if (typeof state.onUiTick === 'function') {
                state.onUiTick(model, now, Boolean(forceUi));
            }
            return model;
        },
        cleanup() {
            clearInterval(timer);
            clearTimeout(cjkWarmupTimer);
            syncLaneAnimTimer(false);
            if (rampTimer) { clearInterval(rampTimer); rampTimer = null; rampFpsNow = 0; }
            hub.stop();
            renderer.close();
        },
    };

    // cluster-plus-tuned: the HUD ramp gauge's own frames (10-20 fps, setting rampFps) between the full 4 Hz renders;
    // runs only while the ramp shows (renderer.rampFps() is 0 otherwise)
    let rampTimer = null;
    let rampFpsNow = 0;
    function syncRampTimer() {
        const fps = typeof renderer.rampFps === 'function' ? renderer.rampFps() : 0;
        if (fps === rampFpsNow) return;
        if (rampTimer) { clearInterval(rampTimer); rampTimer = null; }
        rampFpsNow = fps;
        if (fps > 0) {
            rampTimer = setInterval(() => {
                try {
                    const now = Date.now();
                    renderer.renderRamp(hub.rampSnapshot(now), now);
                } catch (e) { log.warn('ramp tick: ' + (e.message || e)); }
            }, Math.round(1000 / fps));
            if (rampTimer && typeof rampTimer.unref === 'function') rampTimer.unref();
        }
    }

    let laneAnimTimer = null;
    function syncLaneAnimTimer(active) {
        if (active && !laneAnimTimer) {
            laneAnimTimer = setInterval(() => {
                try { state.tick(Date.now(), false); } catch (e) { log.warn('anim tick: ' + (e.message || e)); }
            }, 50);
            if (laneAnimTimer && typeof laneAnimTimer.unref === 'function') laneAnimTimer.unref();
        } else if (!active && laneAnimTimer) {
            clearInterval(laneAnimTimer);
            laneAnimTimer = null;
        }
    }

    hub.onLanguageChange = () => {
        try { state.tick(Date.now(), true); } catch (e) { /* ignore */ }
    };
    hub.onSleepStateChange = () => {
        try { state.tick(Date.now(), false); } catch (e) { /* ignore */ }
    };
    hub.onCallStateChange = () => {
        if (settings.get('clusterCallYield') === true || settings.get('displayTarget') !== 'cluster') {
            try { state.tick(Date.now(), false); } catch (e) { /* ignore */ }
        }
    };
    hub.start();
    renderer.connect();

    hub.syncDemand(settings.values, { diagVisible: false, widgetLayout: state.widgetLayout });

    settings.onChange(() => {
        hub.syncDemand(settings.values, { diagVisible: state.diagVisible, widgetLayout: state.widgetLayout });
        const nowEnabled = settings.get('enabled') !== false;
        if (!prevEnabled && nowEnabled) {
            if (hub.mediaTracker && typeof hub.mediaTracker.refresh === 'function') {
                hub.mediaTracker.refresh();
            }
            hub.pollNow().then(() => state.tick(Date.now(), true)).catch(() => {});
        }
        prevEnabled = nowEnabled;
        state.tick(Date.now(), true);
    });

    const timer = setInterval(() => {
        try { state.tick(Date.now(), false); } catch (e) { log.warn('tick: ' + (e.message || e)); }
    }, 250);
    state.tick(Date.now(), false);

    return state;
}

/* ---------- 0.9.50: the drawn screen (kit/): the gauge designer and a status page ---------- */

const PAGE_TABS = ['Gauge designer', 'Status'];

/** The status page's words (kept apart from drawing so the tests can read them). */
function statusWords(runtime, settings, version) {
    const { hub, renderer } = runtime;
    const model = runtime.lastModel || runtime.computeModel(Date.now());
    const t = model.telemetry || {}, units = model.units;
    const enabled = settings.get('enabled') !== false;
    const state = !enabled ? 'Paused (Enable Cluster+ is off)' : renderer.ready ? 'Drawing on the map' : 'Waiting for the Cluster renderer';
    const num = (v, d, u) => (typeof v === 'number' && isFinite(v) ? v.toFixed(d) + u : null);
    const lay = runtime.widgetLayout;
    return {
        state, color: !enabled ? 'warn' : renderer.ready ? 'ok' : 'dim',
        sub: 'Cluster+ (tuned) ' + version + '  |  ' + (t.demo ? 'demo values' : 'live values') + '  |  '
            + (lay ? lay.length + ' gauge widget' + (lay.length === 1 ? '' : 's') : 'slot layout (0.9.49)'),
        tiles: [
            { label: 'Battery', value: num(t.soc, 0, ' %') },
            { label: 'HV power', value: num(t.hvKw, 1, ' kW') },
            { label: 'Engine', value: num(t.rpm, 0, ' rpm') },
            { label: 'Oil', value: typeof t.oilTempC === 'number' ? formatTemp(t.oilTempC, units).text : null },
            { label: 'Coolant', value: typeof t.coolantTempC === 'number' ? formatTemp(t.coolantTempC, units).text : null },
        ],
    };
}

mgu.run({
    async background(bg) {
        const state = createBackgroundRuntime(bg);
        const { hub, renderer, log } = Object.assign({ log: bg.log }, state);
        // the designer's layout (map_widgets.json); none yet = the slot settings, as before
        state.widgetLayout = bg.dataDir ? widgetsMod.load(bg.dataDir) : null;
        state.widgetLayoutVer = 1;
        const sync = () => hub.syncDemand(bg.settings.values, { diagVisible: false, widgetLayout: state.widgetLayout });
        const applyLayout = () => {
            renderer.widgetLayout = state.widgetLayout;
            renderer.widgetLayoutVer = state.widgetLayoutVer;
        };
        applyLayout();
        sync();
        bg.settings.onChange(sync);
        let saveTimer = null;
        state.setLayout = (list, opts) => {
            state.widgetLayout = Array.isArray(list) ? list.slice() : null;
            state.widgetLayoutVer++;
            applyLayout();
            sync();
            state.tick(Date.now(), true);
            if (!bg.dataDir) return;
            clearTimeout(saveTimer);
            saveTimer = setTimeout(() => {
                try {
                    if (state.widgetLayout) widgetsMod.save(bg.dataDir, state.widgetLayout);
                    else fs.unlinkSync(path.join(bg.dataDir, 'map_widgets.json'));
                } catch (e) { if (e.code !== 'ENOENT') log.warn('widgets save: ' + (e.message || e)); }
            }, opts && opts.now ? 0 : 600);
        };
        const tick0 = state.tick;
        state.tick = (now, force) => { const m = tick0(now, force); state.lastModel = m; return m; };
        return state;
    },

    async start(ctx) {
        const { ui, settings, log } = ctx;
        const W = P.W, H = P.H;
        const version = (ctx.spec && ctx.spec.version) ? 'v' + ctx.spec.version : '';
        const runtime = ctx.background;
        if (!runtime) {
            ctx.loop('MAIN', 2, async () => {
                const t = ctx.theme(), cv = ctx.canvas(W, H).clear(t.bg);
                P.status(cv, t, 24, P.TOP, W - 48, 200, { title: 'Cluster+', state: 'Safe mode: not started', color: 'warn' });
                G.frame(cv, t, ['Cluster+'], 0);
                await ui.image('MAIN_GFX', cv);
            });
            return;
        }
        const { renderer } = runtime;
        let tab = 0;
        const start = runtime.widgetLayout || widgetsMod.fromSettings(settings.values);
        const d = new Designer({
            layout: start.length ? start : null,
            changed: (list) => runtime.setLayout(list),
        });
        // the cluster shows the gauges (map overlay on, without a route) while this screen is open
        const studio = (open) => {
            if (renderer.studioOpen === open) return;
            renderer.studioOpen = open;
            runtime.tick(Date.now(), true);
        };
        ui.onVisible((name, v) => { if (name === 'MAIN') studio(!!v); });
        if (ui.isVisible('MAIN')) studio(true);
        if (typeof ctx.onTab === 'function') ctx.onTab((i) => { if (i >= 0 && i < PAGE_TABS.length) tab = i; });

        const reset = () => {
            runtime.setLayout(null, { now: true });
            const fresh = widgetsMod.fromSettings(settings.values);
            d.list = (fresh.length ? fresh : STARTER).map(widgetsMod.normalize).filter(Boolean);
            d.sel = d.list.length ? 0 : -1;
            d.note = 'Back to the slot layout. Any change here makes it widgets again.';
        };

        const render = async () => {
            const t = ctx.theme(), cv = ctx.canvas(W, H).clear(t.bg);
            if (tab === 0) {
                drawDesigner(cv, t, d, G, P);
            } else {
                const w = statusWords(runtime, settings, version);
                const x = 24, cw = W - 48;
                P.status(cv, t, x, P.TOP, cw, 176, { title: 'Cluster+ on the map', state: w.state, color: w.color, sub: w.sub });
                P.tiles(cv, t, x, P.TOP + 192, cw, 96, w.tiles);
                P.actions(cv, t, x, P.TOP + 306, cw, 64, [
                    { label: 'Open the designer', run: () => { tab = 0; }, key: 'design', primary: true },
                    { label: 'Back to slot layout', run: reset, key: 'reset', confirm: true },
                ]);
                P.note(cv, t, x + 4, 506, cw, d.note || 'Settings (bar): units, warnings, gauge look. The designer tab places the gauges.');
            }
            G.frame(cv, t, PAGE_TABS, tab);
            await ui.image('MAIN_GFX', cv);
        };
        ctx.loop('MAIN', 4, render);
        ctx.stop = () => { studio(false); };
    },
});

module.exports = { statusWords, PAGE_TABS };
