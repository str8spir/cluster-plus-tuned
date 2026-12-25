<div align="center">

<img src="docs/icons/cluster_plus.svg" alt="Cluster+ (tuned)" width="88"> &nbsp; <img src="docs/icons/hud_ramp.svg" alt="HUD ramp (hybrid)" width="88">

# Cluster+ (tuned) and HUD ramp (hybrid)

**Hybrid gauges around the cluster map, and a ramp gauge on the head-up display, for a BMW with iDrive 7**

</div>

Two apps for the iDrive 7 head unit (MGU), installed from the [MGU Store](https://github.com/robertnisipeanu/mgu-store),
made for a **BMW X5 xDrive45e (G05, plug-in hybrid)** with BMW's own cluster widgets left alone:

| | App | What it does | Latest |
|---|---|---|---|
| <img src="apps/cluster_metrics/icon.png" width="48"> | [**Cluster+ (tuned)**](#cluster-tuned) | Gauges you place freely around the map's cutout (power, brake force, oil, battery, xDrive front / rear ...), with a drawn designer on the head unit | [0.9.54](https://github.com/str8spir/cluster-plus-tuned/releases/tag/cluster_metrics%400.9.54) |
| <img src="apps/hud_ramp/icon.png" width="48"> | [**HUD ramp (hybrid)**](#hud-ramp-hybrid) | A Redline-style ramp on the HUD: power or rpm, regen and charging, gear, battery, and the next turn | [1.1.8](https://github.com/str8spir/cluster-plus-tuned/releases/tag/hud_ramp%401.1.8) |

Cluster+ (tuned) is a fork of **[chyiz's Cluster+](https://github.com/chyiz/idrive7-cluster-plus)** (GPL-3.0). All
credit for Cluster+ itself goes to chyiz; see [Credits](#credits).

## In the car

Sorin's X5 xDrive45e, 2026-12-16 (Cluster+ 0.9.49 and HUD ramp 1.0.2). The map is
[Maps on cluster (fast)](https://github.com/str8spir/fast-maps-cluster), also ours.

![Cluster+ gauges around the map of Maps on cluster (fast)](docs/photos/car-full-2026-12-16.jpg)

| Map-area gauges (power, brake force, oil, xDrive rear / front) | HUD ramp with its own directions |
|---|---|
| ![Gauges along the map cutout](docs/photos/car-mid-2026-12-16.jpg) | ![The ramp and the next turn on the HUD](docs/photos/car-hud-2026-12-16.jpg) |

## Our apps

![Our apps](docs/images/our-apps.png)

The other repositories: [str8spir/fast-maps-cluster](https://github.com/str8spir/fast-maps-cluster) (Maps on cluster
(fast)) and [str8spir/start-stop-off](https://github.com/str8spir/start-stop-off) (Start/Stop Off, Ride Height,
Display Brightness).

## Install

1. In the MGU Store, uninstall chyiz's **Cluster+** and remove the `chyiz/mgu-apps` source. Otherwise the Store
   installs this one beside it as `cluster_metrics2`.
2. Add the source **`str8spir/cluster-plus-tuned`**, channel **Releases**.
3. Install **Cluster+ (tuned)**, **HUD ramp (hybrid)**, or both.
4. The gauges show on the map of robertnisipeanu's *Maps on cluster* or our *Maps on cluster (fast)*, so while a
   route is running. While Cluster+'s screen is open they also show without a route, so you can set them up parked.
5. Using HUD ramp: turn Redline's own HUD off (both would draw on the HUD).

## Cluster+ (tuned)

A small, map-area-only app (Center Map Area Only mode): graphic gauges along the cutout of the G05 cluster's map,
with BMW's own widgets left alone. Nothing is drawn on the HUD or the cluster's side panels.

### The gauge designer (0.9.50)

Cluster+ has its own drawn screen on the head unit. On the **Gauge designer** tab every gauge is a widget you place
freely: its own spot, length (80-420 px), thickness, angle, bar or arc, and where its text goes. Every change is a
press, by touch or with the knob, and the cluster shows the result at once. A widget scales by its size: the
thickness sets the text size, and a small widget drops its scale marks, then its label, instead of becoming
unreadable.

![The gauge designer](docs/images/designer-0.9.50.png)

![Widgets of different sizes, bars and an arc](docs/images/widgets-0.9.50.png)

Gauges: brake force, regen, power, oil, coolant, gearbox oil, battery temperature, battery charge, rpm / shift,
battery power, accelerator pedal, engine torque, boost, cornering g, accel / brake g, intake air, 12V, electric
range, xDrive front and rear. The default is power and brake force on the left, battery charge and battery power
on the right.

The rules for colours, segments, text and motion are in **[docs/DESIGN_LANGUAGE.md](docs/DESIGN_LANGUAGE.md)**.

![Every bar, empty / middle / full](docs/images/design-sheet-0.9.34.png)

**xDrive split:** from the car's torque-distribution signal, decoded as cauliflowermossgrape's M Vitals does (rear share × 0.01). When that signal is quiet, and only while a front / rear bar is on, the transfer case is asked for the torque to the front axle (read-only UDS `22 DB32` at 0x19), and the split is estimated from engine + e-motor torque × the ZF 8HP gear ratio. Estimated values show with a `~`.

The car is only read for what a slot shows (gearbox, 12V, intake air, brake and xDrive reads stay off otherwise),
and nothing is drawn on the HUD or the cluster's side panels.

The car is only read for what a gauge shows (gearbox, 12V, intake air, brake and xDrive reads stay off otherwise).

## HUD ramp (hybrid)

Its own app (`apps/hud_ramp`, same Store source): power or rpm on the flat part, regen and charging on the slope,
gear, mode and battery. It draws the way Redline does: one picture, never a shader, nothing while the car switches
on or off, never on the `panel`.

![The ramp with its own directions card](docs/images/hud-ramp-directions-1.0.2.png)

- **Directions:** with any app's picture on the HUD, the cluster hides BMW's direction card. So, like Redline, the
  ramp draws the next turn itself (arrow, distance, street, lanes) in a card under the ramp's right end, from BMW
  navigation or Google Maps over Android Auto / CarPlay (Waze sends no turns). It gives way to *Maps on cluster*'s
  HUD map. Other choices: *Give the HUD to BMW's directions* or *Keep the ramp, no directions*.
- **Power scale:** progressive by default, so everyday driving fills more of the bar (1.0.6). Scaled for the 45e:
  about 290 kW system, about 85-90 kW electric.
- **Head-unit screen (1.1.0):** drawn with the shared kit, with a **Test pattern** switch to check the HUD parked,
  quick ramp / card position buttons and grouped settings.

![HUD ramp's head-unit screen](docs/images/hud-ramp-screen-1.1.0.png)

## Versions

Each release is in the [Releases](https://github.com/str8spir/cluster-plus-tuned/releases) tab with its notes and
pictures. The notes' source is `docs/releases/`, in the shape of [docs/RELEASE_NOTES.md](docs/RELEASE_NOTES.md).

<details><summary><b>HUD ramp (hybrid)</b></summary>

| Version | What changed | Notes |
|---|---|---|
| [1.1.8](https://github.com/str8spir/cluster-plus-tuned/releases/tag/hud_ramp%401.1.8) | Sleep fix: no more requests to the car once the head unit powers down | [notes](docs/releases/hud_ramp/1.1.8.md) |
| [1.1.7](https://github.com/str8spir/cluster-plus-tuned/releases/tag/hud_ramp%401.1.7) | Delay (0.1-1 s, 10 ms taps) and frame rate (10-30 Hz) for the ramp, less own smoothing | [notes](docs/releases/hud_ramp/1.1.7.md) |
| [1.1.6](https://github.com/str8spir/cluster-plus-tuned/releases/tag/hud_ramp%401.1.6) | Blind spot: red + flashing when you indicate towards a car, yellow flashing for a car closing in fast | [notes](docs/releases/hud_ramp/1.1.6.md) |
| [1.1.5](https://github.com/str8spir/cluster-plus-tuned/releases/tag/hud_ramp%401.1.5) | Blind spot triangles with arrows (no text), each placed and sized on its own | [notes](docs/releases/hud_ramp/1.1.5.md) |
| [1.1.4](https://github.com/str8spir/cluster-plus-tuned/releases/tag/hud_ramp%401.1.4) | Blind spot warning: amber / red triangle on each side of the HUD | [notes](docs/releases/hud_ramp/1.1.4.md) |
| [1.1.3](https://github.com/str8spir/cluster-plus-tuned/releases/tag/hud_ramp%401.1.3) | Power scale like the car's gauge: electric to 20 % in Hybrid, 40 % in Electric; charging reaches further | [notes](docs/releases/hud_ramp/1.1.3.md) |
| [1.1.2](https://github.com/str8spir/cluster-plus-tuned/releases/tag/hud_ramp%401.1.2) | Bigger, bold street names on the directions card (size 100-160 %), kept inside the card | [notes](docs/releases/hud_ramp/1.1.2.md) |
| [1.1.1](https://github.com/str8spir/cluster-plus-tuned/releases/tag/hud_ramp%401.1.1) | New app icon | [notes](docs/releases/hud_ramp/1.1.1.md) |
| [1.1.0](https://github.com/str8spir/cluster-plus-tuned/releases/tag/hud_ramp%401.1.0) | Drawn head-unit screen | [notes](docs/releases/hud_ramp/1.1.0.md) |
| [1.0.6](https://github.com/str8spir/cluster-plus-tuned/releases/tag/hud_ramp%401.0.6) | No more 38,000 hp, and the bar fills more | [notes](docs/releases/hud_ramp/1.0.6.md) |
| [1.0.5](https://github.com/str8spir/cluster-plus-tuned/releases/tag/hud_ramp%401.0.5) | Directions card back to 60 % | [notes](docs/releases/hud_ramp/1.0.5.md) |
| [1.0.4](https://github.com/str8spir/cluster-plus-tuned/releases/tag/hud_ramp%401.0.4) | Smaller directions card | [notes](docs/releases/hud_ramp/1.0.4.md) |
| [1.0.3](https://github.com/str8spir/cluster-plus-tuned/releases/tag/hud_ramp%401.0.3) | Street names keep their letters | [notes](docs/releases/hud_ramp/1.0.3.md) |
| [1.0.2](https://github.com/str8spir/cluster-plus-tuned/releases/tag/hud_ramp%401.0.2) | The ramp draws the directions itself | [notes](docs/releases/hud_ramp/1.0.2.md) |
| [1.0.1](https://github.com/str8spir/cluster-plus-tuned/releases/tag/hud_ramp%401.0.1) | The directions get the HUD back during a route | [notes](docs/releases/hud_ramp/1.0.1.md) |
| [1.0.0](https://github.com/str8spir/cluster-plus-tuned/releases/tag/hud_ramp%401.0.0) | The ramp gauge as its own HUD app | [notes](docs/releases/hud_ramp/1.0.0.md) |

</details>

<details><summary><b>Cluster+ (tuned)</b></summary>

| Version | What changed | Notes |
|---|---|---|
| [0.9.54](https://github.com/str8spir/cluster-plus-tuned/releases/tag/cluster_metrics%400.9.54) | Sleep fix: no more requests to the car once the head unit powers down | [notes](docs/releases/0.9.54.md) |
| [0.9.53](https://github.com/str8spir/cluster-plus-tuned/releases/tag/cluster_metrics%400.9.53) | Corner wedges (oil / coolant with good range, battery, brake), xDrive split tab, gear box, M set | [notes](docs/releases/0.9.53.md) |
| [0.9.52](https://github.com/str8spir/cluster-plus-tuned/releases/tag/cluster_metrics%400.9.52) | Fixed: gauges stay movable after Make arc / Make bar | [notes](docs/releases/0.9.52.md) |
| [0.9.51](https://github.com/str8spir/cluster-plus-tuned/releases/tag/cluster_metrics%400.9.51) | New app icon | [notes](docs/releases/0.9.51.md) |
| [0.9.50](https://github.com/str8spir/cluster-plus-tuned/releases/tag/cluster_metrics%400.9.50) | Drawn head-unit screen (shared kit): gauge designer with free widgets (length, thickness, angle, bar or arc) that scale their detail with size; drawn settings | [notes](docs/releases/0.9.50.md) |
| [0.9.49](https://github.com/str8spir/cluster-plus-tuned/releases/tag/cluster_metrics%400.9.49) | Each gauge row gets its own angle, move, fine move and size (short lists); bar fill by the cluster GPU again by default, pictures as fallback | [notes](docs/releases/0.9.49.md) |
| [0.9.48](https://github.com/str8spir/cluster-plus-tuned/releases/tag/cluster_metrics%400.9.48) | Stripped to the map area: gauges in slots along the cutout (two rows per edge, angle from the edge), short lists; no HUD, full cluster, editor, readouts or home widget | [notes](docs/releases/0.9.48.md) |
| [0.9.47](https://github.com/str8spir/cluster-plus-tuned/releases/tag/cluster_metrics%400.9.47) | Safety hotfix: gauge fill back to pictures (GPU shader only as a test option), HUD guard-reset note | [notes](docs/releases/0.9.47.md) |
| [0.9.46](https://github.com/str8spir/cluster-plus-tuned/releases/tag/cluster_metrics%400.9.46) | Readable gauges (halo, Strong look), bar fill drawn by the cluster GPU at 25 fps | [notes](docs/releases/0.9.46.md) |
| [0.9.45](https://github.com/str8spir/cluster-plus-tuned/releases/tag/cluster_metrics%400.9.45) | Editor redone the Redline way: GPU draw commands, knob held directly | [notes](docs/releases/0.9.45.md) |
| [0.9.44](https://github.com/str8spir/cluster-plus-tuned/releases/tag/cluster_metrics%400.9.44) | Editor fixed (no black page), menus 52 → 10 pages | [notes](docs/releases/0.9.44.md) |
| [0.9.43](https://github.com/str8spir/cluster-plus-tuned/releases/tag/cluster_metrics%400.9.43) | Less CPU (−70 % for the map gauges) | [notes](docs/releases/0.9.43.md) |
| [0.9.42](https://github.com/str8spir/cluster-plus-tuned/releases/tag/cluster_metrics%400.9.42) | Edge presets measured on the real cluster | [notes](docs/releases/0.9.42.md) |
| [0.9.41](https://github.com/str8spir/cluster-plus-tuned/releases/tag/cluster_metrics%400.9.41) | Quick editor: the menus as one drawn page (touch + knob) | [notes](docs/releases/0.9.41.md) |
| [0.9.40](https://github.com/str8spir/cluster-plus-tuned/releases/tag/cluster_metrics%400.9.40) | Fast menus again (fix: minutes between actions) | [notes](docs/releases/0.9.40.md) |
| [0.9.39](https://github.com/str8spir/cluster-plus-tuned/releases/tag/cluster_metrics%400.9.39) | Documentation | [notes](docs/releases/0.9.39.md) |
| [0.9.38](https://github.com/str8spir/cluster-plus-tuned/releases/tag/cluster_metrics%400.9.38) | xDrive split fallback (transfer case) | [notes](docs/releases/0.9.38.md) |
| [0.9.37](https://github.com/str8spir/cluster-plus-tuned/releases/tag/cluster_metrics%400.9.37) | xDrive split decoded like M Vitals | [notes](docs/releases/0.9.37.md) |
| [0.9.36](https://github.com/str8spir/cluster-plus-tuned/releases/tag/cluster_metrics%400.9.36) | xDrive split decoding | [notes](docs/releases/0.9.36.md) |
| [0.9.35](https://github.com/str8spir/cluster-plus-tuned/releases/tag/cluster_metrics%400.9.35) | xDrive front / rear split | [notes](docs/releases/0.9.35.md) |
| [0.9.34](https://github.com/str8spir/cluster-plus-tuned/releases/tag/cluster_metrics%400.9.34) | Design language, 9 more gauges, edge lanes | [notes](docs/releases/0.9.34.md) |
| [0.9.33](https://github.com/str8spir/cluster-plus-tuned/releases/tag/cluster_metrics%400.9.33) | Segmented look | [notes](docs/releases/0.9.33.md) |
| [0.9.32](https://github.com/str8spir/cluster-plus-tuned/releases/tag/cluster_metrics%400.9.32) | Label and value offsets | [notes](docs/releases/0.9.32.md) |
| [0.9.31](https://github.com/str8spir/cluster-plus-tuned/releases/tag/cluster_metrics%400.9.31) | Label placement | [notes](docs/releases/0.9.31.md) |
| [0.9.30](https://github.com/str8spir/cluster-plus-tuned/releases/tag/cluster_metrics%400.9.30) | Home-screen widget | [notes](docs/releases/0.9.30.md) |
| [0.9.29](https://github.com/str8spir/cluster-plus-tuned/releases/tag/cluster_metrics%400.9.29) | Angles, corners, pairs, edge presets | [notes](docs/releases/0.9.29.md) |
| [0.9.28](https://github.com/str8spir/cluster-plus-tuned/releases/tag/cluster_metrics%400.9.28) | Layout studio | [notes](docs/releases/0.9.28.md) |
| [0.9.27](https://github.com/str8spir/cluster-plus-tuned/releases/tag/cluster_metrics%400.9.27) | Map-area gauge pack | [notes](docs/releases/0.9.27.md) |
| [0.9.26](https://github.com/str8spir/cluster-plus-tuned/releases/tag/cluster_metrics%400.9.26) | Ramp: EV gear, charging kW, shift lights | [notes](docs/releases/0.9.26.md) |
| [0.9.25](https://github.com/str8spir/cluster-plus-tuned/releases/tag/cluster_metrics%400.9.25) | Ramp gauge fixes | [notes](docs/releases/0.9.25.md) |
| [0.9.24](https://github.com/str8spir/cluster-plus-tuned/releases/tag/cluster_metrics%400.9.24) | Hybrid ramp gauge on the HUD | [notes](docs/releases/0.9.24.md) |
| [0.9.23](https://github.com/str8spir/cluster-plus-tuned/releases/tag/cluster_metrics%400.9.23) | Separate map widgets, PHEV info | [notes](docs/releases/0.9.23.md) |
| [0.9.22](https://github.com/str8spir/cluster-plus-tuned/releases/tag/cluster_metrics%400.9.22) | Icons on the map blocks | [notes](docs/releases/0.9.22.md) |
| [0.9.21](https://github.com/str8spir/cluster-plus-tuned/releases/tag/cluster_metrics%400.9.21) | Per-block map layout | [notes](docs/releases/0.9.21.md) |

</details>

## Building and releasing

```sh
python3 scripts/mgu_build.py --stub-sdk cluster_metrics   # build (also hud_ramp)
node test/run_tests.js                                     # all tests
```

To release: bump `version` in `apps/<app>/app.json`, add `docs/releases/<version>.md` (Cluster+) or
`docs/releases/hud_ramp/<version>.md`, push, then run the **Release** workflow (Actions → Release → Run workflow).
It builds and tests the app, then publishes `<app>@<version>` with the `.tgz` and those notes.

App icons: SVG sources in [docs/icons](docs/icons) (140x140, white line glyph, one accent colour from the design
language); each app's `icon.png` is rendered from them.

## Credits

- **Cluster+:** [chyiz](https://github.com/chyiz/idrive7-cluster-plus) (GPL-3.0).
- **Ramp idea:** Redline, and the widget / drawn-screen runtime from the [cauliflowermossgrape idrive7-apps kit](https://github.com/cauliflowermossgrape/idrive7-apps) (MIT).
- **Quick editor drawing (0.9.45 - 0.9.47, removed in 0.9.48):** the recorder, glyph atlases and canvas of the [idrive7-apps kit](https://github.com/cauliflowermossgrape/idrive7-apps) (MIT; Barlow font, OFL).
- **Quick editor renderer (0.9.41 - 0.9.47):** [mgu-render](https://github.com/robertnisipeanu/mgu-store) by robertnisipeanu and IterioDev (GPL-3.0).
- **xDrive split method:** M Vitals (cauliflowermossgrape) and xDrive Studio ([alexp50](https://github.com/alexp50/bmw-apps)).
- Changes by Sorin ([str8spir](https://github.com/str8spir)), written with Claude Code (Claude Opus 5.5).

## Upstream Cluster+ (chyiz)

Cluster+ itself (the full-cluster mode, right-side widgets, the windshield HUD readouts and the settings app this
fork started from) is described, with chyiz's photos, in the upstream README:
[chyiz/idrive7-cluster-plus](https://github.com/chyiz/idrive7-cluster-plus#readme). Upstream was tested on a BMW
G30 (530e) with iDrive 7; it is not affiliated with BMW. Use at your own risk.

## Licence

GPL-3.0, as upstream (see [LICENSE](LICENSE)).
