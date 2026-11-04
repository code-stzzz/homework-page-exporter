"""Generate the extension's small code-native document icons (development only)."""
from pathlib import Path
from PIL import Image, ImageDraw

folder = Path(__file__).parent / "homework-exporter" / "icons"
folder.mkdir(exist_ok=True)
for size in (16, 48, 128):
    scale = 4
    image = Image.new("RGBA", (size * scale, size * scale), (0, 0, 0, 0))
    draw = ImageDraw.Draw(image)
    def box(coords):
        return tuple(round(value * size * scale) for value in coords)
    draw.rounded_rectangle(box((0.02, 0.02, .98, .98)), radius=round(size * scale * .22), fill="#117568")
    draw.rounded_rectangle(box((.26, .17, .74, .83)), radius=round(size * scale * .06), fill="#f4faf7")
    for y, end in ((.36, .63), (.49, .63), (.62, .53)):
        draw.rounded_rectangle(box((.36, y, end, y + .045)), radius=scale, fill="#117568")
    image.resize((size, size), Image.Resampling.LANCZOS).save(folder / f"{size}.png")
print("Generated extension icons: 16, 48, 128 px")
