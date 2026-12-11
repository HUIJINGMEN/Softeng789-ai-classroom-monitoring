import { useId, useRef, useState, type FormEvent } from 'react';
import { apiMessage } from '../../lib/apiClient';
import { findWithdrawalStudent, recordGuardianWithdrawal, type WithdrawalMethod, type WithdrawalStudent } from './guardianFaceApi';
import {
  MAX_QUERY_LENGTH, WITHDRAWAL_EFFECT, WITHDRAWAL_METHODS, WITHDRAWAL_RECORDED, withdrawalQueryIssue, withdrawalStudentSummary,
} from './guardianWithdrawalModel';
import './guardian-withdrawal.css';

/** Lets an administrator record a guardian's face-data withdrawal received in person, by phone or by email. */
export default function AdminGuardianWithdrawal({ onRecorded }: Readonly<{ onRecorded?: () => void }>) {
  const titleId = useId();
  const [query, setQuery] = useState('');
  const [student, setStudent] = useState<WithdrawalStudent | null>(null);
  const [method, setMethod] = useState<WithdrawalMethod | ''>('');
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const running = useRef(false);
  const chooseAnother = () => { setStudent(null); setMethod(''); setConfirmed(false); setError(''); };
  async function run(action: () => Promise<void>) {
    if (running.current) return;
    running.current = true; setBusy(true); setError(''); setMessage('');
    try { await action(); } catch (failure) { setError(apiMessage(failure)); }
    finally { running.current = false; setBusy(false); }
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    if (!student) {
      const issue = withdrawalQueryIssue(query);
      if (issue) { setError(issue); setMessage(''); return; }
      void run(async () => { setStudent(await findWithdrawalStudent(query)); setMethod(''); setConfirmed(false); });
      return;
    }
    if (!method || !confirmed) return;
    void run(async () => {
      await recordGuardianWithdrawal(student.id, method);
      setMessage(WITHDRAWAL_RECORDED); chooseAnother(); setQuery('');
      onRecorded?.();
    });
  }
  return <section className="card guardian-withdrawal" aria-labelledby={titleId}>
    <div className="card__head">
      <div>
        <h2 className="card__title" id={titleId}>Guardian face-data withdrawal</h2>
        <div className="card__sub">Record a parent or guardian’s request for manual attendance received in person, by phone or
          by email. Confirm their identity through the school’s usual process first.</div>
      </div>
    </div>
    <form className="card__body guardian-withdrawal__form" onSubmit={submit} aria-busy={busy} noValidate>
      <label className="field">Student ID or login email
        <input value={query} maxLength={MAX_QUERY_LENGTH} autoComplete="off" disabled={busy || !!student}
          onChange={event => { setQuery(event.target.value); setError(''); }} />
      </label>
      {student && <>
        <p className="guardian-withdrawal__student">{withdrawalStudentSummary(student)}</p>
        <label className="field">Request received
          <select value={method} disabled={busy} onChange={event => setMethod(event.target.value as WithdrawalMethod | '')}>
            <option value="">Choose how</option>
            {WITHDRAWAL_METHODS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select>
        </label>
        <label className="guardian-withdrawal__check"><input type="checkbox" checked={confirmed} disabled={busy}
          onChange={event => setConfirmed(event.target.checked)} />
          I checked that a parent or guardian of this student asked to withdraw face-data consent.</label>
        <p>{WITHDRAWAL_EFFECT}</p>
      </>}
      {error && <p className="form-error" role="alert">{error}</p>}
      {message && <p role="status">{message}</p>}
      <div className="guardian-withdrawal__actions">
        <button className={student ? 'btn btn--primary' : 'btn'} type="submit"
          disabled={busy || (!!student && (!method || !confirmed))}>
          {busy ? 'Working…' : student ? 'Record withdrawal' : 'Find student'}</button>
        {student && <button className="btn" type="button" disabled={busy} onClick={chooseAnother}>Choose another student</button>}
      </div>
    </form>
  </section>;
}
