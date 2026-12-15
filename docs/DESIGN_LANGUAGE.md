# Cluster+ (tuned) design language

The map-area gauges follow one set of rules, so a new value only says **what** it is
(its family, scale and text) and the painter decides **how** it looks. The tokens live in
`apps/cluster_metrics/design.js`; the painter is `gauge_style.js`.

![Every bar, empty / middle / full](images/design-sheet-0.9.34.png)

## 1. Colour means one thing everywhere

| Family   | Colour                 | Used by |
|----------|------------------------|---------|
| energy   | green                  | regen, charging |
| brake    | red                    | brake force, ABS |
| thermal  | amber; icy blue cold, red over the warning | oil, coolant, gearbox, battery temp, intake air |
| electric | cyan                   | battery charge, 12 V, electric range |
| drive    | white, electric share blue | power, pedal, torque, boost, xDrive front / rear |
| shift    | green, yellow, red along the bar, blinks at the shift point | rpm / shift, gear row |
| balance  | two-sided from a zero mark in the middle (left colour, right colour) | battery power (charge green / use cyan), cornering g, accel (white) / brake (red) g |

A warning (cold engine, low 12 V, low range, hot oil) turns the whole lit part one colour.

## 2. The bar

- Segments of about 15 px, 22 % of each left dark; the end of the lit part a little lighter.
- A thin frame 1.5 px off the bar, in the family colour; a soft glow round the lit part only.
- Empty segments stay visible, faint, so you can see the scale when the value is zero.
- Ends are cut level with the screen, so a slanted bar ends like the map's cutout.
- Thickness 12 to 32 px (default 20). Scale marks 0 / half / full beside the bar.

## 3. Text never turns, never sits under a bar

- Default: **label before the bar, value after it** (right-aligned label with its icon; bold value).
- On a slanted edge the label runs **along** the bar (the only text that turns, never upside down),
  on the side facing the map's middle, so the cutout never hides it. Scale marks go on the outer side.
- Other placements: above, below, right, left, letters down the side (upright bars), hidden.
- Label and value each move on their own (±80 px) and the bar stays put.

## 4. Placement: follow the cutout, or flat, and stack

- **Along the map edge** presets: top left / right, upper left / right slant, lower left / right slant,
  bottom left / right. Picking one sets angle and position; fine-tune from there.
- **Edge lane** 1 to 4 stacks bars parallel along the same edge, each one bar (plus its scale marks
  and, for text along the bar, a text band) further in.
- Free placement: X / Y for any corner, fine ±8 px, angle −180 to 180°, curve, size 50 to 200 %,
  side-by-side pairs.

![Slanted lanes](images/edge-lanes-slant-0.9.34.png)
![Flat lanes](images/edge-lanes-flat-0.9.34.png)

## 5. Motion

- Values glide (about 90 ms smoothing); blink 90 ms on/off at the shift point and the gear hint.
- Only changed gauges are drawn again; fast ones (brake, regen, power, rpm, battery kW, pedal, g) more often.

## 6. Gear row

Stage letter, then 1 to 8 shaded green to red, the current gear lit (blue in EV). In M the next
gear blinks red at the shift point. Caption underneath: `SHIFT ◂▸ M4` (or `EV 5`, `D3`).

## Adding a value

1. Add it to `GAUGES` in `map_gauges.js` (id, title, default spot).
2. Return `{ label, value, segs, family, scale, center?, warnCol? }` from `barModel`.
3. Pick an icon in `gauge_style.js` `ICONS`.
4. Regenerate the `mw_<id>_*` settings and the `MW_<ID>` screen in `app.json`, add the
   Spanish and Chinese menu strings, and keep the HMI string table under 1024.
