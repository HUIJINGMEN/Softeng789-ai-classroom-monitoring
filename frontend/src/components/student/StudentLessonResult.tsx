import type { StudentScheduleSession } from '../../lib/studentPortalApi';
import { lessonAttendance, lessonOutcome } from './studentScheduleStatus';

export function StudentLessonResult({ session, now, compact, leaveClosed, leaveDeadline, onRequestLeave }: {
  readonly session: StudentScheduleSession;
  readonly now: number;
  readonly compact: boolean;
  readonly leaveClosed?: boolean;
  readonly leaveDeadline?: string;
  readonly onRequestLeave?: () => void;
}) {
  const attendance = lessonAttendance(session, now);
  const isInProgress = attendance.tone === 'in-progress';
  const hasLeaveDetail = Boolean(onRequestLeave || leaveClosed);
  const { footer, showsCredit, creditNote, attention } = lessonOutcome(session);
  return (
    <>
      <div className={`lesson-cell lesson-cell--${attendance.tone} student-lesson-result`}>
        {!hasLeaveDetail && (attention || attendance.tone === 'unknown') && (
          <svg className="student-lesson-result__attention" aria-hidden="true" width="15" height="15" viewBox="0 0 16 16">
            <circle cx="8" cy="8" r="8" fill="currentColor" />
            <path d="M8 4.2v4.3m0 2.6v.12" stroke="var(--panel)" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
        )}
        <div className={`student-lesson-result__main${hasLeaveDetail ? ' has-leave-action' : ''}`}>
          {isInProgress && (
            <svg className="student-lesson-result__clock" aria-hidden="true" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="8" cy="8" r="6.25" />
              <path d="M8 4.5V8l2.5 1.5" />
            </svg>
          )}
          {!isInProgress && !hasLeaveDetail && <span className="student-lesson-result__mark" aria-hidden="true" />}
          <strong>{!isInProgress && <span className="sr-only">Attendance: </span>}{attendance.label}</strong>
          {onRequestLeave && (
            <button
              type="button"
              className="student-lesson-result__leave"
              aria-label="Request leave"
              title={leaveDeadline ? `Request by ${leaveDeadline} (Auckland time)` : undefined}
              onClick={onRequestLeave}
            >
              {compact ? 'Leave' : 'Request leave'}
            </button>
          )}
          {leaveClosed && (
            <span className="student-lesson-result__leave-closed" title={leaveDeadline ? `Leave closed at ${leaveDeadline} (Auckland time)` : undefined}>
              Leave closed
            </span>
          )}
        </div>
        <div className={`student-lesson-result__footer is-${footer.tone}`}>
          <span className="sr-only">{showsCredit ? 'Payment covered. Lesson credit: ' : 'Payment: '}</span>
          {footer.label}
        </div>
      </div>
      {creditNote && <small className="student-week-lesson__credit-note">{creditNote}</small>}
    </>
  );
}
