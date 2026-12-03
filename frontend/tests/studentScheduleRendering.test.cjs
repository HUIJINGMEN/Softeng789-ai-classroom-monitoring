const assert = require('node:assert/strict');
const test = require('node:test');
const path = require('node:path');
const Module = require('node:module');
const { buildSync } = require('esbuild');

const bundle = buildSync({
  stdin: {
    contents: `
      import {renderToStaticMarkup} from 'react-dom/server';
      import Schedule from './src/components/student/StudentScheduleView';
      import ContactSchoolModal from './src/components/student/ContactSchoolModal';
      export {lessonAttendance, lessonOutcome, lessonPaymentCoverage} from './src/components/student/studentScheduleStatus';
      export {leaveRequestState} from './src/components/student/studentLeavePolicy';
      export {formatIsoDateInAuckland} from './src/lib/sessionTime';
      export const render = (schedule) =>
        renderToStaticMarkup(<Schedule schedule={schedule} loading={false} loadError="" onRetry={() => {}} onRequestLeave={() => {}} />);
      export const renderLeaveForm = (schedule, sessionId) =>
        renderToStaticMarkup(<ContactSchoolModal user={{id:'student',name:'Example student',email:'student@example.test'}} profile={null}
          schedule={schedule} preset={{type:'LEAVE',sessionId}} onClose={() => {}} />);
    `,
    resolveDir: path.join(__dirname, '..'),
    loader: 'tsx'
  },
  bundle: true,
  platform: 'node',
  format: 'cjs',
  jsx: 'automatic',
  write: false,
  external: ['react', 'react-dom', 'react-dom/server', 'react/jsx-runtime']
});
const compiled = new Module(__filename, module);
compiled.filename = __filename;
compiled.paths = module.paths;
compiled._compile(bundle.outputFiles[0].text, __filename);
const { render, renderLeaveForm, lessonAttendance, lessonOutcome, lessonPaymentCoverage, leaveRequestState, formatIsoDateInAuckland } = compiled.exports;

const now = Date.now();
const date = formatIsoDateInAuckland(new Date(now));
const lesson = {
  id: 'lesson-1',
  date,
  status: 'COMPLETED',
  courseOfferingId: 'offering',
  courseName: 'Studio art',
  courseCode: 'ART 101',
  startTime: `${date}T00:00:00Z`,
  endTime: `${date}T01:00:00Z`,
  attendanceStatus: 'UNKNOWN',
  coverageStatus: 'UNCOVERED',
  room: 'Studio 1'
};

test('desktop and mobile show a read-only attendance tile with a separate outcome strip', () => {
  const html = render({
    studentId: 'student',
    summary: { remainingLessons: 2, pendingPaymentLessons: 0, expiringLessons: 0 },
    sessions: [{
      ...lesson, attendanceStatus: 'PRESENT', coverageStatus: 'UNPAID_ATTENDANCE', paymentCoverage: 'PAYMENT_DUE'
    }, {
      ...lesson, id: 'lesson-2', attendanceStatus: 'ABSENT', coverageStatus: 'COUNTED_ABSENCE', paymentCoverage: 'COVERED'
    }, {
      ...lesson, id: 'lesson-3', paymentCoverage: 'PAYMENT_UNDER_REVIEW'
    }]
  });
  for (const [tone, attendance, footer, outcome] of [
    ['present', 'Present', 'due', 'Payment due'],
    ['absent', 'Absent', 'charged', 'Absence counted'],
    ['unknown', 'Not recorded', 'review', 'Under review']
  ]) {
    const pair = new RegExp(`<div class="lesson-cell lesson-cell--${tone} student-lesson-result">.*?<span class="sr-only">Attendance: </span>${attendance}</strong></div><div class="student-lesson-result__footer is-${footer}"><span class="sr-only">[^<]+</span>${outcome}</div>`, 'g');
    assert.equal([...html.matchAll(pair)].length, 2, `${attendance} / ${outcome}`);
  }
  assert.match(html, /<strong>1<\/strong><small>Payment due<\/small>/);
  assert.match(html, /<colgroup><col class="student-week-table__time-column"\/><col span="7"\/><\/colgroup>/);
  assert.match(html, /<div class="student-week-no-class"><span>No class<\/span><\/div>/);
  assert.match(html, /Payment covered\. Lesson credit: /);
  assert.doesNotMatch(html, /Record attendance/);
});

test('an unrecorded past lesson is not an absence and a legacy response is not payment due', () => {
  assert.equal(lessonAttendance(lesson, now).label, 'Not recorded');
  assert.equal(lessonAttendance({ ...lesson, status: 'ACTIVE' }, now).label, 'Class in progress');
  assert.equal(lessonAttendance({ ...lesson, status: 'SCHEDULED', startTime: new Date(now + 30_000).toISOString() }, now).label, 'Upcoming');
  assert.equal(lessonPaymentCoverage({ ...lesson, coverageStatus: 'UNPAID_ATTENDANCE' }), 'NOT_CONFIRMED');
  assert.equal(lessonPaymentCoverage({ ...lesson, coverageStatus: 'USED' }), 'COVERED');
  assert.equal(lessonPaymentCoverage({ ...lesson, status: 'CANCELLED', paymentCoverage: 'PAYMENT_DUE' }), 'NOT_REQUIRED');
});

test('a class in progress uses a clock without claiming an attendance result', () => {
  const active = { ...lesson, status: 'ACTIVE', paymentCoverage: 'PAYMENT_DUE' };
  const html = render({
    studentId: 'student',
    summary: { remainingLessons: 0, pendingPaymentLessons: 0, expiringLessons: 0 },
    sessions: [active, { ...active, id: 'attended', attendanceStatus: 'PRESENT' }]
  });
  const live = /<div class="student-lesson-result__main"><svg class="student-lesson-result__clock".*?<\/svg><strong>Class in progress<\/strong><\/div><div class="student-lesson-result__footer is-due">/g;
  assert.equal([...html.matchAll(live)].length, 2);
  assert.equal([...html.matchAll(/<span class="sr-only">Attendance: <\/span>Present/g)].length, 2);
  assert.equal(lessonAttendance({ ...active, attendanceStatus: 'LATE' }, now).label, 'Late');
});

test('approved sick leave keeps its own status, and an unresolved payment takes precedence over a credit result', () => {
  const sick = { ...lesson, leaveRequestStatus: 'APPROVED', leaveReason: 'ILLNESS' };
  assert.equal(lessonAttendance({ ...sick, attendanceStatus: 'ABSENT' }, now).label, 'Sick leave');
  assert.equal(lessonAttendance({ ...sick, attendanceStatus: 'PRESENT' }, now).label, 'Present');
  assert.equal(lessonAttendance(sick, now).label, 'Not recorded');
  const makeUp = { ...sick, coverageStatus: 'MAKEUP_SCHEDULED', paymentCoverage: 'COVERED' };
  assert.equal(lessonOutcome(makeUp).footer.label, 'Make-up booked');
  const reversed = lessonOutcome({ ...makeUp, paymentCoverage: 'PAYMENT_DUE' });
  assert.equal(reversed.footer.label, 'Payment due');
  assert.equal(reversed.creditNote, 'Make-up booked');
});

test('the upcoming tile places the leave action beside its status and keeps the payment strip', () => {
  const upcoming = { ...lesson, id: 'upcoming', status: 'SCHEDULED', startTime: new Date(now + 72 * 3_600_000).toISOString() };
  const html = render({
    studentId: 'student',
    summary: { remainingLessons: 0, pendingPaymentLessons: 0, expiringLessons: 0 },
    sessions: [
      { ...upcoming, paymentCoverage: 'PAYMENT_DUE' },
      lesson,
      { ...upcoming, id: 'leave-closed', startTime: new Date(now + 60_000).toISOString() },
      { ...upcoming, id: 'leave-pending', leaveRequestStatus: 'SUBMITTED' }
    ]
  });
  const actions = [...html.matchAll(/<div class="student-lesson-result__main has-leave-action"><strong>.*?Upcoming<\/strong><button[^>]+aria-label="Request leave"[^>]*>(Leave|Request leave)<\/button><\/div><div class="student-lesson-result__footer is-due">/g)];
  assert.deepEqual(actions.map((match) => match[1]), ['Leave', 'Request leave']);
  assert.doesNotMatch(html, /student-week-lesson__action|student-request-leave/);
  assert.match(html, /Leave requested/);
  assert.equal([...html.matchAll(/>\s*Leave closed\s*<\/span>/g)].length, 2);
});

test('leave is open at exactly 48 hours and closed even a millisecond later', () => {
  const start = Date.parse('2026-09-27T01:00:00Z');
  const scheduled = { ...lesson, status: 'SCHEDULED', startTime: new Date(start).toISOString() };
  const deadline = start - 48 * 3_600_000;
  assert.equal(leaveRequestState(scheduled, deadline - 1), 'open');
  assert.equal(leaveRequestState(scheduled, deadline), 'open');
  assert.equal(leaveRequestState(scheduled, deadline + 1), 'closed');
  assert.equal(leaveRequestState({ ...scheduled, status: 'CANCELLED' }, deadline), 'unavailable');
  assert.equal(leaveRequestState({ ...scheduled, leaveRequestStatus: 'APPROVED' }, deadline), 'unavailable');
});

test('Contact school lists only eligible lessons and explains an expired selection', () => {
  const upcoming = {
    ...lesson, status: 'SCHEDULED',
    id: 'eligible', startTime: new Date(now + 72 * 3_600_000).toISOString()
  };
  const expired = { ...upcoming, id: 'expired', startTime: new Date(now + 24 * 3_600_000).toISOString() };
  const schedule = { studentId: 'student', sessions: [upcoming, expired] };
  const html = renderLeaveForm(schedule);
  assert.match(html, /at least 48 hours/);
  assert.match(html, /<option value="eligible">/);
  assert.doesNotMatch(html, /<option value="expired"/);
  assert.match(renderLeaveForm(schedule, 'eligible'), /Request by .*\(Auckland time\)/);
  assert.match(renderLeaveForm(schedule, 'expired'), /Leave closed at .*\(Auckland time\)/);
});

test('the agenda presents lessons in time order and the week controls have accessible names', () => {
  const html = render({
    studentId: 'student',
    summary: { remainingLessons: 0, pendingPaymentLessons: 0, expiringLessons: 0 },
    sessions: [
      { ...lesson, courseCode: 'ART 102', courseOfferingId: 'later', startTime: `${date}T02:00:00Z`, endTime: `${date}T03:00:00Z` },
      { ...lesson, id: 'earlier', courseCode: 'ART 101' }
    ]
  });
  const agenda = html.split('class="student-mobile-week"')[1];
  assert.ok(agenda.indexOf('ART 101') < agenda.indexOf('ART 102'));
  assert.match(html, /<fieldset class="student-week-nav-buttons" aria-label="Choose timetable week">/);
  assert.match(html, /aria-label="Previous week"/);
  assert.match(html, /aria-label="Next week"/);
  assert.match(html, /aria-label="Weekly timetable grid" tabindex="0"/);
});
