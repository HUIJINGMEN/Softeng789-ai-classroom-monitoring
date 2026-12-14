"""Reject unauthorized/oversized CV requests before parsing can spool media to disk."""
import hmac
import os
from starlette.responses import JSONResponse

FACE_BODY_LIMIT = 9 * 1024 * 1024
CLIP_BODY_LIMIT = 8 * 1024 * 1024


def vision_body_limit(path):
    if path.startswith('/v2/face/'):
        return FACE_BODY_LIMIT
    if path.startswith(('/v2/actions/', '/v2/scene/')):
        return CLIP_BODY_LIMIT
    return None


class _RequestTooLarge(Exception):
    """The streamed request exceeded the CV boundary's byte limit."""


class VisionBoundary:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        limit = vision_body_limit(scope.get('path', ''))
        if scope['type'] != 'http' or limit is None:
            return await self.app(scope, receive, send)
        headers = dict(scope.get('headers', []))
        key = os.environ.get('CV_SERVICE_KEY', '')
        supplied = headers.get(b'x-cv-service-key', b'').decode('latin1')
        if len(key) < 32 or not hmac.compare_digest(key.encode('utf-8'), supplied.encode('utf-8')):
            return await JSONResponse({'detail': 'CV service unavailable or unauthorized.'}, status_code=503 if len(key) < 32 else 401)(scope, receive, send)
        try:
            body = await self._read_body(receive, limit)
        except _RequestTooLarge:
            return await JSONResponse({'detail': f'CV request exceeds {limit // (1024 * 1024)} MB.'}, status_code=413)(scope, receive, send)
        if body is not None:
            await self._forward(scope, receive, send, body)

    @staticmethod
    async def _read_body(receive, limit):
        chunks, total = [], 0
        while True:
            message = await receive()
            if message['type'] == 'http.disconnect':
                return
            content = message.get('body', b'')
            total += len(content)
            if total > limit:
                raise _RequestTooLarge()
            chunks.append(content)
            if not message.get('more_body', False):
                break
        return b''.join(chunks)

    async def _forward(self, scope, receive, send, body):
        delivered = False

        async def bounded_receive():
            nonlocal delivered
            if not delivered:
                delivered = True
                return {'type': 'http.request', 'body': body, 'more_body': False}
            return await receive()

        async def no_cache(message):
            if message['type'] == 'http.response.start':
                message['headers'] = [(k, v) for k, v in message.get('headers', []) if k.lower() != b'cache-control']
                message['headers'].append((b'cache-control', b'no-store'))
            await send(message)

        await self.app(scope, bounded_receive, no_cache)
