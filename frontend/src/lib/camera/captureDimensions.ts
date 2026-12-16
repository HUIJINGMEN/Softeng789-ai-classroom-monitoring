export const CAPTURE_MAX_WIDTH = 960;
export const CAPTURE_MAX_HEIGHT = 720;

export function captureDimensions(width: number, height: number, maxWidth = CAPTURE_MAX_WIDTH, maxHeight = CAPTURE_MAX_HEIGHT) {
  const scale = Math.min(1, maxWidth / width, maxHeight / height);
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}
