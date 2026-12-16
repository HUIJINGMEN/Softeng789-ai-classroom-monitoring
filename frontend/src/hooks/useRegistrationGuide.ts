import { useEffect, useRef, useState, type RefObject } from 'react';
import type { FaceEnrollmentPose } from '../types';
import type { FrameResult } from '../lib/camera';
import { captureDimensions } from '../lib/camera/captureDimensions';
import { RegistrationCaptureHold, registrationGuideSample, type GuideDirection, type PoseRetryGuide, type RegistrationGuideMode } from '../lib/registrationCaptureGuide';
import type { Pose } from '../features/webcam-events';

export function useRegistrationGuide(videoRef: RefObject<HTMLVideoElement>, stream: MediaStream | null,
  target: FaceEnrollmentPose | undefined, enabled: boolean, onReady: (frame?: ImageBitmap, pose?: Pose) => void, resetKey: string,
  mode: RegistrationGuideMode | null = 'local', retry?: PoseRetryGuide) {
  const [state, setState] = useState<{ message: string; progress: number; available: boolean; direction?: GuideDirection }>({ message: 'Loading face guide…', progress: 0, available: true });
  const latest = useRef({ target, enabled, onReady, resetKey, retry });
  const frontPitch = useRef<number | null>(null);
  const baselineEpoch = useRef(0);
  const frontSample = useRef<{ pitch: number; at: number } | null>(null);
  function resetFrontBaseline() {
    baselineEpoch.current++;
    frontPitch.current = null;
    frontSample.current = null;
  }
  // Snapshot at shutter time, then commit only after the same capture is accepted.
  function prepareFrontCapture() {
    const epoch = baselineEpoch.current;
    const sample = frontSample.current;
    const pitch = !document.hidden && latest.current.target === 'front' && sample
      && performance.now() - sample.at <= 500 ? sample.pitch : null;
    return () => { if (baselineEpoch.current === epoch) frontPitch.current = pitch; };
  }
  latest.current = { target, enabled, onReady, resetKey, retry };
  useEffect(() => {
    if (!mode) {
      resetFrontBaseline();
      setState({ message: 'Follow the pose prompt and capture manually. The laboratory service checks each photo.', progress: 0, available: false });
      return;
    }
    if (!stream) return;
    let closed = false, worker: Worker | null = null, timer = 0, watchdog = 0;
    let previousTime = -1, lastFrameAt = 0, previousKey = '', fired = false;
    let waiting = false, timeoutMs = 30000;
    const hold = new RegistrationCaptureHold(mode);
    const clearHold = () => { hold.reset(); fired = false; };
    const fail = () => {
      if (closed) return;
      closed = true; frontSample.current = null; worker?.terminate(); clearTimeout(timer); clearTimeout(watchdog);
      setState({ message: mode === 'openvino'
        ? 'The face guide couldn’t load. Retry auto capture to reload it.'
        : 'Automatic guidance is unavailable. You can still capture each pose manually.', progress: 0, available: false });
    };
    const unavailable = () => {
      frontSample.current = null; clearHold(); setState({ message: 'Waiting for a live camera preview…', progress: 0, available: true });
    };
    // Keep one outstanding frame. Background throttling/sleep is not worker failure.
    function armTimeout(ms: number) {
      waiting = true; timeoutMs = ms;
      const deadline = performance.now() + ms;
      clearTimeout(watchdog);
      watchdog = window.setTimeout(() => {
        if (document.hidden || performance.now() - deadline > 1500) {
          unavailable(); armTimeout(ms);
        } else fail();
      }, ms);
    }
    async function frame() {
      if (closed) return;
      const video = videoRef.current;
      if (document.hidden || !video || video.readyState < 2
        || !stream!.getVideoTracks().some(track => track.readyState === 'live' && !track.muted)) {
        unavailable(); timer = window.setTimeout(() => void frame(), 150); return;
      }
      const timestamp = performance.now();
      if (video.currentTime === previousTime) {
        // A slow camera can miss one poll without breaking a hold. A frozen preview cannot count as progress.
        if (timestamp - lastFrameAt >= 500) unavailable();
        timer = window.setTimeout(() => void frame(), 50); return;
      }
      previousTime = video.currentTime;
      lastFrameAt = timestamp;
      armTimeout(5000);
      try {
        const size = captureDimensions(video.videoWidth, video.videoHeight);
        const bitmap = mode === 'openvino' && (size.width < video.videoWidth || size.height < video.videoHeight)
          ? await createImageBitmap(video, { resizeWidth: size.width, resizeHeight: size.height, resizeQuality: 'high' })
          : await createImageBitmap(video);
        if (closed) { bitmap.close(); return; }
        try { worker!.postMessage({ type: 'frame', bitmap, timestamp, returnFrame: mode === 'openvino' && latest.current.enabled }, [bitmap]); }
        catch (error) { bitmap.close(); throw error; }
      } catch { fail(); }
    }
    function visibility() {
      if (closed) return;
      unavailable();
      // Returning to a visible tab starts a fresh stall window for the pending frame.
      if (waiting) armTimeout(timeoutMs);
    }
    document.addEventListener('visibilitychange', visibility);
    setState({ message: 'Loading face guide…', progress: 0, available: true });
    try {
      worker = new Worker(new URL('webcam-worker.js', document.baseURI));
      worker.onerror = fail;
      worker.onmessage = ({ data }: MessageEvent<(FrameResult & { bitmap?: ImageBitmap }) | { type: 'ready' | 'error' }>) => {
        try {
          if (closed) return;
          clearTimeout(watchdog); waiting = false;
          if (data.type === 'error') { fail(); return; }
          if (data.type === 'ready') { void frame(); return; }
          if (data.type !== 'result') return;
          const current = latest.current, video = videoRef.current;
          const key = `${current.target}:${current.enabled}:${current.resetKey}:${baselineEpoch.current}`;
          if (key !== previousKey) { clearHold(); previousKey = key; }
          if (document.hidden || performance.now() - data.timestamp > 500 || !video || !current.target
            || !stream.getVideoTracks().some(track => track.readyState === 'live' && !track.muted)) unavailable();
          else {
            const sample = registrationGuideSample(data, current.target, video.videoWidth / video.videoHeight, frontPitch.current, mode, current.retry);
            frontSample.current = current.target === 'front' && sample.ready && sample.pose
              ? { pitch: sample.pose.pitch, at: data.timestamp } : null;
            const progress = current.enabled ? hold.update(sample, data.timestamp) : 0;
            if (!current.enabled) clearHold();
            setState({ message: sample.message, progress, available: true, direction: sample.direction });
            if (progress === 1 && !fired && (mode !== 'openvino' || data.bitmap)) {
              fired = true;
              // The callback draws the exact analysed frame synchronously before the bitmap is released.
              current.onReady(data.bitmap, sample.pose ?? undefined);
            }
          }
          timer = window.setTimeout(() => void frame(), mode === 'openvino' ? 70 : 120);
        } finally { if (data.type === 'result') data.bitmap?.close(); }
      };
      armTimeout(30000);
      worker.postMessage({ type: 'init', registrationStillFrames: mode === 'openvino' });
    } catch { fail(); }
    return () => {
      closed = true; frontSample.current = null; worker?.terminate(); clearTimeout(timer); clearTimeout(watchdog);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [stream, videoRef, mode]);
  return { ...state, prepareFrontCapture, resetFrontBaseline };
}
