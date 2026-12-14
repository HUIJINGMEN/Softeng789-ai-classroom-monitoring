"""MMAction2 TSM inference using the official MobileNetV2/Kinetics-400 checkpoint."""
from io import BytesIO
from threading import Lock

from app.vision_ai.private_api.actions.assets import MODEL_VERSION, read_asset
from app.vision_ai.private_api.video_clips import FRAME_COUNT, sample_clip

CLASS_COUNT = 400
TOP_COUNT = 3


def prepare_frames(frames):
    import cv2
    import numpy as np

    crops = []
    for frame in frames:
        height, width = frame.shape[:2]
        scale = 256 / min(height, width)
        resized = cv2.resize(frame, (round(width * scale), round(height * scale)), interpolation=cv2.INTER_LINEAR)
        top, left = (resized.shape[0] - 224) // 2, (resized.shape[1] - 224) // 2
        crops.append(resized[top:top + 224, left:left + 224])
    mean = np.array([123.675, 116.28, 103.53], dtype=np.float32)
    std = np.array([58.395, 57.12, 57.375], dtype=np.float32)
    normalized = (np.asarray(crops, dtype=np.float32) - mean) / std
    return np.ascontiguousarray(normalized.transpose(0, 3, 1, 2)[None, ...])


class MmactionClassifier:
    def __init__(self):
        import torch
        from mmaction.models.backbones import MobileNetV2TSM
        from mmaction.models.data_preprocessors import ActionDataPreprocessor
        from mmaction.models.heads import TSMHead
        from mmaction.models.recognizers import Recognizer2D
        from mmaction.structures import ActionDataSample

        # Architectures and checkpoint are fixed. Never run Python from a downloaded config.
        self.model = Recognizer2D(
            data_preprocessor=ActionDataPreprocessor(),
            backbone=dict(type=MobileNetV2TSM, num_segments=FRAME_COUNT, shift_div=8, is_shift=True, pretrained=None),
            cls_head=dict(type=TSMHead, num_segments=FRAME_COUNT, num_classes=CLASS_COUNT, in_channels=1280,
                          spatial_type='avg', consensus=dict(type='AvgConsensus', dim=1), dropout_ratio=.5,
                          is_shift=True, average_clips='prob'),
        )
        self.labels = read_asset('kinetics400.txt').decode('utf-8').splitlines()
        if len(self.labels) != CLASS_COUNT or any(not label.strip() for label in self.labels):
            raise ValueError('The action label map is invalid.')
        checkpoint = torch.load(BytesIO(read_asset('tsm.pth')), map_location='cpu', weights_only=True)
        self.model.load_state_dict(checkpoint['state_dict'], strict=True)
        self.model.eval()
        self.torch = torch
        self.sample_type = ActionDataSample
        self.lock = Lock()

    def classify(self, content):
        with self.lock:
            inputs = self.torch.from_numpy(prepare_frames(sample_clip(content)))
            with self.torch.inference_mode():
                prediction, = self.model(inputs, [self.sample_type()], mode='predict')
                probs = prediction.pred_score
                scores, indices = probs.topk(TOP_COUNT)
        return {
            'provider': 'mmaction2', 'modelVersion': MODEL_VERSION, 'scope': 'clip', 'sampledFrames': FRAME_COUNT,
            'predictions': [{'label': self.labels[index], 'score': score} for score, index in zip(scores.tolist(), indices.tolist())],
        }
