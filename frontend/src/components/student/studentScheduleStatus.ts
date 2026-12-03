import type { StudentSchedulePaymentCoverage, StudentScheduleSession } from '../../lib/studentPortalApi';

type AttendanceTone = 'present' | 'late' | 'absent' | 'sick' | 'leave' | 'unknown' | 'upcoming' | 'in-progress' | 'cancelled';
type OutcomeTone = 'covered' | 'due' | 'uncovered' | 'review' | 'makeup' | 'charged' | 'neutral';
interface LessonStatus<T extends string> {
  label: string;
  tone: T;
}

export function lessonAttendance(session: StudentScheduleSession, now: number): LessonStatus<AttendanceTone> {
  if (session.status === 'CANCELLED') return { label: 'Cancelled', tone: 'cancelled' };
  switch (session.attendanceStatus) {
    case 'PRESENT': return { label: 'Present', tone: 'present' };
    case 'LATE': return { label: 'Late', tone: 'late' };
    case 'ABSENT':
      if (session.leaveRequestStatus === 'APPROVED') {
        return session.leaveReason === 'ILLNESS'
          ? { label: 'Sick leave', tone: 'sick' }
          : { label: 'Approved leave', tone: 'leave' };
      }
      return { label: 'Absent', tone: 'absent' };
    default:
      if (session.status === 'ACTIVE') return { label: 'Class in progress', tone: 'in-progress' };
      if (session.status === 'SCHEDULED' && Date.parse(session.startTime) > now) {
        return { label: 'Upcoming', tone: 'upcoming' };
      }
      return { label: 'Not recorded', tone: 'unknown' };
  }
}

export function lessonPaymentCoverage(session: StudentScheduleSession): StudentSchedulePaymentCoverage | 'NOT_CONFIRMED' {
  if (session.status === 'CANCELLED') return 'NOT_REQUIRED';
  if (session.paymentCoverage) return session.paymentCoverage;
  // Older servers only report coverage confirmed through allocated package credits.
  switch (session.coverageStatus) {
    case 'COVERED':
    case 'USED':
    case 'COUNTED_ABSENCE':
    case 'MAKEUP_DUE':
    case 'MAKEUP_SCHEDULED':
      return 'COVERED';
    default:
      return 'NOT_CONFIRMED';
  }
}

const PAYMENT_STATUS: Record<ReturnType<typeof lessonPaymentCoverage>, LessonStatus<OutcomeTone>> = {
  COVERED: { label: 'Covered', tone: 'covered' },
  PAYMENT_DUE: { label: 'Payment due', tone: 'due' },
  PAYMENT_UNDER_REVIEW: { label: 'Under review', tone: 'review' },
  NOT_COVERED: { label: 'Not covered', tone: 'uncovered' },
  NOT_CONFIRMED: { label: 'Not confirmed', tone: 'neutral' },
  NOT_REQUIRED: { label: 'Not required', tone: 'neutral' }
};

function lessonCreditOutcome(session: StudentScheduleSession): LessonStatus<OutcomeTone> | undefined {
  if (session.status === 'CANCELLED') return undefined;
  switch (session.coverageStatus) {
    case 'USED': return { label: 'Credit used', tone: 'covered' };
    case 'COUNTED_ABSENCE': return { label: 'Absence counted', tone: 'charged' };
    case 'MAKEUP_DUE':
      return { label: session.makeupRequestStatus === 'SUBMITTED' ? 'Make-up requested' : 'Make-up available', tone: 'makeup' };
    case 'MAKEUP_SCHEDULED': return { label: 'Make-up booked', tone: 'makeup' };
    default: return undefined;
  }
}

export function lessonOutcome(session: StudentScheduleSession) {
  const payment = lessonPaymentCoverage(session);
  const credit = lessonCreditOutcome(session);
  const showsCredit = payment === 'COVERED' && credit != null;
  return {
    footer: showsCredit ? credit : PAYMENT_STATUS[payment],
    showsCredit,
    creditNote: !showsCredit ? credit?.label : undefined,
    attention: payment === 'PAYMENT_DUE' || payment === 'NOT_COVERED'
  };
}
