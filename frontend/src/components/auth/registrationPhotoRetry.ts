const recoverable = new Set(['NO_FACE', 'MULTIPLE_FACES', 'FACE_TOO_SMALL', 'BLUR', 'LIGHTING', 'POSE_MISMATCH', 'POSE_UNCERTAIN']);

/** Recheck correctable photos, not broken requests or unavailable services. */
export function shouldRetryRegistrationPhoto(reasons: readonly string[]) {
  return reasons.length > 0 && reasons.every(reason => recoverable.has(reason));
}

/**
 * The server names the first photo its final check rejects: "Capture 3 of 7 (Left): …". Signup and a pending
 * student's submission both keep that message and offer a retake of that photo only.
 */
export function rejectedRegistrationPhoto(message: string) {
  const number = /^Capture ([1-7]) of 7\b/.exec(message)?.[1];
  return number ? { index: Number(number) - 1, message } : null;
}

/** Give the user time to adjust and avoid sending repeated frames in a tight loop. */
export function registrationPhotoRetryDelay(failures: number) {
  return Math.min(1200 + (failures - 1) * 650, 3200);
}
