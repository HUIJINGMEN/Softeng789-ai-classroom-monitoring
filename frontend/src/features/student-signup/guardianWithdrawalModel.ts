import type { WithdrawalMethod, WithdrawalStudent } from './guardianFaceApi';
import { studentIdLabel } from './profileFormModel';

export const WITHDRAWAL_METHODS: readonly { value: WithdrawalMethod; label: string }[] = [
  { value: 'IN_PERSON', label: 'In person' },
  { value: 'PHONE', label: 'Phone' },
  { value: 'EMAIL', label: 'Email' },
];

const APPROVAL_LABELS: Record<WithdrawalStudent['approvalStatus'], string> = {
  PENDING: 'Pending approval', APPROVED: 'Approved', REJECTED: 'Rejected',
};

/** Matches the server's lookup limit; anything longer cannot be a Student ID or an account email. */
export const MAX_QUERY_LENGTH = 255;

export function withdrawalQueryIssue(query: string): string {
  const value = query.trim();
  if (!value) return 'Enter a Student ID or the student’s login email.';
  if (value.length > MAX_QUERY_LENGTH) return 'Enter a shorter Student ID or email.';
  return '';
}

export function withdrawalStudentSummary(student: WithdrawalStudent): string {
  return `${student.name} · Student ID: ${studentIdLabel(student.studentNumber)} · ${APPROVAL_LABELS[student.approvalStatus] ?? student.approvalStatus}`;
}

/** Withdrawal never touches confirmed attendance; CARES laboratory copies are not deleted by it. */
export const WITHDRAWAL_EFFECT = 'Face matching stops immediately and ClassLens removes its templates or references and '
  + 'pending matches. Confirmed attendance and class access stay the same. Photos already stored on the CARES laboratory '
  + 'server, if any, are not deleted by this.';

export const WITHDRAWAL_RECORDED = 'Withdrawal recorded. The student uses manual attendance; confirmed attendance and '
  + 'class access are unchanged.';
