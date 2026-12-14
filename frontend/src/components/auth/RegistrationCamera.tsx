import './registrationFace.css';
import { useEffect, useRef, useState } from 'react';
import { useCameraCapture } from '../../hooks/useCameraCapture';
import { useCaptureValidation } from '../../hooks/useCaptureValidation';
import { REQUIRED_FACE_ENROLLMENT_STEPS } from '../../lib/faceEnrollment';
import type { FaceEnrollmentCapture } from '../../types';
import { useRegistrationGuide } from '../../hooks/useRegistrationGuide';
import { useCaptureSound } from '../../hooks/useCaptureSound';

/** Delay after a rejected photo before automatic capture re-arms, so the reason can be read. */
const RETRY_PAUSE_MS = 2000;

interface Props {
  readonly captures: FaceEnrollmentCapture[];
  readonly onChange: (captures: FaceEnrollmentCapture[]) => void;
  readonly busy: boolean;
  readonly retakeIndex: number | null;
  readonly onRetakeChange: (index: number | null) => void;
  /** The notice the public signup check is sent under; authenticated checks send only the image. */
  readonly noticeVersion?: string;
  readonly visionProvider?: 'cares' | 'local';
  /** A pending student's or a teacher's authenticated check; the public signup check is the default. */
  readonly validationPath?: string;
}

/** The camera line under the prompt: accepted, starting, unavailable, or the live pose guidance. */
function cameraCaption(success: string, starting: boolean, hasStream: boolean, guidance: string): string {
  if (success) return 'Photo accepted';
  if (starting) return 'Starting camera…';
  return hasStream ? guidance : 'Camera preview unavailable';
}

function poseDirection(pose?: string) {
  if (!pose) return 'front';
  if (pose.includes('left')) return 'left';
  if (pose.includes('right')) return 'right';
  if (pose === 'chin_up') return 'up';
  return pose === 'chin_down' ? 'down' : 'front';
}

const ARROWS: Record<string, string> = { left: '←', right: '→', up: '↑', down: '↓', front: '•' };

/**
 * Seven-pose capture shared by signup, pending capture and teacher-supervised enrollment (decision E4). With the local
 * provider the in-browser guide captures automatically after a one-second hold; if the guide fails, Retry or manual
 * capture remain. CARES keeps manual capture with pose prompts. The server accepts every photo either way.
 */
export default function RegistrationCamera({ captures, onChange, busy, retakeIndex, onRetakeChange, noticeVersion, visionProvider, validationPath }: Props) {
  const camera = useCameraCapture();
  const validation = useCaptureValidation(validationPath ?? '/api/auth/registration-capture-check',
    validationPath ? undefined : noticeVersion);
  const feedback = useRef<HTMLParagraphElement>(null);
  const [retrying, setRetrying] = useState(false);
  const [frameFailed, setFrameFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  // Sound is off until the user turns it on, which also supplies the gesture browsers need to play audio.
  const [soundEnabled, setSoundEnabled] = useState(false);
  const soundEnabledRef = useRef(soundEnabled);
  soundEnabledRef.current = soundEnabled;
  const [success, setSuccess] = useState('');
  const [aspect, setAspect] = useState(4 / 3);
  const captureEpoch = useRef(0);
  const captureLock = useRef(false);
  const successTimer = useRef(0);
  const retryTimer = useRef(0);
  const sound = useCaptureSound();
  useEffect(() => () => {
    captureEpoch.current++;
    window.clearTimeout(successTimer.current);
    window.clearTimeout(retryTimer.current);
  }, []);
  useEffect(() => { if (validation.error) feedback.current?.scrollIntoView({ block: 'nearest' }); }, [validation.error]);

  const locked = busy || validation.checking || !!success;
  const captureIndex = retakeIndex ?? captures.length;
  const step = REQUIRED_FACE_ENROLLMENT_STEPS[captureIndex];
  const localGuidance = visionProvider === 'local';
  // A transport failure or a missing frame waits for an explicit retry instead of repeating requests.
  const needsRetry = frameFailed || (!!validation.error && !validation.rejectedPhoto);
  const armed = localGuidance && !!step && !locked && !retrying && !needsRetry && !camera.isStarting;
  const guide = useRegistrationGuide(camera.videoRef, camera.stream, step?.pose, armed, () => void capture(true),
    `${captureIndex}:${retakeIndex}:${captures.length}:${attempt}`, localGuidance);
  const automatic = localGuidance && guide.available;
  const direction = poseDirection(step?.pose);

  function resetAttempt() {
    captureEpoch.current++;
    captureLock.current = false;
    window.clearTimeout(retryTimer.current);
    setRetrying(false);
    setFrameFailed(false);
    setAttempt(value => value + 1);
    validation.cancel();
  }

  async function capture(fromGuide: boolean) {
    if (!step || locked || captureLock.current || !camera.stream || document.hidden) return;
    if (fromGuide && (!armed || !guide.available)) return;
    setFrameFailed(false);
    const acceptFrontBaseline = step.pose === 'front' && automatic ? guide.prepareFrontCapture() : null;
    const photo = camera.captureFrame();
    if (!photo) { setFrameFailed(true); return; }
    const epoch = ++captureEpoch.current;
    captureLock.current = true;
    const accepted = await validation.check(photo);
    // A retake, cancel or unmount since the shutter makes this response stale.
    if (epoch !== captureEpoch.current) return;
    captureLock.current = false;
    if (!accepted) {
      if (automatic) {
        setRetrying(true);
        setAttempt(value => value + 1);
        retryTimer.current = window.setTimeout(() => setRetrying(false), RETRY_PAUSE_MS);
      }
      return;
    }
    acceptFrontBaseline?.();
    const next = [...captures];
    next[captureIndex] = { pose: step.pose, label: step.label, photo, qualityScore: 0, poseScore: 0,
      capturedAt: new Date().toISOString(), optional: false };
    onChange(next);
    onRetakeChange(null);
    setSuccess(`${step.label} captured`);
    if (soundEnabledRef.current) sound.play();
    window.clearTimeout(successTimer.current);
    successTimer.current = window.setTimeout(() => setSuccess(''), 1000);
    if (next.length === REQUIRED_FACE_ENROLLMENT_STEPS.length) camera.stopCamera();
  }

  const mode = !step ? 'Capture complete' : !automatic ? 'Manual capture' : needsRetry ? 'Auto capture · retry needed' : 'Auto capture on';
  const help = !localGuidance
    ? 'Follow the arrow in your mirrored preview and use Capture photo when you are ready. The laboratory service checks each photo; in-browser guidance is off in laboratory mode.'
    : automatic ? 'Follow the arrow in your mirrored preview. Hold the correct position for one second to capture automatically. Photos advance after the quality check.'
      : 'Automatic guidance stopped. Retry it, or use Capture photo when you are in position.';
  const errorHint = validation.rejectedPhoto
    ? (automatic ? 'Adjust your position; automatic capture will retry after a short pause.' : 'Capture again to retry.')
    : (automatic ? 'Choose Retry automatic capture to continue.' : 'Capture again to retry.');

  return <section aria-label="Registration webcam">
    <details className="registration-guide__details">
      <summary>Photo guidance and privacy</summary>
      <p className="registration-guide__intro">Keep only one person in the frame, in good light. Turn gently and keep both
        eyes visible. Each photo is sent for a quality check before you continue and is not saved by that check. All seven
        photos are checked again at submission. Direction prompts do not verify liveness or ownership of a student ID.</p>
      <p className="registration-guide__help">{help}</p>
    </details>
    <div className={`registration-guide${guide.progress > 0 ? ' is-aligned' : ''}${success ? ' is-success' : ''}`} hidden={!step && !success} style={{ aspectRatio: aspect }}>
      <video ref={camera.videoRef} muted playsInline className="registration-face-camera"
        onLoadedMetadata={event => { const video = event.currentTarget; if (video.videoHeight) setAspect(video.videoWidth / video.videoHeight); }} />
      <div className="registration-guide__top"><span>{Math.min(captureIndex + 1, 7)} / 7 poses</span><span>{mode}</span></div>
      <div className="registration-guide__oval" aria-hidden="true"><span className="registration-guide__eyes" /></div>
      {!success && step && <div className={`registration-guide__motion registration-guide__motion--${direction}`} aria-hidden="true">
        <span>{ARROWS[direction]}</span>
      </div>}
      {success && <div className="registration-guide__check" aria-hidden="true">✓</div>}
    </div>
    {(step || success) && <div className="registration-guide__caption" aria-live="polite">
      <strong>{success || (validation.checking ? 'Checking photo…' : step?.prompt)}</strong>
      <span>{cameraCaption(success, camera.isStarting, !!camera.stream, guide.message)}</span>
    </div>}
    <canvas ref={camera.canvasRef} hidden />
    {step && <>
      <p className="sr-only" aria-live="polite"><strong>{retakeIndex === null ? 'Capture' : 'Retake capture'} {captureIndex + 1} of 7: {step.prompt}</strong></p>
      {automatic && <progress className="registration-guide__progress" max={1} value={armed ? guide.progress : 0} aria-label="Hold still for automatic capture" />}
      <div className="registration-guide__actions">
        {localGuidance && (needsRetry || !guide.available) && <button type="button" className="btn btn--primary" disabled={locked || camera.isStarting}
          onClick={() => { resetAttempt(); guide.retry(); if (!camera.stream) void camera.startCamera(); }}>Retry automatic capture</button>}
        {!automatic && <button type="button" className={localGuidance ? 'btn' : 'btn btn--primary'} disabled={locked || !camera.stream || camera.isStarting}
          onClick={() => { if (soundEnabled) sound.unlock(); validation.clear(); void capture(false); }}>{validation.checking ? 'Checking photo…' : 'Capture photo'}</button>}
        <button type="button" className="btn" aria-pressed={soundEnabled} onClick={() => { if (!soundEnabled) sound.unlock(); setSoundEnabled(value => !value); }}>Sound {soundEnabled ? 'on' : 'off'}</button>
        {!camera.stream && <button type="button" className="btn" disabled={locked || camera.isStarting} onClick={() => { resetAttempt(); void camera.startCamera(); }}>Retry camera</button>}
        {retakeIndex !== null && <button type="button" className="btn" disabled={busy} onClick={() => {
          resetAttempt();
          onRetakeChange(null); if (captures.length === 7) camera.stopCamera();
        }}>Cancel retake</button>}
      </div>
    </>}
    {validation.checking && <p role="status">Checking capture {captureIndex + 1}… Please hold on.</p>}
    {validation.error && <p ref={feedback} role="alert">Capture {captureIndex + 1}: {validation.error} This photo has not been added. {errorHint}</p>}
    {frameFailed && <p role="alert">The camera did not return a photo. {automatic ? 'Choose Retry automatic capture.' : 'Capture again.'}</p>}
    {validation.rejectedPhoto && <figure><img className="registration-face-rejected" src={validation.rejectedPhoto} alt="Rejected photo from the current capture" /><figcaption>Rejected photo — not added</figcaption></figure>}
    {camera.error && <p role="alert">{camera.error} Retry the camera or contact the school for help.</p>}
    <div className="registration-face-captures">{captures.map((capture, index) => <figure key={capture.pose}>
      <img src={capture.photo} alt={`Registration capture ${index + 1}: ${capture.label}`} /><figcaption>{index + 1}. {capture.label}</figcaption>
      <button type="button" className="btn" disabled={locked || camera.isStarting} aria-pressed={retakeIndex === index}
        onClick={() => { resetAttempt(); onRetakeChange(index); if (!camera.stream) void camera.startCamera(); }}>Retake {index + 1}</button>
    </figure>)}</div>
    {captures.length === 7 && !step && <p role="status">All seven photos captured. Ready to submit for review.</p>}
    {captures.length > 0 && <button type="button" className="btn" disabled={locked || camera.isStarting} onClick={() => { resetAttempt(); guide.resetFrontBaseline(); onRetakeChange(null); onChange([]); void camera.startCamera(); }}>Retake all</button>}
  </section>;
}
