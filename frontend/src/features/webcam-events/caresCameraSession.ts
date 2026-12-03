import type { CameraCallbacks, FrameResult } from '../../lib/camera';
import { request } from '../../lib/apiClient';

type CaresFrame = Pick<FrameResult, 'count' | 'boxes' | 'pose' | 'provider'>;

/** One ephemeral frame in flight. Stop aborts uploads, discards late replies and releases tracks. */
export function createCaresCameraSession(video: HTMLVideoElement, callbacks: CameraCallbacks, studentId: string) {
  let closed = false, started = false, stream: MediaStream | null = null, muted = false;
  let visibilityRevision = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let watchdog: ReturnType<typeof setTimeout> | undefined;
  let pending: AbortController | null = null;
  let lastVideoTime = -1;
  const canvas = document.createElement('canvas');
  function visibilityChanged() { visibilityRevision++; callbacks.onUnavailable?.(); }
  function stop() {
    if (closed) return;
    closed = true; clearTimeout(timer); clearTimeout(watchdog); pending?.abort();
    document.removeEventListener('visibilitychange', visibilityChanged);
    stream?.getTracks().forEach(track => track.stop()); stream = null;
    callbacks.onMedia?.(null); video.pause(); video.srcObject = null;
    canvas.width = canvas.height = 0;
  }
  function fail(error: unknown) {
    if (closed) return;
    stop(); callbacks.onFailure(error instanceof Error ? error.message : 'Laboratory camera analysis failed.');
  }
  async function frame() {
    if (closed) return;
    if (document.hidden || muted || video.readyState < 2 || lastVideoTime === video.currentTime) {
      callbacks.onUnavailable?.();
      timer = setTimeout(() => void frame(), 500); return;
    }
    lastVideoTime = video.currentTime;
    const at = performance.now();
    const revision = visibilityRevision;
    const abort = new AbortController(); pending = abort;
    watchdog = setTimeout(() => { abort.abort(); fail(new Error('Laboratory analysis timed out. No local model was used.')); }, 20000);
    try {
      if (!video.videoWidth || !video.videoHeight) throw new Error('Camera frame is not ready.');
      const scale = Math.min(1, 640 / video.videoWidth, 480 / video.videoHeight);
      canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
      canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
      const context = canvas.getContext('2d');
      if (!context) throw new Error('Camera capture is unavailable.');
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(new Error('Could not encode camera frame.')), 'image/jpeg', .8));
      if (closed) return;
      const body = new FormData(); body.append('image', blob, 'frame.jpg');
      body.append('adultConfirmed', 'true'); body.append('laboratoryProcessingConsent', 'true');
      const result = await request<CaresFrame>(`/api/vision/students/${studentId}/camera-frame`, { method: 'POST', body, signal: abort.signal });
      if (closed || abort.signal.aborted) return;
      if (!Number.isInteger(result.count) || result.count < 0 || result.count > 30 || !Array.isArray(result.boxes)
        || result.boxes.length !== result.count
        || result.pose !== null && (result.pose?.provider !== 'cares' || !Array.isArray(result.pose.keypoints)))
        throw new Error('Invalid laboratory camera response.');
      // Delayed results never bridge the observation dwell interval.
      if (document.hidden || muted || revision !== visibilityRevision || performance.now() - at > 1500) {
        callbacks.onUnavailable?.(); callbacks.onState('Camera running · laboratory result delayed; observation timing paused');
      } else {
        callbacks.onState(result.provider === 'local' ? 'Camera running · local backup while CARES is unavailable' : 'Camera running · CARES laboratory analysis');
        callbacks.onFrame({ ...result, type: 'result', timestamp: at, matrix: null, inferenceMs: performance.now() - at });
      }
    } catch (error) { if (!closed) fail(error); }
    finally {
      clearTimeout(watchdog); pending = null;
      if (!closed) timer = setTimeout(() => void frame(), 1100);
    }
  }
  async function start() {
    if (closed || started) return;
    started = true;
    document.addEventListener('visibilitychange', visibilityChanged);
    try {
      if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) throw new Error('Camera access needs HTTPS or localhost.');
      callbacks.onState('Waiting for camera permission…');
      watchdog = setTimeout(() => fail(new Error('Camera permission timed out.')), 30000);
      const acquired = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } } });
      if (closed) { acquired.getTracks().forEach(track => track.stop()); return; }
      stream = acquired;
      stream.getVideoTracks().forEach(track => {
        track.addEventListener('ended', () => fail(new Error('Camera disconnected.')));
        track.addEventListener('mute', () => { muted = true; callbacks.onUnavailable?.(); });
        track.addEventListener('unmute', () => { muted = false; });
      });
      video.srcObject = stream; await video.play();
      if (closed) return;
      clearTimeout(watchdog); callbacks.onMedia?.(stream);
      await frame();
    } catch (error) { fail(error); }
  }
  return { start, stop };
}
