"""Bounded, stateless multi-person pose inference. No identities or event labels."""

from threading import Lock

import cv2
import numpy as np

from app.vision_ai.image_input import decode_image
from app.vision_ai.private_api.rtmpose_assets import checked_model

MAX_PEOPLE = 16


class RtmPoseProvider:
    def __init__(self):
        from rtmlib import RTMPose, YOLOX

        self.detector = YOLOX(checked_model('detector'), model_input_size=(416, 416), backend='onnxruntime')
        self.pose = RTMPose(checked_model('pose'), model_input_size=(192, 256), backend='onnxruntime')
        self.lock = Lock()

    def estimate(self, content):
        image = decode_image(content)
        height, width = image.shape[:2]
        scale = min(1., 1280 / max(width, height))
        sample = cv2.resize(image, None, fx=scale, fy=scale) if scale < 1 else image
        sh, sw = sample.shape[:2]
        with self.lock:
            raw_boxes = self.detector(sample)
            boxes = []
            for box in raw_boxes[:MAX_PEOPLE]:
                coords = np.asarray(box, dtype=np.float32)
                if coords.shape != (4,) or not np.isfinite(coords).all():
                    raise RuntimeError('Invalid person detector output.')
                x1, y1, x2, y2 = np.clip(coords, 0, [sw, sh, sw, sh]).tolist()
                if x2 > x1 and y2 > y1:
                    boxes.append([x1, y1, x2, y2])
            # RTMPose assumes the whole frame is a person if passed an empty detector list.
            people = []
            if boxes:
                joints, scores = self.pose(sample, bboxes=boxes)
                if joints.shape != (len(boxes), 17, 2) or scores.shape != (len(boxes), 17):
                    raise RuntimeError('Unexpected RTMPose keypoint layout.')
                people = [{'keypoints': [_point(x, y, s, sw, sh) for (x, y), s in zip(points, confidence)]}
                          for points, confidence in zip(joints, scores)]
        return {
            'provider': 'rtmpose',
            'schema': 'coco17-normalized-v1',
            'width': width,
            'height': height,
            'people': people,
            'events': [],
        }


def _point(x, y, score, width, height):
    if not np.isfinite([x, y, score]).all() or score <= 0 or not (0 <= x <= width and 0 <= y <= height):
        return None
    return {'x': float(x / width), 'y': float(y / height), 'score': float(min(1., score))}
