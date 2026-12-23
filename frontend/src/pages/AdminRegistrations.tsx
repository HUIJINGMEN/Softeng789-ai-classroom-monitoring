import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { IconUserPlus } from '../components/icons';
import Modal from '../components/Modal';
import {
  AdminGuardianWithdrawal, GuardianReview, approvalReadiness, faceSetupClosed, faceSetupLabel, faceSetupRank, guardianCheckStatus,
  pendingFaceSetup, requestedClassesText, studentIdLabel, type RegistrationOptions,
} from '../features/student-signup';
import RegistrationReview from '../components/auth/RegistrationReview';
import Pager from '../components/Pager';
import PersonAvatar from '../components/PersonAvatar';
import SearchField from '../components/SearchField';
import SelectMenu from '../components/SelectMenu';
import SortableHeader from '../components/SortableHeader';
import Toast from '../components/Toast';
import { apiMessage, request } from '../lib/apiClient';
import { avatarTone, formatDateTime } from '../lib/format';
import {
  approveStudent, listPendingStudents, rejectStudent, type PendingStudentApiResponse, type StudentApprovalRequest,
} from '../lib/studentApi';
import { sortRows, usePagination, useSort } from '../lib/table';
import { useToast } from '../hooks/useToast';

const PAGE_SIZE = 8;
const ALL_STATES = 'All states';
const READY = 'Ready to approve';
const NEEDS_ATTENTION = 'Needs attention';

type RegistrationSortKey = 'student' | 'guardian' | 'face' | 'submitted';
type RegistrationAction = 'approve' | 'reject';

export default function AdminRegistrations() {
  const [guardianStudentId, setGuardianStudentId] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingStudentApiResponse[]>([]);
  // The queue carries each row's guardian and face summary, so readiness needs no extra request per row.
  const isReadyToApprove = useCallback((student: PendingStudentApiResponse) => approvalReadiness(student).ready, []);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState('');
  const [busy, setBusy] = useState<{ id: string; action: RegistrationAction } | null>(null);
  const [actionError, setActionError] = useState('');
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [reviewing, setReviewing] = useState<PendingStudentApiResponse | null>(null);
  const [query, setQuery] = useState('');
  const [reviewState, setReviewState] = useState(ALL_STATES);
  const [page, setPage] = useState(0);
  // The face settings decide whether a waiting face step can still finish; until they load the wording stays neutral.
  const [faceOptions, setFaceOptions] = useState<RegistrationOptions | null>(null);
  // A failed rejection belongs to the open dialog of that student, so it is shown there and cleared when it closes.
  const [rejectError, setRejectError] = useState<{ id: string; message: string } | null>(null);
  const openReject = (id: string) => { setRejectError(null); setConfirmingId(id); };
  const closeReject = () => { setRejectError(null); setConfirmingId(null); };
  const { sort, toggle } = useSort<RegistrationSortKey>('submitted', -1);

  // Each queue load gets a number; only the latest may write, so an older response cannot bring back a decided row.
  const queueRequest = useRef(0);
  const refresh = useCallback(async () => {
    const request = ++queueRequest.current;
    setLoading(true);
    try {
      const result = await listPendingStudents();
      if (request !== queueRequest.current) return;
      setPending(result);
      setListError('');
    } catch (error) {
      if (request === queueRequest.current) setListError(apiMessage(error));
    } finally {
      if (request === queueRequest.current) setLoading(false);
    }
  }, []);
  /** After an approval or rejection, a load that started earlier may still list that student, so it is dropped. */
  const removeDecided = (id: string) => {
    queueRequest.current += 1;
    setLoading(false);
    setPending((current) => current.filter((student) => student.id !== id));
  };

  useEffect(() => {
    void refresh();
  }, [refresh]);
  useEffect(() => {
    let cancelled = false;
    request<RegistrationOptions>('/api/auth/registration-options')
      .then(value => { if (!cancelled) setFaceOptions(value); }, () => undefined);
    return () => { cancelled = true; };
  }, []);

  // A second click or Enter before the busy state renders must not send a second decision for the same student.
  const deciding = useRef(new Set<string>());
  // The review closes and the row leaves the queue, so the decision is confirmed in the page's toast.
  const { toast, showToast } = useToast();
  const nameOf = (id: string) => pending.find((student) => student.id === id)?.fullName ?? 'the student';
  const approve = async (id: string, approval: StudentApprovalRequest) => {
    if (deciding.current.has(id)) return;
    deciding.current.add(id);
    setActionError('');
    setBusy({ id, action: 'approve' });
    try {
      await approveStudent(id, approval);
      setReviewing(null);
      removeDecided(id);
      showToast(`Approved ${nameOf(id)}'s registration.`);
    } catch (error) {
      setActionError(apiMessage(error));
    } finally {
      deciding.current.delete(id);
      setBusy(null);
    }
  };

  const reject = async (id: string) => {
    if (deciding.current.has(id)) return;
    deciding.current.add(id);
    setActionError('');
    setRejectError(null);
    setBusy({ id, action: 'reject' });
    try {
      await rejectStudent(id);
      removeDecided(id);
      setConfirmingId(null);
      showToast(`Rejected ${nameOf(id)}'s registration.`);
    } catch (error) {
      setRejectError({ id, message: apiMessage(error) });
    } finally {
      deciding.current.delete(id);
      setBusy(null);
    }
  };

  const readyCount = useMemo(() => pending.filter(isReadyToApprove).length, [pending, isReadyToApprove]);
  const attentionCount = pending.length - readyCount;
  const queueLoading = loading && pending.length === 0;
  const filtered = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    return pending.filter((student) => {
      const ready = isReadyToApprove(student);
      if (reviewState === READY && !ready) return false;
      if (reviewState === NEEDS_ATTENTION && ready) return false;
      if (!normalized) return true;
      return [
        student.fullName,
        student.studentNumber ?? '',
        student.universityEmail,
        requestedClassesText(student.requestedClasses)
      ].some((value) => value.toLowerCase().includes(normalized));
    });
  }, [pending, query, reviewState, isReadyToApprove]);

  const sorted = useMemo(
    () =>
      sortRows(filtered, sort, (student, key) => {
        if (key === 'student') return student.fullName.toLowerCase();
        if (key === 'guardian') return guardianCheckStatus(student.guardianCheck).label;
        if (key === 'face') return faceSetupRank(pendingFaceSetup(student));
        return student.createdAt;
      }),
    [filtered, sort]
  );
  const paged = usePagination(sorted, page, setPage, PAGE_SIZE);
  const confirmingStudent = pending.find((student) => student.id === confirmingId) ?? null;

  return (
    <div className="page__inner registrations-page">
      <section className="card registrations-card dashboard-enter stagger-1">
        <div className="card__head">
          <div className="card__title-row">
            <span className="icon-inline icon-inline--title" aria-hidden="true">
              <IconUserPlus />
            </span>
            <div>
              <div className="card__title">Approval queue</div>
              <div className="card__sub">
                Check identity, choose a level and classes, and decide on face photos before activating an account.
              </div>
            </div>
          </div>
          <div className="registration-review-summary" aria-label="Registration review status" aria-live="polite">
            <div className="registration-review-summary__total">
              <strong>{queueLoading ? '—' : pending.length}</strong>
              <span>{queueLoading ? 'Loading queue…' : 'Awaiting review'}</span>
            </div>
            {!queueLoading && <div className="registration-review-summary__states">
              {readyCount > 0 && (
                <span className="registration-review-summary__ready">
                  <i aria-hidden="true" /> <strong>{readyCount}</strong> ready to approve
                </span>
              )}
              {attentionCount > 0 && (
                <span className="registration-review-summary__attention">
                  <i aria-hidden="true" /> <strong>{attentionCount}</strong>{' '}
                  {attentionCount === 1 ? 'needs' : 'need'} attention
                </span>
              )}
              {pending.length === 0 && (
                <span className="registration-review-summary__ready">
                  <i aria-hidden="true" /> Queue clear
                </span>
              )}
            </div>}
          </div>
        </div>

        <div className="list-toolbar registrations-toolbar" role="search" aria-label="Filter registrations">
          <SearchField
            value={query}
            onChange={(value) => {
              setQuery(value);
              setPage(0);
            }}
            label="Search requests"
            placeholder="Search name, ID or email"
          />
          <div className="field">
            <span>Review status</span>
            <SelectMenu
              value={reviewState}
              options={[ALL_STATES, READY, NEEDS_ATTENTION].map((value) => ({ value, label: value }))}
              ariaLabel="Filter registrations by review status"
              onChange={(value) => {
                setReviewState(value);
                setPage(0);
              }}
            />
          </div>
          <button type="button" className="btn btn--sm" disabled={loading || busy !== null} onClick={() => void refresh()}>Refresh queue</button>
          <div className="registrations-toolbar__result" aria-live="polite">
            {queueLoading ? (
              'Loading requests…'
            ) : (
              <><strong>{filtered.length}</strong> {filtered.length === 1 ? 'request' : 'requests'} shown</>
            )}
          </div>
        </div>

        {listError && (
          <div className="notice notice--warn" role="alert">
            <span className="notice__mark" aria-hidden="true" />
            <span>{listError}</span>
            <span className="spacer" />
            <button type="button" className="btn btn--sm" onClick={() => void refresh()}>Retry</button>
          </div>
        )}

        {actionError && (
          <div className="notice notice--warn" role="alert">
            <span className="notice__mark" aria-hidden="true" />
            <span>{actionError}</span>
          </div>
        )}

        {(loading || sorted.length > 0) && (
          <section
            className="registrations-table-wrap"
            tabIndex={0}
            aria-label="Registration requests table"
            onFocus={({ target }) => {
              // Tab can leave a partially visible header under the sticky actions.
              if (target.matches('thead button:focus-visible')) {
                target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
              }
            }}
          >
            <table className="table table--compact table--fixed-cols registrations-table">
              <SortableHeader
                columns={[
                  { key: 'student', label: 'Student', width: '30%' },
                  { key: 'guardian', label: 'Main guardian', width: '20%' },
                  { key: 'face', label: 'Face attendance', width: '20%' },
                  { key: 'submitted', label: 'Submitted', priority: true, width: '13%' }
                ]}
                sort={sort}
                onSort={(key) => {
                  toggle(key);
                  setPage(0);
                }}
              />
              <tbody>
                {paged.rows.map((student, index) => {
                  const guardian = guardianCheckStatus(student.guardianCheck);
                  const readiness = approvalReadiness(student, faceOptions);
                  const ready = readiness.ready;
                  const faceSetup = pendingFaceSetup(student);
                  const requested = requestedClassesText(student.requestedClasses);
                  return (
                    <tr
                      key={student.id}
                      className={ready ? 'registration-row registration-row--ready' : 'registration-row'}
                      aria-busy={busy?.id === student.id}
                    >
                      <td data-label="">
                        <div className="person">
                          <PersonAvatar
                            name={student.fullName}
                            tone={avatarTone(student.id, index)}
                            alt={`${student.fullName} registration`}
                          />
                          <div className="registration-student">
                            <div className="cell-strong">{student.fullName}</div>
                            <div className="cell-sub">Student ID: {studentIdLabel(student.studentNumber)} · {student.universityEmail}</div>
                            {requested && <div className="cell-sub">{`Requested classes: ${requested}`}</div>}
                            <span className={ready ? 'registration-readiness registration-readiness--ready' : 'registration-readiness registration-readiness--attention'}>
                              <i aria-hidden="true" />
                              <span className="registration-readiness__text">{readiness.label}</span>
                            </span>
                          </div>
                        </div>
                      </td>
                      <td data-label="Main guardian">
                        <span className="cell-sub registration-guardian-status">{guardian.label}</span>
                      </td>
                      <td data-label="Face attendance">
                        <span className={faceSetup === 'PHOTOS_PENDING' ? 'badge badge--pending-review' : 'badge badge--neutral'}>
                          {faceSetupLabel(faceSetup, faceSetupClosed(faceSetup, faceOptions))}
                        </span>
                      </td>
                      <td data-label="Submitted">
                        <span className="registration-submitted">{formatDateTime(student.createdAt)}</span>
                      </td>
                      <td className="table__action-cell" data-label="">
                        <span className="table__action-group registration-actions">
                          <button type="button" className="btn btn--quiet btn--sm" disabled={busy !== null}
                            onClick={() => setGuardianStudentId(student.id)}>Guardian details</button>
                          <button
                            type="button"
                            className="btn btn--quiet btn--sm"
                            aria-label={`Reject ${student.fullName}'s registration`}
                            disabled={busy?.id === student.id}
                            onClick={() => openReject(student.id)}
                          >
                            Reject
                          </button>
                          <button
                            type="button"
                            className="btn btn--primary btn--sm"
                            aria-label={`Approve ${student.fullName}'s registration`}
                            title={readiness.label}
                            disabled={busy !== null}
                            onClick={() => { setActionError(''); setReviewing(student); }}
                          >
                            Review
                          </button>
                        </span>
                      </td>
                    </tr>
                  );
                })}
                {loading && pending.length === 0 && (
                  <tr><td colSpan={5}><output className="empty empty--inline">Loading registrations…</output></td></tr>
                )}
              </tbody>
            </table>
          </section>
        )}

        {!loading && filtered.length === 0 && !listError && (
          <div className="empty registrations-empty">
            <span className="registrations-empty__icon" aria-hidden="true"><IconUserPlus /></span>
            <strong>
              {pending.length === 0 ? 'The approval queue is clear' : 'No matching registrations'}
            </strong>
            <p>
              {pending.length === 0
                ? 'New student registration requests will appear here.'
                : 'Try a different search or reset the review status.'}
            </p>
            {pending.length > 0 && (
              <button
                type="button"
                className="btn btn--sm"
                onClick={() => {
                  setQuery('');
                  setReviewState(ALL_STATES);
                  setPage(0);
                }}
              >
                Clear filters
              </button>
            )}
          </div>
        )}

        {sorted.length > 0 && (
          <Pager
            label={paged.label}
            page={paged.page}
            pageCount={paged.pageCount}
            canPrev={paged.canPrev}
            canNext={paged.canNext}
            onPrev={paged.prev}
            onNext={paged.next}
            onGoToPage={paged.goToPage}
          />
        )}
      </section>

      <AdminGuardianWithdrawal onRecorded={() => void refresh()} />

      {guardianStudentId && <GuardianReview key={guardianStudentId} studentId={guardianStudentId} onClose={() => { setGuardianStudentId(null); void refresh(); }} />}
      {reviewing && <RegistrationReview key={reviewing.id} student={reviewing} faceOptions={faceOptions} busy={busy !== null} error={actionError}
        onClose={() => { setReviewing(null); setActionError(''); }} onClearError={() => setActionError('')}
        onApprove={approval => void approve(reviewing.id, approval)} />}
      {confirmingStudent && (
        <Modal
          onClose={() => {
            if (busy?.id !== confirmingStudent.id) closeReject();
          }}
          size="confirm"
          role="alertdialog"
          titleId="reject-registration-title"
          title="Reject this registration?"
          subtitle={`${confirmingStudent.fullName} will see a rejected registration and must contact an administrator. Pending review photos will be deleted.`}
          footer={
            <>
              <button
                type="button"
                className="btn"
                disabled={busy?.id === confirmingStudent.id}
                onClick={closeReject}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn--danger"
                disabled={busy?.id === confirmingStudent.id}
                onClick={() => void reject(confirmingStudent.id)}
              >
                {busy?.id === confirmingStudent.id && busy.action === 'reject' ? 'Rejecting…' : 'Reject registration'}
              </button>
            </>
          }
        >
          {rejectError?.id === confirmingStudent.id && <p className="form-error" role="alert">{rejectError.message}</p>}
        </Modal>
      )}
      <Toast message={toast} />
    </div>
  );
}
