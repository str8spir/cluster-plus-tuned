<div align="center">

<img src="docs/images/icon.png" alt="Cluster+ icon" width="96" height="96" />

# Cluster+

**A Stock+ instrument cluster & windshield HUD experience for BMW iDrive 7**

![Status: Work in Progress](https://img.shields.io/badge/status-work%20in%20progress-f59e0b?style=flat-square)
![Target: BMW iDrive 7](https://img.shields.io/badge/target-BMW%20iDrive%207-2563eb?style=flat-square)
![License: GPL-3.0](https://img.shields.io/badge/license-GPL--3.0-2563eb?style=flat-square)

</div>

> [!NOTE]
> **This is `str8spir/cluster-plus-tuned`, a personal fork of [chyiz/idrive7-cluster-plus](https://github.com/chyiz/idrive7-cluster-plus)** (Cluster+ by [chyiz](https://github.com/chyiz), GPL-3.0). All credit for Cluster+ itself goes to chyiz. The fork is built for a **BMW X5 xDrive45e (G05, PHEV)** with BMW's stock BC widgets kept, so everything it adds lives on the cluster's **map area** (Center Map Area Only mode), on the **HUD** and on the **home screen**. Status: every release passes the desktop test suite. **Car-tested on the X5 45e on 2026-12-16:** Cluster+ 0.9.49 map gauges (with *Maps on cluster (fast)*) and HUD ramp 1.0.2 with its own directions.

## Cluster+ (tuned): what the fork adds

Since **0.9.48** the fork is a small, map-area-only app: graphic gauges along the cutout of the G05 cluster's map,
with BMW's own widgets left alone. The HUD ramp moved out to its own app, and the full-cluster mode, the quick
editor, the readouts, the Layout studio and the home widget are gone (they were slow or blacked out on the car).

### In the car (X5 45e, 2026-12-16)

**This look is a combination of three apps**, all from str8spir's Store sources:

1. **[Maps on cluster (fast)](https://github.com/str8spir/fast-maps-cluster)**: the CarPlay / Android Auto map on the cluster, tuned to move more smoothly (a fork of robertnisipeanu's Maps on cluster).
2. **[Cluster+ (tuned)](https://github.com/str8spir/cluster-plus-tuned)**: the hybrid gauges along the map's cutout (power, brake force, oil, xDrive rear / front, ...), with BMW's own widgets left alone (a fork of chyiz's Cluster+).
3. **[HUD ramp (hybrid)](https://github.com/str8spir/cluster-plus-tuned/tree/main/apps/hud_ramp)**: the ramp gauge and the next turn on the head-up display (same repo as Cluster+, its own app).

![Cluster+ 0.9.49 gauges around the map of Maps on cluster (fast)](docs/photos/car-full-2026-12-16.jpg)

| Map-area gauges (power, brake force, oil, xDrive rear / front) | HUD ramp 1.0.2 with its own directions |
|---|---|
| ![Gauges along the map cutout](docs/photos/car-mid-2026-12-16.jpg) | ![The ramp and the next turn on the HUD](docs/photos/car-hud-2026-12-16.jpg) |

![Default layout](docs/images/slots-default-0.9.48.png)

### Install

1. In the MGU Store, uninstall chyiz's **Cluster+** and remove the `chyiz/mgu-apps` source. Otherwise the Store installs this one beside it as `cluster_metrics2`.
2. Add the source **`str8spir/cluster-plus-tuned`**, channel **Releases**, and install **Cluster+ (tuned)**.
3. The gauges show on the map of robertnisipeanu's *Maps on cluster* (or the *Maps on cluster (fast)* fork), so while a route is running. While Cluster+'s screen is open they also show without a route, so you can set them up parked.

### HUD ramp (hybrid): its own app (1.0.0 - 1.0.2)

The ramp gauge is now the separate app **HUD ramp (hybrid)** (`apps/hud_ramp`, from the same Store source): power
or rpm on the flat part, regen and charging on the slope, gear, mode and battery, with a **Test pattern** to check
the HUD parked. It draws the way Redline does (one picture, never a shader, nothing while the car switches on or
off, never on the `panel`). Turn Redline's own HUD off while using it. Notes: [docs/releases/hud_ramp/1.0.0.md](docs/releases/hud_ramp/1.0.0.md).

**1.0.1 / 1.0.2:** with any app's picture on the HUD the cluster hides BMW's direction card. So, like Redline, the
ramp now draws the next turn itself (arrow, distance, street, lanes) in a small card under the ramp's right end:
**While a route runs: Keep the ramp, draw the directions** (default). It gives way to *Maps on cluster*'s HUD map.
The other choices are *Give the HUD to BMW's directions* (the ramp leaves for the whole route) and *Keep the ramp,
no directions*. The card has its own size and left / right, up / down, and shows in the Test pattern as a frame.
Notes: [1.0.1](docs/releases/hud_ramp/1.0.1.md), [1.0.2](docs/releases/hud_ramp/1.0.2.md), [1.0.3](docs/releases/hud_ramp/1.0.3.md) (street names keep their letters), [1.0.4](docs/releases/hud_ramp/1.0.4.md), [1.0.5](docs/releases/hud_ramp/1.0.5.md) (card size in 5 % steps, 60 % default), [1.0.6](docs/releases/hud_ramp/1.0.6.md) (no runaway power readings; progressive power scale so everyday driving fills more of the bar), [1.1.0](docs/releases/hud_ramp/1.1.0.md) (drawn head-unit screen with test switches and quick position buttons).

![Ramp with directions](docs/images/hud-ramp-directions-1.0.2.png)

![HUD test pattern](docs/images/hud-ramp-test-1.0.0.png)

### Gauge widgets and the designer (0.9.50)

Cluster+ now has its own drawn screen on the head unit. On the **Gauge designer** tab every gauge is a widget you
place freely: its own spot, length (80-420 px), thickness, angle, bar or arc, and where its text goes. Every
change is a press, either by touch or with the knob. The cluster shows the result at once. A widget scales by its size: the
thickness sets the text size, and a small widget drops its scale marks, then its label, instead of becoming
unreadable. Notes: [docs/releases/0.9.50.md](docs/releases/0.9.50.md).

![The gauge designer](docs/images/designer-0.9.50.png)

![Widgets of different sizes, bars and an arc](docs/images/widgets-0.9.50.png)

### Gauges in slots (0.9.48, own row controls since 0.9.49; replaced by the designer in 0.9.50)

The map cutout has six places: the **upper and lower slant on each side**, the **top** and the **bottom**. Each has
two rows: *on the edge*, and a *2nd row* one bar further in (a little shorter, moved away from the corner, so two
slants' inner rows don't meet). Pick a gauge for each row from a short list. The angle always follows the edge,
so stacked bars stay parallel. Each place also has **move in / out** (±20 px) and **move along** (±40 px), which
move both its rows together.

Since **0.9.49** each row can also be set on its own: an **angle** on top of the edge's (±45°, turned about the
bar's start), **move** left / right and up / down (±80 px in 8 px steps), **fine** (±7 px in 1 px steps) and
**size** (60–140 %). The bar fill is drawn by the cluster's GPU again (**Gear strip, ramp and look → Bar fill
drawn by**: the cluster's GPU / Pictures); if the cluster refuses it, the app falls back to pictures on its own.

![Rows set on their own](docs/images/rows-0.9.49.png)

| Page | Settings |
|---|---|
| Upper left / lower left / upper right / lower right slant, top, bottom (one page each) | Row 1 and row 2 gauge; both rows: move in / out, move along; then for each row on its own: angle (±45°), move left / right and up / down (±80 px), fine (±7 px), size (60–140 %) |
| Gear strip, ramp and look | Gear strip (off / top / bottom), power ramp, gauge size (70–130 %), readability, ramp shows power or rpm, power unit, icons or text |
| General | On / off, language, units, temperature thresholds, vehicle, demo data |

Gauges: brake force, regen, power, oil, coolant, gearbox oil, battery temperature, battery charge, rpm / shift,
battery power, accelerator pedal, engine torque, boost, cornering g, accel / brake g, intake air, 12V, electric
range, xDrive front and rear. The default is power and brake force on the left, battery charge and battery power
on the right. Every list has at most 21 values, because long BMW value lists break the iDrive knob.

![Every slot filled](docs/images/slots-all-0.9.48.png)

The rules for colours, segments, text and motion are in **[docs/DESIGN_LANGUAGE.md](docs/DESIGN_LANGUAGE.md)**.

**xDrive split:** from the car's torque-distribution signal, decoded as cauliflowermossgrape's M Vitals does (rear share × 0.01). When that signal is quiet, and only while a front / rear bar is on, the transfer case is asked for the torque to the front axle (read-only UDS `22 DB32` at 0x19), and the split is estimated from engine + e-motor torque × the ZF 8HP gear ratio. Estimated values show with a `~`.

The car is only read for what a slot shows (gearbox, 12V, intake air, brake and xDrive reads stay off otherwise),
and nothing is drawn on the HUD or the cluster's side panels.

### Versions

Each release is published in the Releases tab with its own notes and pictures. The source of those notes is `docs/releases/<version>.md`.

| Version | What changed | Notes |
|---|---|---|
| [0.9.46](https://github.com/str8spir/cluster-plus-tuned/releases/tag/cluster_metrics%400.9.46) | Readable gauges (halo, Strong look), bar fill drawn by the cluster GPU at 25 fps | [notes](docs/releases/0.9.46.md) |
| [0.9.47](https://github.com/str8spir/cluster-plus-tuned/releases/tag/cluster_metrics%400.9.47) | Safety hotfix: gauge fill back to pictures (GPU shader only as a test option), HUD guard-reset note | [notes](docs/releases/0.9.47.md) |
| [0.9.48](https://github.com/str8spir/cluster-plus-tuned/releases/tag/cluster_metrics%400.9.48) | Stripped to the map area: gauges in slots along the cutout (two rows per edge, angle from the edge), short lists; no HUD, full cluster, editor, readouts or home widget | [notes](docs/releases/0.9.48.md) |
| [0.9.50](https://github.com/str8spir/cluster-plus-tuned/releases/tag/cluster_metrics%400.9.50) | Drawn head-unit screen (shared kit): gauge designer with free widgets (length, thickness, angle, bar or arc) that scale their detail with size; drawn settings | [notes](docs/releases/0.9.50.md) |
| [0.9.49](https://github.com/str8spir/cluster-plus-tuned/releases/tag/cluster_metrics%400.9.49) | Each gauge row gets its own angle, move, fine move and size (short lists); bar fill by the cluster GPU again by default, pictures as fallback | [notes](docs/releases/0.9.49.md) |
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

### Building and releasing

```sh
python3 scripts/mgu_build.py --stub-sdk cluster_metrics   # build
node test/run_tests.js                                     # all tests
```

To release a version:

1. Bump `version` in `apps/cluster_metrics/app.json`.
2. Add `docs/releases/<version>.md`.
3. Push, then run the **Release** workflow (Actions → Release → Run workflow).

The workflow builds and tests the app, then publishes `cluster_metrics@<version>` with the `.tgz` and those notes.

### Credits

- **Cluster+:** [chyiz](https://github.com/chyiz/idrive7-cluster-plus) (GPL-3.0).
- **Ramp idea:** Redline, and the widget / drawn-screen runtime from the [cauliflowermossgrape idrive7-apps kit](https://github.com/cauliflowermossgrape/idrive7-apps) (MIT).
- **Quick editor drawing (0.9.45 - 0.9.47, removed in 0.9.48):** the recorder, glyph atlases and canvas of the [idrive7-apps kit](https://github.com/cauliflowermossgrape/idrive7-apps) (MIT; Barlow font, OFL).
- **Quick editor renderer (0.9.41 - 0.9.47):** [mgu-render](https://github.com/robertnisipeanu/mgu-store) by robertnisipeanu and IterioDev (GPL-3.0).
- **xDrive split method:** M Vitals (cauliflowermossgrape) and xDrive Studio ([alexp50](https://github.com/alexp50/bmw-apps)).

---

## Upstream Cluster+ (chyiz)

The rest of this README is upstream's, unchanged. It describes Cluster+ itself.

> [!WARNING]
> **Work in Progress & Safety Disclaimer**: This project is under active development — **updates are frequent and may change or break existing functionality**. It has **only been tested on a BMW G30 (530e) with iDrive 7** and is not affiliated with, endorsed by, or supported by BMW. Everything is provided **"as is"** without warranty of any kind. Modifying vehicle displays can cause unexpected behavior or driver distraction — use entirely at your own risk.

---

## Why Cluster+?

Instead of replacing BMW's Live Cockpit with a completely different aftermarket skin, **Cluster+** gives you a **"Stock+"** experience: it preserves BMW's native gauges, center navigation map, warning lights, and windshield HUD layout, while tucking extra real-time metrics and gauges into open space — both on the **instrument cluster** and on the **windshield HUD**.

<p align="center">
  <img src="docs/images/cluster-driving.jpg" alt="Cluster+ driving view on BMW iDrive 7 Live Cockpit" width="100%" />
  <br />
  <em>Driving view: live efficiency &amp; power below speed, active gear (<code>D 6</code>), climate-colored cabin temp (<code>CABIN 71°F</code>), hydraulic brake force bar (<code>16 bar</code>), Oil/Coolant temps, hybrid battery <code>SOC 68%</code> inside the sub-gauge, <code>12V 88%</code>, and full-wing Now Playing widget with multi-language CJK &amp; Latin text, optional album line, and page dots.</em>
</p>

<p align="center">
  <img src="docs/images/cluster-widgets.jpg" alt="Cluster+ right-side widgets: Now Playing, Efficiency, Performance, and Vehicle Health" width="100%" />
  <br />
  <em>Right-side cluster widgets cycled with the steering-wheel <strong>BC</strong> button: <strong>Now Playing</strong> (album art &amp; full-gauge backdrop), <strong>Efficiency</strong> (curved meter with trip average &amp; regen recovery), <strong>Performance</strong> (Drive Mode theme, gear ladder, clutch lockup, shift timing, torque, 2D G-force &amp; temperatures), and <strong>Vehicle Health</strong> (universal top-down tire schematic &amp; 12V / HV / gearbox vitals).</em>
</p>

<p align="center">
  <img src="docs/images/cluster-alerts.jpg" alt="Cluster+ 4-wheel TPMS and auto-switching Smart Anomaly Alerts widget" width="100%" />
  <br />
  <em>Tire Pressure &amp; Smart Anomaly Alerts: live regenerative braking power (<code>⚡ +12.4 kW</code>), universal top-down tire schematic with per-wheel pressure &amp; temperature, automatic warning banners for tire, thermal, 12V, or brake anomalies mirrored onto the HUD, and steering-wheel <strong>BC</strong> button dismiss.</em>
</p>

<p align="center">
  <img src="docs/images/hud-navigation.jpg" alt="Cluster+ windshield HUD with navigation, live traffic ribbon, highway shields, stacked lanes, headway, and telemetry" width="100%" />
  <br />
  <em>Windshield HUD: full-width road banner with green exit badge &amp; highway shields (<code>I-280</code>, <code>CA-85</code>), live traffic progress pill with proportional severity ribbon, two-level stacked lane guidance with ego-lane arrow, lead-car headway badge, and live efficiency, gear, regen power, and hydraulic brake readouts.</em>
</p>

<p align="center">
  <img src="docs/images/cluster-charging.jpg" alt="Cluster+ plugged-in charging view" width="100%" />
  <br />
  <em>Plugged-in charging view: live AC charging rate (<code>⚡ +2.9 kW / 16A</code>) below electric range, an automatic Charging Finish Time widget (<code>22:18</code>, remaining time, HV pack voltage, battery temp — BC-cyclable to Media, Efficiency, Performance, or Health), Oil/Coolant temps, cabin temp, and <code>12V 92%</code>.</em>
</p>

---

## HUD Icon &amp; Readout Guide

Every icon, highway shield, headway readout, and configurable metric that can appear in the windshield HUD overlay:

<p align="center">
  <img src="docs/images/hud-guide.jpg" alt="Annotated Cluster+ windshield HUD guide" width="100%" />
</p>

---

## Features

### Instrument Cluster
- **Efficiency &amp; Live Power Under Speed**: Instantaneous electric (`mi/kWh`, `kWh/100km`, `Wh/mi`) or fuel (`MPG`, `L/100km`) efficiency paired with live EV power draw (`kW`), regenerative braking (`⚡ +kW`), or engine `RPM` with cold-engine rev limit and turbo boost (`psi`/`bar`). Each line can be toggled independently, and automatically switches to **live AC charging speed** (`⚡ +kW` &amp; Amps) while plugged in.
- **Active Gear Next to `D` &amp; Cabin Temperature**: Shows your current forward gear (`1`–`8`) directly beside BMW's `D` indicator alongside an interior `CABIN` temperature readout colored by active climate mode (blue for A/C cooling, orange for heating, white for fan-only/off).
- **Hydraulic Brake &amp; Hybrid Engine-Charging Bar**: Displays physical brake pad clamping force (separate from EV regenerative braking), switches to a live `⚡ +kW` engine-charging bar when a plug-in hybrid's gas engine is charging the battery, and hides automatically in Park.
- **Hybrid Battery `%` on Gauge &amp; Corner Vitals**: Places exact high-voltage battery `SOC %` inside the bottom-right battery gauge on PHEVs, Engine Oil &amp; Coolant (or Gearbox) temperatures in the bottom-left corner, and `12V %` (or selectable vitals) in the bottom-right corner.

### Right-Side Cluster Widgets (BC Button)
Cycle between enabled right-wing widgets directly with your steering-wheel **BC** button (including while charging), with subtle auto-fading page indicator dots and customizable widget order in **Cluster** settings:
- **Now Playing**: Full-color album artwork with a gauge-edge backdrop, multi-language Latin &amp; CJK typography (English, Simplified/Traditional Chinese, Japanese Kanji/Kana, Korean Hangul), optional album name line, automatic long-title pagination, and time remaining.
- **Efficiency**: Powertrain-aware curved consumption gauge matching BMW's meter with a live trip average marker, *Values Since* tracking, electric/fuel auto-switching, regen recovery percentage, and electric / coasting / trip distance totals.
- **Performance**: Adapts automatically to BMW Drive Mode (Sport, Eco Pro, Comfort) with an active gear ladder (`1–8`), clutch lockup state &amp; shift timing, transmission shaft RPM and torque/boost, live 2D G-force reticle with peak G, brake rotor heat, tire grip / xDrive balance, and a 4-channel thermal strip.
- **Vehicle Health &amp; Smart Anomaly Alerts**: Universal top-down vehicle schematic showing live 4-wheel tire pressures and temperatures alongside 12V battery, high-voltage pack (or engine oil), and gearbox temperatures. Whenever a tire, thermal, 12V, or brake anomaly triggers, the widget switches automatically to a detailed warning view mirrored onto the HUD (previewable anytime under **Alerts → Alert Previews**). Press **BC** to dismiss the HUD alert and return to your widgets.
- **Charging Finish Time** *(automatic)*: Activates automatically whenever you plug in to charge, displaying a local finish clock, remaining time, HV pack voltage, and battery temperature.

### Windshield HUD
- **3-Line Customizable Telemetry &amp; Smart Alerts**: Put your choice of efficiency, gear, live power/boost/RPM, temperatures, `SOC %`, `12V %`, or hydraulic brake bar on the windshield, with clear anomaly alerts (`Tire Pressure Low`, `Gearbox Critical`, `12V Battery Low`, etc.) dismissible via **BC**.
- **Lead-Car Headway Badge**: Shows time gap (`1.8s`), distance (`118 ft` / `36 m`), and closing speed (`-6 mph`) above BMW's green ACC car with color-coded distance thresholds.
- **Full-Width Road, Highway Shield &amp; Exit Banner**: Uses the full top width of the HUD for long street names with green highway exit badges and highway shields (Interstate `I-880`, US Route `US-101`, State Route `CA-85`, and EU motorway plates).
- **Live Traffic Progress Pill &amp; Road Alerts**: Shows approaching or in-jam traffic distance, remaining time/distance, and a continuous severity ribbon directly above turn guidance, while critical road alerts (speed cameras, hazards, accidents) flash briefly and collapse so navigation stays clear.
- **Turn-by-Turn &amp; Two-Level Lane Guidance**: Maneuver arrow, `"then"` next-turn preview, blue ego-lane chevron, and two-level stacked lane guidance (immediate lower row + upcoming upper row with smooth promotion animation) that works alongside CarPlay/Android Auto navigation or yields automatically to BMW's built-in intersection mini-map.

### Native iDrive Settings App
Configure everything right from the iDrive controller with a 4-tab menu (**General**, **Alerts**, **Cluster**, **HUD**), including customizable widget ordering, interactive right-wing backdrop curve calibration, **Alert Previews**, and a live **Diagnostics** screen — no manual config file editing required.

---

## Limitations & Known Trade-Offs

Please keep these platform limitations in mind before installing:

1. **Re-Implemented Right-Side Cluster Widget**: BMW's instrument cluster automatically hides its stock right-side BC widget whenever an app renders outside the center map area. To provide full-cluster metrics without leaving the right gauge empty, Cluster+ re-implements the right-side widget itself (**Now Playing**, **Efficiency**, **Performance**, **Vehicle Health**, and **Charging Finish Time**). If you prefer BMW's stock BC widgets, you can switch to **Map-Area Only** mode in **Cluster** settings (which keeps overlays inside the center area).
2. **Custom HUD Navigation Glyphs & Mini-Map Auto-Yield**: Because the HUD overlay shares the same display area as BMW's native navigation guidance, Cluster+ draws its own turn-by-turn arrow and lane-guidance glyphs rather than BMW's stock 3D graphics. When approaching complex intersections where BMW displays a detailed mini-map, Cluster+ can **automatically yield** back to the built-in HUD map (enabled by default, or configurable in the **HUD** settings tab to always yield during navigation).
3. **Vehicle Compatibility**: Built and tested on a **BMW G30 530e (iDrive 7)** with automatic PHEV / gas detection. Other iDrive 7 chassis and engine variants have not been verified yet and may show layout or sensor differences.
4. **Recommended iDrive Setting**: Turn off BMW's optional secondary digital speed readout under **CAR → Settings → Displays → Instrument panel → Second speed = Off** so the space directly under the main speedometer stays clear.

---

## Installation

Install wirelessly in the car through **[MGU Store](https://github.com/robertnisipeanu/mgu-store)** using the **[chyiz/mgu-apps](https://github.com/chyiz/mgu-apps)** store repository:

1. Make sure **MGU Store** and **`cluster-render` (`>= 0.4.0`)** (from the default `robertnisipeanu/idrive-apps` source) are installed.
2. In MGU Store, go to **Settings → Add source**, add `chyiz/mgu-apps`, and choose **Releases**.
3. Open **Store**, select **Cluster+**, and tap **Install**.

See **[chyiz/mgu-apps](https://github.com/chyiz/mgu-apps#installing-via-mgu-store)** for full wireless and offline USB installation instructions.

<details>
<summary><strong>Optional (SSH): Use Factory BMW Type Auto Font (<code>BMWTARG.ttf</code>)</strong></summary>

Out of the box, Cluster+ renders crisp vector typography using bundled SIL OFL 1.1 Noto Sans &amp; Noto Sans CJK fonts (zero SSH required). Because BMW's factory `/mnt/dataro/dataro2` folder is restricted (`0770`) from unprivileged OAP apps and BMW's font binaries cannot be redistributed, rooted users who want 100% factory BMW `BMWTARG.ttf` / `BMWTALG.ttf` Latin/numeral letterforms can copy their own head unit's fonts once into `/var/opt/cluster-render/fonts` (persists across reboots and all future MGU Store updates):

```sh
mkdir -p /var/opt/cluster-render/fonts && \
cp /mnt/dataro/dataro2/hmi/common/font/BMWTARG.ttf /mnt/dataro/dataro2/hmi/common/font/BMWTALG.ttf /var/opt/cluster-render/fonts/ && \
chmod 755 /var/opt/cluster-render/fonts && chmod 644 /var/opt/cluster-render/fonts/*.ttf
```

Cluster+ detects them automatically on next start and displays `Font: BMW TTF` in **Live Telemetry &amp; Diagnostics**.

</details>

---

<details>
<summary><strong>Development, Local Simulator &amp; Tests</strong></summary>

```sh
npm run build
npm test
node bench/server.js
# Open http://localhost:8078
```

To build a head-unit package without the stub SDK (completely offline, zero submodules or `npm ci` required):

```sh
python3 scripts/mgu_build.py --omit-sdk cluster_metrics
```

To check or cherry-pick updates for the small verbatim upstream modules tracked in `upstream.json`:

```sh
python3 scripts/upstream.py verify
python3 scripts/upstream.py check
```

</details>

---

## Credits & License

- **Simplified Chinese translation**: [@JackieZ123430](https://github.com/JackieZ123430) ([#3](https://github.com/chyiz/idrive7-cluster-plus/pull/3))
- **Referenced projects & ecosystem**:
  - [cauliflowermossgrape/idrive7-apps](https://github.com/cauliflowermossgrape/idrive7-apps)
  - [robertnisipeanu/idrive-apps](https://github.com/robertnisipeanu/idrive-apps) &amp; [robertnisipeanu/mgu-store](https://github.com/robertnisipeanu/mgu-store)
  - [Hyperionism/idrive7-cockpit-plus](https://github.com/Hyperionism/idrive7-cockpit-plus)
  - [eroobeeroo/idrive7-cluster-info](https://github.com/eroobeeroo/idrive7-cluster-info)
  - [sergshamiryan/mgu-gear-cluster](https://github.com/sergshamiryan/mgu-gear-cluster)
  - [jpeg-js/jpeg-js](https://github.com/jpeg-js/jpeg-js) &amp; Google Noto Sans / Noto Sans CJK (SIL OFL 1.1)

Licensed under the **GNU General Public License v3.0 (GPL-3.0)** — see [LICENSE](LICENSE). Vendored modules and bundled fonts retain their respective upstream licenses; see `upstream.json` and the packaged `NOTICE` file.
