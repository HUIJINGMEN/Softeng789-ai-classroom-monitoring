"""Common HTTP input and concurrency checks for the two private clip endpoints."""

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from anyio import CapacityLimiter, WouldBlock
from fastapi import HTTPException, Request

MP4_REQUEST_BODY = {
    'requestBody': {
        'required': True,
        'content': {'video/mp4': {'schema': {'type': 'string', 'format': 'binary'}}},
    },
}


@asynccontextmanager
async def accept_mp4(
    request: Request, capacity: CapacityLimiter, busy_message: str
) -> AsyncIterator[bytes]:
    if request.headers.get('content-type', '').partition(';')[0].strip().lower() != 'video/mp4':
        raise HTTPException(415, 'Use a video/mp4 request body.')
    try:
        capacity.acquire_nowait()
    except WouldBlock as exc:
        raise HTTPException(429, busy_message, headers={'Retry-After': '2'}) from exc
    try:
        content = await request.body()
        if not content:
            raise HTTPException(422, 'Provide a non-empty MP4 clip.')
        yield content
    finally:
        capacity.release()
