"""Compatibility client for Finn's length/echo TCP protocol (one request per socket).

The upstream protocol has no header delimiter. Like the supplied clients, response
headers must arrive in one read. A framing error closes the socket, never retries
an enrollment, and never switches to a different model.
"""
import json
import socket
import threading
import time
from uuid import uuid4

from app.vision_ai.cares.settings import CaresSettings

MAX_MESSAGE_BYTES = 8 * 1024 * 1024


class CaresUnavailable(RuntimeError):
    pass


class CaresBusy(CaresUnavailable):
    """Both laboratory slots are in use. The service itself is still reachable."""


class CaresProtocolError(RuntimeError):
    pass


class CaresRejected(RuntimeError):
    pass


class CaresTransport:
    def __init__(self, settings: CaresSettings, connect=socket.create_connection):
        self.settings = settings
        self.connect = connect
        self._slots = threading.BoundedSemaphore(2)

    def request(self, module, parameters, content, *, deadline=None):
        if module not in ('FACE', 'HPE'):
            raise ValueError('This adapter only supports FACE and HPE.')
        deadline = min(deadline or float('inf'), time.monotonic() + self.settings.request_timeout)
        request = {'robot_id': 'classlens', 'request_id': str(uuid4()), 'command': [module],
                   'parameters': parameters, 'content': content}
        payload = json.dumps(request, ensure_ascii=False, allow_nan=False).encode('utf-8')
        if not 0 < len(payload) <= MAX_MESSAGE_BYTES:
            raise ValueError('CARES request exceeds the message limit.')
        if not self._slots.acquire(blocking=False):
            raise CaresBusy('Laboratory visual service is busy. Retry later.')
        try:
            timeout = min(self.settings.connect_timeout, self._remaining(deadline))
            with self.connect((self.settings.host, self.settings.port), timeout=timeout) as sock:
                header = str(len(payload)).encode('ascii')
                self._send(sock, header, deadline)
                if self._read(sock, len(header), deadline) != header:
                    raise CaresProtocolError('Invalid CARES length echo.')
                self._send(sock, payload, deadline)
                sock.settimeout(self._remaining(deadline))
                response_header = sock.recv(32)
                if (not response_header.isdigit() or len(response_header) > 8
                        or not 0 < int(response_header) <= MAX_MESSAGE_BYTES):
                    raise CaresProtocolError('Invalid CARES response length.')
                self._send(sock, response_header, deadline)
                raw = self._read(sock, int(response_header), deadline)
            response = json.loads(raw.decode('utf-8'), parse_constant=self._invalid_constant)
            if not isinstance(response, dict) or any(response.get(k) != request[k] for k in ('robot_id', 'request_id')):
                raise CaresProtocolError('CARES response identity mismatch.')
            if response.get('command') == ['ERR']:
                # Do not expose upstream messages: they may contain paths, names or image data.
                raise CaresRejected('Laboratory service rejected the visual request.')
            if response.get('command') != []:
                raise CaresProtocolError('Incomplete CARES response.')
            return response
        except (OSError, EOFError) as exc:
            raise CaresUnavailable('Cannot reach the laboratory visual service. No local-model fallback was used.') from exc
        except (ValueError, UnicodeError, RecursionError) as exc:
            raise CaresProtocolError('Invalid CARES JSON response.') from exc
        finally:
            self._slots.release()

    @staticmethod
    def _invalid_constant(_):
        raise ValueError('Non-finite JSON number.')

    @staticmethod
    def _remaining(deadline):
        seconds = deadline - time.monotonic()
        if seconds <= 0:
            raise TimeoutError('CARES operation deadline expired.')
        return seconds

    def _send(self, sock, data, deadline):
        sock.settimeout(self._remaining(deadline))
        sock.sendall(data)

    def _read(self, sock, size, deadline):
        data = bytearray()
        while len(data) < size:
            sock.settimeout(self._remaining(deadline))
            part = sock.recv(min(size - len(data), 65536))
            if not part:
                raise EOFError('Truncated CARES response.')
            data.extend(part)
        return bytes(data)
