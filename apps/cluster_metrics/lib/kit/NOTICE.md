# lib/kit

`record.js`, `fonts.js`, `canvas.js` and `fonts/label.json`, `fonts/bold.json` are copied unchanged from the
idrive7-apps kit (`kit/runtime/`), https://github.com/cauliflowermossgrape/idrive7-apps at commit
f4390c44b0ef2a6fd48a4ea2f3a2002b9f58ab80, MIT License (see LICENSE here), Copyright (c) 2026 cauliflowermossgrape.
The glyph atlases are baked from Barlow (SIL Open Font License, fonts/OFL-Barlow.txt).

`i18n.js` is this fork's: the kit's i18n reduced to the identity, since the quick editor's text is English.

cluster-plus-tuned 0.9.45 uses them for the quick editor (gpu_menu.js): every frame is recorded as draw commands
that mgu-render's GPU draws, instead of pixels drawn in JavaScript.
