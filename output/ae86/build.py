"""Rebuild the AE86's slices, viewer, and previews: python output/ae86/build.py."""

import sys
from pathlib import Path

import numpy as np
from PIL import Image

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[1] / "skills/sprite-stacking/scripts"))
from views_to_slices import (
    build_html_viewer,
    build_preview,
    compute_normals,
    detect_emissive,
    render_stack_image,
    views_to_slices,
)


# Voxel coordinates are vol[z, y, x]: z=0 on the ground, y=124 at the front bumper,
# and x mirrored about 30.5 (x=0 is the car's right-hand side).
WIDTH = 62
WHITE_LID, WHITE_EDGE, WHITE_SIDE, WHITE_SHADE = "#faf7e4", "#ece9d7", "#e2dfce", "#d5d2c2"
BLACK, BLACK_MID, BLACK_TOP, BLACK_LIT = "#0b0e18", "#19161c", "#1e1a22", "#2e3340"
GRILLE = "#2d313e"
LENS, LENS_HOT, LENS_LOW = "#f7dc9a", "#fff2c8", "#e8c78a"
AMBER, AMBER_SIDE = "#f0a040", "#c9701f"
MIRROR_GLASS, MIRROR_GLINT = "#515b72", "#93959f"


def rgba(hex_colour):
    return np.array([int(hex_colour[i:i + 2], 16) for i in (1, 3, 5)] + [255], dtype=np.uint8)


def both_sides(xs):
    """Return the columns plus their mirror images on the car's other side."""
    xs = list(xs)
    return sorted(set(xs + [WIDTH - 1 - x for x in xs]))


def open_faces(vol):
    """Per-voxel booleans for which neighbour is empty: top, front (+y), rear (-y), right (-x), left (+x)."""
    p = np.pad(vol[..., 3] > 0, 1)
    solid = p[1:-1, 1:-1, 1:-1]
    return {
        "top": solid & ~p[2:, 1:-1, 1:-1],
        "front": solid & ~p[1:-1, 2:, 1:-1],
        "rear": solid & ~p[1:-1, :-2, 1:-1],
        "right": solid & ~p[1:-1, 1:-1, :-2],
        "left": solid & ~p[1:-1, 1:-1, 2:],
    }


def fix_mirrors(vol):
    """Door mirrors are small black pods at the window's front corner, not full-height fins.

    The top view's mirror rows extend the carve sideways at every height, which hung a
    3px fin from each mirror down to the sill.
    """
    rows, ref = range(65, 71), 64
    for z in range(31):
        ref_xs = np.nonzero(vol[z, ref, :, 3])[0]
        if not len(ref_xs):  # wheel-only slices
            continue
        lo, hi = ref_xs[0], ref_xs[-1]
        for y in rows:
            xs = np.nonzero(vol[z, y, :, 3])[0]
            # Carry the side paint inwards before trimming. The voxels under the new skin were
            # buried and carry top-view white, which shows at oblique angles as a stripe.
            if xs[0] < lo:
                vol[z, y, lo:lo + 3] = vol[z, y, xs[0]]
            if xs[-1] > hi:
                vol[z, y, hi - 2:hi + 1] = vol[z, y, xs[-1]]
            vol[z, y, :lo] = 0
            vol[z, y, hi + 1:] = 0

    vol[31:36, 64:72, :5] = 0
    vol[31:36, 64:72, WIDTH - 5:] = 0
    for flip in (False, True):
        def put(z, y, x, colour):
            vol[z, y, WIDTH - 1 - x if flip else x] = rgba(colour)

        for y in (67, 68):  # short arm from the door
            put(31, y, 4, BLACK)
            put(32, y, 4, BLACK_MID)
        for z in range(32, 36):
            for y in range(66, 70):
                for x in range(1, 4):
                    if x == 1 and y == 69 and z in (32, 35):
                        continue  # round the leading outer corners
                    colour = BLACK_MID
                    if z == 35:
                        colour = BLACK_LIT
                    elif y == 66:
                        colour = MIRROR_GLINT if (x, z) == (2, 34) else MIRROR_GLASS
                    elif x == 1:
                        colour = BLACK_TOP
                    elif z == 32:
                        colour = BLACK
                    put(z, y, x, colour)


def thicken_side_skin(vol, depth=2):
    """Give the body sides a paint layer `depth` voxels thick.

    Where the side steps in by a pixel (door shuts, arches), the renderer's nearest-pixel
    sampling shows the voxels just under the skin. The carve filled those with top-view white,
    which drew white lines down the black sills.
    """
    solid = vol[..., 3] > 0
    covered = solid & np.pad(solid[1:], ((0, 1), (0, 0), (0, 0)))
    for z in range(5, 31):
        for y in range(12, 113):
            xs = np.nonzero(solid[z, y])[0]
            if len(xs) < 2 * depth + 2:
                continue
            for edge, step in ((xs[0], 1), (xs[-1], -1)):
                for d in range(1, depth + 1):
                    x = edge + step * d
                    if covered[z, y, x]:
                        vol[z, y, x] = vol[z, y, edge]


def hood_height(y):
    return int(round(28 - (y - 112) * 0.3))


def fix_front(vol):
    """Rebuild the nose as a real Trueno: sloping bonnet, raised pop-ups, black header and bumper.

    The model sheet drew the raised lamps at bonnet height, so the carve stood a lip across the
    whole bonnet and painted lens colour onto the nose and wings where the car has none.
    """
    H, L, _ = vol.shape[:3]
    for y in range(112, L):
        vol[hood_height(y) + 1:, y] = 0

    # Re-skin the bonnet's front edge from clean rows behind the old lamp paint.
    occ = vol[..., 3] > 0
    lamp_cols = set(both_sides(range(6, 22)))
    for x in range(WIDTH):
        source_y = 104 if x in lamp_cols else 111
        first_y = 105 if x in lamp_cols else 112
        zs = np.nonzero(occ[:, source_y, x])[0]
        if not len(zs):
            continue
        colour = vol[zs[-1], source_y, x].copy()
        for y in range(first_y, 121):
            top = np.nonzero(occ[:, y, x])[0]
            if len(top) and top[-1] >= 20:
                vol[top[-1], y, x] = colour if y < 120 else rgba(BLACK_TOP)

    faces = open_faces(vol)
    front = faces["front"] & ~faces["top"]  # bonnet steps stay bonnet-coloured
    for z, y, x in zip(*np.nonzero(front)):
        if y < 111:
            continue
        if z >= 20 and y >= 118:  # header panel under the bonnet edge, with two grille slats
            slat = z in (22, 24) and 14 <= x <= WIDTH - 15
            vol[z, y, x] = rgba(GRILLE if slat else BLACK)
        elif z >= 20:  # wing tips beside the lamps: part of the black front fascia
            vol[z, y, x] = rgba(BLACK_MID)
        elif vol[z, y, x, :3].astype(int).sum() > 360:  # stray lens paint on the bumper
            vol[z, y, x] = rgba(BLACK_MID)
    for z, y, x in zip(*np.nonzero(faces["top"])):
        if y >= 121 and z <= 23:
            vol[z, y, x] = rgba(BLACK_LIT)
    # The wings' flanks run white up to the black header-panel corner; the sheet's pop-up
    # outline had striped them.
    flank = (faces["left"] | faces["right"]) & ~faces["top"]
    for z, y, x in zip(*np.nonzero(flank)):
        if y >= 108 and 20 <= z <= hood_height(min(y, 120)):
            colour = rgba(WHITE_SIDE if y <= 115 else BLACK_MID)
            for d in range(3):  # paint under the skin too, as thicken_side_skin does
                xx = x + d if x < WIDTH // 2 else x - d
                if vol[z, y, xx, 3]:
                    vol[z, y, xx] = colour

    # Amber turn lamps in the bumper's outer ends, wrapping round the corners.
    for z in (15, 16):
        for x in both_sides(range(10, 15)):
            ys = np.nonzero(vol[z, :, x, 3])[0]
            if len(ys):
                vol[z, ys[-1], x] = rgba(AMBER)
        for y in range(118, 123):
            xs = np.nonzero(vol[z, y, :, 3])[0]
            if len(xs):
                vol[z, y, xs[0]] = rgba(AMBER_SIDE)
                vol[z, y, xs[-1]] = rgba(AMBER_SIDE)

    # Raised pop-up headlamps: white lids, forward-facing rectangular lenses.
    for x0 in (10, WIDTH - 19):
        x1 = x0 + 8
        outer = x0 if x0 < WIDTH // 2 else x1
        for z in range(24, 32):
            for y in range(114, 120):
                for x in range(x0, x1 + 1):
                    if z == 31:
                        colour = WHITE_LID if y > 114 else WHITE_EDGE
                    elif y == 119:
                        if x in (x0, x1) or z < 27:
                            colour = BLACK
                        else:
                            colour = LENS_HOT if z == 30 else LENS_LOW if z == 27 else LENS
                    elif y == 114:
                        colour = WHITE_SHADE
                    else:
                        colour = WHITE_SIDE if x == outer else WHITE_SHADE
                    vol[z, y, x] = rgba(colour)
    return vol


def project_views(vol):
    """Orthographic top, side (nose left), front and back views of the finished volume."""
    solid = vol[..., 3] > 0

    def first_hit(v, s, axis):
        idx = np.expand_dims(s.argmax(axis), axis)
        out = np.take_along_axis(v, idx[..., None], axis).squeeze(axis)
        out[~s.any(axis)] = 0
        return out

    top = first_hit(vol[::-1], solid[::-1], 0)
    side = first_hit(vol[:, ::-1, ::-1], solid[:, ::-1, ::-1], 2)[::-1]
    front = first_hit(vol[:, ::-1], solid[:, ::-1], 1)[::-1]
    back = first_hit(vol, solid, 1)[::-1, ::-1]
    return [top, side, front, back]


def main():
    vol, _ = views_to_slices(
        np.array(Image.open(HERE / "views.png").convert("RGBA")),
        slices=48,
        order="reading",
        top_nose="down",
        colours=24,
        shade=0.12,
    )
    assert vol.shape == (48, 125, 62, 4), vol.shape
    fix_mirrors(vol)
    thicken_side_skin(vol)
    fix_front(vol)
    views = project_views(vol)
    strip = np.concatenate(list(vol), axis=1)
    Image.fromarray(strip).save(HERE / "slices.png")
    Image.fromarray(np.concatenate(list(compute_normals(vol)), axis=1)).save(HERE / "normals.png")
    Image.fromarray(np.concatenate(list(detect_emissive(vol)), axis=1)).save(HERE / "emissive.png")
    build_preview(vol, views, HERE / "check.png")
    build_html_viewer(vol, views, HERE / "viewer.html", title="AE86 Trueno · Initial D")
    viewer = HERE / "viewer.html"
    html = viewer.read_text(encoding="utf-8").replace(
        "<title>Sprite Stack Viewer</title>", "<title>Initial D · Fujiwara AE86 Turntable</title>"
    )
    # Keep the existing renderer and fit its final canvas at integer art-pixel
    # scale. The template's generous scratch bounds otherwise clip on phones.
    html = html.replace("</style>", "main { min-width: 0; min-height: 0; }\n</style>", 1)
    html = html.replace("Math.floor(320 / Math.max(vol.w, vol.h, count * 2))",
                        "Math.floor(540 / Math.max(vol.w, vol.h, count * 2))")
    responsive = """
<script>
function fitCarCanvas() {
  if (!state.vol || !canvas.width || !canvas.height) return;
  const artW = canvas.width / state.scale;
  const artH = canvas.height / state.scale;
  const availableW = Math.max(1, stage.clientWidth - 20);
  const availableH = Math.max(1, stage.clientHeight - 20);
  const fit = Math.min(state.scale, availableW / artW, availableH / artH);
  const displayScale = fit >= 1 ? Math.floor(fit) : fit;
  canvas.style.width = `${artW * displayScale}px`;
  canvas.style.height = `${artH * displayScale}px`;
}
new ResizeObserver(fitCarCanvas).observe(stage);
new MutationObserver(fitCarCanvas).observe(canvas, {
  attributes: true, attributeFilter: ['width', 'height']
});
document.getElementById('scaleRange').addEventListener('input', fitCarCanvas);
</script>
"""
    viewer.write_text(html.replace("</body>", responsive + "</body>"), encoding="utf-8")

    frames = []
    for angle in range(0, 360, 5):
        sprite = render_stack_image(vol, angle)
        frame = Image.new("RGB", sprite.size, (241, 244, 248))
        frame.paste(sprite, mask=sprite.getchannel("A"))
        frames.append(frame.resize((sprite.width * 4, sprite.height * 4), Image.Resampling.NEAREST))
    # One shared palette keeps the material colours stable throughout the turn.
    palette_source = Image.new("RGB", (frames[0].width * 8, frames[0].height))
    for i in range(8):
        palette_source.paste(frames[i * 9], (i * frames[0].width, 0))
    palette = palette_source.quantize(colors=128)
    frames = [f.quantize(palette=palette, dither=Image.Dither.NONE) for f in frames]
    frames[0].save(HERE / "turntable.gif", save_all=True, append_images=frames[1:],
                   duration=60, loop=0, disposal=2, optimize=False)

    sprites = [render_stack_image(vol, i * 22.5, shadow=False) for i in range(16)]
    w, h = sprites[0].size
    sheet = Image.new("RGBA", (w * 4, h * 4))
    for i, sprite in enumerate(sprites):
        sheet.paste(sprite, ((i % 4) * w, (i // 4) * h))
    sheet.save(HERE / "directions-16.png")
    print(f"Built {len(vol)} slices, standalone viewer, 72-frame turntable, 16 directions ({w}x{h} cells).")


if __name__ == "__main__":
    main()
