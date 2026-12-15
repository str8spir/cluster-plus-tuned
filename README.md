<div align="center">

<img src="docs/images/icon.png" alt="Cluster+ icon" width="96" height="96" />

# Cluster+

**A Stock+ instrument cluster & windshield HUD experience for BMW iDrive 7**

![Status: Work in Progress](https://img.shields.io/badge/status-work%20in%20progress-f59e0b?style=flat-square)
![Target: BMW iDrive 7](https://img.shields.io/badge/target-BMW%20iDrive%207-2563eb?style=flat-square)
![License: GPL-3.0](https://img.shields.io/badge/license-GPL--3.0-2563eb?style=flat-square)

</div>

> [!NOTE]
> **This is `str8spir/cluster-plus-tuned`, a personal fork of [chyiz/idrive7-cluster-plus](https://github.com/chyiz/idrive7-cluster-plus) (Cluster+ by [chyiz](https://github.com/chyiz), GPL-3.0).** All credit for Cluster+ goes to chyiz. The fork adds one thing: finer placement in **Center Map Area Only** mode, so BMW's own BC widgets stay untouched.
>
> **What the fork adds (Cluster → Map-area layout, shown only in Center Map Area Only mode)**
> - **X / Y for each map block** (under-speed, bottom-left, bottom-right): X ±896 px in 16 px steps, Y ±400 px in 8 px steps, on top of the shared Cluster readout offset. Upstream allows only ±12 px for all blocks together, which isn't enough on a G05, where the gauge flanks cover the bottom of the map. Each block is kept inside the 1088×480 map slot.
> - **Size for each block**, 50 to 200 %. The block is painted at its normal size, and cluster-render scales it (bilinear), so it costs no extra upload bandwidth.
> - **Two optional extra blocks on the map:** cabin temperature and HV battery % (PHEV), each with its own X / Y / size. Both are off by default.
> - **Icons instead of text tags (0.9.22):** oil can, coolant thermometer, gearbox, a brake disc beside the brake bar (dim at rest, amber to red with brake force, red with ABS), a battery for 12V / HV % (the HV one fills with the charge), intake air, and a seat for cabin temperature. Set them under **Map labels** (Icons or Text) and **Icon colour** (Blue, White, or the value's own colour, so the icon turns amber or red on a warning).
> - **Separate widgets (0.9.23, default map layout):** every reading is its own widget with **Show, Position X, Position Y and Size**, each in its own sub-menu under Map-area layout: efficiency and power, oil, coolant, gearbox oil, brake force, gear, 12V, intake air, cabin, and PHEV info (battery charge, battery power with a centre-zero bar, battery temperature, electric range, fuel range, drive status with the engine start reason, engine charging). **Map layout = Original three blocks** brings back upstream's fixed blocks.
> - **Hybrid ramp gauge on the HUD (0.9.24):** HUD → **Ramp gauge (hybrid)**. A rail that climbs from bottom left and runs flat (after the G80 M3's HUD, idea from [Redline](https://github.com/cauliflowermossgrape/idrive7-apps/tree/main/apps/redline)'s Ramp layout, MIT). The knee is zero: the flat part shows **power** (engine in cream, electric stacked after it in blue), **rpm** (electric as a thin blue line) or **auto**; the slope fills **green** with regen braking or the engine charging the battery, down to a battery icon. Gear, a mode tag (EV, BOOST, REGEN, CHARGE), a big number and the battery's charge and kW. Position, size (50 to 180 %), colours, scales, its own frame rate (10 to 20 fps) and a **test sweep** for placing it while parked. Uses Cluster+'s own PHEV signals (BMW's eDRIVE / recuperation needle at 10 to 20 Hz, crank torque x rpm for engine power). Off by default. [Preview](docs/images/hud-ramp-preview.png). **0.9.26:** the gear also while driving electric (blue; from the e-motor's rpm when the gearbox doesn't say), charging kW beside the slope, 8 shift lights over the flat that count in and blink red at the shift point (M only by default; or S and M, always, off), a peak marker that slides back, 20 fps by default (up to 30) and tile-by-tile uploads so it stays light on the KOMBI. [Preview](docs/images/hud-ramp-preview-0.9.26.png)
> - **Map-area gauge pack (0.9.27):** Cluster → Map-area layout → **Gauge: …**. Ten small gauges you place anywhere on the map area, each with Show, X/Y, a fine ±1 px nudge and size: bars for brake force, regen kW, power (engine + electric stacked), oil, coolant, gearbox and battery temperature and battery charge; a gear strip (P R N D 1 to 8) with a gliding highlight, blue in EV, next gear blinking at the shift point in M; and a mini ramp. Bars can be straight or curved (bend and angle) to follow the map cutout. Off by default; needs Cluster display mode = Center Map Area Only. [Preview](docs/images/map-gauges-preview-0.9.27.png)
> - **Layout studio (0.9.28):** main menu → **Layout studio (map area)**. A drawn picture of the cluster's map area on the centre display, with every gauge and readout where it sits (the same images the cluster gets) and the selected one enlarged on the right. Buttons: Next, Left, Right, Up, Down, Step / size (8 px → 1 px → size), Show / hide, Options (the item's own menu). While it is open the gauges also show on the cluster without a route, so you can place them parked. The gauges have their own **Gauges (map area)** menu. [Preview](docs/images/layout-studio-0.9.28.png)
> - **Angles, corners, pairs and edge presets (0.9.29):** every gauge now has **Angle** (-180 to 180°, straight or curved), **X / Y set this corner** (top left, top right, bottom left, bottom right, so that corner stays put when the size or angle changes), and every bar can be **paired** with another bar so the two run side by side (same angle, curve and size, with a distance you set). **Along the map edge** lays a bar along one side of the map cutout (top, upper and lower slants, bottom). The Layout studio's Step button now also has Angle and Edge modes. [Preview](docs/images/layout-studio-pairs-0.9.29.png)
> - **Home-screen widget (0.9.30):** Cluster+ can now sit on the iDrive home screen (home screen → widgets → Cluster+), built the way the cauliflowermossgrape kit does it (BMW's Drive Recorder widget layout). Main menu → **Home widget**: shows the ramp gauge and gear strip, the four temperatures as bars, or the battery and ranges; margin (how far in from the edges the HMI crops) and refresh rate (1, 2 or 4 per second). The small widget shows text lines and a battery bar. [Preview](docs/images/home-widget-0.9.30.png)
> - **Label placement (0.9.31):** each bar gauge has **Label and value**: above, below, right or left of the bar, letters stacked down the side (for upright bars), or hidden. Text never turns with the bar. Paired bars now line up by their bars, whatever side their labels are on. [Preview](docs/images/gauge-labels-0.9.31.png)
> - **Label and value offsets (0.9.32):** each bar's label and value move on their own (left / right and up / down, -80 to 80 px) while the bar stays put; changing the label position no longer moves the bar either. Layout studio: Step now also has Label and Value modes (2 px per press). [Preview](docs/images/gauge-label-offsets-0.9.32.png)
> - **Segmented look (0.9.33, after Sorin's mock-up):** bars are now LED-style segments in a thin frame, cut level with the screen so slanted bars end like the map's cut-out, with a colour ramp (amber temperatures, green regen, red brake, cyan charge, green-to-red rpm), scale marks, an icon with the label, and a new label position **Along the bar**. Thickness 12 to 32 px. The gear strip shows boxed gears 1 to 8, green to red, the current one lit (blue in EV), the next one blinking at the shift point in M. New **RPM / shift** bar that blinks at the shift point. Look = Thin line keeps the old style. Menu strings are now shared (546 of the 1024 the HMI allows). [Preview](docs/images/segmented-gauges-0.9.33.png)
> - **Design language (0.9.34):** one set of rules for every gauge ([docs/DESIGN_LANGUAGE.md](docs/DESIGN_LANGUAGE.md), tokens in `design.js`): colour families (energy green, brake red, thermal amber, electric cyan, drive white, shift green to red, two-sided balance), segments in a thin frame with a soft glow, label before the bar and value after it (new default). Nine more gauges: battery power (charge / use, two-sided), accelerator pedal, engine torque, boost, cornering g, accel / brake g, intake air, 12 V and electric range (20 in all). **Edge lanes**: up to four bars stack parallel along the same cutout edge, slanted or flat (Studio: Edge mode, Up / Down). On a slanted edge the text runs along the bar on the side facing the map, so the cutout never hides it. Gear row caption `SHIFT ◂▸ M4`. [Sheet](docs/images/design-sheet-0.9.34.png), [slanted lanes](docs/images/edge-lanes-slant-0.9.34.png), [flat lanes](docs/images/edge-lanes-flat-0.9.34.png)
> - **xDrive split (0.9.35):** two bars, front axle and rear axle torque share in % (the car's front/rear torque distribution signal; rear = 100 minus front), stacked by default (rear paired under front, 40 px). [Preview](docs/images/xdrive-split-0.9.35.png)
> - **xDrive split decoding and fallback (0.9.37 / 0.9.38):** the car's split signal is read as M Vitals reads it (rear share in 0.01 %, 0 = no data). When it is quiet, and only while a front / rear gauge is on, the transfer case (LMV 0x19, read-only UDS `22 DB32`) gives the torque to the front axle, and the split is estimated against engine + e-motor torque times the ZF 8HP gear ratio, shown with a `~`. Method from cauliflowermossgrape's M Vitals.
> - Everything else is unchanged from upstream 0.9.20. With every new setting at its default, the blocks sit exactly where upstream puts them.
>
> **Install (MGU Store):** uninstall the original Cluster+ first and remove the `chyiz/mgu-apps` source (otherwise the Store installs this one beside it as `cluster_metrics2`). Add the source `str8spir/cluster-plus-tuned` on the **main** branch. The head unit builds the app from source. Set **Cluster display mode = Center Map Area Only**, then open **Cluster → Map-area layout (per block)**.
>
> Status: tested on the desktop test suite only, not yet in a car.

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
