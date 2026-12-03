import type { FrameResult } from '../../lib/camera';
import { matrixPose, poseDifference, type Pose } from './observationModel';

// Experimental observation thresholds, NOT validated sleep/fatigue/attention cutoffs.
export const LOCAL_LIMITS = { calibrationMs: 2000, minCalibrationSamples: 8, gapMs: 750, eyesMs: 2000, headMs: 3000, headDegrees: 15, history: 20 };
export type LocalKind = 'EYES_CLOSED' | 'HEAD_LOWERED';
export type LocalEvent = { kind: LocalKind; at: number; durationMs: number };
export type Reading = { status: 'unavailable' | 'clear' | 'pending' | 'sustained'; durationMs: number; reason: string };
export type LocalView = { calibrated: boolean; calibrating: boolean; progress: number; message: string; eyes: Reading; head: Reading; events: LocalEvent[] };
type Sample = { at: number; left: number; right: number; pose: Pose };
const unavailable = (reason: string): Reading => ({ status: 'unavailable', durationMs: 0, reason });
const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

class Dwell {
  private since: number | null = null;
  private emitted = false;
  reset() { this.since = null; this.emitted = false; }
  update(condition: boolean | null, at: number, threshold: number, reason: string): { reading: Reading; event: boolean } {
    if (condition !== true) {
      this.reset();
      return { reading: condition === null ? unavailable(reason) : { status: 'clear', durationMs: 0, reason }, event: false };
    }
    if (this.since === null) this.since = at;
    const durationMs = at - this.since;
    const event = durationMs >= threshold && !this.emitted;
    if (event) this.emitted = true;
    return { reading: { status: durationMs >= threshold ? 'sustained' : 'pending', durationMs, reason }, event };
  }
}

/** Why this frame cannot be measured; null when it can. */
function frameIssue(frame: FrameResult, pose: Pose | null): string | null {
  if (frame.count !== 1) return 'Exactly one visible face is required.';
  if (!pose) return 'Head direction unavailable.';
  if (!frame.localEyes) return 'Eye/lighting measurements unavailable.';
  return frame.localEyes.reason;
}

/** Both eye-openness ratios when they are usable measurements, otherwise null. */
function eyeOpenness(evidence: FrameResult['localEyes']): { left: number; right: number } | null {
  if (!evidence) return null;
  const { left, right } = evidence;
  if (left === null || right === null || !Number.isFinite(left) || !Number.isFinite(right)) return null;
  return left >= 0 && right >= 0 && left <= .65 && right <= .65 ? { left, right } : null;
}

const faceTooAngled = (pose: Pose) => Math.abs(pose.yaw) > 35 || Math.abs(pose.roll) > 25 || Math.abs(pose.pitch) > 60;

/**
 * Conservative open-eye and stable-pose gate. Some users will need different
 * thresholds after validation; do not guess a baseline from closed eyes.
 */
function unsteadyCalibration({ left, right, pose }: Sample, first: Sample | undefined): boolean {
  const delta = first ? poseDifference(pose, first.pose) : { yaw: 0, pitch: 0, roll: 0 };
  const angled = Math.abs(pose.yaw) > 15 || Math.abs(pose.pitch) > 20 || Math.abs(pose.roll) > 15;
  const eyesOutOfRange = left < .18 || right < .18 || left > .5 || right > .5;
  const moved = Math.max(Math.abs(delta.yaw), Math.abs(delta.pitch), Math.abs(delta.roll)) > 5;
  const eyesChanged = !!first && (Math.abs(left / first.left - 1) > .2 || Math.abs(right / first.right - 1) > .2);
  return angled || eyesOutOfRange || moved || eyesChanged;
}

function baselineFrom(samples: Sample[]) {
  return { left: median(samples.map(s => s.left)), right: median(samples.map(s => s.right)),
    pose: { yaw: median(samples.map(s => s.pose.yaw)), pitch: median(samples.map(s => s.pose.pitch)), roll: median(samples.map(s => s.pose.roll)) } };
}

/** True when both eyes are clearly closed, false when clearly open, null when uncertain or unmeasurable. */
function eyesClosedState(angleOk: boolean, left: number, right: number): boolean | null {
  if (!angleOk) return null;
  if (left <= .5 && right <= .5) return true;
  if (left >= .75 && right >= .75) return false;
  return null;
}

function eyeReason(angleOk: boolean, closed: boolean | null): string {
  if (!angleOk) return 'Eye angle unsuitable for measurement.';
  if (closed === null) return 'Eye state uncertain or asymmetric.';
  return closed ? 'Both eyes appear closed.' : 'Both eyes appear open.';
}

function headReason(lowered: boolean | null): string {
  if (lowered === null) return 'Head angle unsuitable for measurement.';
  return lowered ? 'Head below the calibrated forward position.' : 'Head is not lowered from the reference.';
}

/** Page-memory-only state machine. No shared Observation type or API dependency. */
export class EyeHeadObserver {
  private baseline: { left: number; right: number; pose: Pose } | null = null;
  private samples: Sample[] = [];
  private last = -1;
  private calibrating = false;
  private readonly eyes = new Dwell();
  private readonly head = new Dwell();
  private events: LocalEvent[] = [];
  private view: LocalView = this.snapshot('Enable the local test and calibrate first.');
  private snapshot(message: string): LocalView {
    return { calibrated: !!this.baseline, calibrating: this.calibrating, progress: 0, message,
      eyes: unavailable(message), head: unavailable(message), events: [...this.events] };
  }
  private show(view: LocalView): LocalView {
    this.view = view;
    return view;
  }
  current() { return this.view; }
  clearHistory() { this.events = []; this.view = { ...this.view, events: [] }; return this.view; }
  calibrate() {
    this.baseline = null; this.samples = []; this.events = []; this.last = -1;
    this.calibrating = true; this.eyes.reset(); this.head.reset();
    return this.show(this.snapshot('Keep both eyes open and face forward for 2 seconds.'));
  }
  pause(reason = 'Analysis unavailable; continuous durations reset.') {
    this.eyes.reset(); this.head.reset(); this.samples = []; this.last = -1;
    return this.show(this.snapshot(reason));
  }
  update(frame: FrameResult): LocalView {
    const at = frame.timestamp;
    if (!Number.isFinite(at) || at <= this.last) return this.pause('Invalid or out-of-order sample; durations reset.');
    if (this.last >= 0 && at - this.last > LOCAL_LIMITS.gapMs) this.pause('Sampling gap; durations reset.');
    this.last = at;
    const pose = frame.count === 1 ? matrixPose(frame.matrix) : null;
    const reason = frameIssue(frame, pose);
    const eyes = eyeOpenness(frame.localEyes);
    if (reason || !pose || !eyes) return this.pause(reason || 'Eye geometry unavailable.');
    if (faceTooAngled(pose)) return this.pause('Face angle too large; face the camera more directly.');
    const sample = { at, left: eyes.left, right: eyes.right, pose };
    return this.calibrating ? this.calibrationStep(sample) : this.measure(sample);
  }
  private calibrationStep(sample: Sample): LocalView {
    if (unsteadyCalibration(sample, this.samples[0])) {
      this.samples = [];
      return this.show(this.snapshot('Calibration restarted: keep both eyes naturally open, face forward and hold still.'));
    }
    this.samples.push(sample);
    if (this.samples.length > 100) return this.pause('Calibration sampling limit reached; try again.');
    const elapsed = sample.at - this.samples[0].at;
    if (elapsed >= LOCAL_LIMITS.calibrationMs && this.samples.length >= LOCAL_LIMITS.minCalibrationSamples) {
      this.baseline = baselineFrom(this.samples);
      this.calibrating = false; this.samples = [];
      return this.show(this.snapshot('Reference ready. Recalibrate if you or the camera change position.'));
    }
    return this.show({ ...this.snapshot('Keep both eyes open and face forward for 2 seconds.'), progress: Math.min(99, Math.round(elapsed / LOCAL_LIMITS.calibrationMs * 100)) });
  }
  private measure({ at, left, right, pose }: Sample): LocalView {
    if (!this.baseline) return this.show(this.snapshot('Calibrate your open eyes and forward head position first.'));
    const delta = poseDifference(pose, this.baseline.pose);
    const eyeAngleOK = Math.abs(delta.yaw) <= 20 && Math.abs(delta.pitch) <= 20 && Math.abs(delta.roll) <= 15;
    const eyesClosed = eyesClosedState(eyeAngleOK, left / this.baseline.left, right / this.baseline.right);
    const eyeReading = this.eyes.update(eyesClosed, at, LOCAL_LIMITS.eyesMs, eyeReason(eyeAngleOK, eyesClosed));
    // Canonical face coordinates are Y-up: positive X rotation/pitch lowers the nose.
    // Require downward pitch, never absolute pitch (looking up is not head lowering).
    const headLowered = Math.abs(delta.yaw) > 25 || Math.abs(delta.roll) > 20 ? null : delta.pitch >= LOCAL_LIMITS.headDegrees;
    const headReading = this.head.update(headLowered, at, LOCAL_LIMITS.headMs, headReason(headLowered));
    for (const [kind, result] of [['EYES_CLOSED', eyeReading], ['HEAD_LOWERED', headReading]] as const) {
      if (result.event) this.events = [{ kind, at, durationMs: result.reading.durationMs }, ...this.events].slice(0, LOCAL_LIMITS.history);
    }
    return this.show({ calibrated: true, calibrating: false, progress: 100, message: 'Local measurements only; no sleep or attention judgement.', eyes: eyeReading.reading, head: headReading.reading, events: [...this.events] });
  }
}
