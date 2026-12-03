"""Build the PG FX-550 Skygrasper with the Aile Striker pack deployed."""

import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageColor

HERE = Path(__file__).resolve().parent
ENGINE = HERE.parents[1] / "skills/sprite-stacking/scripts"
sys.path.insert(0, str(ENGINE))
from views_to_slices import build_preview, thin_runs, to_data_uri

WIDTH, LENGTH, SLICES = 141, 123, 43
ENGINE_PORTS = [(-11, -54, 21), (11, -54, 21)]
PULSE_PORTS = [(-44, 19, 8), (44, 19, 8)]
BEAM_PORT = (0, 26, 29)

ARMOR = ("#384765", "#566784", "#7d90ac", "#a9bdd3", "#dbe6f0", "#faf6e8")
NAVY = ("#111525", "#1b233d", "#2a3656", "#3a496a", "#495975", "#64748d")
GLASS = ("#111625", "#1c263a", "#2b3952", "#3e4d66", "#59677d", "#8194a4")
COBALT = ("#142953", "#1d387c", "#214ba5", "#1b5ccd", "#2b83f2", "#60b4fb")
GOLD = ("#61392d", "#8e5128", "#c97b29", "#f6ab33", "#ffce49", "#fff08b")
CRIMSON = ("#3d1c35", "#66233e", "#a22742", "#cc3145", "#ef4550", "#ff695e")
STEEL = ("#151d30", "#27334d", "#3f506c", "#617492", "#889bb4", "#b5c7d5")
RING = ("#1c5274", "#347f9e", "#6ed1ec")


def build_volume():
    """Model the armor, Aile wings, nozzles, and mounts as clean pixel clusters."""
    z, y, x = np.ogrid[:SLICES, -(LENGTH // 2):LENGTH // 2 + 1,
                       -(WIDTH // 2):WIDTH // 2 + 1]
    ax = np.abs(x)
    volume = np.zeros((SLICES, LENGTH, WIDTH, 4), dtype=np.uint8)

    def paint(mask, ramp, tone):
        palette = np.array([ImageColor.getrgb(color) + (255,) for color in ramp], dtype=np.uint8)
        np.copyto(volume, palette[np.clip(tone, 0, len(ramp) - 1)], where=mask[..., None])

    # Low wings and separate pointed canards near the radome.
    stations = [0, 12, 23, 34, 42, 46]
    wing_front = np.interp(ax, stations, [15, 12, 8, 8, 5, -1])
    wing_rear = np.interp(ax, stations, [-25, -29, -30, -27, -23, -17])
    chord = (2 * y - wing_front - wing_rear) / (wing_front - wing_rear)
    section = (z - 10.1 - ax * 0.018) / (4.8 - ax * 0.055)
    wing = (ax <= 46) & (np.abs(chord) <= 1) & (np.abs(section) <= 1 - chord**2 * 0.58)
    wing_tone = np.digitize(section, [-0.74, -0.31, 0.08, 0.43, 0.75])
    paint(wing, ARMOR, wing_tone)
    paint(wing & (chord > 0.44) & (ax >= 11), COBALT, wing_tone)
    paint(wing & (ax >= 16) & (ax <= 19) & (chord >= -0.33) & (chord <= -0.04),
          ARMOR, wing_tone - 1)

    fore = 50 - 0.12 * ax
    aft = 40 + 0.48 * ax
    canard = (ax <= 16) & (y >= aft) & (y <= fore) & (np.abs(z - 9.0 - ax * 0.12) < 1.65)
    paint(canard, ARMOR, np.digitize(z - ax * 0.12, [7.5, 8.3, 9.2, 9.8, 10.4]))

    stations = [-47, -36, -20, 0, 14, 28, 40, 51, 58, 61]
    body_w = np.interp(y, stations, [3.8, 6.5, 10.5, 12.5, 11.9, 9.2, 7.3, 4.8, 2.5, 1.0])
    body_h = np.interp(y, stations, [4, 6, 8, 9, 8.5, 7.0, 5.6, 3.9, 2.5, 1.25])
    body_x = x / body_w
    body_z = (z - np.interp(y, [-47, -15, 12, 31, 61], [12, 12, 11, 10.5, 10])) / body_h
    # Chamfered-box section so the fuselage reads as flat, angular armor planes.
    bx, bz = np.abs(body_x), np.abs(body_z)
    hull = (y >= -47) & (bx <= 1) & (bz <= 1) & (bx + bz <= 1.42)
    hull_tone = np.digitize(body_z - 0.23 * body_x, [-0.74, -0.32, 0.07, 0.39, 0.70])
    paint(hull, ARMOR, hull_tone)
    paint(hull & (y >= 44 + ax * 0.30), NAVY, hull_tone - 2)
    paint(hull & (body_z <= -0.32) & (y > -26) & (y < 26), STEEL, hull_tone)
    stripe = (y >= -3) & (y <= 11) & (np.abs(body_x) > 0.65) & (body_z > 0.26) & (body_z < 0.65)
    paint(hull & stripe, COBALT, hull_tone + 1)
    gills = (y >= 33) & (y <= 40) & ((y % 3) != 2)
    paint(hull & gills & (np.abs(body_x) > 0.70) & (body_z > -0.02) & (body_z < 0.35),
          ARMOR, hull_tone - 2)

    # A compact smoked canopy, with white fuselage left between it and the radome.
    cab_x = x / 5.2
    cab_y = (y - 30.0) / 9.8
    cab_z = (z - 13.0) / 9.4
    canopy = (z >= 13) & (cab_x**2 + cab_y**2 + cab_z**2 <= 1)
    glass_tone = np.digitize(cab_z - 0.38 * cab_x, [0.05, 0.28, 0.48, 0.66, 0.88])
    paint(canopy, GLASS, glass_tone - 1)
    paint(canopy & (z <= 14), NAVY, 1)
    paint(canopy & (z >= 18) & (x >= -3) & (x <= -1) & (y >= 26) & (y <= 33), GLASS, 4)
    rail = (np.abs(y - 26 + (z - 15) * 0.7) <= 1)
    paint(canopy & rail, STEEL, np.maximum(glass_tone, 1) - 1)

    # Yellow intake wedges sit behind the cockpit, just ahead of the blue pods.
    cheek_x = np.abs(ax - np.interp(y, [6, 15, 22], [10.6, 10.2, 8.8]))
    intake = (y >= 6) & (y <= 22) & (cheek_x <= 3.9) & (np.abs(z - 11.5) + cheek_x * 0.65 <= 5.4)
    cheek_tone = np.digitize(z - 0.55 * (ax - 9), [8, 10, 11, 13, 15])
    paint(intake, GOLD, cheek_tone)
    paint(intake & (y == 22) & (cheek_x <= 2.1) & (np.abs(z - 11.5) <= 2.1), NAVY, 1)

    # The blue side fairings sit in white saddles on the main wing.
    pod_x = ax - 30.5
    pod_w = np.interp(y, [-29, -25, -16, -5, 3, 8, 10], [5.3, 9.6, 10.6, 9.4, 8.1, 6.0, 4.0])
    pod_h = np.interp(y, [-29, -24, -14, 0, 8, 10], [4.5, 7.4, 8.2, 7.3, 5.4, 4.6])
    pod_z = (z - np.interp(y, [-29, -9, 10], [13, 13.7, 10.6])) / pod_h
    pod = (y >= -29) & (y <= 10) & ((np.abs(pod_x / pod_w)**3 + np.abs(pod_z)**3) <= 1)
    shell_tone = np.digitize(pod_z - 0.18 * pod_x / pod_w, [-0.71, -0.37, 0.08, 0.41, 0.75])
    paint(pod, ARMOR, shell_tone)
    # Blue wraps down the outboard side so the pods stay blue from the side and rear too.
    blue = pod & (pod_x / pod_w >= -0.75) & (y >= -26) & (y <= 8)
    blue &= (pod_z > -0.22) | ((pod_x / pod_w > 0.45) & (pod_z > -0.62))
    paint(blue, COBALT, shell_tone - 1)
    panel = (y >= -16) & (y <= -5) & (np.abs(pod_x) <= 4.6) & (pod_z >= 0.68)
    paint(blue & panel, COBALT, shell_tone - 2)
    paint(blue & panel & (np.abs(pod_x) <= 2) & (y >= -15) & (y <= -7), COBALT, shell_tone - 1)
    paint(blue & (pod_x >= -5) & (pod_x <= -3) & (y >= -19) & (y <= -10) & (pod_z > 0.71),
          COBALT, 5)
    paint(pod & (y >= 8), GOLD, shell_tone)
    paint(pod & (y == 10) & (np.abs(pod_x) <= 2.4) & (np.abs(z - 10.4) <= 2), NAVY, 1)

    # Twin booster canisters, with recessed mouths and a navy centre support.
    ex = ax - ENGINE_PORTS[1][0]
    ez = z - ENGINE_PORTS[1][2]
    engine_radius = np.hypot(ex, ez)
    outer = np.interp(y, [-54, -51, -46, -31, -21, -15], [8.8, 10.0, 10.5, 10.2, 9.3, 6.6])
    engine = (y >= -54) & (y <= -15) & (engine_radius <= outer)
    engine &= (y >= -46) | (engine_radius >= 5.5)
    engine_tone = np.digitize(ez - 0.32 * ex, [-8, -4.5, 0, 4, 7])
    bridge = (ax <= 4) & (y >= -49) & (y <= -12) & (z >= 15) & (z <= 28)
    paint(bridge, NAVY, np.digitize(z, [14, 17, 21, 24, 26]))
    paint(engine, NAVY, engine_tone - 1)
    top_panel = engine & (ez >= 5.2) & (np.abs(ex) <= 5.4) & (y >= -43) & (y <= -26)
    paint(top_panel, NAVY, engine_tone - 2)
    paint(top_panel & (np.abs(ex + 1) <= 3) & (y >= -39) & (y <= -30), NAVY, engine_tone - 3)
    paint(top_panel & (np.abs(ex + 1) <= 4) & ((y == -40) | (y == -28)), STEEL, 2)
    paint(engine & (y >= -48) & (y <= -44) & (engine_radius >= 7), STEEL, engine_tone - 1)
    paint(engine & (y <= -51) & (engine_radius >= 6.5), STEEL, engine_tone)
    paint(engine & (y <= -52) & (engine_radius < 6.5), RING, np.digitize(ez, [-2, 3]))
    paint(engine & (y == -46) & (engine_radius < 5.5), NAVY, 0)
    paint(engine & (y >= -22) & (y <= -18) & ((ez == 2) | (ez == 4)) & (np.abs(ex) <= 6),
          CRIMSON, engine_tone + 1)

    # The two long, slightly raised Aile wings have crimson leading edges.
    main_span = [12, 22, 31, 48, 63, 70]
    main_front = np.interp(ax, main_span, [-22, -25, -29, -35, -44, -48])
    main_rear = np.interp(ax, main_span, [-43, -43, -43, -46, -50, -51.5])
    height = np.interp(ax, [12, 26, 70], [25, 27, 32])
    thick = np.interp(ax, [12, 24, 70], [3.0, 2.55, 1.25])
    wing_z = (z - height) / thick
    ail = (ax >= 12) & (y >= main_rear) & (y <= main_front) & (np.abs(wing_z) <= 1)
    ail_tone = np.digitize(wing_z - 0.13 * (y - main_front), [-0.75, -0.34, 0.10, 0.48, 0.84])
    paint(ail, NAVY, ail_tone - 2)
    red_depth = np.interp(ax, [12, 31, 70], [5.8, 5.5, 2.2])
    paint(ail & (y > main_front - red_depth), CRIMSON, ail_tone)
    paint(ail & (y <= main_rear + 1) & (ax >= 25), NAVY, ail_tone - 1)
    paint(ail & (ax >= 65), CRIMSON, ail_tone + 1)

    rise = np.clip((z - 24) / 18, 0, 1)
    # Tall, narrow, near-upright red fins with only a thin navy trailing strip.
    fin_front = -30 - 7.0 * rise
    fin_rear = -41 - 3.0 * rise
    fin = (z >= 24) & (y >= fin_rear) & (y <= fin_front) & (np.abs(ax - (13 + 3 * rise)) <= 1.65)
    fin_tone = np.digitize(z - 1.2 * (ax - 13 - 3 * rise), [25, 29, 33, 37, 41])
    paint(fin, CRIMSON, fin_tone)
    paint(fin & (y < fin_rear + 2) & (z < 40), NAVY, fin_tone)

    # White actuators on the Aile pack and a dark underwing assembly on each side.
    bar_radius = np.hypot(ax - 13, z - 26.5)
    actuator = (y >= -24) & (y <= -8) & (bar_radius <= 2.25)
    paint(actuator, ARMOR, np.digitize(z, [24, 25, 26, 27, 28]))
    paint(actuator & ((y == -20) | (y == -10)), STEEL, np.digitize(z, [24, 25, 26, 27, 28]))

    gx = ax - PULSE_PORTS[1][0]
    gz = z - PULSE_PORTS[1][2]
    # Slim gray gun pods: a tapered housing, a narrow barrel and a blue sensor face.
    pulse_radius = np.hypot(gx, gz)
    housing_r = np.interp(y, [-18, -14, 4, 7], [2.2, 3.7, 3.7, 3.2])
    underwing = (y >= -18) & (y <= 7) & (pulse_radius <= housing_r)
    gun_tone = np.digitize(gz - 0.55 * gx, [-3, -1.5, -0.1, 1.2, 2.6])
    paint(underwing, STEEL, gun_tone + 1)
    paint(underwing & (y >= -6) & (y <= -5), NAVY, gun_tone)
    pulse = (y >= 7) & (y <= PULSE_PORTS[1][1]) & (pulse_radius <= np.where(y >= 16, 2.65, 2.05))
    paint(pulse, STEEL, gun_tone)
    paint(pulse & (y >= 18) & (pulse_radius <= 1), NAVY, 0)
    sensor = underwing & (y == 7) & (pulse_radius >= 2.1)
    paint(sensor, RING, np.digitize(gz, [-1, 1]))

    # Fixed forward-facing dorsal cannon on an angular gray mount tied to the pack spine.
    spine = (ax <= 2.5) & (y >= -14) & (y <= -8) & (z >= 15) & (z <= 24)
    mount = (ax <= 6) & (y >= -11) & (y <= 6) & (z >= 16) & (z <= 27)
    mount &= (ax + (z - 22) <= 8.5) & (y + 0.7 * (z - 17) <= 10) & (-y + 0.6 * (z - 17) <= 15)
    mount_tone = np.digitize(z - 0.48 * x, [18, 20.5, 23, 25.5, 27.5])
    paint(spine, STEEL, np.digitize(z, [16, 19, 21, 23, 24]))
    paint(mount, STEEL, mount_tone)
    paint(mount & (z == 21) & (ax <= 5), NAVY, 2)
    paint(mount & (ax >= 3) & (ax <= 4) & (y >= -7) & (y <= 1) & (z >= 23), STEEL, mount_tone - 2)
    cannon_r = np.hypot(x, z - BEAM_PORT[2])
    cannon = (y >= -6) & (y <= BEAM_PORT[1]) & (cannon_r <= np.where(y >= 21, 3.1, 2.65))
    cannon_tone = np.digitize(z - 0.55 * x, [28, 29.5, 31, 32, 33])
    paint(cannon, STEEL, cannon_tone)
    paint(cannon & (y >= 22) & (y <= 23), ARMOR, cannon_tone - 1)
    paint(cannon & (y == BEAM_PORT[1]) & (cannon_r <= 1.4), NAVY, 0)
    return volume




def project_views(volume):
    """Take the first visible voxel on each orthographic ray."""
    def project(axis, reverse=False):
        rays = np.moveaxis(volume, axis, 0)
        rays = rays[::-1] if reverse else rays
        first = (rays[..., 3] > 0).argmax(axis=0)
        return np.take_along_axis(rays, first[None, ..., None], axis=0)[0]

    return [project(0, True), project(2)[::-1, ::-1],
            project(1, True)[::-1], project(1)[::-1, ::-1]]


def build_viewer(strip):
    template = (HERE / "viewer.template.html").read_text(encoding="utf-8")
    rig_viewer = (ENGINE / "rig_viewer.html").read_text(encoding="utf-8")
    # Reuse the repository's slice decoder and surface extractor.
    decoder = rig_viewer[rig_viewer.index("function imgPixels"):
                         rig_viewer.index("function decodeDecalImage")]
    asset = {"w": WIDTH, "l": LENGTH, "h": SLICES,
             "enginePorts": ENGINE_PORTS, "pulsePorts": PULSE_PORTS, "beamPort": BEAM_PORT, "ring": [ImageColor.getrgb(c) for c in RING],
             "slices": to_data_uri(strip)}
    html = template.replace("/* SLICE_DECODER */", decoder)
    html = html.replace("/* EMBEDDED_JET */ null", json.dumps(asset))
    (HERE / "viewer.html").write_text(html, encoding="utf-8")


def main():
    volume = build_volume()
    assert not thin_runs(volume), "A thin component may flicker while turning"
    strip = np.concatenate(list(volume), axis=1)
    Image.fromarray(strip).save(HERE / "slices.png")
    build_preview(volume, project_views(volume), HERE / "check.png")
    build_viewer(strip)
    print(f"Built {SLICES} slices of {WIDTH} x {LENGTH} and the offline viewer.")


if __name__ == "__main__":
    main()



