import { createLocalCameraSession, type CameraCallbacks } from '../../lib/camera';
import { createCaresCameraSession } from './caresCameraSession';
import type { FaceProfile } from '../photo-attendance';

export type CameraProvider = 'cares' | 'local';
export function cameraProviderFor(profile: Pick<FaceProfile, 'provider' | 'enabled' | 'noticeVersion'>): CameraProvider {
  // Staged upgrade compatibility, NOT an error fallback: the currently running old
  // backend predates provider metadata and explicitly identifies its old notice.
  // The new backend always declares its provider, even when CARES is unreachable.
  const provider = profile.provider ?? (profile.noticeVersion === 'adult-pilot-v1' ? 'local' : undefined);
  // OpenVINO is the attendance provider. This page uses a separate browser model
  // for observations and does not send frames to the attendance API.
  if (provider === 'openvino') return 'local';
  if (provider !== 'cares' && provider !== 'local') throw new Error('Visual provider is unavailable.');
  if (provider === 'cares' && !profile.enabled) throw new Error('Laboratory visual processing is not configured. Manual attendance remains available.');
  return provider;
}
export function createVisionCameraSession(video: HTMLVideoElement, callbacks: CameraCallbacks,
  provider: CameraProvider, studentId?: string) {
  if (provider === 'local') return createLocalCameraSession(video, callbacks);
  if (!studentId) throw new Error('Sign in as a student before using laboratory camera analysis.');
  return createCaresCameraSession(video, callbacks, studentId);
}
