"""Bounded, in-memory sampling for private visual providers."""
from io import BytesIO
from math import isfinite
from time import monotonic

FRAME_COUNT = 8
MAX_SECONDS = 12
MAX_FPS = 60
MAX_PIXELS = 1280 * 720


class InvalidClip(ValueError):
    pass


def sample_indices(frame_count):
    """One center frame per temporal segment; never duplicate a still frame."""
    if frame_count < FRAME_COUNT:
        raise InvalidClip('The clip must include at least eight video frames.')
    return [(2 * i + 1) * frame_count // (2 * FRAME_COUNT) for i in range(FRAME_COUNT)]


def valid_dimensions(width, height):
    return (64 <= min(width, height) <= max(width, height) <= 1280
            and max(width, height) <= 4 * min(width, height) and width * height <= MAX_PIXELS)


def sample_clip(content):
    import av

    # Only the MP4 demuxer is enabled. Disallow external data references and URLs.
    deadline = monotonic() + 8
    try:
        options = {'enable_drefs': '0', 'protocol_whitelist': 'pipe'}
        with av.open(BytesIO(content), format='mov', options=options) as video:
            if len(video.streams.video) != 1:
                raise InvalidClip('Use an MP4 clip with exactly one video track.')
            stream = video.streams.video[0]
            codec = stream.codec_context
            if codec.name != 'h264' or not valid_dimensions(codec.width, codec.height):
                raise InvalidClip('Use an H.264 MP4 clip with at most 720p resolution.')
            duration = float((stream.duration or 0) * (stream.time_base or 0))
            fps = float(stream.average_rate or 0)
            frame_count = stream.frames
            if not (isfinite(duration) and .5 <= duration <= MAX_SECONDS and 0 < fps <= MAX_FPS
                    and FRAME_COUNT <= frame_count <= MAX_FPS * MAX_SECONDS):
                raise InvalidClip('Use an MP4 clip from 0.5 to 12 seconds with 8 or more frames and up to 60 fps.')
            codec.options = {**codec.options, 'max_pixels': str(MAX_PIXELS)}
            codec.thread_count = 1
            targets = set(sample_indices(frame_count))
            samples = []
            # All other streams (including audio) are ignored; no frames leave this process.
            for i, frame in enumerate(video.decode(video=0)):
                if monotonic() > deadline or i >= MAX_SECONDS * MAX_FPS or not valid_dimensions(frame.width, frame.height):
                    raise InvalidClip('The clip exceeded the decoder limits.')
                if i in targets:
                    samples.append(frame.to_ndarray(format='rgb24'))
                    if len(samples) == FRAME_COUNT:
                        return samples
            raise InvalidClip('The clip ended before all sample frames could be decoded.')
    except (av.error.FFmpegError, OverflowError, OSError) as exc:
        raise InvalidClip('The video could not be decoded as an H.264 MP4 clip.') from exc
