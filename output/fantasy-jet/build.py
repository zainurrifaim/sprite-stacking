"""Build the fantasy jet's sprite strip, inspection sheet, and offline viewer."""

import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageColor

HERE = Path(__file__).resolve().parent
ENGINE = HERE.parents[1] / "skills/sprite-stacking/scripts"
sys.path.insert(0, str(ENGINE))
from views_to_slices import build_preview, thin_runs, to_data_uri

WIDTH, LENGTH, SLICES = 95, 113, 36
# Coordinates relative to the centre of a sprite slice, nose along +Y.
NOZZLE = (0, -52, 13)
GRAPHITE = ("#191629", "#292139", "#3d304e", "#53405f", "#695374", "#8c7293")
CORAL = ("#421c40", "#6d254d", "#9d3158", "#c84565", "#ee6276", "#ff8791")
GOLD = ("#69364d", "#8c494d", "#bd6953", "#e79867", "#ffba7e", "#ffe2ac")
GLASS = ("#17243b", "#17445e", "#16748a", "#1ba5ac", "#52dcce", "#9af7e4")
RING = ("#174259", "#207788", "#3fb9ae")


def build_volume():
    """Loft clean native-pixel parts from the four-view design."""
    z, y, x = np.ogrid[:SLICES, -(LENGTH // 2):LENGTH // 2 + 1,
                       -(WIDTH // 2):WIDTH // 2 + 1]
    ax = np.abs(x)
    volume = np.zeros((SLICES, LENGTH, WIDTH, 4), dtype=np.uint8)

    def paint(mask, ramp, tone):
        palette = np.array([ImageColor.getrgb(c) + (255,) for c in ramp], dtype=np.uint8)
        np.copyto(volume, palette[np.clip(tone, 0, len(ramp) - 1)], where=mask[..., None])

    span = [0, 12, 23, 34, 43, 47]
    leading = np.interp(ax, span, [31, 21, 8, -5, -15, -20])
    trailing = np.interp(ax, span, [-43, -42, -38, -34, -31, -28])
    chord = (2 * y - leading - trailing) / (leading - trailing)
    wing_profile = (z - 6.8 - ax * 0.068) / (4.6 - ax * 0.061)
    wing = (np.abs(chord) <= 1) & (np.abs(wing_profile) <= (1 - 0.56 * chord**2))
    wing_tone = np.digitize(wing_profile - 0.13 * chord, [-0.7, -0.32, 0.06, 0.37, 0.68])
    paint(wing, GRAPHITE, wing_tone)
    panel = ax + 0.17 * (y + 22) >= 24.5
    paint(wing & panel, CORAL, wing_tone)
    paint(wing & panel & (chord > 0.34) & (chord <= 0.60), GOLD, wing_tone)
    paint(wing & (chord > -0.77) & (chord <= -0.64) & (ax >= 16) & (ax <= 43),
          GRAPHITE, wing_tone - 1)
    paint(wing & (ax >= 44) & (chord > 0), GOLD, wing_tone + 1)
    paint(wing & (ax >= 45) & (chord < -0.30), GLASS, wing_tone)

    stations = [-52, -45, -28, -13, 4, 19, 30, 42, 53, 56]
    radius = np.interp(y, stations, [9, 13.5, 15.6, 15.8, 14.6, 11.7, 8, 4.6, 1.8, 1.0])
    height = np.interp(y, stations, [8.5, 10, 10.7, 10.2, 8.7, 7.6, 5.5, 4.0, 2.0, 1.3])
    mid = np.interp(y, [-52, -41, -13, 9, 35, 56], [13, 12.8, 11.8, 11.0, 10.5, 10.4])
    side = x / radius
    lift = (z - mid) / height
    near_engine = np.hypot(x - NOZZLE[0], z - NOZZLE[2])
    hull = (y >= -50) & (side**2 + lift**2 <= 1)
    hull &= (y >= -41) | (near_engine >= 7.8)
    hull_tone = np.digitize(lift - 0.17 * side, [-0.73, -0.36, 0.06, 0.40, 0.76])
    paint(hull, GRAPHITE, hull_tone)
    paint(hull & (np.abs(side) >= 0.60) & (lift > 0.38) & (lift < 0.63) & (y <= 47),
          GOLD, hull_tone - 1)
    paint(hull & (ax <= 1) & (lift > 0.73) & (y < 45), GOLD, hull_tone - 1)
    paint(hull & (y >= 49) & (lift >= 0.23), GRAPHITE, hull_tone + 1)
    gill = (y >= -23) & (y <= -7) & ((y + 24) % 5 <= 1)
    paint(hull & (np.abs(side) > 0.72) & (lift > 0.02) & (lift < 0.44) & gill,
          GRAPHITE, hull_tone - 2)

    cabin_y = (y - 14.5) / 17.0
    cabin_x = x / 8.7
    cabin_z = (z - 17.0) / 10.7
    cabin = (z >= 15) & (cabin_x**2 + cabin_y**2 + cabin_z**2 <= 1)
    glass_tone = np.digitize(cabin_z - 0.36 * cabin_x, [-0.12, 0.12, 0.32, 0.58, 0.84])
    paint(cabin, GLASS, glass_tone)
    paint(cabin & (z <= 19), GLASS, np.minimum(glass_tone, 1))
    frame = np.abs(y - 24 + (z - 19) * 0.6) <= 0.9
    paint(cabin & frame, GLASS, glass_tone - 2)
    paint(cabin & (x >= -5) & (x <= -2) & (y >= 12) & (y <= 20) & (z >= 24),
          (GLASS[-1],), 0)
    paint(cabin & (x >= -5) & (x <= -3) & (y >= 17) & (y <= 20) & (z >= 25),
          ("#d7fff1",), 0)

    # Match the twin tails' outward cant and rearward sweep in the side and front views.
    root = np.clip((z - 11) / 24, 0, 1)
    fin_x = 10.8 + root * 12.7
    fin_lead = -19 - root * 27.0
    fin_trail = -43 - root * 8.4
    fin_chord = (y - fin_trail) / (fin_lead - fin_trail)
    fin = (z >= 10) & (np.abs(ax - fin_x) <= 1.65 - 0.35 * root)
    fin = fin & (fin_chord >= 0) & (fin_chord <= 1)
    fin_tone = np.digitize(z - 2.2 * (ax - fin_x), [10, 14, 19, 24, 29])
    paint(fin, GRAPHITE, fin_tone)
    paint(fin & (fin_chord < 0.47), CORAL, fin_tone)
    paint(fin & (fin_chord >= 0.31) & (fin_chord <= 0.53), GOLD, fin_tone)
    paint(fin & (z >= 32), GOLD, fin_tone)

    # A hollow nozzle with a visible internal back wall and a separate copper lip.
    nozzle_z = z - NOZZLE[2]
    nozzle_y = y - NOZZLE[1]
    outer = np.interp(nozzle_y, [0, 1, 3, 5, 7], [9.5, 10.8, 11.5, 11.5, 12.2])
    collar = (nozzle_y >= 0) & (nozzle_y <= 7) & (near_engine <= outer)
    chamber = (nozzle_y > 2) & (nozzle_y <= 11) & (near_engine <= 8.2)
    paint(chamber & (near_engine >= 7.1), GRAPHITE, 0)
    paint(chamber & (nozzle_y >= 10), ("#18182f",), 0)
    copper_tone = np.digitize(nozzle_z - 0.35 * x, [-8, -4, 0, 3, 7])
    paint(collar & (near_engine >= 7.2), GOLD, copper_tone)
    paint(collar & (nozzle_y == 4) & (near_engine >= 7.2), GOLD, copper_tone - 2)
    paint(collar & (nozzle_y <= 2) & (near_engine >= 6.25) & (near_engine < 7.2),
          RING, np.digitize(nozzle_z, [-3, 3]))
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
             "nozzle": NOZZLE, "ring": [ImageColor.getrgb(c) for c in RING],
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

