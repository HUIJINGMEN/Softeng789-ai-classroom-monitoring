"""Visual provider settings. Text-generation providers are deliberately independent."""
import os
from dataclasses import dataclass


@dataclass(frozen=True)
class CaresSettings:
    host: str = '100.110.91.42'
    port: int = 8001
    connect_timeout: float = 3
    request_timeout: float = 8
    operation_timeout: float = 75
    # The supplied README does not define array box coordinates. Confirm with Finn.
    box_format: str = 'xyxy'

    @classmethod
    def from_environment(cls):
        value = cls(
            host=os.getenv('CARES_HOST', cls.host),
            port=int(os.getenv('CARES_PORT', str(cls.port))),
            connect_timeout=float(os.getenv('CARES_CONNECT_TIMEOUT_SECONDS', '3')),
            request_timeout=float(os.getenv('CARES_REQUEST_TIMEOUT_SECONDS', '8')),
            operation_timeout=float(os.getenv('CARES_OPERATION_TIMEOUT_SECONDS', '75')),
            box_format=os.getenv('CARES_FACE_BOX_FORMAT', 'xyxy'),
        )
        if (not value.host.strip() or not 1 <= value.port <= 65535
                or not 0 < value.connect_timeout <= 10
                or not 0 < value.request_timeout <= 30
                or not 0 < value.operation_timeout <= 75
                or value.box_format not in ('xyxy', 'xywh')):
            raise ValueError('Invalid CARES connection configuration.')
        return value


def selected_provider():
    provider = os.getenv('CV_PROVIDER', 'cares')
    if provider not in ('cares', 'local'):
        raise ValueError('CV_PROVIDER must be cares or local.')
    return provider


def fallback_provider():
    """The backup used while CARES is unreachable: 'local' (the default with CARES) or None.

    CV_FALLBACK_PROVIDER=none turns it off. The local provider has no backup.
    """
    fallback = os.getenv('CV_FALLBACK_PROVIDER', '').strip()
    if fallback not in ('', 'local', 'none'):
        raise ValueError('CV_FALLBACK_PROVIDER must be local or none.')
    if selected_provider() != 'cares':
        if fallback == 'local':
            raise ValueError('CV_FALLBACK_PROVIDER=local requires CV_PROVIDER=cares.')
        return None
    return None if fallback == 'none' else 'local'
