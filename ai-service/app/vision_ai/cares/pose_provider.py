"""HPE is pose estimation only. Event classification belongs to a separate future layer."""
import math

from app.vision_ai.cares.image_input import prepare_image
from app.vision_ai.cares.tcp_transport import CaresProtocolError


class CaresPoseProvider:
    def __init__(self, transport):
        self.transport = transport

    def estimate(self, content):
        image = prepare_image(content)
        response = self.transport.request('HPE', {'confidence': 0.5, 'return': 'keypoints'}, image.content)
        body = response.get('content')
        keypoints = body.get('keypoints') if isinstance(body, dict) else None
        # Preserve the server layout until its joint ordering/units have been verified.
        # Reject objects, strings, NaN, enormous arrays and unbounded nesting.
        budget = [0]

        def validate(value, depth=0):
            budget[0] += 1
            if budget[0] > 10_000 or depth > 5:
                raise CaresProtocolError('CARES keypoints exceed the supported limits.')
            if isinstance(value, list):
                if len(value) > 1000:
                    raise CaresProtocolError('Invalid CARES keypoint array.')
                for child in value:
                    validate(child, depth + 1)
            elif isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
                raise CaresProtocolError('Invalid CARES keypoint number.')

        if not isinstance(keypoints, list):
            raise CaresProtocolError('Unsupported CARES keypoint schema. Confirm with the laboratory.')
        validate(keypoints)
        return {'provider': 'cares', 'schema': 'provider-keypoints-v1', 'width': image.width,
                'height': image.height, 'keypoints': keypoints, 'events': []}
