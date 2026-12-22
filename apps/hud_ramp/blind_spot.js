'use strict';
/**
 * blind_spot.js - hud_ramp 1.1.4: the car's blind spot warning (Active Blind Spot Detection / lane change warning)
 * as a small warning triangle on each side of the HUD, like the light in the door mirror.
 *
 * Signal: de.bmw.dass.driverassistanceapplications.LateralCollisionAvoidance lateralCollisionAvoidanceQualifiers,
 * decoded as Redline does it (cauliflowermossgrape/idrive7-apps apps/redline/hud-signals.js, MIT, issue #331):
 * statusLaneChangeWarning.statusLaneChangeWarningLeft / Right = WARNING_* (1: a car in that blind spot) or
 * ACUTE_WARNING_* (2, 3: indicating towards it). qualifierLaneChangeWarning FUNCTION_AVAILABLE / ACTIVE (1, 3, 9, 11)
 * says the car has the function.
 *
 * 1.1.6: the turn signals too (de.bmw.body.Light StatusFunctionsIndicators, decoded as Redline / Ambient Config do,
 * MIT): indicating towards a car in that blind spot = red and flashing, even if the car sends only WARNING_*. The car's
 * own urgent warning without our indicator (once the turn signals have been seen: a car closing in fast) = amber,
 * flashing. A value name with FLASH / BLINK in it flashes too. Each new raw value is logged (not yet seen on a car).
 *
 *   const b = new BlindSpot(signals, log).start();   b.left / b.right: the car's 'warn' | 'acute' | 'flash' | null
 *   b.shown('L' | 'R', nowMs): 'warn' (steady amber) | 'fast' (flashing amber) | 'acute' (flashing red) | null
 *   draw(cv, side, level)   one side's picture (S x S): a triangle with an arrow to that side, red for 'acute'
 *
 * Strict Node 8.16.2 (ES2017).
 */
const IFACE = 'de.bmw.dass.driverassistanceapplications.LateralCollisionAvoidance';
const LCW_ON = { FUNCTION_AVAILABLE: 1, FUNCTION_AVAILABLE_REDUCED: 1, FUNCTION_ACTIVE: 1, FUNCTION_ACTIVE_REDUCED: 1 };
const LCW_ON_NO = { 1: 1, 3: 1, 9: 1, 11: 1 };
const S = 64;           // one side's picture, px (scaled on the HUD by blindLSize / blindRSize)

const TURN_HOLD_MS = 1200;   // a turn signal counts this long after its last 'on' value (the off half of a flash)
const FLASH_MS = 200;        // the flashing triangles: this long on, this long off

function levelOf(x) {
    if (typeof x === 'number') return ({ 1: 'warn', 2: 'acute', 3: 'acute' })[x] || null;
    if (typeof x === 'string') {
        if (/^NO_|NICHT|INACTIVE|INVALID/.test(x)) return null;
        return /ACUTE/.test(x) ? 'acute' : /FLASH|BLINK/.test(x) ? 'flash' : /WARN/.test(x) ? 'warn' : null;
    }
    return null;
}

/* The turn signals (activeFunctionIndicateDirection by name or number, else the stalk's controlIndicateDirection), as
 * Redline's hud-signals.js turnOf (cauliflowermossgrape/idrive7-apps, MIT; from Ambient Config). Hazards = 'both'. */
const TURN = { DAUERBLINKEN_LINKS: 'left', TIPPBLINKEN_LINKS: 'left', DAUERBLINKEN_RECHTS: 'right', TIPPBLINKEN_RECHTS: 'right',
    WARNBLINKEN_MANUELL: 'both', CRASH_BLINKEN: 'both', AUFFAHRWARNBLINKEN: 'both', WARNBLINKEN_NACH_GEFAHRENBREMSUNG: 'both',
    FAS_RICHTUNGSBLINKEN_LOWPRIO_LINKS: 'left', FAS_RICHTUNGSBLINKEN_MIDPRIO_LINKS: 'left', FAS_RICHTUNGSBLINKEN_HIGHPRIO_LINKS: 'left',
    FAS_RICHTUNGSBLINKEN_LOWPRIO_RECHTS: 'right', FAS_RICHTUNGSBLINKEN_MIDPRIO_RECHTS: 'right', FAS_RICHTUNGSBLINKEN_HIGHPRIO_RECHTS: 'right' };
const TURN_NO = { 1: 'both', 6: 'both', 7: 'left', 8: 'right', 9: 'left', 10: 'right', 12: 'both', 13: 'both', 16: 'both', 18: 'left', 19: 'right',
    20: 'left', 21: 'right', 22: 'left', 23: 'right', 24: 'both', 25: 'both' };
const CONTROL_NO = { 1: 'left', 3: 'left', 2: 'right', 4: 'right', 8: 'both' };
const sideOf = (s) => (/BEIDSEITIG/.test(s) ? 'both' : /RECH/.test(s) ? 'right' : /(^|_)LINK/.test(s) ? 'left' : null);
function turnByName(v, x) {
    if (typeof x !== 'string' || /AUS$|^BLINKEN$|ANKUEND|QUITT|DWA|REVERS|UEBERFALL/.test(x)) return null;
    if (/WARN|CRASH/.test(x)) return 'both';
    const c = v && typeof v === 'object' ? v.controlIndicateDirection : undefined;
    const byStalk = typeof c === 'number' ? CONTROL_NO[c] || null : typeof c === 'string' ? sideOf(c) : null;
    return byStalk || (/BLINKEN|RECH|LINK/.test(x) ? sideOf(x) : null);
}
/** 'left', 'right', 'both' or null from one StatusFunctionsIndicators value. */
function turnOf(v) {
    const x = v && typeof v === 'object' ? v.activeFunctionIndicateDirection : v;
    return (typeof x === 'number' ? TURN_NO[x] : TURN[x]) || turnByName(v, x) || null;
}
/** { left, right, seen } from one lateralCollisionAvoidanceQualifiers value. */
function decode(v) {
    const w = v && typeof v === 'object' ? v.statusLaneChangeWarning : null;
    const q = v && typeof v === 'object' ? v.qualifierLaneChangeWarning : undefined;
    const left = w && typeof w === 'object' ? levelOf(w.statusLaneChangeWarningLeft) : null;
    const right = w && typeof w === 'object' ? levelOf(w.statusLaneChangeWarningRight) : null;
    const on = typeof q === 'number' ? !!LCW_ON_NO[q] : !!LCW_ON[q];
    return { left, right, seen: !!(left || right || on) };
}

class BlindSpot {
    constructor(signals, log) {
        this.signals = signals; this.log = log; this.left = null; this.right = null; this.seen = false; this.sub = null; this.subT = null;
        this.logged = {}; this.listeners = []; this.turn = null; this.turnAt = 0; this.turnSeen = false; this.turnLogged = {};
    }
    onChange(fn) { this.listeners.push(fn); }
    fire() { this.listeners.forEach((fn) => { try { fn(); } catch (e) { /* ignore */ } }); }
    /** One StatusFunctionsIndicators value. */
    updateTurn(v, nowMs) {
        const now = typeof nowMs === 'number' ? nowMs : Date.now();
        const key = JSON.stringify(v && typeof v === 'object' ? [v.activeFunctionIndicateDirection, v.controlIndicateDirection] : v);
        if (!this.turnLogged[key] && Object.keys(this.turnLogged).length < 20) { this.turnLogged[key] = 1; if (this.log) this.log.info('blind spot turn signal: ' + key); }
        this.turnSeen = true;
        const t = turnOf(v);
        if (t === 'left' || t === 'right') { const was = this.turn; this.turn = t; this.turnAt = now; if (was !== t) this.fire(); }
    }
    /** Indicating towards this side ('L' / 'R') now. */
    indicating(side, nowMs) {
        const now = typeof nowMs === 'number' ? nowMs : Date.now();
        return !!this.turn && this.turn === (side === 'L' ? 'left' : 'right') && now - this.turnAt <= TURN_HOLD_MS;
    }
    /** What to show on this side: 'warn' | 'fast' | 'acute' | null. */
    shown(side, nowMs) {
        const raw = side === 'L' ? this.left : this.right;
        if (!raw) return null;
        if (this.indicating(side, nowMs)) return 'acute';
        if (raw === 'acute') return this.turnSeen ? 'fast' : 'acute';
        return raw === 'flash' ? 'fast' : 'warn';
    }
    update(v) {
        const b = decode(v);
        const key = JSON.stringify(v && typeof v === 'object' ? [v.qualifierLaneChangeWarning, v.statusLaneChangeWarning] : v);
        if (!this.logged[key] && Object.keys(this.logged).length < 40) { this.logged[key] = 1; if (this.log) this.log.info('blind spot: ' + key); }
        const changed = b.left !== this.left || b.right !== this.right || (b.seen && !this.seen);
        this.left = b.left; this.right = b.right; if (b.seen) this.seen = true;
        if (changed) this.fire();
    }
    start() {
        if (!this.signals || typeof this.signals.watch !== 'function') return this;
        Promise.resolve(this.signals.watch(IFACE, '1', { lateralCollisionAvoidanceQualifiers: (v) => this.update(v) }, this.log))
            .then((s) => { this.sub = s; })
            .catch((e) => { if (this.log) this.log.warn('blind spot: ' + ((e && e.message) || e)); });
        Promise.resolve(this.signals.watch('de.bmw.body.Light', '1', { StatusFunctionsIndicators: (v) => this.updateTurn(v) }, this.log))
            .then((s) => { this.subT = s; })
            .catch((e) => { if (this.log) this.log.warn('blind spot turn signals: ' + ((e && e.message) || e)); });
        return this;
    }
    stop() {
        [this.sub, this.subT].forEach((s) => { if (s && s.shutdown) try { s.shutdown(); } catch (e) { /* gone */ } });
        this.sub = null; this.subT = null;
    }
}

const AMBER = [255, 184, 0, 255], RED = [255, 52, 40, 255], INK = [0, 0, 0, 255];
/** One side: a warning triangle with an arrow to that side (amber; red for the acute warning), no text; nothing for no warning. */
function draw(cv, side, level) {
    cv.clear([0, 0, 0, 0]);
    if (!level) return;
    const c = level === 'acute' ? RED : AMBER;
    const m = 3, top = [S / 2, m], bl = [m, S - m - 1], br = [S - m, S - m - 1];
    cv.convex([top, br, bl], c);
    // the arrow, cut out in black (see-through on the glass), pointing to the side the car is on
    const d = side === 'L' ? -1 : 1, cy = 42, cx = S / 2;
    const tip = cx + d * 18, neck = cx + d * 3, tail = cx - d * 16;
    cv.convex([[tip, cy], [neck, cy - 12], [neck, cy + 12]], INK);
    const x0 = Math.min(neck, tail), x1 = Math.max(neck, tail);
    cv.convex([[x0, cy - 5], [x1, cy - 5], [x1, cy + 5], [x0, cy + 5]], INK);
}

/** Whether a flashing level is in its lit half now. */
const flashOn = (level, nowMs) => !(level === 'acute' || level === 'fast') || Math.floor(nowMs / FLASH_MS) % 2 === 0;

module.exports = { BlindSpot, decode, turnOf, draw, flashOn, S, IFACE, FLASH_MS, TURN_HOLD_MS };
