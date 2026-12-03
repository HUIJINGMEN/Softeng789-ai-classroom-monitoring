"""Bounded image conversion, shared by FACE and HPE. No local inference models."""
import base64
import io
import warnings
from dataclasses import dataclass

from PIL import Image, ImageOps


@dataclass(frozen=True)
class PreparedImage:
    content: str
    width: int
    height: int


def prepare_image(raw: bytes) -> PreparedImage:
    if not 0 < len(raw) <= 7 * 1024 * 1024:
        raise ValueError('Use a non-empty JPEG or PNG of at most 7 MB.')
    try:
        with warnings.catch_warnings():
            warnings.simplefilter('error', Image.DecompressionBombWarning)
            with Image.open(io.BytesIO(raw)) as source:
                if source.format not in ('JPEG', 'PNG') or source.width * source.height > 25_000_000:
                    raise ValueError('Invalid image dimensions or format.')
                image = ImageOps.exif_transpose(source).convert('RGB')
        image.thumbnail((1600, 1600))
        # Resize/recompress in memory; enrollment images and frames are never written to disk.
        while True:
            for quality in (90, 75, 60):
                output = io.BytesIO()
                image.save(output, format='JPEG', quality=quality)
                data = output.getvalue()
                if len(data) <= 600_000:
                    return PreparedImage(base64.b64encode(data).decode('ascii'), image.width, image.height)
            if min(image.size) <= 160:
                raise ValueError('Cannot fit image within the laboratory 600,000-byte limit.')
            image = image.resize((max(1, image.width * 3 // 4), max(1, image.height * 3 // 4)))
    except (OSError, SyntaxError, Image.DecompressionBombError, Image.DecompressionBombWarning) as exc:
        raise ValueError('Invalid JPEG or PNG image.') from exc
