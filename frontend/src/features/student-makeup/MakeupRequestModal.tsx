import Modal from '../../components/Modal';
import { formatSessionDateLabel, formatSessionTimeRange } from '../../lib/sessionTime';
import type { StudentScheduleSession } from '../../lib/studentPortalApi';
import { useMakeupRequest } from './useMakeupRequest';

export default function MakeupRequestModal({ studentId, session, onClose, onSubmitted }: {
  readonly studentId: string;
  readonly session: StudentScheduleSession;
  readonly onClose: () => void;
  readonly onSubmitted: () => void;
}) {
  const { options, selected, setSelected, note, setNote, loading, saving, error, submit } =
    useMakeupRequest(studentId, session.lessonCreditId, onSubmitted);

  return (
    <Modal
      size="narrow"
      className="student-makeup-modal"
      title="Choose a make-up lesson"
      subtitle={`${session.courseCode} · missed ${formatSessionDateLabel(session.date)}`}
      closeButton
      onClose={onClose}
      footer={<>
        <button type="button" className="btn" disabled={saving} onClick={onClose}>Cancel</button>
        <button type="button" className="btn btn--primary" disabled={saving || loading || !selected} onClick={submit}>
          {saving ? 'Sending…' : 'Send request'}
        </button>
      </>}
    >
      <div className="student-makeup-modal__body">
        <p>Your preferred date will be held only after an administrator approves it.</p>
        {loading && <output className="student-makeup-options__state">Checking available lessons…</output>}
        {!loading && options.length === 0 && !error && (
          <div className="student-makeup-options__state">
            <strong>No suitable dates are available</strong>
            <span>Please contact the school so they can arrange another option.</span>
          </div>
        )}
        {options.length > 0 && (
          <fieldset className="student-makeup-options">
            <legend>Available lessons</legend>
            {options.map(option => (
              <label aria-label={`Make-up on ${formatSessionDateLabel(option.date)}, ${formatSessionTimeRange(option.startTime, option.endTime, option.date)}`} className={selected === option.sessionId ? 'is-selected' : ''} key={option.sessionId}>
                <input type="radio" name="makeup-session" value={option.sessionId} checked={selected === option.sessionId} onChange={() => setSelected(option.sessionId)} />
                <span>
                  <strong>{formatSessionDateLabel(option.date)}</strong>
                  <small>{formatSessionTimeRange(option.startTime, option.endTime, option.date)} · {[option.room, option.campus].filter(Boolean).join(' · ')}</small>
                </span>
              </label>
            ))}
          </fieldset>
        )}
        <label className="field">
          <span>Note <small>Optional</small></span>
          <textarea rows={3} maxLength={500} value={note} onChange={event => setNote(event.target.value)} placeholder="Add anything the administrator should know." />
        </label>
        {error && <p className="field-error" role="alert">{error}</p>}
      </div>
    </Modal>
  );
}
