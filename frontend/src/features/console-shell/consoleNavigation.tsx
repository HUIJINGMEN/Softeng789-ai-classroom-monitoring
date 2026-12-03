import type { Console } from '../../hooks/useConsole';
import type { NavEntry } from '../../components/Sidebar';
import { formatIsoDateInAuckland } from '../../lib/sessionTime';
import {
  IconActivity,
  IconAward,
  IconBarChart,
  IconBuilding,
  IconClipboardCheck,
  IconGraduationCap,
  IconHeartPulse,
  IconHome,
  IconKiosk,
  IconMonitor,
  IconMessageSquare,
  IconScanReview,
  IconSettings,
  IconUser,
  IconUserPlus,
  IconUsers,
  IconWallet
} from '../../components/icons';

type NavigationState = Pick<
  Console,
  | 'events'
  | 'sessionId'
  | 'sessions'
  | 'students'
  | 'pendingAccomplishmentReviewCount'
  | 'monitor'
  | 'counts'
  | 'awaitingReviewCount'
>;

/** "1 session" / "2 sessions". */
const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? '' : 's'}`;
/** A badge shows only when something is waiting. */
const badge = (count: number) => (count > 0 ? String(count) : undefined);

/** Open kiosk check-ins as a badge, capped at 99+. */
function kioskBadge(count: number) {
  const open = Number.isFinite(count) && count > 0 ? Math.floor(count) : 0;
  return { open, label: open > 99 ? '99+' : badge(open) };
}

/** Admins see today's sessions across the school; teachers see the students in their selected session. */
function attendanceEntry(c: NavigationState, isAdmin: boolean, todayIso: string): NavEntry {
  const entry: NavEntry = { page: 'attendance', label: 'Attendance', icon: <IconClipboardCheck /> };
  if (!isAdmin) {
    return { ...entry, count: String(c.counts.total), countLabel: `${c.counts.total} students in the selected session` };
  }
  const sessionsTodayCount = c.sessions.filter(
    (session) => session.date === todayIso && session.status !== 'Cancelled'
  ).length;
  return { ...entry, count: badge(sessionsTodayCount), countLabel: `${plural(sessionsTodayCount, 'session')} today` };
}

/** Role-scoped navigation badges. Accept a date for deterministic tests; no fetching or writes.
 *  `kioskReviewOpenCount` is fetched by the caller (admin only) and only rendered here. */
export function buildConsoleNavigation(
  c: NavigationState,
  isAdmin: boolean,
  todayIso = formatIsoDateInAuckland(new Date()),
  kioskReviewOpenCount = 0
): NavEntry[] {
  const pendingEventCount = c.events.filter(
    (event) => event.status === 'Pending Review' && (isAdmin || event.sessionId === c.sessionId)
  ).length;

  const navDashboard: NavEntry = { page: 'dashboard', label: 'Dashboard', icon: <IconHome /> };
  const navClasses: NavEntry = { page: 'classes', label: 'Classes', icon: <IconGraduationCap /> };
  const navStudents: NavEntry = {
    page: 'students',
    label: 'Students',
    icon: <IconUsers />,
    count: String(c.students.length),
    countLabel: `${c.students.length} student records`
  };
  const navStaff: NavEntry = { page: 'staff', label: 'Staff', icon: <IconUser /> };
  const navAchievements: NavEntry = {
    page: 'achievements',
    label: 'Achievements',
    icon: <IconAward />,
    count: badge(c.pendingAccomplishmentReviewCount),
    countLabel: `${plural(c.pendingAccomplishmentReviewCount, 'student change request')} need review`,
    urgent: c.pendingAccomplishmentReviewCount > 0
  };
  const navCampuses: NavEntry = { page: 'campuses', label: 'Campuses', icon: <IconBuilding /> };
  const navLive: NavEntry = {
    page: 'live',
    label: 'Live Monitoring',
    icon: <IconMonitor />,
    count: c.monitor === 'running' ? 'ON' : undefined,
    countLabel: 'Live monitoring is running'
  };
  const navAttendance = attendanceEntry(c, isAdmin, todayIso);
  const navEvents: NavEntry = {
    page: 'events',
    label: 'AI Events',
    icon: <IconActivity />,
    count: badge(pendingEventCount),
    countLabel: isAdmin
      ? `${pendingEventCount} candidate events pending review across all sessions`
      : `${pendingEventCount} candidate events pending teacher review`
  };
  const navReports: NavEntry = { page: 'reports', label: 'Reports', icon: <IconBarChart /> };
  const navHealthAlerts: NavEntry = {
    page: 'health-alerts',
    label: 'Health Alerts',
    icon: <IconHeartPulse />,
    count: badge(c.awaitingReviewCount),
    countLabel: `${plural(c.awaitingReviewCount, 'health alert')} awaiting review`,
    urgent: c.awaitingReviewCount > 0
  };
  const navRegistrations: NavEntry = {
    page: 'registrations',
    label: 'Registrations',
    icon: <IconUserPlus />
  };
  const navRequests: NavEntry = { page: 'requests', label: 'Requests', icon: <IconMessageSquare /> };
  const navPayments: NavEntry = { page: 'payments', label: 'Payments', icon: <IconWallet /> };
  const navSettings: NavEntry = { page: 'settings', label: 'Settings', icon: <IconSettings /> };
  const navKiosk: NavEntry = { page: 'kiosk', label: 'Entrance Kiosk', icon: <IconKiosk /> };
  const kioskReviews = kioskBadge(kioskReviewOpenCount);
  const navKioskReviews: NavEntry = {
    page: 'kiosk-reviews',
    label: 'Kiosk Reviews',
    icon: <IconScanReview />,
    count: kioskReviews.label,
    countLabel: `${plural(kioskReviews.open, 'kiosk check-in')} awaiting review`,
    urgent: kioskReviews.open > 0
  };

  // Admin's order mirrors the reference layout (classes/people first, then day-to-day
  // monitoring, then account-level pages) — the teacher list keeps its original order since
  // that wasn't part of what changed.
  const navEntries: NavEntry[] = isAdmin
    ? [
        navDashboard,
        navClasses,
        navStudents,
        navAchievements,
        navStaff,
        navCampuses,
        navLive,
        navAttendance,
        navKiosk,
        navEvents,
        navHealthAlerts,
        navKioskReviews,
        navReports,
        navRequests,
        navPayments,
        navRegistrations,
        navSettings
      ]
    : [
        navDashboard,
        navClasses,
        navLive,
        navAttendance,
        navKiosk,
        navStudents,
        navAchievements,
        navEvents,
        navHealthAlerts,
        // No Reports entry: reports are Admin-only (role access map).
        navSettings
      ];
  return navEntries;
}
