import { TeacherLiveVideo } from '../features/live-video';
import { TeacherObservationsPanel } from '../features/webcam-events';
import LessonClipAnalysis from '../features/clip-analysis/LessonClipAnalysis';
import { useMemo, useState } from 'react';
import BackButton from '../components/BackButton';
import SearchField from '../components/SearchField';
import { sessionRoomLabel } from '../lib/classroomApi';
import { statusClass } from '../lib/format';
import { studentIsEnrolledInSession } from '../lib/studentCourses';
import type { Console } from '../hooks/useConsole';
import type { Session, Student } from '../types';

export default function LiveMonitoring({ console: c }: { readonly console: Console }) {
  // Every visit starts at the picker rather than remembering the last classroom — with many
  // teachers/classes in the system, jumping straight into whatever session happened to be active
  // elsewhere stopped being a sensible default.
  const [viewingSessionId, setViewingSessionId] = useState<string | null>(null);
  const [videoOnly, setVideoOnly] = useState(false);

  if (!viewingSessionId) {
    return (
      <LiveMonitoringPicker
        sessions={c.sessions}
        students={c.students}
        onSelect={(id) => {
          c.selectSession(id);
          setVideoOnly(false);
          setViewingSessionId(id);
        }}
      />
    );
  }

  return (
    <div className="page__inner live-monitoring-workspace">
      <BackButton label="Back to classrooms" onClick={() => setViewingSessionId(null)} className="page-action" />
      <header className="live-monitoring-header">
        <h1>{c.activeSession.course}</h1>
        <p>{c.activeSession.dateLabel} · {c.activeSession.time} · {sessionRoomLabel(c.activeSession)}</p>
      </header>
      {c.activeSession.recordId
        ? <>
          <LessonClipAnalysis key={`clip-${c.activeSession.recordId}`} sessionId={c.activeSession.recordId} />
          <div className="live-monitoring-modes" role="group" aria-label="Monitoring view">
            <button type="button" className="live-monitoring-modes__option" aria-pressed={!videoOnly} onClick={() => setVideoOnly(false)}>Student list</button>
            <button type="button" className="live-monitoring-modes__option" aria-pressed={videoOnly} onClick={() => setVideoOnly(true)}>Shared videos only</button>
          </div>
          {videoOnly ? <TeacherLiveVideo key={`video-${c.activeSession.recordId}`} sessionId={c.activeSession.recordId} />
            : <TeacherObservationsPanel key={c.activeSession.recordId} sessionId={c.activeSession.recordId} attendance={c.attendanceRows.filter(row => row.sessionId === c.activeSession.id)} attendanceUnavailable={c.attendanceLoading || !!c.attendanceError} onShowSharedVideos={() => setVideoOnly(true)} />}
        </>
        : <p>Choose a saved classroom session to view shared observations.</p>}
    </div>
  );
}
function LiveMonitoringPicker({
  sessions,
  students,
  onSelect
}: {
  readonly sessions: readonly Session[];
  readonly students: readonly Student[];
  readonly onSelect: (id: string) => void;
}) {
  const [query, setQuery] = useState('');

  const matches = useMemo(() => {
    const trimmed = query.trim().toLowerCase();
    if (!trimmed) return sessions;
    return sessions.filter((session) => matchesQuery(session, trimmed, students));
  }, [sessions, students, query]);

  return (
    <div className="page__inner live-monitoring-workspace">
      <header className="live-monitoring-header">
        <h1>Live monitoring</h1>
        <p>Choose a classroom to view student observations and shared video.</p>
      </header>
      <section className="card live-monitoring-picker" aria-label="Classrooms">

        {sessions.length === 0 ? (
          <div className="empty">No classroom sessions have been scheduled yet.</div>
        ) : (
          <>
            <SearchField
              className="card-list-search"
              value={query}
              onChange={setQuery}
              placeholder="Search by room, course, teacher or student"
              autoFocus
            />

            <div className="live-picker-list">
              {matches.map((session) => (
                <button
                  key={session.id}
                  type="button"
                  className="live-picker-item"
                  onClick={() => onSelect(session.id)}
                >
                  <div>
                    <div className="cell-strong">{session.course}</div>
                    <div className="cell-sub">
                      {sessionRoomLabel(session)} · {session.teacherName ?? 'Unassigned Teacher'} · {session.dateLabel}
                    </div>
                  </div>
                  <span className={statusClass(session.status)}>{session.status}</span>
                </button>
              ))}
              {matches.length === 0 && (
                <div className="live-picker-empty">
                  <strong>No matching classrooms</strong>
                  <span>Try another room, course, teacher or student.</span>
                  <button type="button" className="btn btn--sm" onClick={() => setQuery('')}>Clear search</button>
                </div>
              )}
            </div>
          </>
        )}
      </section>
    </div>
  );
}

function matchesQuery(session: Session, query: string, students: readonly Student[]): boolean {
  if (
    session.room.toLowerCase().includes(query) ||
    session.course.toLowerCase().includes(query) ||
    (session.teacherName ?? '').toLowerCase().includes(query)
  ) {
    return true;
  }
  return students.some(
    (student) =>
      student.name.toLowerCase().includes(query) && studentIsEnrolledInSession(student, session)
  );
}
