import { useEffect, useState } from 'react';
import { CLASSROOM_TIME_ZONE } from '../../lib/sessionTime';
import type { StudentScheduleSession } from '../../lib/studentPortalApi';

const MINIMUM_LEAVE_NOTICE_MS = 48 * 60 * 60 * 1000;
export const LEAVE_NOTICE = 'Request leave at least 48 hours before the lesson starts.';

export function leaveRequestState(session: StudentScheduleSession, now: number) {
  const startsAt = Date.parse(session.startTime);
  if (session.status !== 'SCHEDULED' || !(startsAt > now) || session.leaveRequestStatus) return 'unavailable';
  return now <= startsAt - MINIMUM_LEAVE_NOTICE_MS ? 'open' : 'closed';
}

const deadlineFormatter = new Intl.DateTimeFormat('en-NZ', {
  day: 'numeric', month: 'short', year: 'numeric',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: CLASSROOM_TIME_ZONE
});

export function leaveDeadlineLabel(session: StudentScheduleSession): string {
  return deadlineFormatter.format(Date.parse(session.startTime) - MINIMUM_LEAVE_NOTICE_MS);
}

export function useLeaveRequestClock() {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const update = () => setNow(Date.now());
    const timer = window.setInterval(update, 30_000);
    window.addEventListener('focus', update);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', update);
    };
  }, []);
  return now;
}
