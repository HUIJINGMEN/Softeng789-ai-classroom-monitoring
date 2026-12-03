/** Shared camera contract. No feature, React component or model is initialized here. */
export type FrameResult = {
  type: 'result'; timestamp: number; count: number; matrix: number[] | null; inferenceMs: number;
  boxes: { x: number; y: number; width: number; height: number }[];
  localEyes?: { left: number | null; right: number | null; reason: string | null } | null;
  /** Which model produced the face boxes; 'local' means the backup answered while CARES was unavailable. */
  provider?: 'cares' | 'local';
  /** Null when the CARES pose call was skipped or failed; there is no local pose model. */
  pose?: { provider: 'cares'; schema: string; width: number; height: number; keypoints: unknown[]; events: [] } | null;
};

export interface CameraCallbacks {
  onState: (state: string) => void;
  onFrame: (result: FrameResult) => void;
  onFailure: (message: string) => void;
  onUnavailable?: () => void;
  onMedia?: (stream: MediaStream | null) => void;
}
