export type RegistrationVisionProvider = 'cares' | 'local' | 'openvino';

export interface RegistrationOptions {
  faceEnabled: boolean;
  noticeVersion: string;
  provider?: RegistrationVisionProvider;
  localBackup?: boolean;
}
