'use strict';
/**
 * design.js - cluster-plus-tuned design language (0.9.34). One place for the look of every map-area gauge,
 * so a new value only says WHAT it is (its family, scale and text) and the painter decides HOW it looks.
 * docs/DESIGN_LANGUAGE.md explains the rules; these are the tokens.
 *
 * Families (what the colour means, the same everywhere):
 *   energy    regen, charging            green
 *   brake     brake force, deceleration  red
 *   thermal   oil, coolant, gearbox, air amber (cold = icy blue, over the warning = red)
 *   electric  battery, e-range, 12 V     cyan
 *   drive     power, torque, throttle    white -> warm white (electric share in blue)
 *   shift     rpm toward the shift point green -> yellow -> red, blinks at the point
 *   balance   g-forces, battery power    two-sided from a centre zero (left colour / right colour)
 */

const FAMILY = {
    energy: { ramp: ['#1f7a3a', '#35c95f', '#9cff9e'], text: '#5ee08a' },
    brake: { ramp: ['#7a1f1f', '#e04040', '#ff8a7a'], text: '#ff6b6b' },
    thermal: { ramp: ['#8a5a12', '#e0a530', '#ffd95a'], text: '#ffc04d', cold: '#5bc8ff', hot: '#ef4444' },
    electric: { ramp: ['#1d5f8a', '#38c7ff', '#a8ecff'], text: '#5fd3ff' },
    drive: { ramp: ['#9aa4b2', '#e8edf3', '#fff6e0'], text: '#f2f5fa', electric: '#3d9bff' },
    shift: { ramp: ['#2fbf4f', '#9be33a', '#ffd23a', '#ff8a2a', '#ff3b30'], text: '#f2f5fa' },
    balance: { left: '#35c95f', right: '#38c7ff', text: '#f2f5fa' },
};

const TOKENS = {
    // bar
    thickness: 20,            // px, 12..32
    segPitch: 15,             // px of bar per segment
    segGap: 0.22,             // share of a segment left dark
    frame: { gap: 1.5, width: 1.7, alpha: 220 },   // a thin line round the bar, 1.5 px off it
    glow: { width: 5, alpha: 70 },                  // a soft halo round the lit part
    unlitAlpha: 52,           // empty segments: the family colour, faint
    leadingEdge: 0.25,        // the first 1.5 px of a lit segment, a little lighter
    // text
    label: { size: 13, spacing: 1, col: '#c9d6e6' },
    value: { size: 20 },
    unit: { size: 12, col: '#8fa0b4' },
    tick: { size: 11, col: [200, 210, 222, 230] },
    icon: 18,
    // motion
    blinkMs: 90,              // shift point / warnings
    glideMs: 120,             // gear highlight
};

/** The colour of the lit part at pos (0..1 along the bar), for a model { family, warnCol, segs }. */
function familyRamp(name) { return (FAMILY[name] || FAMILY.drive).ramp; }

module.exports = { FAMILY, TOKENS, familyRamp };
