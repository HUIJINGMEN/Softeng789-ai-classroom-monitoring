import type { FaceEnrollmentPose } from '../types';
import { matrixPose, type Pose } from '../features/webcam-events';
import type { FrameResult } from '../features/webcam-events';

export type GuideDirection = 'left' | 'right' | 'up' | 'down';
type PoseInstruction = { direction?: GuideDirection; message: string };
export type PoseRetryGuide = PoseInstruction & { rejectedPose: Pose };
export type GuideSample = { ready: boolean; message: string; pose: Pose | null; direction?: GuideDirection };
export type RegistrationGuideMode = 'local' | 'openvino';

/** Aim away from the shared 25° boundary: still-image estimates can differ after encoding. */
function openVinoPoseHint(target: FaceEnrollmentPose, { yaw, pitch }: Pose): PoseInstruction | null {
  if (target === 'front') {
    if (Math.abs(yaw) > 11) return { direction: yaw > 0 ? 'right' : 'left', message: 'Turn back towards the centre.' };
    if (Math.abs(pitch) > 13) return chinCorrection(pitch < 0 ? 'down' : 'up');
    return null;
  }
  if (target === 'chin_up' || target === 'chin_down') {
    if (Math.abs(yaw) > 11) return { direction: yaw > 0 ? 'right' : 'left', message: 'Face the centre without turning sideways.' };
    const tilt = target === 'chin_up' ? -pitch : pitch;
    const raise = tilt < 14 ? target === 'chin_up' : target === 'chin_down';
    return tilt >= 14 && tilt <= 38 ? null : chinCorrection(raise ? 'up' : 'down');
  }
  if (Math.abs(pitch) > 21) return chinCorrection(pitch < 0 ? 'down' : 'up');
  const left = target.endsWith('left');
  const turn = left ? yaw : -yaw;
  const slight = target.startsWith('slight_');
  if (turn < (slight ? 13 : 29)) return { direction: left ? 'left' : 'right', message: `Turn a little more to your ${left ? 'left' : 'right'}.` };
  if (turn > (slight ? 23 : 42)) return { direction: left ? 'right' : 'left', message: 'Turn back a little; keep both eyes visible.' };
  return null;
}

function chinCorrection(direction: 'up' | 'down'): PoseInstruction {
  return { direction, message: direction === 'up' ? 'Raise your chin a little.' : 'Lower your chin a little.' };
}

/** Use the rejected measurement only in memory to avoid re-uploading an unchanged pose. */
export function poseRetryGuide(target: FaceEnrollmentPose, rejectedPose: Pose): PoseRetryGuide {
  const { yaw, pitch } = rejectedPose;
  if (target === 'front') return { rejectedPose, message: 'Face straight ahead and adjust your head slightly.' };
  let direction: GuideDirection;
  if (target === 'chin_up' || target === 'chin_down') {
    const up = target === 'chin_up';
    direction = (up ? -pitch : pitch) < 25 ? (up ? 'up' : 'down') : (up ? 'down' : 'up');
  } else if (Math.abs(pitch) > 14) {
    direction = pitch < 0 ? 'down' : 'up';
  } else {
    const left = target.endsWith('left');
    const aim = target.startsWith('slight_') ? 18 : 35;
    direction = (left ? yaw : -yaw) < aim ? (left ? 'left' : 'right') : (left ? 'right' : 'left');
  }
  return { rejectedPose, ...(direction === 'up' || direction === 'down'
    ? chinCorrection(direction) : { direction, message: `Turn a little to your ${direction}.` }) };
}

/** Local framing/pose guidance only. The server still decides whether a photo is accepted. */
export function registrationGuideSample(frame: FrameResult, target: FaceEnrollmentPose, aspect: number, frontPitch: number | null,
  mode: RegistrationGuideMode = 'local', retry?: PoseRetryGuide): GuideSample {
  const pose = matrixPose(frame.matrix);
  const reject = (message: string): GuideSample => ({ ready: false, message, pose });
  if (frame.count !== 1) return reject(frame.count ? 'Only one person should be in the frame.' : 'Place your face inside the outline.');
  const box = frame.boxes[0];
  if (!box || !Object.values(box).every(Number.isFinite) || !Number.isFinite(aspect) || aspect <= 0) return reject('Keep your whole face visible.');
  const openVino = mode === 'openvino';
  if (openVino && (box.x < .025 || box.y < .025 || box.x + box.width > .975 || box.y + box.height > .975))
    return reject('Keep your whole face in the frame.');
  const centreTolerance = openVino ? .14 : .08;
  if (Math.abs(box.x + box.width / 2 - .5) > centreTolerance || Math.abs(box.y + box.height / 2 - .5) > centreTolerance) return reject('Move your face towards the centre.');
  if (box.height < (openVino ? .30 : .43) || box.width * aspect < (openVino ? .18 : .24)) return reject('Move a little closer.');
  if (box.height > (openVino ? .86 : .72) || box.width * aspect > (openVino ? .68 : .54)) return reject('Move a little farther away.');
  if (!pose) return reject(mode === 'openvino'
    ? 'Face direction is unclear. Face the camera and keep both eyes visible.'
    : 'Face direction is unavailable. Try manual capture.');
  if (Math.abs(pose.roll) > (openVino ? 16 : 12)) return reject('Keep your head upright without tilting sideways.');
  if (openVino) {
    const hint = openVinoPoseHint(target, pose);
    if (hint) return { ready: false, pose, ...hint };
    if (retry && Math.max(Math.abs(pose.yaw - retry.rejectedPose.yaw), Math.abs(pose.pitch - retry.rejectedPose.pitch)) < 3)
      return { ready: false, pose, message: retry.message, direction: retry.direction };
    return { ready: true, pose, message: 'Good position. Hold still…' };
  }
  if ((target === 'chin_up' || target === 'chin_down') && frontPitch === null)
    return reject('Capture or retake the front pose with guidance before using automatic up/down capture.');
  const pitch = pose.pitch - (frontPitch ?? 0);
  const yaw = pose.yaw;
  // Unmirrored MediaPipe input: positive yaw turns toward the person's own left.
  let matches = false;
  switch (target) {
    case 'front': matches = Math.abs(yaw) <= 8 && Math.abs(pitch) <= (frontPitch === null ? 22 : 10); break;
    case 'slight_left': matches = yaw >= 12 && yaw <= 23 && Math.abs(pitch) <= 12; break;
    case 'left': matches = yaw >= 25 && yaw <= 38 && Math.abs(pitch) <= 12; break;
    case 'slight_right': matches = yaw <= -12 && yaw >= -23 && Math.abs(pitch) <= 12; break;
    case 'right': matches = yaw <= -25 && yaw >= -38 && Math.abs(pitch) <= 12; break;
    case 'chin_up': matches = pitch <= -10 && pitch >= -24 && Math.abs(yaw) <= 10; break;
    case 'chin_down': matches = pitch >= 10 && pitch <= 24 && Math.abs(yaw) <= 10; break;
  }
  return { ready: matches, pose, message: matches ? 'Good position. Hold still…' : 'Follow the direction shown, then hold still.' };
}

/** Require fresh consecutive samples and a steady head; gaps never count as holding. */
export class RegistrationCaptureHold {
  private since = 0;
  private last = -1;
  private anchor: Pose | null = null;
  private samples = 0;

  constructor(private readonly mode: RegistrationGuideMode = 'local') {}
  reset() { this.since = 0; this.last = -1; this.anchor = null; this.samples = 0; }
  update(sample: GuideSample, at: number) {
    if (!sample.ready || !sample.pose || !Number.isFinite(at) || at <= this.last) { this.reset(); return 0; }
    const tolerance = this.mode === 'openvino' ? 6 : 4;
    const moved = this.anchor && (Math.abs(sample.pose.yaw - this.anchor.yaw) > tolerance || Math.abs(sample.pose.pitch - this.anchor.pitch) > tolerance || Math.abs(sample.pose.roll - this.anchor.roll) > tolerance);
    if (this.last < 0 || at - this.last > 500 || moved) { this.since = at; this.anchor = sample.pose; this.samples = 0; }
    this.last = at;
    this.samples++;
    const progress = (at - this.since) / (this.mode === 'openvino' ? 550 : 1000);
    return Math.min(this.mode === 'openvino' && this.samples < 3 ? .95 : 1, progress);
  }
}
