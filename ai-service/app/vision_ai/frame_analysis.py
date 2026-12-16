"""Compose CARES face detection and body keypoints for one camera frame."""
from app.vision_ai import provider_selection
from app.vision_ai.settings import fallback_provider, selected_pose_provider, selected_provider
from app.vision_ai.contracts import FrameResult


def analyze_camera_frame(content: bytes) -> FrameResult:
    if selected_provider() != 'cares' or selected_pose_provider() != 'cares':
        raise provider_selection.PoseUnavailable('The legacy CARES student camera API is not selected.')
    if fallback_provider():
        return _analyze_with_backup(content)
    # A pose provider is available only in CARES mode. Reject local mode without
    # initializing the old face engine or sending the frame to the laboratory.
    pose_provider = provider_selection.create_pose_provider()
    result = provider_selection.cares_face_provider().observe(content)
    return {**result, 'pose': pose_provider.estimate(content)}


def _analyze_with_backup(content):
    """Face boxes fall back to the local model. There is no local pose model, so pose becomes null."""
    from app.vision_ai.cares.failover import call_laboratory
    result = provider_selection.failover_face_provider().observe(content)
    pose = None
    if result['provider'] == 'cares':
        pose_provider = provider_selection.create_pose_provider()
        pose = call_laboratory(provider_selection.cares_health(), lambda: pose_provider.estimate(content))
    return {**result, 'pose': pose}
