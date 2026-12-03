import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import AttendanceCorrectionModal from '../components/AttendanceCorrectionModal';
import DemoCoach from '../components/DemoCoach';
import EvidenceModal from '../components/EvidenceModal';
import Header from '../components/Header';
import ReportLevelTabs, { type ReportLevel } from '../components/ReportLevelTabs';
import { buildConsoleNavigation, consoleAppClassName } from '../features/console-shell';
import Sidebar from '../components/Sidebar';
import Toast from '../components/Toast';
import { AdminAssistant } from '../features/admin-assistant';
import TeacherCaptureFlow from '../components/mobile/TeacherCaptureFlow';
import MobileConsoleChrome from '../components/mobile/MobileConsoleChrome';
import { AttendanceCaptureDialog } from '../features/photo-attendance';
import { KioskReviewPage, useKioskReviewCount } from '../features/kiosk-review';
import { useConsole } from '../hooks/useConsole';
import { initials } from '../lib/format';
import { sessionRoomLabel } from '../lib/classroomApi';
import { sessionDisplayName } from '../lib/eventDisplay';
import { apiMessage } from '../lib/apiClient';
import { listFeedbackClasses, type FeedbackClassOption } from '../lib/progressReportApi';
import type { AuthUser, Page } from '../types';

const Achievements = lazy(() => import('./Achievements'));
const AdminCampuses = lazy(() => import('./AdminCampuses'));
const AdminClasses = lazy(() => import('./AdminClasses'));
const AdminDashboard = lazy(() => import('./AdminDashboard'));
const AdminHealthAlerts = lazy(() => import('./AdminHealthAlerts'));
const AdminPayments = lazy(() => import('./AdminPayments'));
const AdminRegistrations = lazy(() => import('./AdminRegistrations'));
const AdminRequests = lazy(() => import('./AdminRequests'));
const AdminStaff = lazy(() => import('./AdminStaff'));
const Attendance = lazy(() => import('./Attendance'));
const Dashboard = lazy(() => import('./Dashboard'));
const Events = lazy(() => import('./Events'));
const HealthAlerts = lazy(() => import('./HealthAlerts'));
const LiveMonitoring = lazy(() => import('./LiveMonitoring'));
const MyClasses = lazy(() => import('./MyClasses'));
const Reports = lazy(() => import('./Reports'));
const SessionDetail = lazy(() => import('./SessionDetail'));
const Settings = lazy(() => import('./Settings'));
const Students = lazy(() => import('./Students'));
const KioskLaunchPage = lazy(() => import('../features/entrance-kiosk').then(module => ({ default: module.KioskLaunchPage })));

const PAGE_META: Record<Page, { title: string; subtitle: string }> = {
  dashboard: { title: 'Dashboard', subtitle: 'Teaching activity, attendance and review priorities' },
  live: { title: 'Live Monitoring', subtitle: 'Prototype using simulated data' },
  attendance: {
    title: 'Attendance',
    subtitle: 'Create and open classroom sessions'
  },
  'session-detail': {
    title: 'Session Attendance',
    subtitle: 'Attendance records for the selected classroom session.'
  },
  students: { title: 'Students', subtitle: 'Student records, enrolment and classroom history' },
  achievements: { title: 'Achievements', subtitle: 'Review student responses and record completed work' },
  events: { title: 'AI Events', subtitle: 'Candidate observations awaiting teacher review' },
  reports: { title: 'Reports', subtitle: 'Confirmed and corrected results only' },
  settings: { title: 'Settings', subtitle: 'Detection thresholds, retention and privacy' },
  staff: { title: 'Staff', subtitle: 'Manage teacher and admin accounts' },
  classes: { title: 'Classes', subtitle: 'Create classes, assign teachers and students' },
  campuses: { title: 'Campuses', subtitle: 'Manage campuses and their rooms' },
  registrations: { title: 'Registrations', subtitle: 'Review and approve student sign-ups' },
  requests: { title: 'Requests', subtitle: 'Review questions and requests from students and parents' },
  payments: { title: 'Payments', subtitle: 'Issue student payment requests and track account status' },
  'health-alerts': { title: 'Health Alerts', subtitle: 'AI-detected and teacher-reported student health incidents' },
  kiosk: { title: 'Entrance Kiosk', subtitle: 'Let students check themselves in at the door' },
  'kiosk-reviews': { title: 'Kiosk Reviews', subtitle: 'Kiosk check-ins that need an administrator to look' }
};

interface Props {
  readonly user: AuthUser;
  readonly onLogout: () => void;
  /** Re-reads the account after this browser was turned into an entrance kiosk. */
  readonly onSessionChanged: () => Promise<void>;
}

function resolvePageMeta(c: ReturnType<typeof useConsole>, isAdmin: boolean) {
  if (c.page === 'session-detail') {
    return {
      title: `${c.activeSession.course} attendance`,
      subtitle: `${c.activeSession.dateLabel} · ${c.activeSession.time} · ${sessionRoomLabel(c.activeSession)}`
    };
  }
  if (isAdmin && c.page === 'dashboard') {
    return { title: 'Dashboard', subtitle: 'System-wide overview across every class and teacher' };
  }
  if (isAdmin && c.page === 'health-alerts') {
    return { title: 'Health Alerts', subtitle: 'System-wide oversight across every class and teacher' };
  }
  if (c.page === 'classes' && c.classDetailTitle) {
    return { title: c.classDetailTitle, subtitle: `Classes / ${c.classDetailTitle}` };
  }
  if (!isAdmin && c.page === 'classes') {
    return { title: 'Classes', subtitle: 'Classes you teach, their rosters and sessions' };
  }
  if (c.page === 'students' && c.profileId) {
    return { title: 'Student Profile', subtitle: 'Academic, attendance and classroom record' };
  }
  return PAGE_META[c.page];
}

export default function TeacherApp({ user, onLogout, onSessionChanged }: Props) {
  const c = useConsole();
  const isAdmin = user.role === 'admin';
  const kioskReviews = useKioskReviewCount(isAdmin);
  const [reportLevel, setReportLevel] = useState<ReportLevel>('overview');
  const [feedbackClasses, setFeedbackClasses] = useState<FeedbackClassOption[]>([]);
  const [captureFile, setCaptureFile] = useState<File | null>(null);
  const [attendanceCaptureOpen, setAttendanceCaptureOpen] = useState(false);
  const [preferredClassId, setPreferredClassId] = useState(
    () => window.localStorage.getItem('teacher-mobile-feedback-class') ?? ''
  );
  const meta = resolvePageMeta(c, isAdmin);
  const currentNavigationPage = c.page === 'session-detail'
    ? c.sessionDetailOrigin?.page ?? 'attendance'
    : c.page;
  // A Teacher's badges are scoped to whatever single session they've currently got selected —
  // that's meaningful for them (it's the class they're looking at). An Admin isn't looking at any
  // one session in particular, so the same per-session numbers would just be whatever session
  // happens to be selected in shared state, not anything real about the system. Admin gets
  // system-wide equivalents instead: sessions running today, and the whole review backlog.
  const navEntries = buildConsoleNavigation(c, isAdmin, undefined, kioskReviews.count);

  useEffect(() => {
    if (isAdmin) return;
    let cancelled = false;
    listFeedbackClasses()
      .then((options) => {
        if (cancelled) return;
        setFeedbackClasses(options);
        setPreferredClassId((current) => {
          if (options.some((option) => option.courseOfferingId === current)) return current;
          return options[0]?.courseOfferingId ?? '';
        });
      })
      .catch((error) => {
        if (!cancelled) c.showToast(`Quick feedback could not load: ${apiMessage(error)}`);
      });
    return () => { cancelled = true; };
  }, [isAdmin]);

  const navigate = useCallback((page: Page) => {
    c.setPage(page);
    c.setProfileId(null);
    c.setClassFocusId(null);
    c.setClassDetailTitle(null);
    c.setClassDetailSection(null);
    c.setSessionDetailOrigin(null);
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, [
    c.setClassDetailSection,
    c.setClassDetailTitle,
    c.setClassFocusId,
    c.setPage,
    c.setProfileId,
    c.setSessionDetailOrigin
  ]);

  // Reports are Admin-only (role access map). A teacher who reaches the page by any route goes home.
  useEffect(() => {
    if (!isAdmin && c.page === 'reports') navigate('dashboard');
  }, [c.page, isAdmin, navigate]);

  const rememberFeedbackClass = useCallback((id: string) => {
    setPreferredClassId(id);
    window.localStorage.setItem('teacher-mobile-feedback-class', id);
  }, []);

  const modalEvent = c.modalId ? c.events.find((event) => event.id === c.modalId) : null;
  const correctStudent = c.correctRowId
    ? c.students.find(
        (student) => student.id === c.correctRowId || student.recordId === c.correctRowId
      )
    : null;

  return (
    <div className={consoleAppClassName(c.page, isAdmin, reportLevel)}>
      <a className="skip-link" href="#main-content">
        Skip to main content
      </a>
      <Sidebar
        current={currentNavigationPage}
        entries={navEntries}
        subtitle={isAdmin ? 'Admin Console' : 'Teacher Console'}
        onNavigate={navigate}
      />

      <main className="main" id="main-content" tabIndex={-1}>
        <MobileConsoleChrome
            role={isAdmin ? 'admin' : 'teacher'}
            current={currentNavigationPage}
            title={meta.title}
            userName={user.name}
            userInitials={initials(user.name)}
            theme={c.theme}
            entries={navEntries}
            onNavigate={navigate}
            onCapture={isAdmin ? undefined : setCaptureFile}
            onAttendanceCapture={isAdmin ? undefined : () => { setAttendanceCaptureOpen(true); void c.refreshSessions(); }}
            onToggleTheme={() => c.setTheme(c.theme === 'light' ? 'dark' : 'light')}
            onLogout={onLogout}
          />
        <Header
          title={meta.title}
          subtitle={meta.subtitle}
          session={isAdmin ? undefined : c.activeSession}
          theme={c.theme}
          onToggleTheme={() => c.setTheme(c.theme === 'light' ? 'dark' : 'light')}
          onStartDemo={c.startDemo}
          userName={user.name}
          userInitials={initials(user.name)}
          onLogout={onLogout}
          secondaryNavigation={
            c.page === 'reports' && isAdmin ? (
              <ReportLevelTabs
                level={reportLevel}
                onChange={(nextLevel) => {
                  setReportLevel(nextLevel);
                  window.scrollTo({ top: 0, behavior: 'auto' });
                }}
              />
            ) : undefined
          }
        />

        <Suspense fallback={<output className="empty-state">Loading workspace…</output>}>
          <div className="page">
            {c.page === 'dashboard' && (isAdmin ? <AdminDashboard console={c} /> : <Dashboard console={c} />)}
            {c.page === 'live' && <LiveMonitoring console={c} />}
            {c.page === 'attendance' && <Attendance console={c} />}
            {c.page === 'session-detail' && <SessionDetail console={c} />}
            {c.page === 'students' && <Students console={c} isAdmin={isAdmin} />}
            {c.page === 'achievements' && <Achievements console={c} isAdmin={isAdmin} />}
            {c.page === 'events' && <Events console={c} isAdmin={isAdmin} />}
            {c.page === 'health-alerts' &&
              (isAdmin ? <AdminHealthAlerts console={c} /> : <HealthAlerts console={c} />)}
            {c.page === 'reports' && isAdmin && (
              <Reports
                console={c}
                isAdmin={isAdmin}
                level={reportLevel}
                onLevelChange={(nextLevel) => {
                  setReportLevel(nextLevel);
                  window.scrollTo({ top: 0, behavior: 'auto' });
                }}
              />
            )}
            {c.page === 'settings' && <Settings console={c} />}
            {c.page === 'staff' && isAdmin && <AdminStaff console={c} currentUserId={user.id} />}
            {c.page === 'campuses' && isAdmin && <AdminCampuses console={c} />}
            {c.page === 'classes' && (isAdmin ? <AdminClasses console={c} /> : <MyClasses console={c} />)}
            {c.page === 'registrations' && isAdmin && <AdminRegistrations />}
            {c.page === 'requests' && isAdmin && <AdminRequests />}
            {c.page === 'payments' && isAdmin && (
              <AdminPayments
                initialAccountFocusId={c.paymentAccountFocusId ?? ''}
                onInitialAccountFocusConsumed={() => c.setPaymentAccountFocusId(null)}
              />
            )}
            {c.page === 'kiosk' && <KioskLaunchPage onKioskStarted={onSessionChanged} />}
            {c.page === 'kiosk-reviews' && isAdmin && (
              <KioskReviewPage
                onChanged={() => void kioskReviews.refresh()}
                onOpenSession={(sessionId) => {
                  if (c.sessions.some(session => session.id === sessionId)) {
                    c.openSessionDetail(sessionId, { page: 'kiosk-reviews', label: 'Kiosk Reviews' });
                  } else {
                    navigate('attendance');
                    void c.refreshSessions();
                    c.showToast('That session is not loaded yet. Find it in Attendance.');
                  }
                }}
              />
            )}
          </div>
        </Suspense>
      </main>

      {modalEvent && (
        <EvidenceModal
          event={modalEvent}
          students={c.students}
          sessions={c.sessions}
          pendingCount={
            c.events.filter(
              (event) =>
                event.sessionId === modalEvent.sessionId && event.status === 'Pending Review'
            ).length
          }
          correcting={c.correcting}
          onToggleCorrecting={() => c.setCorrecting(!c.correcting)}
          onConfirm={() => {
            c.setEventStatus(modalEvent.id, 'Confirmed');
            c.goToNextPending(modalEvent.id, true);
          }}
          onReject={() => {
            c.setEventStatus(modalEvent.id, 'Rejected');
            c.goToNextPending(modalEvent.id, true);
          }}
          onCorrect={(type) =>
            c.setEventStatus(modalEvent.id, 'Corrected', {
              type,
              correctedFrom: modalEvent.correctedFrom ?? modalEvent.type
            })
          }
          onNext={() => c.goToNextPending(modalEvent.id)}
          onClose={() => {
            c.setModalId(null);
            c.setCorrecting(false);
          }}
        />
      )}

      {correctStudent && (
        <AttendanceCorrectionModal
          student={correctStudent}
          sessionLabel={sessionDisplayName(c.activeSession)}
          current={c.attendanceStatusFor(correctStudent.recordId ?? correctStudent.id)}
          onPick={(status) => c.correctAttendance(correctStudent.recordId ?? correctStudent.id, status)}
          onClose={() => c.setCorrectRowId(null)}
        />
      )}

      <DemoCoach
        step={c.demoStep}
        steps={c.demoSteps}
        onNext={c.nextDemoStep}
        onPrev={c.prevDemoStep}
        onExit={c.exitDemo}
      />

      <Toast message={c.toast} />

      {isAdmin && <AdminAssistant key={user.id} onSource={(source) => {
        if (source.type === 'PAYMENTS') {
          navigate('payments');
          c.setPaymentAccountFocusId(source.id);
        } else if (source.type === 'STUDENT') {
          navigate('students');
          c.setProfileId(source.id);
        } else if (c.sessions.some(session => session.id === source.id)) {
          c.openSessionDetail(source.id, { page: 'attendance', label: 'Attendance' });
        } else {
          navigate('attendance');
          void c.refreshSessions();
          c.showToast('Refreshing lesson records. Reopen the assistant and select the source again.');
        }
      }} />}

      {!isAdmin && attendanceCaptureOpen && <AttendanceCaptureDialog sessions={c.sessions} loading={c.loading} error={c.sessionsError}
        onClose={() => setAttendanceCaptureOpen(false)}
        onManualAttendance={sessionId => { setAttendanceCaptureOpen(false); c.openSessionDetail(sessionId, { page: 'attendance', label: 'Attendance' }); }}
        onSaved={async sessionId => { c.showToast('Photo attendance saved.'); if (c.sessionId === sessionId) await c.refreshAttendance(sessionId); }} />}

      {!isAdmin && captureFile && (
        <TeacherCaptureFlow
          initialFile={captureFile}
          classes={feedbackClasses}
          defaultClassId={preferredClassId}
          onClassSelected={rememberFeedbackClass}
          onClose={() => setCaptureFile(null)}
          onSaved={(studentName) => {
            setCaptureFile(null);
            c.showToast(`Feedback added for ${studentName}.`);
          }}
        />
      )}
    </div>
  );
}
