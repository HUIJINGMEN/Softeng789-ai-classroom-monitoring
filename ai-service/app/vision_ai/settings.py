"""Visual provider settings. Text-generation providers are deliberately independent."""

import os


def selected_provider():
    provider = os.getenv('CV_PROVIDER', 'openvino')
    if provider not in ('cares', 'local', 'openvino'):
        raise ValueError('CV_PROVIDER must be cares, local or openvino.')
    return provider


def selected_pose_provider():
    value = os.getenv('CV_POSE_PROVIDER', '').strip()
    if not value:
        return {'cares': 'cares', 'openvino': 'rtmpose', 'local': 'none'}[selected_provider()]
    if value not in ('cares', 'rtmpose', 'none'):
        raise ValueError('CV_POSE_PROVIDER must be cares, rtmpose or none.')
    return value


def fallback_provider():
    """The backup used while CARES is unreachable: 'local' (the default with CARES) or None.

    CV_FALLBACK_PROVIDER=none turns it off. SFace and OpenVINO never fall back.
    """
    fallback = os.getenv('CV_FALLBACK_PROVIDER', '').strip()
    if fallback not in ('', 'local', 'none'):
        raise ValueError('CV_FALLBACK_PROVIDER must be local or none.')
    if selected_provider() != 'cares':
        if fallback == 'local':
            raise ValueError('CV_FALLBACK_PROVIDER=local requires CV_PROVIDER=cares.')
        return None
    return None if fallback == 'none' else 'local'
