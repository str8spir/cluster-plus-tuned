'use strict';
/**
 * main.js - Layer test entry point: the drawing is layer_test.js; this page shows what cluster-render reports.
 * Strict Node 8.16.2 (ES2017).
 */
const mgu = require('./lib/runtime');
const { createBackground } = require('./layer_test');

mgu.run({
    async background(bg) {
        return createBackground(bg);
    },
    async start(ctx) {
        const { ui } = ctx;
        const rt = ctx.background || createBackground(ctx);
        const show = () => {
            const s = rt.st;
            ui.cells('LT_STATUS', 0, { Text1stRow: 'Layer test ' + ((ctx.spec && ctx.spec.version) ? 'v' + ctx.spec.version : ''), Text2ndRow: s.status });
            ui.cells('LT_TARGETS', 0, { Text1stRow: 'What cluster-render reports', Text2ndRow: s.statusMap || '-' });
        };
        show();
        const t = setInterval(show, 1000);
        ctx.stop = () => { clearInterval(t); if (!ctx.background) rt.cleanup(); };
        return ctx.stop;
    },
});
