"""Prepare chronological visual inputs without writing source media."""
from io import BytesIO

from app.vision_ai.private_api.scene.contracts import FRAME_SELECTION
from app.vision_ai.private_api.video_clips import sample_clip

TILE_WIDTH = 448
TILE_HEIGHT = 280
LABEL_HEIGHT = 25
SCENE_FRAME_SIZE = (224, 224)


def sampled_frame_jpegs(content):
    from PIL import Image, ImageOps

    samples = sample_clip(content)
    frames = []
    for index in FRAME_SELECTION:
        image = ImageOps.contain(Image.fromarray(samples[index]), SCENE_FRAME_SIZE)
        buffer = BytesIO()
        image.save(buffer, format='JPEG', quality=85)
        frames.append(buffer.getvalue())
    return tuple(frames)


def contact_sheet(content):
    from PIL import Image, ImageDraw, ImageOps

    samples = sample_clip(content)
    sheet = Image.new('RGB', (TILE_WIDTH * 2, (TILE_HEIGHT + LABEL_HEIGHT) * 2), '#181818')
    draw = ImageDraw.Draw(sheet)
    for panel, frame in enumerate(FRAME_SELECTION):
        left = (panel % 2) * TILE_WIDTH
        top = (panel // 2) * (TILE_HEIGHT + LABEL_HEIGHT)
        draw.text((left + 8, top + 5), f'Frame {panel + 1}', fill='white')
        image = ImageOps.contain(Image.fromarray(samples[frame]), (TILE_WIDTH, TILE_HEIGHT))
        sheet.paste(image, (left + (TILE_WIDTH - image.width) // 2,
                           top + LABEL_HEIGHT + (TILE_HEIGHT - image.height) // 2))
    buffer = BytesIO()
    sheet.save(buffer, format='JPEG', quality=85)
    return buffer.getvalue()
