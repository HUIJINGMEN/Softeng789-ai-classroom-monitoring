import './registrationFace.css';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useCameraCapture } from '../../hooks/useCameraCapture';
import { useCaptureValidation } from '../../hooks/useCaptureValidation';
import { REQUIRED_FACE_ENROLLMENT_STEPS } from '../../lib/faceEnrollment';
import type { FaceEnrollmentCapture } from '../../types';
import { useRegistrationGuide } from '../../hooks/useRegistrationGuide';
import { useCaptureSound } from '../../hooks/useCaptureSound';
import type { RegistrationVisionProvider } from './registrationVision';
import RegistrationViewfinder from './RegistrationViewfinder';
import RegistrationCaptureResult from './RegistrationCaptureResult';
import { registrationPhotoRetryDelay, shouldRetryRegistrationPhoto } from './registrationPhotoRetry';
import { poseRetryGuide, type PoseRetryGuide } from '../../lib/registrationCaptureGuide';
import type { Pose } from '../../features/webcam-events';

type PhotoRetry = { count: number; message: string; waiting: boolean; correction?: PoseRetryGuide };
/** Statuses that mean the pending check may no longer run, unlike a busy service (429, 503) or a photo to correct. */
const ACCESS_LOST: readonly number[] = [401, 403, 409];

/**
 * Guidance is provider-specific; every capture still needs server acceptance. Shared by signup and a pending student's
 * own capture (Phase 4D); teacher-supervised enrollment keeps its own camera.
 */
export default function RegistrationCamera({ captures, onChange, busy, retakeIndex, onRetakeChange, noticeVersion, validationPath, visionProvider, rejection, onUseManualAttendance, onAccessLost, children }: Readonly<{
  captures: FaceEnrollmentCapture[]; onChange: (captures: FaceEnrollmentCapture[]) => void; busy: boolean;
  retakeIndex: number | null; onRetakeChange: (index: number | null) => void;
  /** The notice the public signup check is sent under; a pending student's check sends only the image (and pose). */
  noticeVersion?: string;
  /** A pending student's authenticated check; the public signup check is the default. */
  validationPath?: string;
  visionProvider?: RegistrationVisionProvider;
  /** A photo the final check sent back after submission, with the reason to show. */
  rejection?: { index: number; message: string } | null;
  /** The way on for someone whose camera or photos will not work. */
  onUseManualAttendance?: () => void;
  /**
   * The pending check lost its permission (401, 403 or 409): the camera stops and the parent reads the permission again
   * before any more photos. Without it, as at signup, such an error only stops capture.
   */
  onAccessLost?: (message: string) => void;
  /** The submit action, shown with the completed result. */
  children?: ReactNode;
}>) {
  // Returning with a full set goes straight to the result, so leave the camera off.
  const camera = useCameraCapture({ autoStart: captures.length < REQUIRED_FACE_ENROLLMENT_STEPS.length });
  // Only the public signup check carries the signup consent fields; the pending check never adds adultConfirmed.
  const validation = useCaptureValidation(validationPath ?? '/api/auth/registration-capture-check',
    validationPath ? undefined : noticeVersion ?? '');
  const feedback = useRef<HTMLParagraphElement>(null);
  const checksPose = visionProvider === 'openvino';
  const autoOnly = checksPose;
  // The parent only mounts the camera after adult consent. Wait for live frames and a stable pose before capture.
  const [automatic, setAutomatic] = useState(autoOnly);
  const [autoStarted, setAutoStarted] = useState(autoOnly);
  const [soundEnabled, setSoundEnabled] = useState(!autoOnly);
  const soundEnabledRef = useRef(soundEnabled);
  soundEnabledRef.current = soundEnabled;
  const [acceptedStep, setAcceptedStep] = useState<number | null>(null);
  const [retry, setRetry] = useState<PhotoRetry | null>(null);
  const captureLock = useRef(false);
  const successTimer = useRef(0);
  const sound = useCaptureSound();
  useEffect(() => () => window.clearTimeout(successTimer.current), []);
  const blockingError = retry ? '' : validation.error;
  useEffect(() => { if (blockingError) feedback.current?.scrollIntoView({ block: 'nearest' }); }, [blockingError]);
  useEffect(() => {
    if (!automatic || !retry?.waiting) return;
    const timer = window.setTimeout(() => {
      setRetry({ ...retry, waiting: false });
    }, registrationPhotoRetryDelay(retry.count));
    return () => window.clearTimeout(timer);
  }, [automatic, retry]);
  const locked = busy || validation.checking || acceptedStep !== null;
  const captureIndex = retakeIndex ?? captures.length;
  const step = REQUIRED_FACE_ENROLLMENT_STEPS[captureIndex];
  const total = REQUIRED_FACE_ENROLLMENT_STEPS.length;
  const guideMode = checksPose ? 'openvino' : visionProvider === 'local' ? 'local' : null;
  const guide = useRegistrationGuide(camera.videoRef, camera.stream, step?.pose,
    automatic && !locked && !!camera.stream && !camera.isStarting && !blockingError && !retry?.waiting,
    (frame, pose) => void capture(frame, pose), `${captureIndex}:${retakeIndex}:${captures.length}:${retry?.count ?? 0}`, guideMode, retry?.correction);
  useEffect(() => { if (!guide.available) setAutomatic(false); }, [guide.available]);
  async function capture(frame?: ImageBitmap, measured?: Pose) {
    if (!step || locked || captureLock.current || !camera.stream || document.hidden) return;
    const acceptFrontBaseline = step.pose === 'front' && guideMode === 'local' ? guide.prepareFrontCapture() : null;
    const photo = camera.captureFrame(frame);
    if (!photo) { setAutomatic(false); return; }
    captureLock.current = true;
    const outcome = await validation.checkResult(photo, checksPose ? step.pose : undefined);
    captureLock.current = false;
    if (outcome.status === 'cancelled') return;
    if (outcome.status === 'rejected' && autoOnly && shouldRetryRegistrationPhoto(outcome.reasons)) {
      const correction = measured && outcome.reasons.includes('POSE_MISMATCH') ? poseRetryGuide(step.pose, measured) : undefined;
      setRetry(previous => ({ count: (previous?.count ?? 0) + 1, message: correction?.message ?? outcome.message, correction, waiting: true }));
      return;
    }
    setRetry(null);
    if (outcome.status === 'error' && onAccessLost && outcome.httpStatus !== undefined && ACCESS_LOST.includes(outcome.httpStatus)) {
      setAutomatic(false); camera.stopCamera(); onAccessLost(outcome.message); return;
    }
    if (outcome.status !== 'accepted') { setAutomatic(false); return; }
    acceptFrontBaseline?.();
    const next = [...captures];
    next[captureIndex] = { pose: step.pose, label: step.label, photo, qualityScore: 0, poseScore: 0,
      capturedAt: new Date().toISOString(), optional: false };
    onChange(next);
    onRetakeChange(null);
    setAcceptedStep(captureIndex + 1);
    if (soundEnabledRef.current) sound.play();
    window.clearTimeout(successTimer.current);
    successTimer.current = window.setTimeout(() => setAcceptedStep(null), 650);
    if (next.length === total) { setAutomatic(false); camera.stopCamera(); }
  }
  function toggleAutomatic() {
    if (automatic) { setAutomatic(false); return; }
    if (soundEnabled) sound.unlock();
    validation.clear();
    setAutoStarted(true);
    setAutomatic(true);
  }
  function toggleSound() {
    if (!soundEnabled) sound.unlock();
    setSoundEnabled(value => !value);
  }
  const retryAuto = autoOnly && !!camera.stream && !guide.available;
  function retryCameraOrGuide() {
    if (autoOnly) {
      if (soundEnabled) sound.unlock();
      validation.clear();
      setAutoStarted(true);
    }
    setRetry(null);
    setAutomatic(autoOnly);
    void camera.startCamera();
  }
  function retake(index: number) {
    setAutomatic(autoOnly);
    setRetry(null);
    validation.clear();
    if (index === 0) guide.resetFrontBaseline();
    onRetakeChange(index);
    if (!camera.stream || retryAuto) void camera.startCamera();
  }
  function retakeAll() {
    setAutomatic(autoOnly);
    setAutoStarted(autoOnly);
    setRetry(null);
    validation.cancel();
    guide.resetFrontBaseline();
    onRetakeChange(null);
    onChange([]);
    void camera.startCamera();
  }
  const guidance = !guideMode || !guide.available || automatic ? guide.message
    : autoStarted ? (autoOnly ? 'Resume when you’re ready to try this pose.' : 'Resume auto capture or take this photo manually.')
    : 'Start auto capture once, then follow the prompts.';
  const finderState = acceptedStep !== null ? 'accepted' : camera.isStarting ? 'starting' : !camera.stream ? 'no-camera'
    : validation.checking ? 'checking' : retryAuto ? 'unavailable' : autoStarted && !automatic ? 'paused'
    : retry?.waiting ? 'retrying' : 'guiding';
  const finderHint = finderState === 'accepted' ? (captures.length === total ? 'All seven poses checked.' : 'Get ready for the next pose.')
    : finderState === 'starting' ? 'Capture begins when your camera is ready.'
    : finderState === 'no-camera' ? camera.error || 'Allow camera access, then retry.'
    : finderState === 'checking' ? 'Keep your face in the frame.'
    : finderState === 'retrying' ? retry?.message ?? guidance
    : guidance;
  const complete = captures.length === total && !step && acceptedStep === null;
  const needsHelp = finderState === 'no-camera' || finderState === 'unavailable' || !!blockingError;
  return <section className="registration-camera" aria-label="Registration webcam">
    <RegistrationViewfinder videoRef={camera.videoRef} pose={acceptedStep === null ? step?.pose : REQUIRED_FACE_ENROLLMENT_STEPS[acceptedStep - 1].pose} step={acceptedStep ?? Math.min(captureIndex + 1, total)}
      direction={finderState === 'retrying' ? retry?.correction?.direction : guide.direction}
      total={total} state={finderState} hint={finderHint} hold={locked || !automatic || retry?.waiting ? 0 : guide.progress}
      soundOn={soundEnabled} onSoundToggle={toggleSound} />
    <canvas ref={camera.canvasRef} hidden />
    {step && <>
      <div className="registration-guide__actions">
      {/* Automatic-only capture needs a button just to recover after it has stopped itself. */}
      {guideMode && (!autoOnly || (!automatic && camera.stream && !retryAuto)) && <button type="button" className={`uui-button${automatic ? '' : ' uui-button--primary'}`}
        disabled={!automatic && (locked || !camera.stream || camera.isStarting || !guide.available)}
        onClick={toggleAutomatic}>{automatic ? 'Pause auto capture' : autoStarted ? 'Resume auto capture' : 'Start auto capture'}</button>}
      {!autoOnly && !automatic && <button type="button" className={`uui-button${!guideMode || !guide.available ? ' uui-button--primary' : ''}`}
        disabled={locked || !camera.stream || camera.isStarting} onClick={() => {
          if (soundEnabled) {
            sound.unlock();
          }
          void capture();
        }}>Capture photo</button>}
      {autoOnly && (!camera.stream || retryAuto) && <button type="button" className="uui-button uui-button--primary" disabled={locked || camera.isStarting}
        onClick={retryCameraOrGuide}>{camera.isStarting ? 'Starting camera…' : retryAuto ? 'Retry auto capture' : 'Retry camera'}</button>}
      {!autoOnly && !camera.stream && <button type="button" className="uui-button" disabled={locked || camera.isStarting} onClick={() => void camera.startCamera()}>Retry camera</button>}
      {retakeIndex !== null && <button type="button" className="uui-button" disabled={busy} onClick={() => {
        setAutomatic(false);
        setRetry(null);
        validation.cancel();
        onRetakeChange(null); if (captures.length === 7) camera.stopCamera();
      }}>Cancel retake</button>}
      </div>
    </>}
    {blockingError && <p ref={feedback} className="form-error" role="alert">Photo {captureIndex + 1} was not added. {blockingError}</p>}
    {camera.error && camera.stream && <p className="form-error" role="alert">{camera.error}</p>}
    {step && needsHelp && onUseManualAttendance && <p className="registration-camera__help">Can’t take the photos?{' '}
      <button type="button" disabled={busy} onClick={onUseManualAttendance}>Use manual attendance</button></p>}
    {complete && <RegistrationCaptureResult rejected={!!rejection} title={rejection ? 'One photo needs another try' : 'Face photos complete'}
      message={rejection?.message ?? 'All seven passed the photo check. Submit them and your school will review your registration.'}>
      {rejection ? <button type="button" className="uui-button uui-button--primary auth-form__submit" disabled={busy}
        onClick={() => retake(rejection.index)}>Retake {rejection.index + 1}</button> : children}
      <button type="button" className="registration-result__retake" disabled={busy} onClick={retakeAll}>Retake all photos</button>
    </RegistrationCaptureResult>}
    {!autoOnly && validation.rejectedPhoto && <figure><img className="registration-face-rejected" src={validation.rejectedPhoto} alt="Rejected registration capture" /><figcaption>Rejected photo — not added</figcaption></figure>}
    {!autoOnly && <div className="registration-face-captures">{captures.map((capture, index) => <figure key={capture.pose}>
      <img src={capture.photo} alt={`Registration capture ${index + 1}: ${capture.label}`} /><figcaption>{index + 1}. {capture.label}</figcaption>
      <button type="button" className="uui-button" disabled={locked || camera.isStarting} aria-pressed={retakeIndex === index}
        onClick={() => retake(index)}>Retake {index + 1}</button>
    </figure>)}</div>}
    {!autoOnly && !complete && captures.length > 0 && <button type="button" className="uui-button" disabled={locked || camera.isStarting} onClick={retakeAll}>Retake all</button>}
  </section>;
}
