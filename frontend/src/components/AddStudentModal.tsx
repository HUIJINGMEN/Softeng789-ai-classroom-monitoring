import { type FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import Modal from './Modal';
import MultiSelectPickerModal, { MultiSelectSummary } from './MultiSelectPickerModal';
import SelectMenu from './SelectMenu';
import { listMyClassOptions } from '../lib/healthIncidentApi';
import { apiMessage } from '../lib/apiClient';
import { createStudentByStaff, type StaffCreateStudentResponse } from '../lib/studentApi';
import { STUDENT_LEVEL_OPTIONS } from '../lib/studentLevels';
import { GuardianListFields, emptyGuardian, guardianPayload, guardiansIssue, type GuardianDraft } from '../features/student-signup';
import type { HealthClassOption, StudentLevel } from '../types';

interface Props {
  readonly onClose: () => void;
  /** Called as soon as the server creates the student, so the directory can refresh behind the dialog. */
  readonly onCreated: (student: StaffCreateStudentResponse) => void;
}

/** Administrators only. The server issues the Student ID and approves the account at creation. */
export default function AddStudentModal({ onClose, onCreated }: Props) {
  const [classes, setClasses] = useState<HealthClassOption[]>([]);
  const [loadingClasses, setLoadingClasses] = useState(true);
  const [classesError, setClassesError] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [created, setCreated] = useState<StaffCreateStudentResponse | null>(null);
  const [universityEmail, setUniversityEmail] = useState('');
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [programme, setProgramme] = useState('');
  const [level, setLevel] = useState<StudentLevel>('LEVEL_1');
  const [selectedClassIds, setSelectedClassIds] = useState<string[]>([]);
  const [classPickerOpen, setClassPickerOpen] = useState(false);
  const [guardians, setGuardians] = useState<GuardianDraft[]>(() => [emptyGuardian()]);

  const loadClasses = useCallback(async () => {
    setLoadingClasses(true);
    setClassesError('');
    try {
      setClasses(await listMyClassOptions());
    } catch (reason) {
      setClassesError(apiMessage(reason));
    } finally {
      setLoadingClasses(false);
    }
  }, []);

  useEffect(() => { void loadClasses(); }, [loadClasses]);

  const selectedLabels = useMemo(
    () => classes.filter((item) => selectedClassIds.includes(item.courseOfferingId)).map((item) => item.label),
    [classes, selectedClassIds]
  );
  const detailsReady = Boolean(
    universityEmail.trim() && firstName.trim() && lastName.trim() && selectedClassIds.length
  );

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy || !detailsReady || loadingClasses || classesError) return;
    const guardianProblem = guardiansIssue(guardians, [universityEmail]);
    if (guardianProblem) {
      setError(guardianProblem.message);
      return;
    }
    setBusy(true);
    setError('');
    try {
      const result = await createStudentByStaff({
        universityEmail: universityEmail.trim(),
        firstName: firstName.trim(),
        lastName: lastName.trim(),
        programme: programme.trim(),
        classOfferingIds: selectedClassIds,
        consentGiven: false,
        level,
        guardians: guardianPayload(guardians),
        captures: []
      });
      setCreated(result);
      onCreated(result);
    } catch (reason) {
      setError(apiMessage(reason));
    } finally {
      setBusy(false);
    }
  };

  if (created) return <AddedStudent student={created} onDone={onClose} />;

  if (classPickerOpen) {
    return (
      <MultiSelectPickerModal
        title="Choose classes"
        subtitle="Search and select one or more classes for this student."
        searchLabel="Search classes"
        searchPlaceholder="Course code or teaching term"
        options={classes.map((item) => ({ id: item.courseOfferingId, label: item.label }))}
        selectedIds={selectedClassIds}
        onApply={setSelectedClassIds}
        onClose={() => setClassPickerOpen(false)}
      />
    );
  }

  return (
    <Modal
      size="wide"
      className="modal--staff-student"
      onClose={busy ? () => undefined : onClose}
      onSubmit={submit}
      closeButton
      titleId="add-student-title"
      title="Add student"
      subtitle="Create the student account, class enrollment and main parent or guardian. Optional face enrollment is available in the attendance session after the student gives consent."
      footer={<>
        <button type="button" className="btn" disabled={busy} onClick={onClose}>Cancel</button>
        <button type="submit" className="btn btn--primary" disabled={busy || !detailsReady || loadingClasses || Boolean(classesError)}>
          {busy ? 'Adding student…' : 'Add student'}
        </button>
      </>}
    >
        <div className="modal-form__grid staff-student-form">
          <label className="field">
            <span>First name</span>
            <input value={firstName} onChange={(event) => setFirstName(event.target.value)} autoComplete="given-name" autoFocus required />
          </label>
          <label className="field">
            <span>Last name</span>
            <input value={lastName} onChange={(event) => setLastName(event.target.value)} autoComplete="family-name" required />
          </label>
          <label className="field">
            <span>Email</span>
            <input type="email" value={universityEmail} onChange={(event) => setUniversityEmail(event.target.value)} autoComplete="email" required />
          </label>
          <label className="field">
            <span>Level</span>
            <SelectMenu value={level} options={STUDENT_LEVEL_OPTIONS} onChange={setLevel} ariaLabel="Level" />
          </label>
          <MultiSelectSummary
            label="Classes"
            actionNoun="classes"
            selectedLabels={selectedLabels}
            emptyLabel="No classes selected"
            loading={loadingClasses}
            disabled={loadingClasses || Boolean(classesError) || classes.length === 0}
            onOpen={() => setClassPickerOpen(true)}
          />
          <details className="staff-student-optional field--wide">
            <summary>Add programme <span>Optional</span></summary>
            <label className="field">
              <span>Programme</span>
              <input value={programme} onChange={(event) => setProgramme(event.target.value)} />
            </label>
          </details>
          <div className="staff-student-class-state field--wide">
            {classesError && (
              <div className="notice notice--warn staff-student-class-error">
                <span>Classes could not be loaded: {classesError}</span>
                <button type="button" className="btn btn--sm" onClick={() => void loadClasses()}>Retry</button>
              </div>
            )}
            {!loadingClasses && !classesError && classes.length === 0 && (
              <div className="cell-sub">No classes are available.</div>
            )}
          </div>
          <div className="field--wide staff-student-guardians">
            <GuardianListFields guardians={guardians} onChange={setGuardians} />
          </div>
        </div>
      {error && <div className="form-error staff-student-error" role="alert">{error}</div>}
    </Modal>
  );
}

/** The confirmation keeps the issued Student ID on screen until the administrator has noted it. */
function AddedStudent({ student, onDone }: { readonly student: StaffCreateStudentResponse; readonly onDone: () => void }) {
  return (
    <Modal
      size="narrow"
      className="modal--staff-student"
      onClose={onDone}
      closeButton
      titleId="add-student-title"
      title="Student added"
      subtitle={`${student.fullName} is approved and enrolled in the selected classes.`}
      footer={<button type="button" className="btn btn--primary" onClick={onDone} autoFocus>Done</button>}
    >
      <dl className="staff-student-issued" role="status">
        <dt>Student ID</dt>
        <dd>{student.studentNumber}</dd>
      </dl>
    </Modal>
  );
}
