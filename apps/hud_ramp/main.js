'use strict';
/**
 * main.js - HUD ramp (hybrid) entry point: the HUD drawing is hud_app.js; this page only shows its state.
 * Strict Node 8.16.2 (ES2017).
 */
const mgu = require('./lib/runtime');
const { createBackground } = require('./hud_app');

mgu.run({
    async background(bg) {
        return createBackground(bg);
    },
    async start(ctx) {
        const { ui } = ctx;
        const rt = ctx.background || createBackground(ctx);
        const show = () => {
            const s = rt.st;
            ui.cells('HUD_STATUS', 0, { Text1stRow: 'HUD ramp ' + ((ctx.spec && ctx.spec.version) ? 'v' + ctx.spec.version : ''), Text2ndRow: s.status });
        };
        show();
        const t = setInterval(show, 1000);
        ctx.stop = () => { clearInterval(t); if (!ctx.background) rt.cleanup(); };
        return ctx.stop;
    },
});

