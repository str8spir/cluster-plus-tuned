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
 *   const b = new BlindSpot(signals, log).start();   b.left / b.right: 'warn' | 'acute' | null;  b.seen
 *   draw(cv, side, level, t)   one side's picture (S x S): amber triangle with "!", red for the acute warning
 *
 * Strict Node 8.16.2 (ES2017).
 */
const IFACE = 'de.bmw.dass.driverassistanceapplications.LateralCollisionAvoidance';
const LCW_ON = { FUNCTION_AVAILABLE: 1, FUNCTION_AVAILABLE_REDUCED: 1, FUNCTION_ACTIVE: 1, FUNCTION_ACTIVE_REDUCED: 1 };
const LCW_ON_NO = { 1: 1, 3: 1, 9: 1, 11: 1 };
const S = 64;           // one side's picture, px (scaled on the HUD by blindSize)

function levelOf(x) {
    if (typeof x === 'number') return ({ 1: 'warn', 2: 'acute', 3: 'acute' })[x] || null;
    if (typeof x === 'string') return /ACUTE/.test(x) ? 'acute' : /^WARNING_/.test(x) ? 'warn' : null;
    return null;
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
    constructor(signals, log) { this.signals = signals; this.log = log; this.left = null; this.right = null; this.seen = false; this.sub = null; this.logged = {}; this.listeners = []; }
    onChange(fn) { this.listeners.push(fn); }
    update(v) {
        const b = decode(v);
        const key = JSON.stringify(v && typeof v === 'object' ? [v.qualifierLaneChangeWarning, v.statusLaneChangeWarning] : v);
        if (!this.logged[key] && Object.keys(this.logged).length < 40) { this.logged[key] = 1; if (this.log) this.log.info('blind spot: ' + key); }
        const changed = b.left !== this.left || b.right !== this.right || (b.seen && !this.seen);
        this.left = b.left; this.right = b.right; if (b.seen) this.seen = true;
        if (changed) this.listeners.forEach((fn) => { try { fn(); } catch (e) { /* ignore */ } });
    }
    start() {
        if (!this.signals || typeof this.signals.watch !== 'function') return this;
        Promise.resolve(this.signals.watch(IFACE, '1', { lateralCollisionAvoidanceQualifiers: (v) => this.update(v) }, this.log))
            .then((s) => { this.sub = s; })
            .catch((e) => { if (this.log) this.log.warn('blind spot: ' + ((e && e.message) || e)); });
        return this;
    }
    stop() { if (this.sub && this.sub.shutdown) try { this.sub.shutdown(); } catch (e) { /* gone */ } this.sub = null; }
}

const AMBER = [255, 184, 0, 255], RED = [255, 52, 40, 255], INK = [0, 0, 0, 255];
/** One side: a warning triangle with "!" (amber; red for the acute warning), nothing for no warning. */
function draw(cv, side, level) {
    cv.clear([0, 0, 0, 0]);
    if (!level) return;
    const c = level === 'acute' ? RED : AMBER;
    const m = 4, top = [S / 2, m], bl = [m, S - m - 2], br = [S - m, S - m - 2];
    cv.convex([top, br, bl], c);
    // the "!" in black (see-through on the glass: it reads as a cut-out)
    cv.convex([[S / 2 - 4, 22], [S / 2 + 4, 22], [S / 2 + 2.5, 44], [S / 2 - 2.5, 44]], INK);
    cv.convex([[S / 2 - 3.5, 48], [S / 2 + 3.5, 48], [S / 2 + 3.5, 54], [S / 2 - 3.5, 54]], INK);
}

module.exports = { BlindSpot, decode, draw, S, IFACE };
