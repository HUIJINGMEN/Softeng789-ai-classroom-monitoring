import { createLocalCameraSession, type CameraCallbacks } from '../../lib/camera';
import type { KioskDevice } from './types';


/** API providers receive only an explicit check-in capture, not a continuous presence stream.
 * Local auto-presence is retained exclusively for an explicitly selected local provider. */
export function createKioskCameraSession(video: HTMLVideoElement, callbacks: CameraCallbacks,
  provider: KioskDevice['visionProvider']) {
  if (provider === 'local') return createLocalCameraSession(video, callbacks);
  if (provider !== 'cares' && provider !== 'openvino') throw new Error('The kiosk visual provider is unavailable.');
  let closed = false;
  let stream: MediaStream | null = null;
  function stop() {
    if (closed) return;
    closed = true;
    stream?.getTracks().forEach(track => track.stop());
    stream = null;
    callbacks.onMedia?.(null);
    video.pause(); video.srcObject = null;
  }
  function fail(message: string) {
    if (closed) return;
    stop(); callbacks.onFailure(message);
  }
  async function start() {
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('Camera access needs HTTPS or localhost.');
      callbacks.onState('Waiting for camera permission…');
      const acquired = await navigator.mediaDevices.getUserMedia({ audio: false,
        video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } } });
      if (closed) { acquired.getTracks().forEach(track => track.stop()); return; }
      stream = acquired;
      stream.getVideoTracks().forEach(track => {
        track.addEventListener('ended', () => fail('Camera disconnected. Restart the camera.'));
        track.addEventListener('mute', () => fail('Camera preview interrupted. Restart the camera.'));
      });
      video.srcObject = acquired;
      await video.play();
      if (closed) return;
      callbacks.onMedia?.(stream);
      callbacks.onState('Camera ready · recognition on capture');
    } catch (error) { fail(error instanceof Error ? error.message : 'Camera access failed.'); }
  }
  return { start, stop };
}
