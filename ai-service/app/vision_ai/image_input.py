"""Bounded JPEG/PNG decoding for locally executed visual models."""

from io import BytesIO

import cv2
import numpy as np
from PIL import Image, ImageOps

MAX_IMAGE_BYTES = 7 * 1024 * 1024
MAX_IMAGE_PIXELS = 25_000_000
Image.MAX_IMAGE_PIXELS = MAX_IMAGE_PIXELS


def decode_image(content: bytes) -> np.ndarray:
    if not content or len(content) > MAX_IMAGE_BYTES:
        raise ValueError('Use a JPEG or PNG smaller than 7 MB.')
    try:
        with Image.open(BytesIO(content)) as image:
            if image.format not in ('JPEG', 'PNG') or image.width * image.height > MAX_IMAGE_PIXELS:
                raise ValueError('Unsupported image or dimensions.')
            rgb = np.array(ImageOps.exif_transpose(image).convert('RGB'))
        return cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR)
    except (OSError, Image.DecompressionBombError) as exc:
        raise ValueError('Image cannot be decoded safely.') from exc
