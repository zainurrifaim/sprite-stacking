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


def main():
    vol, views = views_to_slices(
        np.array(Image.open(HERE / "views.png").convert("RGBA")),
        slices=48,
        order="reading",
        top_nose="down",
        colours=24,
        shade=0.12,
    )
    assert vol.shape == (48, 125, 62, 4), vol.shape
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
