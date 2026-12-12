import { request } from '../../lib/apiClient';

export type WithdrawalMethod = 'IN_PERSON' | 'PHONE' | 'EMAIL';
export interface WithdrawalStudent {
  id: string;
  name: string;
  /** Null while a self-registered student waits for approval. */
  studentNumber: string | null;
  approvalStatus: 'PENDING' | 'APPROVED' | 'REJECTED';
}

function post<T>(path: string, body: unknown) {
  return request<T>(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
}

/** Finds one student by Student ID or login email; pending students have no Student ID yet. */
export function findWithdrawalStudent(query: string) {
  return post<WithdrawalStudent>('/api/admin/guardian-face/inspect', { query: query.trim() });
}

/** Records a guardian's face-data withdrawal that the school received outside the app. */
export function recordGuardianWithdrawal(studentId: string, method: WithdrawalMethod) {
  return post<void>('/api/admin/guardian-face/withdraw', { studentId, method, guardianRequested: true });
}
