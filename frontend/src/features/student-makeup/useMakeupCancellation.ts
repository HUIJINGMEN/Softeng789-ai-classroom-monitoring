import { useState } from 'react';
import { apiMessage } from '../../lib/apiClient';
import { cancelStudentMakeupRequest, type StudentScheduleSession } from '../../lib/studentPortalApi';

export function useMakeupCancellation(studentId: string | undefined, onCancelled: () => void) {
  const [requestActionId, setRequestActionId] = useState('');
  const [requestError, setRequestError] = useState('');

  async function withdrawRequest(session: StudentScheduleSession) {
    if (!studentId || !session.makeupRequestId) return;
    setRequestActionId(session.makeupRequestId);
    setRequestError('');
    try {
      await cancelStudentMakeupRequest(studentId, session.makeupRequestId);
      onCancelled();
    } catch (cause) {
      setRequestError(apiMessage(cause));
    } finally {
      setRequestActionId('');
    }
  }

  return { requestActionId, requestError, withdrawRequest };
}
