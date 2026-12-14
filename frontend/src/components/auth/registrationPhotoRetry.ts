const recoverable = new Set(['NO_FACE', 'MULTIPLE_FACES', 'FACE_TOO_SMALL', 'BLUR', 'LIGHTING', 'POSE_MISMATCH', 'POSE_UNCERTAIN']);

/** Recheck correctable photos, not broken requests or unavailable services. */
export function shouldRetryRegistrationPhoto(reasons: readonly string[]) {
  return reasons.length > 0 && reasons.every(reason => recoverable.has(reason));
}

/** Give the user time to adjust and avoid sending repeated frames in a tight loop. */
export function registrationPhotoRetryDelay(failures: number) {
  return Math.min(1200 + (failures - 1) * 650, 3200);
}
