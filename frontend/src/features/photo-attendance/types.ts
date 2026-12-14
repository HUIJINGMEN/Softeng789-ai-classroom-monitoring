export interface FaceProfile {
  enabled: boolean; consentActive: boolean; enrolled: boolean; expiresAt: string | null; noticeVersion: string;
  provider?: 'cares' | 'local' | 'openvino';
  /** CARES with an encrypted local backup template, used while the laboratory is unavailable. */
  localBackup?: boolean;
  /** The stored date of birth is under 18 on today's Auckland date (server rule). Missing means adult. */
  minor?: boolean;
  /** The student's own consent is active under the notice for their age group and the current provider. */
  ownConsentActive?: boolean;
  /** Minor only: the main guardian's separate face-data consent for the current guardian details. */
  guardianConsentActive?: boolean;
  /** Minor only: the main guardian's email is verified and the school confirmed the relationship. */
  guardianLinkReady?: boolean;
}
export interface RosterStudent {
  studentId: string; name: string; studentNumber: string; consentActive: boolean; enrolled: boolean;
}
export interface PhotoFace {
  faceId: string;
  box: { x: number; y: number; width: number; height: number };
  decision: 'MATCH_CANDIDATE' | 'UNCERTAIN' | 'UNKNOWN' | 'LOW_QUALITY';
  qualityReasons: string[];
  candidates: { studentId: string; similarity: number | null }[];
}
export interface PhotoReview {
  id: string; state: 'PENDING' | 'REVIEWED'; expiresAt: string;
  result: { recognition: { faces: PhotoFace[]; modelVersion: string; thresholdVersion: string; provider?: 'cares' | 'local' | 'cares+local' | 'openvino'; fallback?: boolean }; roster: RosterStudent[] };
}
export interface FaceDecision { faceId: string; studentId: string | null; status: 'PRESENT' | 'LATE' | 'EXCLUDE' }
