"""Generated fixtures only. Cloud evaluation never reads a user media file."""
from io import BytesIO


def red_blue_clip():
    import av
    import numpy as np

    target = BytesIO()
    # Independent red/blue phases, no camera input, identity, text or audio.
    with av.open(target, mode='w', format='mp4') as container:
        video = container.add_stream('libx264', rate=16)
        video.width, video.height, video.pix_fmt = 320, 240, 'yuv420p'
        video.codec_context.thread_count = 1
        for index in range(48):
            pixels = np.empty((240, 320, 3), dtype=np.uint8)
            pixels[:, :] = (255, 0, 0) if index < 24 else (0, 0, 255)
            frame = av.VideoFrame.from_ndarray(pixels, format='rgb24')
            container.mux(video.encode(frame))
        container.mux(video.encode())
    return target.getvalue()
