'use strict';
/**
 * main.js - HUD ramp (hybrid) entry point. The HUD drawing is hud_app.js (background). 1.1.0: the head-unit
 * screen is drawn with the shared kit (kit/, the idrive7-apps runtime M Vitals and Redline use): the HUD's state,
 * the test switches and quick position / size buttons; Settings are the kit's drawn lists. Every change is a press.
 * Strict Node 8.16.2 (ES2017).
 */
const mgu = require('./kit/mgu');
const G = require('./kit/gauges');
const P = require('./kit/ours/page');
const { createBackground } = require('./hud_app');

/** The next value of a number setting's list in direction d (stays at the ends). */
function stepSetting(settings, key, d) {
    const s = settings.item(key);
    if (!s || !Array.isArray(s.steps) || !s.steps.length) return;
    const list = s.steps, v = settings.get(key);
    let i = list.indexOf(v);
    if (i < 0) i = list.reduce((b, x, j) => (Math.abs(x - v) < Math.abs(list[b] - v) ? j : b), 0);
    const n = Math.max(0, Math.min(list.length - 1, i + d));
    if (list[n] !== v) settings.set(key, list[n]);
}

/** The page's words (kept apart from drawing so the tests can read them). */
function words(rt, settings, version) {
    const st = rt.st;
    const on = settings.get('enabled') !== false;
    const shown = !!st.layer;
    return {
        state: on ? (st.status || 'Starting') : 'Off (Show the ramp is off)',
        color: !on ? 'warn' : shown ? 'ok' : 'dim',
        sub: 'HUD ramp (hybrid) ' + version + '  |  Redline\'s own HUD must be off',
        tiles: [
            { label: 'Ramp', value: settings.display('rampX') + ', ' + settings.display('rampY') },
            { label: 'Size', value: settings.display('rampSize') },
            { label: 'Shows', value: settings.display('rampShows') },
            { label: 'On a route', value: settings.display('onRoute') },
        ],
    };
}

mgu.run({
    async background(bg) {
        return createBackground(bg);
    },
    async start(ctx) {
        const { ui, settings } = ctx;
        const W = P.W, H = P.H;
        const version = (ctx.spec && ctx.spec.version) ? 'v' + ctx.spec.version : '';
        const rt = ctx.background;
        if (!rt) {
            ctx.loop('MAIN', 2, async () => {
                const t = ctx.theme(), cv = ctx.canvas(W, H).clear(t.bg);
                P.status(cv, t, 24, P.TOP, W - 48, 200, { title: 'HUD', state: 'Safe mode: not started', color: 'warn' });
                G.frame(cv, t, ['HUD ramp'], 0);
                await ui.image('MAIN_GFX', cv);
            });
            return;
        }
        const flip = (k) => () => settings.set(k, !settings.get(k));
        const step = (k, d) => () => stepSetting(settings, k, d);
        ctx.loop('MAIN', 4, async () => {
            const t = ctx.theme(), cv = ctx.canvas(W, H).clear(t.bg);
            const w = words(rt, settings, version);
            const x = 24, cw = W - 48;
            P.status(cv, t, x, P.TOP, cw, 170, { title: 'HUD', state: w.state, color: w.color, sub: w.sub,
                badge: settings.get('hudTest') ? { text: 'Test pattern', color: 'warn' } : null });
            P.tiles(cv, t, x, P.TOP + 180, cw, 80, w.tiles);
            let y = P.TOP + 270;
            P.actions(cv, t, x, y, cw, 50, [
                { label: settings.get('enabled') !== false ? 'Show the ramp: on' : 'Show the ramp: off', run: flip('enabled'), key: 'on', primary: settings.get('enabled') !== false },
                { label: settings.get('hudTest') ? 'Test pattern: on' : 'Test pattern: off', run: flip('hudTest'), key: 'test', primary: !!settings.get('hudTest') },
                { label: settings.get('rampTest') ? 'Sweep: on' : 'Sweep: off', run: flip('rampTest'), key: 'sweep', primary: !!settings.get('rampTest') },
            ]);
            y += 58;
            P.actions(cv, t, x, y, cw, 50, [
                { label: '<', run: step('rampX', -1), key: 'xl' }, { label: '>', run: step('rampX', 1), key: 'xr' },
                { label: '^', run: step('rampY', -1), key: 'yu' }, { label: 'v', run: step('rampY', 1), key: 'yd' },
                { label: 'Smaller', run: step('rampSize', -1), key: 's-' }, { label: 'Bigger', run: step('rampSize', 1), key: 's+' },
            ]);
            y += 58;
            P.actions(cv, t, x, y, cw, 50, [
                { label: 'Card <', run: step('navX', -1), key: 'nl' }, { label: 'Card >', run: step('navX', 1), key: 'nr' },
                { label: 'Card ^', run: step('navY', -1), key: 'nu' }, { label: 'Card v', run: step('navY', 1), key: 'nd' },
                { label: 'Card -', run: step('navSize', -1), key: 'n-' }, { label: 'Card +', run: step('navSize', 1), key: 'n+' },
            ]);
            P.note(cv, t, x + 4, 506, cw, 'Arrows move the ramp, Card moves the directions card. Everything else: Settings.');
            G.frame(cv, t, ['HUD ramp'], 0);
            await ui.image('MAIN_GFX', cv);
        });
    },
});

module.exports = { words, stepSetting };
