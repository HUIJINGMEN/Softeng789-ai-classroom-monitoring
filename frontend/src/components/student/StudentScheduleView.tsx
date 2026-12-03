import { useEffect, useMemo, useRef, useState } from 'react';
import { IconCalendar, IconChevronLeft, IconChevronRight } from '../icons';
import { MakeupRequestModal, useMakeupCancellation } from '../../features/student-makeup';
import {
  addScheduleDays,
  initialScheduleWeekStart,
  scheduleWeekDates,
  scheduleWeekRangeLabel,
  scheduleWeekStart,
  sortScheduleByTime
} from '../../features/class-schedule';
import type {
  StudentSchedule,
  StudentScheduleSession
} from '../../lib/studentPortalApi';
import {
  formatIsoDateInAuckland,
  formatSessionDateLabel,
  formatSessionTimeRange
} from '../../lib/sessionTime';
import { StudentLessonResult } from './StudentLessonResult';
import { LEAVE_NOTICE, leaveDeadlineLabel, leaveRequestState, useLeaveRequestClock } from './studentLeavePolicy';
import { lessonPaymentCoverage } from './studentScheduleStatus';

interface Props {
  readonly schedule: StudentSchedule | null;
  readonly loading: boolean;
  readonly loadError: string;
  readonly onRetry: () => void;
  readonly onRequestLeave: (session: StudentScheduleSession) => void;
}

function relatedLessonCopy(session: StudentScheduleSession) {
  if (!session.relatedSessionDate) return null;
  const label = formatSessionDateLabel(session.relatedSessionDate);
  return session.relatedSessionDate < session.date ? `Make-up for ${label}` : `Moved to ${label}`;
}

function sessionStartLabel(session: StudentScheduleSession) {
  return formatSessionTimeRange(session.startTime, session.endTime, session.date).split('–')[0];
}

function dayParts(date: string) {
  const value = new Date(`${date}T12:00:00Z`);
  return {
    weekday: new Intl.DateTimeFormat('en-NZ', { weekday: 'short', timeZone: 'UTC' }).format(value),
    date: new Intl.DateTimeFormat('en-NZ', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(value)
  };
}

function compactWeekRangeLabel(dates: readonly string[]) {
  if (dates.length < 7) return '';
  const start = new Date(`${dates[0]}T12:00:00Z`);
  const end = new Date(`${dates[6]}T12:00:00Z`);
  const sameMonth = start.getUTCMonth() === end.getUTCMonth();
  const sameYear = start.getUTCFullYear() === end.getUTCFullYear();
  const day = new Intl.DateTimeFormat('en-NZ', { day: 'numeric', timeZone: 'UTC' });
  const month = new Intl.DateTimeFormat('en-NZ', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const full = new Intl.DateTimeFormat('en-NZ', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  if (sameMonth && sameYear) return `${day.format(start)}–${full.format(end)}`;
  if (sameYear) return `${month.format(start)}–${full.format(end)}`;
  return `${full.format(start)}–${full.format(end)}`;
}

function LessonCard({ session, now, compact = false, onRequestLeave }: {
  readonly session: StudentScheduleSession;
  readonly now: number;
  readonly compact?: boolean;
  readonly onRequestLeave: (session: StudentScheduleSession) => void;
}) {
  const related = relatedLessonCopy(session);
  const location = [session.room, session.campus].filter(Boolean).join(' · ');
  const time = formatSessionTimeRange(session.startTime, session.endTime, session.date);
  const showCourseName = session.courseName.trim().toLowerCase() !== session.courseCode.trim().toLowerCase();
  const leavePending = session.leaveRequestStatus === 'SUBMITTED';
  const leaveApproved = session.leaveRequestStatus === 'APPROVED';
  const leaveState = session.attendanceStatus === 'UNKNOWN' ? leaveRequestState(session, now) : 'unavailable';
  return (
    <article className="student-week-lesson">
      <div className="student-week-lesson__info">
        <div className="student-week-lesson__heading">
          <strong>{session.courseCode}</strong>
          <span className="student-week-lesson__time">{time}</span>
        </div>
        {!compact && showCourseName && <span className="student-week-lesson__name">{session.courseName}</span>}
        <p className="student-week-lesson__meta">
          <span>{location || 'Location to be confirmed'}</span>
          {!compact && session.teacher && <span>With {session.teacher}</span>}
        </p>
      </div>
      <StudentLessonResult
        session={session}
        now={now}
        compact={compact}
        leaveClosed={leaveState === 'closed'}
        leaveDeadline={leaveState !== 'unavailable' ? leaveDeadlineLabel(session) : undefined}
        onRequestLeave={leaveState === 'open' ? () => onRequestLeave(session) : undefined}
      />
      {leavePending && <span className="student-leave-state is-pending">Leave requested</span>}
      {leaveApproved && <span className="student-leave-state is-approved">Leave approved</span>}
      {related && <small className="student-week-lesson__related">{related}</small>}
    </article>
  );
}

function DesktopWeekTable({ dates, sessions, today, now, onRequestLeave }: {
  readonly dates: readonly string[];
  readonly sessions: readonly StudentScheduleSession[];
  readonly today: string;
  readonly now: number;
  readonly onRequestLeave: (session: StudentScheduleSession) => void;
}) {
  // Sort by the school's 24-hour clock, not the displayed label (10 am precedes 2 pm).
  const orderedSessions = sortScheduleByTime(sessions);
  const timeRows = Array.from(new Set(orderedSessions.map(sessionStartLabel)));
  return (
    <div className="student-week-table-wrap" role="region" aria-label="Weekly timetable grid" tabIndex={0}>
      <table className="student-week-table">
        <caption className="sr-only">Weekly class timetable</caption>
        <colgroup>
          <col className="student-week-table__time-column" />
          <col span={dates.length} />
        </colgroup>
        <thead>
          <tr>
            <th className="student-week-table__time">Time</th>
            {dates.map((date) => {
              const day = dayParts(date);
              return (
                <th className={date === today ? 'is-today' : ''} key={date} scope="col" aria-current={date === today ? 'date' : undefined}>
                  <div className="student-week-table__weekday">
                    <span>{day.weekday}</span>
                    {date === today && <small>Today</small>}
                  </div>
                  <strong>{day.date}</strong>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {timeRows.map((time) => (
            <tr key={time}>
              <th className="student-week-table__time" scope="row">{time}</th>
              {dates.map((date) => {
                const cellSessions = sessions.filter((session) => session.date === date && sessionStartLabel(session) === time);
                return (
                  <td className={`${date === today ? 'is-today' : ''}${cellSessions.length === 0 ? ' is-empty' : ''}`.trim()} key={date}>
                    {cellSessions.length > 0
                      ? cellSessions.map((session) => <LessonCard compact session={session} now={now} key={session.id} onRequestLeave={onRequestLeave} />)
                      : <div className="student-week-no-class"><span>No class</span></div>}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function MobileWeek({ dates, sessions, today, now, onRequestLeave }: {
  readonly dates: readonly string[];
  readonly sessions: readonly StudentScheduleSession[];
  readonly today: string;
  readonly now: number;
  readonly onRequestLeave: (session: StudentScheduleSession) => void;
}) {
  const activeDays = dates
    .map((date) => ({ date, sessions: sortScheduleByTime(sessions.filter((session) => session.date === date)) }))
    .filter((day) => day.sessions.length > 0);
  return (
    <div className="student-mobile-week">
      {activeDays.map((day) => {
        const label = dayParts(day.date);
        return (
          <section className={day.date === today ? 'is-today' : ''} key={day.date}>
            <header>
              <div><strong>{label.weekday}</strong><span>{label.date}</span></div>
              {day.date === today && <small>Today</small>}
            </header>
            <div>{day.sessions.map((session) => <LessonCard session={session} now={now} key={session.id} onRequestLeave={onRequestLeave} />)}</div>
          </section>
        );
      })}
    </div>
  );
}

export default function StudentScheduleView({ schedule, loading, loadError, onRetry, onRequestLeave }: Props) {
  const now = useLeaveRequestClock();
  const today = useMemo(() => formatIsoDateInAuckland(new Date()), []);
  const [course, setCourse] = useState('all');
  const [weekStart, setWeekStart] = useState(() => scheduleWeekStart(today));
  const initialised = useRef(false);
  const [requestingMakeup, setRequestingMakeup] = useState<StudentScheduleSession | null>(null);
  const { requestActionId, requestError, withdrawRequest } = useMakeupCancellation(schedule?.studentId, onRetry);

  const courses = useMemo(() => {
    const values = new Map<string, string>();
    schedule?.sessions.forEach((session) => values.set(
      session.courseOfferingId,
      `${session.courseCode} · ${session.courseName}`
    ));
    return Array.from(values, ([id, label]) => ({ id, label }))
      .sort((left, right) => left.label.localeCompare(right.label));
  }, [schedule]);

  useEffect(() => {
    if (!schedule || initialised.current) return;
    setWeekStart(initialScheduleWeekStart(schedule.sessions.map((session) => session.date), today));
    initialised.current = true;
  }, [schedule, today]);

  const filteredSessions = useMemo(() => (schedule?.sessions ?? []).filter(
    (session) => course === 'all' || session.courseOfferingId === course
  ), [course, schedule]);
  const weekDates = useMemo(() => scheduleWeekDates(weekStart), [weekStart]);
  const weekEnd = weekDates[6] ?? weekStart;
  const weekSessions = useMemo(() => filteredSessions.filter(
    (session) => session.date >= weekStart && session.date <= weekEnd
  ), [filteredSessions, weekEnd, weekStart]);
  const weekPayments = weekSessions.map(lessonPaymentCoverage);
  const activeClassCount = weekSessions.filter((session) => session.status !== 'CANCELLED').length;
  const coveredThisWeek = weekPayments.filter((payment) => payment === 'COVERED').length;
  const dueThisWeek = weekPayments.filter((payment) => payment === 'PAYMENT_DUE').length;
  const makeupLessons = Array.from(new Map(
    (schedule?.sessions ?? [])
      .filter((session) => session.coverageStatus === 'MAKEUP_DUE' && session.lessonCreditId)
      .map((session) => [session.lessonCreditId, session])
  ).values());

  const chooseCourse = (nextCourse: string) => {
    setCourse(nextCourse);
    const matchingDates = (schedule?.sessions ?? [])
      .filter((session) => nextCourse === 'all' || session.courseOfferingId === nextCourse)
      .map((session) => session.date);
    setWeekStart(initialScheduleWeekStart(matchingDates, today));
  };

  if (loading && !schedule) {
    return <div className="student-schedule-state" aria-live="polite"><span /><span /><span /></div>;
  }
  if (loadError || !schedule) {
    return (
      <div className="student-schedule-state is-error" role="alert">
        <strong>Your schedule is unavailable</strong>
        <p>{loadError || 'Please try again.'}</p>
        <button type="button" className="btn" onClick={onRetry}>Try again</button>
      </div>
    );
  }

  return (
    <div className="student-view student-view--schedule">
      <header className="student-page-head student-schedule-head">
        <div>
          <h1>My timetable</h1>
          <p>{LEAVE_NOTICE}</p>
        </div>
      </header>

      {schedule.summary.pendingPaymentLessons > 0 && (
        <div className="student-schedule-notice">
          <strong>Payment not confirmed for {schedule.summary.pendingPaymentLessons} lesson credit{schedule.summary.pendingPaymentLessons === 1 ? '' : 's'}</strong>
          <span>These credits become available after payment is confirmed.</span>
        </div>
      )}

      {schedule.summary.expiringLessons > 0 && schedule.summary.nextExpiryDate && (
        <div className="student-schedule-notice student-schedule-notice--expiry">
          <strong>{schedule.summary.expiringLessons} paid lesson{schedule.summary.expiringLessons === 1 ? '' : 's'} expiring soon</strong>
          <span>Use them by {formatSessionDateLabel(schedule.summary.nextExpiryDate)}.</span>
        </div>
      )}

      {makeupLessons.length > 0 && (
        <section className="student-makeup-queue" aria-labelledby="makeup-queue-title">
          <header>
            <div><span>Action needed</span><h2 id="makeup-queue-title">Arrange your make-up lessons</h2></div>
            <b>{makeupLessons.length}</b>
          </header>
          <div>
            {makeupLessons.map((session) => (
              <article key={session.lessonCreditId}>
                <div>
                  <strong>{session.courseCode}</strong>
                  <span>Missed {formatSessionDateLabel(session.date)}</span>
                  {session.creditExpiresOn && <small>Credit expires {formatSessionDateLabel(session.creditExpiresOn)}</small>}
                </div>
                {session.makeupRequestStatus === 'SUBMITTED' && session.makeupRequestId ? (
                  <div className="student-makeup-queue__pending">
                    <span>Awaiting review</span>
                    <small>Requested {session.makeupRequestedSessionDate ? formatSessionDateLabel(session.makeupRequestedSessionDate) : 'date'}</small>
                    <button type="button" disabled={requestActionId === session.makeupRequestId} onClick={() => void withdrawRequest(session)}>
                      {requestActionId === session.makeupRequestId ? 'Withdrawing…' : 'Withdraw request'}
                    </button>
                  </div>
                ) : (
                  <button type="button" className="btn btn--primary" onClick={() => setRequestingMakeup(session)}>Choose a date</button>
                )}
              </article>
            ))}
          </div>
          {requestError && <p className="field-error" role="alert">{requestError}</p>}
        </section>
      )}

      <section className="student-week-shell" aria-labelledby="student-week-title">
        <header className="student-week-toolbar">
          <div className="student-week-navigation">
            <div className="student-week-heading">
              <h2 id="student-week-title" aria-live="polite">{compactWeekRangeLabel(weekDates) || scheduleWeekRangeLabel(weekStart)}</h2>
              <div className="student-week-heading__meta">
                <span>{activeClassCount} scheduled class{activeClassCount === 1 ? '' : 'es'}</span>
                <button type="button" className="student-week-today" onClick={() => setWeekStart(scheduleWeekStart(today))}>This week</button>
              </div>
            </div>
            <div className="student-week-nav-buttons" role="group" aria-label="Choose timetable week">
              <button type="button" onClick={() => setWeekStart(addScheduleDays(weekStart, -7))} aria-label="Previous week"><IconChevronLeft /></button>
              <button type="button" onClick={() => setWeekStart(addScheduleDays(weekStart, 7))} aria-label="Next week"><IconChevronRight /></button>
            </div>
          </div>
          <div className="student-week-filters">
            {courses.length > 1 && (
              <label className="field student-schedule-course">
                <span>Class</span>
                <select value={course} onChange={(event) => chooseCourse(event.target.value)}>
                  <option value="all">All classes</option>
                  {courses.map((item) => <option value={item.id} key={item.id}>{item.label}</option>)}
                </select>
              </label>
            )}
            <label className="field student-week-date">
              <span>Jump to date</span>
              <input type="date" value={weekStart} onChange={(event) => event.target.value && setWeekStart(scheduleWeekStart(event.target.value))} />
            </label>
          </div>
        </header>

        <div className="student-week-summary" role="group" aria-label="Weekly payment coverage and remaining credits">
          <span className="student-week-summary__metric">
            <strong>{coveredThisWeek}</strong><small>Covered</small>
          </span>
          <span className={`student-week-summary__metric${dueThisWeek > 0 ? ' needs-attention' : ''}`}>
            <strong>{dueThisWeek}</strong><small>Payment due</small>
          </span>
          <span className="student-week-summary__metric">
            <strong>{schedule.summary.remainingLessons}</strong><small>Credits left</small>
          </span>
        </div>

        {weekSessions.length > 0 ? (
          <>
            <DesktopWeekTable dates={weekDates} sessions={weekSessions} today={today} now={now} onRequestLeave={onRequestLeave} />
            <MobileWeek dates={weekDates} sessions={weekSessions} today={today} now={now} onRequestLeave={onRequestLeave} />
          </>
        ) : (
          <div className="student-schedule-empty">
            <IconCalendar />
            <strong>No classes this week</strong>
            <p>Choose another week or use “This week” to return to the current timetable.</p>
          </div>
        )}
      </section>

      {requestingMakeup && (
        <MakeupRequestModal
          studentId={schedule.studentId}
          session={requestingMakeup}
          onClose={() => setRequestingMakeup(null)}
          onSubmitted={() => { setRequestingMakeup(null); onRetry(); }}
        />
      )}
    </div>
  );
}
