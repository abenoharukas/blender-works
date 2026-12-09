"""Shared 24-hour & multi-weather atmosphere evaluator matching `streets/web/atmosphere.js`.

Reads `streets/atmosphere_spec.json` (the single source of truth shared by Web,
Cycles, and ThreeRT) and evaluates exact linear-RGB sky/cloud/fog/sun/moon colors,
solar/lunar directions, weather modifiers, and skyscraper lighting occupancy.
"""

import json
import math
import os

HERE = os.path.dirname(os.path.abspath(__file__))
SPEC_PATH = os.path.join(os.path.dirname(HERE), "atmosphere_spec.json")

with open(SPEC_PATH, "r", encoding="utf-8") as _fh:
    ATMO_SPEC = json.load(_fh)

WEATHER_MODES = tuple(w["id"] for w in ATMO_SPEC["weatherModes"])
TIME_PRESETS = {p["id"]: float(p["hour"]) for p in ATMO_SPEC["timePresets"]}
# Helpful aliases matching ThreeRT/UI naming
TIME_PRESET_ALIASES = {
    "sunrise": "dawn",
    "morning": "day",
    "noon": "day",
    "sunset": "dusk",
}
TIME_KEYFRAMES = ATMO_SPEC["timeKeyframes"]
OCCUPANCY_CURVES = ATMO_SPEC["occupancyCurves"]


def clamp(x, lo, hi):
    return lo if x < lo else (hi if x > hi else x)


def lerp(a, b, t):
    return a + (b - a) * t


def smoothstep(x, edge0, edge1):
    """Matches THREE.MathUtils.smoothstep(x, min, max)."""
    if x <= edge0:
        return 0.0
    if x >= edge1:
        return 1.0
    t = (x - edge0) / (edge1 - edge0)
    return t * t * (3.0 - 2.0 * t)


def srgb_to_linear_channel(c):
    if c <= 0.04045:
        return c / 12.92
    return ((c + 0.055) / 1.055) ** 2.4


def hex_to_linear(hex_str):
    s = hex_str.lstrip("#")
    r = int(s[0:2], 16) / 255.0
    g = int(s[2:4], 16) / 255.0
    b = int(s[4:6], 16) / 255.0
    return (
        srgb_to_linear_channel(r),
        srgb_to_linear_channel(g),
        srgb_to_linear_channel(b),
    )


def lerp_rgb(c0, c1, t):
    return (
        c0[0] + (c1[0] - c0[0]) * t,
        c0[1] + (c1[1] - c0[1]) * t,
        c0[2] + (c1[2] - c0[2]) * t,
    )


def spherical_to_gltf_vec(elev_deg, azim_deg):
    """Matches THREE.Vector3().setFromSphericalCoords(1, degToRad(90 - elev), degToRad(azim))."""
    phi = math.radians(90.0 - elev_deg)
    theta = math.radians(azim_deg)
    sin_phi = math.sin(phi)
    return (
        sin_phi * math.sin(theta),
        math.cos(phi),
        sin_phi * math.cos(theta),
    )


def gltf_to_blender_vec(v):
    """glTF Y-up direction -> Blender Z-up direction."""
    return (v[0], -v[2], v[1])


def resolve_hour(sky="blue", hour=None):
    if hour is not None:
        return float(hour) % 24.0
    key = TIME_PRESET_ALIASES.get(str(sky).lower(), str(sky).lower())
    if key in TIME_PRESETS:
        return TIME_PRESETS[key]
    raise ValueError(f"Unknown sky preset '{sky}'. Choose from: {', '.join(TIME_PRESETS)}")


def sample_curve(curve, hour):
    h = hour % 24.0
    for i in range(len(curve) - 1):
        h0, v0 = curve[i]
        h1, v1 = curve[i + 1]
        if h0 <= h <= h1:
            t = (h - h0) / max(1e-6, h1 - h0)
            return v0 + (v1 - v0) * t
    return curve[0][1]


def sample_time_keyframes(hour):
    h = hour % 24.0
    k0 = TIME_KEYFRAMES[0]
    k1 = TIME_KEYFRAMES[-1]
    for i in range(len(TIME_KEYFRAMES) - 1):
        if TIME_KEYFRAMES[i]["hour"] <= h <= TIME_KEYFRAMES[i + 1]["hour"]:
            k0 = TIME_KEYFRAMES[i]
            k1 = TIME_KEYFRAMES[i + 1]
            break
    span = max(k1["hour"] - k0["hour"], 1e-4)
    t = smoothstep((h - k0["hour"]) / span, 0.0, 1.0)
    return {
        "zenith": lerp_rgb(hex_to_linear(k0["zenith"]), hex_to_linear(k1["zenith"]), t),
        "mid_sky": lerp_rgb(hex_to_linear(k0["midSky"]), hex_to_linear(k1["midSky"]), t),
        "horizon": lerp_rgb(hex_to_linear(k0["horizon"]), hex_to_linear(k1["horizon"]), t),
        "glow_color": lerp_rgb(hex_to_linear(k0["glowColor"]), hex_to_linear(k1["glowColor"]), t),
        "sun_color": lerp_rgb(hex_to_linear(k0["sunColor"]), hex_to_linear(k1["sunColor"]), t),
        "hemi_sky": lerp_rgb(hex_to_linear(k0["hemiSky"]), hex_to_linear(k1["hemiSky"]), t),
        "hemi_ground": lerp_rgb(hex_to_linear(k0["hemiGround"]), hex_to_linear(k1["hemiGround"]), t),
        "hemi_intensity": lerp(k0["hemiIntensity"], k1["hemiIntensity"], t),
        "fog_color": lerp_rgb(hex_to_linear(k0["fogColor"]), hex_to_linear(k1["fogColor"]), t),
        "exposure": lerp(k0["exposure"], k1["exposure"], t),
        "env_intensity": lerp(k0["envIntensity"], k1["envIntensity"], t),
        "tyndall": lerp(k0["tyndall"], k1["tyndall"], t),
    }


def evaluate_atmosphere(hour, weather="clear", intensity=0.75):
    """Exact 1:1 port of `streets/web/atmosphere.js`'s `applyAtmosphere` state."""
    h = float(hour) % 24.0
    w = str(weather or "clear").lower()
    if w not in WEATHER_MODES:
        raise ValueError(f"Unknown weather '{weather}'. Choose from: {', '.join(WEATHER_MODES)}")
    inten = clamp(float(intensity), 0.0, 1.0)

    kf = sample_time_keyframes(h)

    # Exact Web solar trajectory (`streets/web/atmosphere.js` lines 1441-1468)
    day_progress = (h - 5.45) / 12.77
    raw_sin = math.sin(day_progress * math.pi)
    sun_elev_deg = (raw_sin ** 0.66) * 39.0 if raw_sin >= 0.0 else -((-raw_sin) ** 0.85) * 48.0

    if day_progress <= 0.46:
        sun_azim_deg = lerp(116.0, 58.0, clamp(day_progress / 0.46, 0.0, 1.0))
    elif day_progress <= 0.60:
        t_mid = (day_progress - 0.46) / 0.14
        sun_azim_deg = lerp(58.0, -58.0, t_mid * t_mid * (3.0 - 2.0 * t_mid))
    else:
        sun_azim_deg = lerp(-58.0, -98.0, clamp((day_progress - 0.60) / 0.40, 0.0, 1.0))

    sun_dir = spherical_to_gltf_vec(sun_elev_deg, sun_azim_deg)
    moon_dir = spherical_to_gltf_vec(34.0, -128.0)
    sky_sun_dir = sun_dir if sun_elev_deg > -2.0 else spherical_to_gltf_vec(-2.0, -102.0)

    sun_up_factor = smoothstep(sun_elev_deg, -2.5, 11.0)
    night_factor = 1.0 - smoothstep(sun_elev_deg, -6.0, 8.0)
    moon_up_factor = smoothstep(-sun_elev_deg, 1.0, 12.0)
    blue_hour_factor = smoothstep(h, 18.0, 18.55) * (1.0 - smoothstep(h, 19.15, 20.05))
    dawn_dusk_glow = (
        smoothstep(h, 5.1, 6.0) * (1.0 - smoothstep(h, 6.6, 8.2))
        + smoothstep(h, 16.4, 17.35) * (1.0 - smoothstep(h, 18.85, 19.65))
    )
    deep_night_factor = (
        (1.0 - smoothstep(h, 4.2, 5.1) if h < 5.2 else 0.0)
        + (smoothstep(h, 19.3, 20.3) if h > 19.2 else 0.0)
    )
    golden_hour_factor = (
        smoothstep(h, 5.5, 6.15) * (1.0 - smoothstep(h, 6.45, 7.6))
        + smoothstep(h, 16.5, 17.35) * (1.0 - smoothstep(h, 17.85, 18.55))
    )
    fire_cloud_factor = clamp(golden_hour_factor + blue_hour_factor * 0.58, 0.0, 1.0)

    # Exact Web weather modifiers (`streets/web/atmosphere.js` lines 1494-1534)
    cloud_cover = 0.24 + fire_cloud_factor * 0.26
    cloud_darkness = 0.0
    sun_damp = 1.0
    fog_near = 1150.0
    fog_far = 4800.0
    wetness = 0.0
    snow_cover = 0.0
    exposure_boost = 1.0

    if w == "cloudy":
        cloud_cover = 0.46 + 0.18 * inten
        cloud_darkness = 0.04 + 0.08 * inten
        sun_damp = 1.0 - 0.16 * inten
        fog_near = 760.0
        fog_far = 3400.0
    elif w == "rain":
        cloud_cover = 0.88 + 0.10 * inten
        cloud_darkness = 0.56 + 0.24 * inten
        sun_damp = 1.0 - 0.74 * inten
        fog_near = 240.0 - 90.0 * inten
        fog_far = 1650.0 - 550.0 * inten
        wetness = 0.65 + 0.35 * inten
        exposure_boost = 1.08
    elif w == "snow":
        cloud_cover = 0.78 + 0.16 * inten
        cloud_darkness = 0.22 + 0.12 * inten
        sun_damp = 1.0 - 0.58 * inten
        fog_near = 220.0 - 80.0 * inten
        fog_far = 1400.0 - 450.0 * inten
        snow_cover = 0.45 + 0.55 * inten
        exposure_boost = 0.98
    elif w == "fog":
        cloud_cover = 0.55 + 0.20 * inten
        cloud_darkness = 0.15
        sun_damp = 1.0 - 0.62 * inten
        fog_near = 55.0 - 25.0 * inten
        fog_far = 520.0 - 230.0 * inten
        wetness = 0.18 * inten

    zenith = kf["zenith"]
    mid_sky = kf["mid_sky"]
    horizon = kf["horizon"]
    glow_color = kf["glow_color"]
    fog_color = kf["fog_color"]

    clear_weather_weight = 1.0 if w in ("clear", "cloudy") else 0.15
    fire_cloud_strength = fire_cloud_factor * clear_weather_weight
    afterglow_strength = clamp(dawn_dusk_glow * 0.92 + blue_hour_factor * 0.62, 0.0, 0.94) * clear_weather_weight

    fire_cloud_color = lerp_rgb(hex_to_linear("#ff5d30"), hex_to_linear("#d45a6e"), blue_hour_factor * 0.65)
    fire_cloud_gold = lerp_rgb(hex_to_linear("#ffd67a"), hex_to_linear("#f0925c"), blue_hour_factor * 0.72)
    cloud_shadow_color = lerp_rgb(hex_to_linear("#2c354c"), hex_to_linear("#182138"), blue_hour_factor * 0.75)
    rose_color = hex_to_linear("#e38578")

    if w == "rain":
        zenith = lerp_rgb(zenith, hex_to_linear("#1f2836"), 0.55 * inten)
        mid_sky = lerp_rgb(mid_sky, hex_to_linear("#344050"), 0.55 * inten)
        horizon = lerp_rgb(horizon, hex_to_linear("#4d5968"), 0.50 * inten)
        fog_color = lerp_rgb(fog_color, hex_to_linear("#4a5562"), 0.45 * (1.0 - night_factor * 0.7))
    elif w in ("snow", "fog"):
        overcast_gray = lerp_rgb(hex_to_linear("#253042"), hex_to_linear("#cfd8e2"), 1.0 - night_factor)
        zenith = lerp_rgb(zenith, overcast_gray, 0.55 * inten)
        mid_sky = lerp_rgb(mid_sky, overcast_gray, 0.58 * inten)
        horizon = lerp_rgb(horizon, overcast_gray, 0.62 * inten)
        fog_tint = hex_to_linear("#223048") if night_factor > 0.5 else hex_to_linear("#cbd5df")
        fog_color = lerp_rgb(fog_color, fog_tint, 0.55 * inten)

    warm_factor = clamp(1.0 - abs(sun_elev_deg - 8.0) / 18.0, 0.0, 1.0) * (1.0 - night_factor * 0.7)
    cloud_tint = hex_to_linear("#f8fbff")
    cloud_tint = lerp_rgb(cloud_tint, glow_color, warm_factor * 0.45)
    cloud_tint = lerp_rgb(cloud_tint, hex_to_linear("#344870"), min(1.0, deep_night_factor) * 0.72)
    cloud_tint = lerp_rgb(cloud_tint, hex_to_linear("#5a76ad"), blue_hour_factor * 0.78)

    # Primary directional key light (Sun / Blue-Hour Twilight Key / Moonlight)
    if sun_elev_deg > -1.5:
        key_dir_gltf = sun_dir
        key_color = kf["sun_color"]
        golden_boost = 1.0 + golden_hour_factor * 0.65
        key_web_intensity = (1.25 + 3.85 * sun_up_factor) * golden_boost * sun_damp
        key_angle_deg = lerp(1.6, 0.65, sun_up_factor) if w == "clear" else lerp(4.0, 12.0, cloud_cover)
    elif blue_hour_factor > 0.05:
        key_dir_gltf = spherical_to_gltf_vec(25.0, -112.0)
        key_color = hex_to_linear("#7aaeff")
        key_web_intensity = lerp(0.48 * moon_up_factor, 0.78, blue_hour_factor) * sun_damp
        key_angle_deg = 8.0
    else:
        key_dir_gltf = moon_dir
        key_color = hex_to_linear("#8eb4eb")
        key_web_intensity = 0.48 * moon_up_factor * sun_damp
        key_angle_deg = 4.0

    # Urban street/shop glow schedule (`streets/web/atmosphere.js` lines 1635-1638)
    morning_fade = 1.0 - smoothstep(h, 5.2, 6.35) if h < 6.6 else 0.0
    evening_ramp = smoothstep(h, 16.85, 18.25) if h >= 16.6 else 0.0
    urban_schedule = max(morning_fade, evening_ramp)
    glow_factor = max(urban_schedule, 0.38 * inten if w in ("rain", "fog") else 0.0)

    # Skyscraper 24-hour occupancy curves + daytime bad-weather office lights
    weather_office_floor = 0.45 * inten if (w in ("rain", "fog") and 8.0 <= h <= 17.5) else 0.0
    occupancy = {
        "office": max(sample_curve(OCCUPANCY_CURVES["office"], h), weather_office_floor),
        "apartment": sample_curve(OCCUPANCY_CURVES["apartment"], h),
        "mall": max(sample_curve(OCCUPANCY_CURVES["mall"], h), weather_office_floor * 0.65),
        "garden": sample_curve(OCCUPANCY_CURVES["garden"], h),
        "slab": 0.0,
    }

    return {
        "hour": h,
        "weather": w,
        "intensity": inten,
        "zenith": zenith,
        "mid_sky": mid_sky,
        "horizon": horizon,
        "glow_color": glow_color,
        "rose_color": rose_color,
        "fire_cloud_color": fire_cloud_color,
        "fire_cloud_gold": fire_cloud_gold,
        "cloud_shadow_color": cloud_shadow_color,
        "cloud_tint": cloud_tint,
        "sun_color": kf["sun_color"],
        "hemi_sky": kf["hemi_sky"],
        "hemi_ground": kf["hemi_ground"],
        "hemi_intensity": kf["hemi_intensity"] * (0.88 if w == "rain" else 1.0),
        "fog_color": fog_color,
        "fog_near": fog_near,
        "fog_far": fog_far,
        "exposure": kf["exposure"] * exposure_boost,
        "env_intensity": kf["env_intensity"] * (1.15 if w == "rain" else 1.0),
        "sun_elev_deg": sun_elev_deg,
        "sun_azim_deg": sun_azim_deg,
        "sun_dir_gltf": sun_dir,
        "sky_sun_dir_gltf": sky_sun_dir,
        "moon_dir_gltf": moon_dir,
        "key_dir_gltf": key_dir_gltf,
        "key_dir_blender": gltf_to_blender_vec(key_dir_gltf),
        "sky_sun_dir_blender": gltf_to_blender_vec(sky_sun_dir),
        "moon_dir_blender": gltf_to_blender_vec(moon_dir),
        "key_color": key_color,
        "key_web_intensity": key_web_intensity,
        "key_angle_deg": key_angle_deg,
        "sun_up_factor": sun_up_factor,
        "night_factor": night_factor,
        "moon_up_factor": moon_up_factor,
        "blue_hour_factor": blue_hour_factor,
        "golden_hour_factor": golden_hour_factor,
        "deep_night_factor": deep_night_factor,
        "fire_cloud_strength": fire_cloud_strength,
        "afterglow_strength": afterglow_strength,
        "cloud_cover": cloud_cover,
        "cloud_darkness": cloud_darkness,
        "sun_damp": sun_damp,
        "wetness": wetness,
        "snow_cover": snow_cover,
        "glow_factor": glow_factor,
        "moon_visibility": moon_up_factor * (1.0 - blue_hour_factor * 0.55),
        "star_intensity": min(1.0, deep_night_factor) * (1.0 - min(1.0, cloud_cover * 1.1)),
        "occupancy": occupancy,
    }
