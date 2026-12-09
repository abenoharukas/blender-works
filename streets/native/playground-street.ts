// Playground (ThreeRT interactive edition): the procedural Japanese streetscape + The Stack tower running inside
// ThreeRT's Rust path-traced viewport (`threert-render play`) with:
//   - 24-hour Time-of-Day cycle (`SkyAtmosphere` dynamic sky + sun + moon + night streetlamps + auto exposure)
//   - Weather simulation (Clear / Cloudy / Rain with `RainCurtain` + `wetLayer()` puddles / Fog)
//   - 4 Camera presets (Street / Shotengai / Ikkodate / Overview)
//   - Interactive `egui` HUD panel via `@threert/gameplay` (`hud.set` + `hud.choose`) and keyboard shortcuts
//
// Bundle & run from blender-works:
//   npm run street:play
import {
  Color,
  DirectionalLight,
  ExponentialHeightFog,
  GLTFModel,
  MaterialFunction,
  PerspectiveCamera,
  PointLight,
  RainCurtain,
  Scene,
  SkyAtmosphere,
} from "@threert/scene";
import { defineGame, host, hud, type FrameContext } from "@threert/gameplay";
import { windowInterior } from "./rt-interior-mapping.ts";
import tape from "./playground-scene.json";

type Tape = typeof tape;
type WeatherId = "clear" | "cloudy" | "rain" | "fog";
type ViewId = "street" | "shotengai" | "ikkodate" | "overview";

interface State {
  hour: number;
  hourSeq: number;
  playing: boolean;
  speed: number;
  weather: WeatherId;
  view: ViewId;
  viewSeq: number;
}

const TIME_PRESETS = [
  { id: "dawn", label: "朝阳 06:00", hour: 6.0 },
  { id: "morning", label: "上午 09:30", hour: 9.5 },
  { id: "noon", label: "正午 12:30", hour: 12.5 },
  { id: "dusk", label: "傍晚 17:45", hour: 17.75 },
  { id: "blue", label: "蓝调 18:45", hour: 18.75 },
  { id: "night", label: "黑夜 22:30", hour: 22.5 },
] as const;

const WEATHERS: { id: WeatherId; label: string; cloud: number; rain: number; wetness: number; fogDensity: number; fogIntensity: number }[] = [
  { id: "clear", label: "晴朗 Clear", cloud: 0.12, rain: 0.0, wetness: 0.0, fogDensity: 0.00002, fogIntensity: 4 },
  { id: "cloudy", label: "多云 Cloudy", cloud: 0.78, rain: 0.0, wetness: 0.0, fogDensity: 0.00005, fogIntensity: 8 },
  { id: "rain", label: "下雨 Rain", cloud: 0.52, rain: 0.85, wetness: 1.0, fogDensity: 0.00038, fogIntensity: 24 },
  { id: "fog", label: "大雾 Fog", cloud: 0.58, rain: 0.0, wetness: 0.25, fogDensity: 0.0014, fogIntensity: 28 },
];

const VIEWS: Record<ViewId, { label: string; pos: [number, number, number]; target: [number, number, number] }> = {
  street: { label: "街道 Street", pos: [14.2, 51.15, 556], target: [0, 72, 60] },
  shotengai: { label: "商店街 Shotengai", pos: [15.4, 38.6, 448], target: [-3.2, 26.5, 340] },
  ikkodate: { label: "住宅区 Ikkodate", pos: [38.0, 26.6, 380.0], target: [108.0, 24.8, 372.0] },
  overview: { label: "俯瞰 Overview", pos: [580, 425, 820], target: [0, 92, -140] },
};

const VIEW_ORDER: ViewId[] = ["street", "shotengai", "ikkodate", "overview"];

// The scene opens on the Night preset: a pitch-black sky with only the street lights and lit windows.
const DEFAULT_HOUR = 22.5;

function formatHour(hour: number): string {
  const h = ((hour % 24) + 24) % 24;
  const hh = Math.floor(h);
  const mm = Math.floor((h - hh) * 60);
  return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
}

function phaseLabel(hour: number): string {
  const h = ((hour % 24) + 24) % 24;
  if (h >= 5.0 && h < 7.0) return "朝阳 Sunrise";
  if (h >= 7.0 && h < 11.0) return "上午 Morning";
  if (h >= 11.0 && h < 15.5) return "正午 Midday";
  if (h >= 15.5 && h < 17.2) return "午后 Afternoon";
  if (h >= 17.2 && h < 18.45) return "傍晚 Sunset";
  if (h >= 18.45 && h < 19.6) return "蓝调 Blue Hour";
  return "黑夜 Night";
}

function lerpKeys(x: number, keys: [number, number][]): number {
  if (x <= keys[0][0]) return keys[0][1];
  for (let i = 1; i < keys.length; i++) {
    const [x1, y1] = keys[i];
    const [x0, y0] = keys[i - 1];
    if (x <= x1) {
      const u = (x - x0) / (x1 - x0);
      return y0 + (y1 - y0) * u * u * (3 - 2 * u);
    }
  }
  return keys[keys.length - 1][1];
}

// Physically-paced solar arc: 06:00 sunrise (+1.8°), 12:30 noon (+52°),
// 17:45 golden sunset (+1.6° in the west), 18:45 civil twilight blue hour (-3.2°), 22:30 night (-28°).
function sunAnglesAt(hour: number): { elevation: number; azimuth: number } {
  const h = ((hour % 24) + 24) % 24;
  const elevation = lerpKeys(h, [
    [0.0, -30.0],
    [5.25, -3.5],
    [6.0, 1.8],
    [9.5, 34.0],
    [12.5, 52.0],
    [16.0, 22.0],
    [17.75, 1.6],
    [18.75, -3.2],
    [20.0, -14.0],
    [22.5, -28.0],
    [24.0, -30.0],
  ]);
  const azimuth = lerpKeys(h, [
    [0.0, 180.0],
    [6.0, 105.0],
    [9.5, 55.0],
    [12.5, 8.0],
    [16.0, -60.0],
    [17.75, -110.0],
    [18.75, -122.0],
    [24.0, -180.0],
  ]);
  return { elevation, azimuth };
}

// Physically-calibrated EV100 curve (ISO 100) for SkyAtmosphere + 100,000 lux sun:
// Noon ~14.0, Golden sunset (+1.6°) ~10.8, Civil-twilight blue hour (-3.2°) ~8.0, Night (-28°) ~7.5.
function evAt(elevation: number): number {
  return lerpKeys(elevation, [
    [-14, 7.5],
    [-6, 7.75],
    [-3.2, 8.0],
    [0, 9.6],
    [1.6, 10.8],
    [5, 12.0],
    [12, 13.2],
    [25, 14.0],
  ]);
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function nightGlowFactor(hour: number, weather: WeatherId): number {
  const h = ((hour % 24) + 24) % 24;
  const morningFade = h < 6.5 ? 1.0 - smoothstep(5.0, 6.0, h) : 0.0;
  const eveningRamp = h >= 16.5 ? smoothstep(16.75, 18.5, h) : 0.0;
  const schedule = Math.max(morningFade, eveningRamp);
  return Math.max(schedule, weather === "rain" || weather === "fog" ? 0.35 : 0);
}

const data = tape as Tape;

// Scale down over-bright 1F 3D storefront fixtures & cooler walls (baked at 2400-5800 nits for Cycles' 0.0032x)
// to physical ThreeRT nits so convenience stores show crisp interior shelves instead of clipping white.
const SHOP3D_EMISSIVE_SCALE = new MaterialFunction("shop3d_emissive_scale", {
  params: { Scale: 0.2 },
  code: /* wgsl */ `
    o.emissive = base.emissive * $Scale;`,
});

// Continuous drenched water-film + standing puddles across the entire road/sidewalk (no near-only cutoff),
// giving organic glossy sheen variation (roughness 0.04..0.14) everywhere plus mirror puddles (0.015).
const DRENCHED_WET_HELPERS = /* wgsl */ `
fn pg_wet_hash(p: vec2<f32>) -> f32 {
  let q = fract(p * vec2<f32>(127.1, 311.7));
  let d = dot(q, q + vec2<f32>(34.23, 19.17));
  return fract((q.x + q.y) * d);
}
fn pg_wet_noise(p: vec2<f32>) -> f32 {
  let i0 = floor(p);
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  let a = pg_wet_hash(i0);
  let b = pg_wet_hash(i0 + vec2<f32>(1.0, 0.0));
  let c = pg_wet_hash(i0 + vec2<f32>(0.0, 1.0));
  let d = pg_wet_hash(i0 + vec2<f32>(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
fn pg_wet_fbm(p: vec2<f32>) -> f32 {
  var v = 0.0;
  var a = 0.5;
  var q = p;
  for (var k = 0; k < 4; k = k + 1) {
    v += a * pg_wet_noise(q);
    q = q * 2.03 + vec2<f32>(17.3, 9.7);
    a *= 0.5;
  }
  return v;
}
`;

const DRENCHED_WET_LAYER = new MaterialFunction("pg_drenched_wet_layer", {
  params: { Wet: 1.0, Puddles: 1.0, Scale: 5.5, FilmMinRough: 0.04, FilmMaxRough: 0.14 },
  helpers: DRENCHED_WET_HELPERS,
  code: /* wgsl */ `
    let p = i.wp;
    let ng = i.ng;
    var col = base.base;
    var rough = base.roughness;
    var metal = base.metallic;
    var spec = base.specular;
    var n = base.normal;
    let wet = clamp($Wet * i.wetness, 0.0, 1.0);
    if (wet > 0.0) {
      let up = smoothstep(0.35, 0.75, ng.y);
      let macro_n = pg_wet_fbm(p.xz / $Scale);
      let micro_n = pg_wet_fbm(p.xz / ($Scale * 0.32) + vec2<f32>(5.2, 1.3));
      let sheen = clamp(macro_n * 0.65 + micro_n * 0.35, 0.0, 1.0);
      let level = 0.34 + 0.28 * $Puddles * wet;
      let pud = (1.0 - smoothstep(level - 0.06, level + 0.06, macro_n)) * up;
      let film_rough = mix($FilmMinRough, $FilmMaxRough, sheen);
      rough = mix(rough, min(rough, film_rough), wet * up);
      rough = mix(rough, 0.015, pud);
      let damp = max(wet * (0.75 + 0.25 * (1.0 - sheen)), pud);
      col *= mix(1.0, 0.45, damp * (1.0 - metal) * up);
      spec = mix(spec, max(spec, mix(0.68, 0.48, sheen)), wet * up);
      spec = mix(spec, 0.78, pud);
      metal = mix(metal, 0.0, pud);
      n = normalize(mix(n, ng, (0.55 + 0.25 * (1.0 - sheen)) * wet * up));
      n = normalize(mix(n, ng, 0.90 * pud));
      if (i.rain > 0.0 && up > 0.5 && i.depth == 0u) {
        let rip_a = pg_wet_noise(p.xz * 7.5 + vec2<f32>(i.time * 3.1, -i.time * 2.4)) - 0.5;
        let rip_b = pg_wet_noise(p.xz * 7.5 + vec2<f32>(-i.time * 2.7, i.time * 3.3)) - 0.5;
        let amp = i.rain * (0.018 + 0.035 * pud);
        n = normalize(n + vec3<f32>(rip_a * amp, 0.0, rip_b * amp));
      }
    }
    o.base = col;
    o.roughness = rough;
    o.metallic = metal;
    o.specular = spec;
    o.normal = n;`,
});

function drenchedWet(p: { wet?: number; puddles?: number; scale?: number; minRough?: number; maxRough?: number } = {}) {
  return DRENCHED_WET_LAYER.with({
    Wet: p.wet ?? 1.0,
    Puddles: p.puddles ?? 1.0,
    Scale: p.scale ?? 5.5,
    FilmMinRough: p.minRough ?? 0.04,
    FilmMaxRough: p.maxRough ?? 0.14,
  });
}

// Frame-local mutable state (never mutate the frozen `f.state` inside `frame()`).
let liveHour = DEFAULT_HOUR;
let syncedHourSeq = 0;
let syncedViewSeq = 0;
let currentRain = 0;
let currentWetness = 0;
let currentCloud = 0.12;
let currentFogDensity = 0.00002;
let currentFogIntensity = 4;

// Route clicks/drags from the native egui HUD panel (`hud.choose`) into transactional handlers via `world.emit`.
host.on("hud.choose", (m, world) => {
  if (m.item === "time_slider" && typeof m.value === "number") {
    world.emit("setHour", { hour: m.value });
  } else if (m.item === "time_transport") {
    if (m.row === 0) world.emit("togglePlay", {});
    else if (m.row === 1) world.emit("stepHour", { delta: -1, base: liveHour });
    else if (m.row === 2) world.emit("stepHour", { delta: 1, base: liveHour });
  } else if (m.item === "time_presets") {
    const preset = TIME_PRESETS[m.row];
    if (preset) world.emit("setHour", { hour: preset.hour });
  } else if (m.item === "weather_menu") {
    const w = WEATHERS[m.row];
    if (w) world.emit("setWeather", { weather: w.id });
  } else if (m.item === "view_menu") {
    const vId = VIEW_ORDER[m.row];
    if (vId) world.emit("setView", { view: vId });
  }
});

function applyLighting(
  sun: DirectionalLight,
  moon: DirectionalLight | undefined,
  camera: PerspectiveCamera,
  pointLights: { obj: PointLight; baseIntensity: number }[],
  hour: number,
  weather: WeatherId,
  sky?: SkyAtmosphere,
) {
  const { elevation, azimuth } = sunAnglesAt(hour);
  sun.setSunAngles(elevation, azimuth);
  // Keep sun at physical 100 klx above atmosphere; SkyAtmosphere attenuates & reddens it naturally at low elevation.
  sun.intensity = 100000;

  // Summer civil-twilight blue hour (~18:10–19:30): shift SkyAtmosphere from warm sunset peach
  // to luminous Japanese cobalt twilight blue so facades and sky read cleanly against warm shopfronts.
  const h = ((hour % 24) + 24) % 24;
  const blueHour = smoothstep(18.0, 18.6, h) * (1.0 - smoothstep(19.1, 20.0, h));
  if (sky) {
    // Keep heavy Mie haze (10x) for golden sunset scattering, taper to clean twilight air (~1.5x) at blue hour.
    sky.mieScale = 10.0 * (1.0 - 0.85 * blueHour);
    // Real civil-twilight sky luminance is ~40-80 nits (matching Cycles' cobalt BlueHourSky dome);
    // boost blue-hour sky glow under rain clouds so the twilight sky stays luminous cobalt instead of muddy brown.
    const rainSkyBoost = weather === "rain" ? 1.85 : 1.0;
    sky.glow.setRGB(
      0.85 * (1 - blueHour) + 0.08 * blueHour,
      0.95 * (1 - blueHour) + 0.26 * blueHour,
      1.45 * (1 - blueHour) + 0.92 * blueHour,
    );
    sky.glowIntensity = 0.08 * (1 - blueHour) + 52.0 * rainSkyBoost * blueHour;
    sky.horizonGlow.setRGB(
      1.25 * (1 - blueHour) + 0.16 * blueHour,
      0.90 * (1 - blueHour) + 0.34 * blueHour,
      0.82 * (1 - blueHour) + 0.88 * blueHour,
    );
    sky.horizonGlowIntensity = 0.55 * (1 - blueHour) + 28.0 * rainSkyBoost * blueHour;
  }

  if (moon) {
    const moonElev = Math.max(18, -elevation * 0.85);
    moon.setSunAngles(moonElev, azimuth + 165);
    moon.angularDiameter = blueHour > 0.05 ? 8.0 : 2.0;
    // Soft cool-blue directional skylight fill at blue hour (~6 lux), gentle moonlight (~0.6 lux) at night.
    moon.intensity = elevation < -5 ? 0.6 : (blueHour > 0.05 ? 6.0 * blueHour : 0);
  }

  const weatherEvShift = weather === "rain" ? -0.7 : weather === "cloudy" ? -0.35 : 0;
  camera.setManualExposure(evAt(elevation) + weatherEvShift);

  const glow = nightGlowFactor(hour, weather);
  for (const pl of pointLights) {
    pl.obj.intensity = pl.baseIntensity * glow;
  }
}

function pushHud(state: Readonly<State>, displayHour: number) {
  const timeHighlight = TIME_PRESETS.findIndex((p) => Math.abs(displayHour - p.hour) < 0.35);
  const weatherHighlight = WEATHERS.findIndex((w) => w.id === state.weather);
  const viewHighlight = VIEW_ORDER.indexOf(state.view);

  const timePresetRows = TIME_PRESETS.map((p) => {
    const [name, time] = p.label.split(" ");
    return [name, time ?? ""];
  });
  const weatherRows = WEATHERS.map((w) => {
    const [cn, en] = w.label.split(" ");
    return [cn, en ?? ""];
  });

  hud.set({
    items: [
      {
        type: "text",
        anchor: "top-left",
        badge: "PG",
        text: "Playground / blender-works",
      },
      {
        type: "table",
        anchor: "top-right",
        id: "view_menu",
        columns: ["视角"],
        rows: VIEW_ORDER.map((id) => [VIEWS[id].label]),
        layout: "segmented",
        selectable: true,
        highlight: viewHighlight,
      },
      {
        type: "bar",
        anchor: "right",
        label: "TIME · 24H",
        text: `${formatHour(displayHour)} · ${phaseLabel(displayHour)}`,
        value: displayHour / 24,
      },
      {
        type: "table",
        anchor: "right",
        id: "time_transport",
        columns: ["控制"],
        rows: [[state.playing ? "暂停" : "播放"], ["-1 小时"], ["+1 小时"]],
        layout: "grid",
        gridCols: 3,
        selectable: true,
      },
      {
        type: "table",
        anchor: "right",
        id: "time_presets",
        columns: ["时段", "时间"],
        rows: timePresetRows,
        layout: "grid",
        gridCols: 3,
        selectable: true,
        ...(timeHighlight >= 0 ? { highlight: timeHighlight } : {}),
      },
      {
        type: "table",
        anchor: "right",
        id: "weather_menu",
        title: "WEATHER · 天气",
        columns: ["天气", "模式"],
        rows: weatherRows,
        layout: "grid",
        gridCols: 2,
        selectable: true,
        highlight: weatherHighlight,
      },
    ],
  });
}

export default defineGame<State>({
  state: {
    hour: DEFAULT_HOUR,
    hourSeq: 0,
    playing: false,
    speed: 1,
    weather: "clear",
    view: "street",
    viewSeq: 0,
  },
  keys: {},
  setup() {
    liveHour = DEFAULT_HOUR;
    syncedHourSeq = 0;
    syncedViewSeq = 0;
    currentRain = 0;
    currentWetness = 0;
    currentCloud = 0.12;
    currentFogDensity = 0.00002;
    currentFogIntensity = 4;

    const scene = new Scene();

    const street = new GLTFModel("assets/playground_street_rt.glb", {
      functions: {
        road_paint: drenchedWet({ wet: 0.95, puddles: 0.9, scale: 5.5, minRough: 0.05, maxRough: 0.15 }),
        road: drenchedWet({ wet: 1.0, puddles: 1.15, scale: 5.5, minRough: 0.038, maxRough: 0.13 }),
        lane: drenchedWet({ wet: 1.0, puddles: 0.95, scale: 5.5, minRough: 0.042, maxRough: 0.14 }),
        asphalt: drenchedWet({ wet: 1.0, puddles: 1.05, scale: 5.0, minRough: 0.038, maxRough: 0.13 }),
        sidewalk: drenchedWet({ wet: 0.92, puddles: 0.85, scale: 4.8, minRough: 0.05, maxRough: 0.16 }),
        promenade_paver: drenchedWet({ wet: 0.96, puddles: 1.0, scale: 5.0, minRough: 0.042, maxRough: 0.14 }),
        tactile_yellow: drenchedWet({ wet: 0.9, puddles: 0.7, scale: 4.8, minRough: 0.06, maxRough: 0.17 }),
        plaza: drenchedWet({ wet: 0.95, puddles: 1.0, scale: 6.0, minRough: 0.045, maxRough: 0.14 }),
        lot_pad: drenchedWet({ wet: 0.9, puddles: 0.85, scale: 5.5, minRough: 0.05, maxRough: 0.16 }),
        ground: drenchedWet({ wet: 0.85, puddles: 0.7, scale: 6.5, minRough: 0.06, maxRough: 0.18 }),
        // 3D Parallax Interior Mapping (WGSL) ONLY for windows without 3D interior geometry
        // (1F commercial storefronts now have real 3D furnished rooms behind clear transmissive `shop_glass`).
        // Keep more-specific prefixes (window_unlit_blinds) ahead of shorter prefixes (window_unlit).
        window_lit_warm: windowInterior("living_warm"),
        window_lit_modern: windowInterior("modern_led"),
        window_lit_office: windowInterior("office_cool"),
        window_lit_amber: windowInterior("amber_shoji"),
        window_unlit_blinds: windowInterior("unlit_blinds"),
        window_unlit: windowInterior("unlit_curtain"),
        shop3d_lamp_: SHOP3D_EMISSIVE_SCALE.with({ Scale: 0.22 }),
        shop3d_cooler_glow: SHOP3D_EMISSIVE_SCALE.with({ Scale: 0.18 }),
      },
    });
    street.name = "playground_street";
    scene.add(street);

    const tower = new GLTFModel("assets/the_stack_final.glb");
    tower.name = "the_stack";
    tower.position.set(data.tower.pos[0], data.tower.pos[1], data.tower.pos[2]);
    tower.rotation.y = data.tower.yaw;
    scene.add(tower);

    const sun = new DirectionalLight(0xfff4e8, 95000);
    sun.name = "sun";
    scene.add(sun);

    const moon = new DirectionalLight(0x9ab8f0, 0);
    moon.name = "moon";
    scene.add(moon);

    const pointLights: { obj: PointLight; baseIntensity: number }[] = [];
    for (const [i, l] of data.points.entries()) {
      // Physical candela: ~7,340 cd downward pool per Shotengai bell-cap streetlamp; keep distant Stack fill lights modest.
      const baseIntensity = l.intensity > 1000 ? l.intensity * 10 : l.intensity * 55;
      const p = new PointLight(parseInt(l.color, 16), baseIntensity, l.distance, 2);
      p.name = `playground_light_${i}`;
      p.position.set(l.pos[0], l.pos[1], l.pos[2]);
      p.radius = l.intensity > 1000 ? 1.2 : 0.16;
      scene.add(p);
      pointLights.push({ obj: p, baseIntensity });
    }

    const sky = new SkyAtmosphere({
      sun,
      dynamic: true,
      aerialPerspective: 1,
      glow: new Color().setRGB(0.85, 0.95, 1.45),
      glowIntensity: 0.08,
      horizonGlow: new Color().setRGB(1.25, 0.9, 0.82),
      horizonGlowIntensity: 0.55,
      horizonGlowHeight: 5.0 * (Math.PI / 180),
    });
    // Tokyo-like Mie haze (10x) produces warm golden-orange sunset scattering near the horizon.
    sky.mieScale = 10;
    scene.environment = sky;

    const fog = new ExponentialHeightFog(0.00002, 0.0004, parseInt(data.fog.color, 16));
    fog.intensity = 4;
    scene.fog = fog;

    scene.rain = 0;
    scene.wetness = 0;
    scene.cloudCover = 0.12;
    scene.add(new RainCurtain({ drops: 24000, width: 0.012, length: 0.65, opacity: 0.52, emissive: [3.5, 4.2, 5.5] }));

    const v0 = VIEWS.street;
    const camera = new PerspectiveCamera(data.camera.fov, 16 / 9, 1.5, 24000);
    camera.name = "camera";
    camera.position.set(...v0.pos);
    camera.lookAt(...v0.target);
    scene.add(camera);

    applyLighting(sun, moon, camera, pointLights, DEFAULT_HOUR, "clear", sky);

    return {
      scene,
      camera,
      options: {
        name: "playground-street",
        width: 1280,
        height: 720,
        preset: "cinematic" as const,
        overrides: {
          post: {
            bloom: { intensity: 0.50, threshold: 0.95, sizeScale: 6 },
            vignette: 0.25,
          },
        },
      },
    };
  },
  handlers: {
    togglePlay(tx) {
      tx.state.playing = !tx.state.playing;
    },
    prevHour(tx) {
      tx.state.hour = (tx.state.hour - 1 + 24) % 24;
      tx.state.hourSeq += 1;
    },
    nextHour(tx) {
      tx.state.hour = (tx.state.hour + 1) % 24;
      tx.state.hourSeq += 1;
    },
    stepHour(tx, ev: { delta?: number; base?: number }) {
      const base = typeof ev?.base === "number" ? ev.base : tx.state.hour;
      const delta = typeof ev?.delta === "number" ? ev.delta : 0;
      tx.state.hour = ((base + delta) % 24 + 24) % 24;
      tx.state.hourSeq += 1;
    },
    setHour(tx, ev: { hour?: number }) {
      if (typeof ev?.hour === "number") {
        tx.state.playing = false;
        tx.state.hour = ((ev.hour % 24) + 24) % 24;
        tx.state.hourSeq += 1;
      }
    },
    cycleWeather(tx) {
      const idx = WEATHERS.findIndex((w) => w.id === tx.state.weather);
      tx.state.weather = WEATHERS[(idx + 1) % WEATHERS.length].id;
    },
    setWeather(tx, ev: { weather?: WeatherId }) {
      if (ev?.weather && WEATHERS.some((w) => w.id === ev.weather)) {
        tx.state.weather = ev.weather;
      }
    },
    weatherClear(tx) {
      tx.state.weather = "clear";
    },
    weatherCloudy(tx) {
      tx.state.weather = "cloudy";
    },
    weatherRain(tx) {
      tx.state.weather = "rain";
    },
    weatherFog(tx) {
      tx.state.weather = "fog";
    },
    setView(tx, ev: { view?: ViewId }) {
      if (ev?.view && VIEWS[ev.view]) {
        tx.state.view = ev.view;
        tx.state.viewSeq += 1;
      }
    },
    viewStreet(tx) {
      tx.state.view = "street";
      tx.state.viewSeq += 1;
    },
    viewShotengai(tx) {
      tx.state.view = "shotengai";
      tx.state.viewSeq += 1;
    },
    viewIkkodate(tx) {
      tx.state.view = "ikkodate";
      tx.state.viewSeq += 1;
    },
    viewOverview(tx) {
      tx.state.view = "overview";
      tx.state.viewSeq += 1;
    },
  },
  frame(f: FrameContext<State>) {
    if (f.snap || f.state.hourSeq !== syncedHourSeq) {
      liveHour = f.state.hour;
      syncedHourSeq = f.state.hourSeq;
    } else if (f.state.playing) {
      liveHour = (liveHour + f.dt * 0.4 * f.state.speed) % 24;
    }

    const sun = f.object("sun") as DirectionalLight;
    const moon = f.object("moon") as DirectionalLight | undefined;
    const pointLights = data.points
      .map((l, i) => ({
        obj: f.object(`playground_light_${i}`) as PointLight,
        baseIntensity: l.intensity > 1000 ? l.intensity * 10 : l.intensity * 55,
      }))
      .filter((p) => Boolean(p.obj));

    applyLighting(sun, moon, f.camera, pointLights, liveHour, f.state.weather, f.scene.environment as SkyAtmosphere | undefined);

    const wCfg = WEATHERS.find((w) => w.id === f.state.weather) ?? WEATHERS[0];
    const alpha = f.snap ? 1 : Math.min(1, f.dt / 0.8);
    const approach = (cur: number, target: number, eps: number) =>
      Math.abs(target - cur) <= eps ? target : cur + (target - cur) * alpha;
    currentCloud = approach(currentCloud, wCfg.cloud, 1e-4);
    currentRain = approach(currentRain, wCfg.rain, 1e-4);
    currentWetness = approach(currentWetness, wCfg.wetness, 1e-4);
    currentFogDensity = approach(currentFogDensity, wCfg.fogDensity, 1e-7);
    currentFogIntensity = approach(currentFogIntensity, wCfg.fogIntensity, 1e-3);

    f.scene.cloudCover = currentCloud;
    f.scene.rain = currentRain;
    f.scene.wetness = currentWetness;
    if (f.scene.fog) {
      f.scene.fog.density = currentFogDensity;
      f.scene.fog.intensity = currentFogIntensity;
      const hh = ((liveHour % 24) + 24) % 24;
      const bh = smoothstep(18.0, 18.6, hh) * (1.0 - smoothstep(19.1, 20.0, hh));
      if (bh > 0.05) {
        f.scene.fog.color.setRGB(0.16, 0.27, 0.48);
      } else {
        f.scene.fog.color.setHex(parseInt(data.fog.color, 16));
      }
    }

    if (f.state.viewSeq !== syncedViewSeq) {
      const targetView = VIEWS[f.state.view];
      f.camera.position.set(...targetView.pos);
      f.camera.lookAt(...targetView.target);
      syncedViewSeq = f.state.viewSeq;
    }

    pushHud(f.state, liveHour);
  },
});
