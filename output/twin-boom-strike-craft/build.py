"""Build the twin-boom strike craft's strip, inspection sheet, and offline viewer."""

import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageColor

HERE = Path(__file__).resolve().parent
ENGINE = HERE.parents[1] / "skills/sprite-stacking/scripts"
sys.path.insert(0, str(ENGINE))
from views_to_slices import build_preview, thin_runs, to_data_uri

WIDTH, LENGTH, SLICES = 109, 105, 35
ENGINE_PORTS = [(-31, -50, 14), (31, -50, 14)]
PULSE_PORTS = [(-31, -10, 20), (31, -10, 20)]
BEAM_PORT = (0, 52, 10)
TEAL = ("#122734", "#173e49", "#225967", "#307987", "#3e99a0", "#6cbbc0")
IVORY = ("#5c5965", "#8f8070", "#c1a584", "#ead0a3", "#f7e7b9", "#fff5d1")
ORANGE = ("#542b3d", "#914142", "#ca5438", "#ee793d", "#ffa052", "#ffc875")
AMBER = ("#4a2d3e", "#713b34", "#aa572c", "#e2862c", "#ffbd48", "#fff59b")
GRAPHITE = ("#182233", "#24354a", "#3a5064", "#516879", "#6a828d", "#9db0aa")
RING = ("#18475d", "#247e97", "#4ec0d1")
MAGENTA = ("#482449", "#874362", "#e66b9b", "#ffc1d6")


def build_volume():
    z, y, x = np.ogrid[:SLICES, -(LENGTH // 2):LENGTH // 2 + 1,
                       -(WIDTH // 2):WIDTH // 2 + 1]
    ax = np.abs(x)
    volume = np.zeros((SLICES, LENGTH, WIDTH, 4), dtype=np.uint8)

    def paint(mask, ramp, tone):
        palette = np.array([ImageColor.getrgb(color) + (255,) for color in ramp], dtype=np.uint8)
        np.copyto(volume, palette[np.clip(tone, 0, len(ramp) - 1)], where=mask[..., None])

    span = [0, 13, 22, 32, 45, 52, 54]
    leading = np.interp(ax, span, [32, 35, 26, 13, 3, -1, -5])
    trailing = np.interp(ax, span, [-18, -19, -24, -31, -19, -12, -8])
    chord = (2 * y - leading - trailing) / (leading - trailing)
    wing_profile = (z - 8.3 - ax * 0.025) / (5.1 - ax * 0.066)
    wing = (np.abs(chord) <= 1) & (np.abs(wing_profile) <= 1 - 0.62 * chord**2)
    wing_tone = np.digitize(wing_profile - 0.12 * chord, [-0.75, -0.32, 0.07, 0.42, 0.73])
    paint(wing, TEAL, wing_tone)
    paint(wing & (ax >= 36), ORANGE, wing_tone)
    paint(wing & (ax >= 15) & (chord > 0.55), IVORY, wing_tone)
    paint(wing & (ax >= 40) & (ax <= 49) & (chord > -0.87) & (chord < -0.62), ORANGE, wing_tone - 2)
    paint(wing & (ax >= 51) & (chord >= 0.04) & (chord <= 0.29), RING, 2)
    paint(wing & (ax >= 17) & (ax <= 24) & (chord <= 0.26) & (chord >= -0.12), TEAL, wing_tone - 2)

    stations = [-30, -25, -11, 12, 26, 38, 48, 52]
    radius = np.interp(y, stations, [2, 7, 13, 17, 15, 10, 6, 4])
    body_height = np.interp(y, stations, [2, 6, 8, 10, 9, 7, 4.6, 3.6])
    body_x = x / radius
    body_z = (z - np.interp(y, [-30, 4, 30, 52], [12.5, 11.5, 11, 10])) / body_height
    hull = (y >= -30) & (np.abs(body_x)**2.8 + np.abs(body_z)**2.5 <= 1)
    hull_tone = np.digitize(body_z - 0.22 * body_x, [-0.72, -0.34, 0.11, 0.40, 0.70])
    paint(hull, TEAL, hull_tone)
    paint(hull & (y >= -4) & (body_z >= 0.16 + 0.13 * np.abs(body_x)), IVORY, hull_tone)
    paint(hull & (y >= 32) & (body_z >= -0.46), IVORY, hull_tone)
    paint(hull & (y >= 29) & (y <= 36) & (body_z <= 0.06) & (np.abs(body_x) >= 0.73),
          ORANGE, hull_tone)

    cab_x = x / 13.3
    cab_y = (y - 20) / 18.0
    cab_z = (z - 16.0) / 13.0
    canopy = (z >= 17) & (cab_x**2 + cab_y**2 + cab_z**2 <= 1)
    cab_tone = np.digitize(cab_z - 0.30 * cab_x, [0.07, 0.27, 0.46, 0.68, 0.90])
    paint(canopy, IVORY, cab_tone)
    glass = (ax >= 2) & ((x / 11.5)**2 + ((y - 20) / 15.2)**2 <= 1)
    paint(canopy & glass, AMBER, cab_tone)
    paint(canopy & glass & (x >= -8) & (x <= -5) & (y >= 21) & (y <= 28) & (z >= 24),
          (AMBER[-1],), 0)
    paint(canopy & glass & (x >= 3) & (x <= 5) & (y >= 22) & (y <= 26) & (z >= 25), AMBER, 5)

    keel_radius = np.interp(y, [-30, -23, -7, 9], [1.7, 3.5, 5.2, 3.2])
    spine = (y >= -29) & (y <= 8) & (ax <= keel_radius) & (z >= 17) & (z <= 24 - ax * 0.42)
    metal_tone = np.digitize(z - 0.34 * x, [17, 19, 21, 22.2, 23.4])
    paint(spine, GRAPHITE, metal_tone)
    paint(spine & (y >= -24) & (y <= -9) & (ax <= 1) & (z >= 22), RING, 1)

    # The bridge and rear cutout are real geometry that remain visible through a turn.
    bridge = (ax <= 31) & (y >= -42) & (y <= -34) & (z >= 21) & (z <= 27)
    bridge = bridge & ((np.abs(y + 38) + np.abs(z - 24)) <= 6)
    bridge_tone = np.digitize(z - 0.4 * (y + 38), [22, 23, 24, 26, 27])
    paint(bridge, TEAL, bridge_tone)
    paint(bridge & ((ax <= 5) | ((ax >= 13) & (ax <= 20))) & (z >= 25), RING, 1)

    port_offset = ax - ENGINE_PORTS[1][0]
    lateral = np.abs(port_offset)
    outer_x = np.interp(y, [-50, -47, -33, -17, -10], [7.2, 10.4, 11.3, 10.5, 7.6])
    outer_z = np.interp(y, [-50, -45, -33, -16, -10], [10.0, 14.5, 17.0, 12.0, 7.0])
    engine_z = z - np.interp(y, [-50, -33, -10], [17.0, 17.0, 19.0])
    pod_edges = (lateral / outer_x + np.abs(engine_z) / outer_z) <= 1.56
    pod = (y >= -50) & (y <= -10) & (lateral <= outer_x) & (np.abs(engine_z) <= outer_z) & pod_edges
    bore_z = z - ENGINE_PORTS[1][2]
    bore = (lateral <= 4) & (np.abs(bore_z) <= 4) & (lateral + np.abs(bore_z) <= 7)
    pod &= (y >= -43) | ~bore
    shell_tone = np.digitize(engine_z - 0.65 * port_offset, [-9, -4, 0.4, 5, 10])
    paint(pod, TEAL, shell_tone)
    paint(pod & (y >= -46) & (y <= -43) & (np.abs(engine_z) >= 4), GRAPHITE, shell_tone - 1)
    paint(pod & (y >= -25) & (y <= -17) & (engine_z >= 1), IVORY, shell_tone)
    paint(pod & (y >= -24) & (y <= -22) & (engine_z >= 4), ORANGE, shell_tone + 1)
    grille = (y >= -41) & (y <= -29) & (((y + 42) % 4) <= 1)
    paint(pod & grille & ((lateral >= 8) | ((lateral <= 5) & (engine_z >= 8))), TEAL, shell_tone - 2)
    bezel = (lateral <= 7) & (np.abs(bore_z) <= 7) & (lateral + np.abs(bore_z) <= 11)
    paint(pod & (y <= -48) & bezel, GRAPHITE, np.maximum(shell_tone, 2))
    rim = (lateral <= 5) & (np.abs(bore_z) <= 5) & (lateral + np.abs(bore_z) <= 8)
    paint(pod & (y <= -48) & rim, RING, np.digitize(bore_z, [-2, 2]))
    paint(pod & (y == -43) & bore, GRAPHITE, 0)

    pulse_rim = (lateral <= 5) & (np.abs(z - PULSE_PORTS[1][2]) <= 4)
    paint(pod & (y >= -12) & pulse_rim, GRAPHITE, 0)
    pulse_lens = (lateral <= 3) & (np.abs(z - PULSE_PORTS[1][2]) <= 2)
    paint(pod & (y == -10) & pulse_lens, AMBER, np.digitize(z, [18, 19, 20, 21, 22]))

    emitter = (ax <= 5) & (np.abs(z - BEAM_PORT[2]) <= 3) & (ax + np.abs(z - BEAM_PORT[2]) <= 7)
    paint(emitter & (y >= 48), GRAPHITE, np.digitize(z, [8, 9, 10, 11, 12]))
    paint(emitter & (ax <= 3) & (np.abs(z - BEAM_PORT[2]) <= 2) & (y == BEAM_PORT[1]),
          MAGENTA, np.digitize(z, [9, 10, 11]))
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


