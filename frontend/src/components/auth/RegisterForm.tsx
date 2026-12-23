import './registrationFace.css';
import './studentRegistration.css';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import AuthPasswordField, { newPasswordHint } from './AuthPasswordField';
import { IconChevronLeft } from '../icons';
import type { LeavePrompt } from '../../hooks/useLeaveGuard';
import type { UserRole } from '../../types';
import GuardianFields from './GuardianFields';
import RegistrationAboutYou from './RegistrationAboutYou';
import RegistrationPolicy from './RegistrationPolicy';
import RegistrationShell from './RegistrationShell';
import type { RegistrationStep } from './StudentRegistrationProgress';
import {
  guardiansIssue, policyVersions, profileDetailsIssue, signupNotice, studentEmails, type GuardianDraft, type ProfileDraft,
  type ProfileField, type RegistrationOptions, type SignupAttendance,
} from '../../features/student-signup';
import { Input } from './untitled-ui/Input';
import { Button } from './untitled-ui/Button';
import { useAuthFormInteraction } from './authFormInteraction';
import { attendanceNote } from './studentRegistrationModel';
import AuthFormMessage from './AuthFormMessage';
import { passwordIssue } from '../../features/account-access/accountLinkModel';
import { isEmailAddress } from '../../lib/emailAddress';
import './authControls.css';

/** Fields both registration forms use. */
interface SharedFields {
  readonly verifiedEmail?: boolean;
  readonly email: string;
  readonly onEmailChange: (value: string) => void;
  readonly password: string;
  readonly onPasswordChange: (value: string) => void;
  readonly confirmPassword: string;
  readonly onConfirmPasswordChange: (value: string) => void;
  readonly showPassword: boolean;
  readonly onToggleShowPassword: () => void;

  readonly errorMessage: string;
  readonly busy: boolean;
  readonly onSubmit: (event: FormEvent) => void | Promise<void>;
  readonly onSwitchToLogin: () => void;
  readonly onBack?: () => void;
}

/** Registration options, the attendance path and the student's own agreements (Phase 4D). */
interface AttendanceFields {
  /** Server versions and flags from GET /api/auth/registration-options. */
  readonly options: RegistrationOptions;
  readonly optionsLoading?: boolean;
  readonly optionsError?: string;
  readonly onRetryOptions?: () => void;
  /** Modes this signup may use, the default first: face or manual for adults, manual (and face later) under 18. */
  readonly attendanceModes: readonly SignupAttendance[];
  readonly attendance: SignupAttendance;
  readonly onAttendanceChange: (mode: SignupAttendance) => void;
  readonly faceConsent: boolean;
  readonly onFaceConsentChange: (value: boolean) => void;
  readonly termsAccepted: boolean;
  readonly onTermsChange: (value: boolean) => void;
}

/** The steps inside this form; face photos are a separate page. */
export type RegistrationSection = 'account' | 'about' | 'guardians';

interface StudentFields extends SharedFields, AttendanceFields {
  readonly contactPolicyAccepted: boolean;
  readonly onContactPolicyChange: (value: boolean) => void;
  readonly profile: ProfileDraft;
  readonly onProfileChange: (profile: ProfileDraft) => void;
  /** Under 18 on the signup date: no photos at signup; the main guardian decides on face attendance separately. */
  readonly minor: boolean;
  /** Where to open when returning from the face photos. */
  readonly initialSection?: RegistrationSection;
  readonly leavePrompt?: LeavePrompt | null;
  readonly onCheckAccountDetails: () => boolean;
  readonly onSwitchRole: (role: UserRole) => void;

  readonly fullName: string;
  readonly onFullNameChange: (value: string) => void;
}

interface StaffFields extends SharedFields {
  readonly staffNumber: string;
  readonly onStaffNumberChange: (value: string) => void;
  readonly teacherName: string;
  readonly onTeacherNameChange: (value: string) => void;
}

type Props = StudentFields & StaffFields & { readonly role: UserRole };

const STEP: Record<RegistrationSection, RegistrationStep> = { account: 1, about: 2, guardians: 3 };

const STUDENT_COPY: Record<RegistrationSection, { title: string; sub: string }> = {
  account: {
    title: 'Create your student account',
    sub: 'Your school approves new accounts before you can sign in.'
  },
  about: {
    title: 'About you',
    sub: 'Your date of birth decides how you register. The other details are optional.'
  },
  guardians: {
    title: 'Parent or guardian',
    sub: 'Add your main parent or guardian. You can add up to two more.'
  }
};

/** An empty field reports `missing`; a filled one reports what `wrong` finds. */
function fieldError(value: string, missing: string | undefined, wrong: () => string | undefined) {
  return value ? wrong() : missing;
}

export default function RegisterForm(props: Props) {
  return props.role === 'student' ? <StudentRegisterForm {...props} /> : <StaffActivationForm {...props} />;
}

function StudentRegisterForm({
  options, optionsLoading = false, optionsError = '', onRetryOptions, attendanceModes, attendance, onAttendanceChange,
  faceConsent, onFaceConsentChange, termsAccepted, onTermsChange,
  contactPolicyAccepted, onContactPolicyChange, profile, onProfileChange, minor,
  initialSection = 'account', leavePrompt,
  onCheckAccountDetails, verifiedEmail = false, onSwitchRole,
  email, onEmailChange, password, onPasswordChange, confirmPassword, onConfirmPasswordChange,
  showPassword, onToggleShowPassword, fullName, onFullNameChange,
  errorMessage, busy, onSubmit, onSwitchToLogin, onBack
}: StudentFields) {
  const [section, setSection] = useState<RegistrationSection>(initialSection);
  const [aboutAttempted, setAboutAttempted] = useState(false);
  const [aboutTouched, setAboutTouched] = useState<Partial<Record<ProfileField, boolean>>>({});
  const [guardiansAttempted, setGuardiansAttempted] = useState(false);
  const [activeGuardianId, setActiveGuardianId] = useState<string>();
  const title = useRef<HTMLHeadingElement>(null);

  // Moving between steps hands focus to the new heading so keyboard and screen-reader users land at its top.
  useEffect(() => {
    title.current?.focus();
  }, [section]);

  const aboutIssue = profileDetailsIssue(profile);
  const emails = studentEmails(email, profile);
  const agreementMissing = !contactPolicyAccepted || !termsAccepted || (attendance !== 'MANUAL' && !faceConsent);
  const handleSubmit = async (event: FormEvent) => {
    if (section === 'account') {
      if (onCheckAccountDetails()) setSection('about');
      return;
    }
    if (section === 'about' || aboutIssue) {
      setAboutAttempted(true);
      setSection(aboutIssue ? 'about' : 'guardians');
      return;
    }
    if (!onCheckAccountDetails()) { setSection('account'); return; }
    setGuardiansAttempted(true);
    const issue = guardiansIssue(profile.guardians, emails);
    if (issue?.guardianIndex !== undefined) setActiveGuardianId(profile.guardians[issue.guardianIndex]?.id);
    if (issue?.guardianIndex !== undefined || agreementMissing) return;
    await onSubmit(event);
  };
  const form = useAuthFormInteraction(busy, handleSubmit);
  // Missing values are reported only after Continue; a value that is present but wrong is reported on blur.
  const nameError = form.submitted && !fullName.trim() ? 'Enter your full name.' : undefined;
  const emailError = fieldError(email.trim(), form.submitted ? 'Enter your email address.' : undefined,
    () => form.showIssue('email') && !isEmailAddress(email.trim()) ? 'Enter a valid email address.' : undefined);
  const passwordError = fieldError(password, form.submitted ? 'Enter a password.' : undefined,
    () => form.showIssue('password') && passwordIssue(password, password) ? newPasswordHint(password) : undefined);
  const confirmationError = fieldError(confirmPassword, form.submitted && password ? 'Confirm your password.' : undefined,
    () => form.showIssue('confirmation') && password !== confirmPassword ? 'Passwords do not match.' : undefined);
  const showAboutIssue = (field: ProfileField) => aboutAttempted || (!!aboutTouched[field] && !!profile[field].trim());

  const copy = STUDENT_COPY[section];
  const accountHasErrors = !!(nameError || emailError || passwordError || confirmationError);
  const inlineErrors = {
    account: accountHasErrors,
    about: !!aboutIssue && aboutAttempted,
    guardians: guardiansAttempted && (agreementMissing || guardiansIssue(profile.guardians, emails)?.guardianIndex !== undefined),
  }[section];
  const error = <AuthFormMessage message={inlineErrors ? undefined : errorMessage} />;

  return (
    <form className="auth-card auth-card--wide auth-card--registration registration-details auth-controls" data-section={section}
      onSubmit={form.submit} aria-busy={form.busy} noValidate>
      <RegistrationShell currentStep={STEP[section]} includeFace={attendance === 'FACE'} busy={form.busy} leavePrompt={leavePrompt}
        onExit={section === 'account' ? onBack : undefined}
        onPrevious={section === 'account' ? undefined : () => setSection(section === 'about' ? 'account' : 'about')}>
        <header className="auth-card__header">
          <h2 className="auth-card__title" ref={title} tabIndex={-1}>{copy.title}</h2>
          <p className="auth-card__sub">{copy.sub}</p>
        </header>

        <section className="auth-form registration-account" aria-label="Your account" hidden={section !== 'account'}>
          <Input label="Full name" name="fullName" value={fullName} onChange={onFullNameChange}
            autoComplete="name" isDisabled={form.busy} isRequired
            onBlur={() => form.touch('name')} error={nameError} />
          <Input label="Email" name="email" type="email" isReadOnly={verifiedEmail} value={email}
            onChange={onEmailChange} placeholder="you@example.com" autoComplete="email"
            autoCapitalize="none" spellCheck={false} isDisabled={form.busy} isRequired
            hint={verifiedEmail ? undefined : 'You’ll sign in with this. Use your own, not a parent’s.'}
            onBlur={() => form.touch('email')} error={emailError} />
          <div className="registration-pair">
            <AuthPasswordField label="Password" value={password} onChange={onPasswordChange}
              show={showPassword} onToggleShow={onToggleShowPassword} autoComplete="new-password"
              disabled={form.busy} onBlur={() => form.touch('password')} error={passwordError} />
            <Input label="Confirm password" name="confirmPassword" type={showPassword ? 'text' : 'password'}
              autoComplete="new-password" value={confirmPassword} onChange={onConfirmPasswordChange}
              isDisabled={form.busy} isRequired onBlur={() => form.touch('confirmation')} error={confirmationError} />
          </div>
          <div className="registration-actions">
            <Button type="submit" color="primary" className="auth-form__submit" isDisabled={form.busy}>
              Continue
            </Button>
          </div>
          {section === 'account' && error}
        </section>

        <section className="auth-form registration-about-section" aria-label="About you" hidden={section !== 'about'}>
          <RegistrationAboutYou profile={profile} onChange={onProfileChange} disabled={form.busy} issue={aboutIssue}
            showIssue={showAboutIssue} onBlur={field => setAboutTouched(previous => ({ ...previous, [field]: true }))} />
          <div className="registration-actions">
            <Button type="submit" color="primary" className="auth-form__submit" isDisabled={form.busy}>Continue</Button>
          </div>
          {section === 'about' && error}
        </section>

        <GuardianSection hidden={section !== 'guardians'} busy={form.busy} minor={minor}
          guardians={profile.guardians} onGuardiansChange={guardians => onProfileChange({ ...profile, guardians })}
          showErrors={guardiansAttempted} studentEmails={emails}
          activeGuardianId={activeGuardianId} onActiveGuardianChange={setActiveGuardianId}
          contactPolicyAccepted={contactPolicyAccepted} onContactPolicyChange={onContactPolicyChange}
          attendance={{ options, optionsLoading, optionsError, onRetryOptions, attendanceModes, attendance,
            onAttendanceChange, faceConsent, onFaceConsentChange, termsAccepted, onTermsChange }}
          error={section === 'guardians' && error} />

        <footer className="auth-card__footer registration-footer">
          <p className="auth-card__switch">
            Have an account?{' '}
            <Button color="link-gray" onPress={onSwitchToLogin} isDisabled={form.busy}>Sign in</Button>
          </p>
          {!verifiedEmail && <p className="auth-card__switch">
            Staff member?{' '}
            <Button color="link-gray" onPress={() => onSwitchRole('teacher')} isDisabled={form.busy}>Activate your account</Button>
          </p>}
        </footer>
      </RegistrationShell>
    </form>
  );
}

interface GuardianSectionProps {
  readonly hidden: boolean;
  readonly busy: boolean;
  readonly minor: boolean;
  readonly guardians: readonly GuardianDraft[];
  readonly onGuardiansChange: (guardians: GuardianDraft[]) => void;
  readonly showErrors: boolean;
  readonly studentEmails: readonly string[];
  readonly activeGuardianId?: string;
  readonly onActiveGuardianChange: (id: string) => void;
  readonly contactPolicyAccepted: boolean;
  readonly onContactPolicyChange: (value: boolean) => void;
  readonly attendance: AttendanceFields;
  readonly error: ReactNode;
}

/** Registration options are needed for every path: they carry the terms and privacy versions. */
function registrationBlocked({ options, optionsLoading = false, optionsError = '', attendance }: AttendanceFields) {
  if (optionsLoading || optionsError || !policyVersions(options)) return true;
  if (attendance === 'FACE' && !options.faceEnabled) return true;
  return attendance !== 'MANUAL' && !signupNotice(attendance, options);
}

/** The link that switches to the other allowed mode, worded for where it leads. */
const SWITCH_LABELS: Record<SignupAttendance, string> = {
  FACE: 'Use face photos instead',
  FACE_LATER: 'Choose face attendance instead',
  MANUAL: 'Use manual attendance',
};

/**
 * Guardians, agreements and the attendance path. An adult choosing face continues to the photos; every other path
 * submits here. Manual attendance is one link away on every path that also allows face attendance (decision S1).
 */
function GuardianSection({
  hidden, busy, minor, guardians, onGuardiansChange, showErrors, studentEmails: emails, activeGuardianId,
  onActiveGuardianChange, contactPolicyAccepted, onContactPolicyChange, attendance, error,
}: GuardianSectionProps) {
  const { options, attendanceModes, attendance: mode, optionsLoading = false } = attendance;
  const toPhotos = mode === 'FACE';
  const busyLabel = toPhotos ? 'Creating account…' : 'Submitting application…';
  const idleLabel = optionsLoading ? 'Checking availability…' : toPhotos ? 'Continue to face photos' : 'Submit application';
  const policyProps = { disabled: busy, visionProvider: options.provider, localBackup: options.localBackup };
  const faceError = showErrors && !attendance.faceConsent ? 'Agree to this policy, or use manual attendance below.' : undefined;
  const alternative = attendanceModes.find(value => value !== mode);
  const switchMode = alternative && <Button color="link-gray" onPress={() => attendance.onAttendanceChange(alternative)}
    isDisabled={busy}>{SWITCH_LABELS[alternative]}</Button>;
  return <section className="auth-form registration-contact-section" aria-label="Parent or guardian and consent" hidden={hidden}>
    <GuardianFields guardians={guardians} onChange={onGuardiansChange} disabled={busy} showErrors={showErrors}
      studentEmails={emails} activeGuardianId={activeGuardianId} onActiveGuardianChange={onActiveGuardianChange} />
    <div className="registration-policies" role="group" aria-label="Agreements">
      {mode === 'FACE' && <RegistrationPolicy kind="face-adult" checked={attendance.faceConsent} error={faceError}
        onChange={attendance.onFaceConsentChange} version={options.noticeVersion} {...policyProps} />}
      {mode === 'FACE_LATER' && <RegistrationPolicy kind="face-minor" checked={attendance.faceConsent} error={faceError}
        onChange={attendance.onFaceConsentChange} version={options.minorNoticeVersion} {...policyProps} />}
      <RegistrationPolicy kind="contacts" checked={contactPolicyAccepted} onChange={onContactPolicyChange} disabled={busy}
        error={showErrors && !contactPolicyAccepted ? 'Agree to this policy to continue.' : undefined} />
      <RegistrationPolicy kind="terms" checked={attendance.termsAccepted} onChange={attendance.onTermsChange}
        disabled={busy || !policyVersions(options)}
        error={showErrors && !attendance.termsAccepted ? 'Accept the Terms of Use and the Privacy Statement to continue.' : undefined} />
    </div>
    <AttendanceNote mode={mode} minor={minor} modes={attendanceModes}>{mode === 'MANUAL' && switchMode}</AttendanceNote>
    <RegistrationAvailability attendance={attendance} busy={busy} />
    {mode !== 'MANUAL' && switchMode && <p className="registration-minor-note">Prefer not to use face photos?{' '}{switchMode}</p>}
    <div className="registration-actions">
      <Button type="submit" color="primary" className="auth-form__submit" isLoading={busy} isDisabled={registrationBlocked(attendance)}>
        {busy ? busyLabel : idleLabel}
      </Button>
    </div>
    {error}
  </section>;
}

function AttendanceNote({ mode, minor, modes, children }: {
  readonly mode: SignupAttendance; readonly minor: boolean; readonly modes: readonly SignupAttendance[]; readonly children?: ReactNode;
}) {
  const text = attendanceNote(mode, minor, modes);
  return text ? <p className="registration-minor-note" role="status">{text}{children && <>{' '}{children}</>}</p> : null;
}

function RegistrationAvailability({ attendance, busy }: { readonly attendance: AttendanceFields; readonly busy: boolean }) {
  const { options, optionsLoading, optionsError, attendance: mode } = attendance;
  if (optionsLoading) return <p className="registration-unavailable" role="status">Checking registration details…</p>;
  if (optionsError) return <div className="registration-unavailable" role="alert">
    <p>{optionsError}</p>
    <Button onPress={attendance.onRetryOptions} isDisabled={busy}>Try again</Button>
  </div>;
  if (!policyVersions(options)) return <p className="registration-unavailable" role="alert">
    The current terms could not be loaded. Please try again later or contact the school.
  </p>;
  if (mode === 'FACE' && !options.faceEnabled) return <p className="registration-unavailable" role="status">
    AI face registration is currently unavailable. Try again later, or use manual attendance.
  </p>;
  if (mode !== 'MANUAL' && !signupNotice(mode, options)) return <p className="registration-unavailable" role="status">
    Face registration details are unavailable. Please try again later, or use manual attendance.
  </p>;
  return null;
}

function StaffActivationForm({
  verifiedEmail = false, email, onEmailChange, password, onPasswordChange, confirmPassword, onConfirmPasswordChange,
  showPassword, onToggleShowPassword, staffNumber, onStaffNumberChange, teacherName, onTeacherNameChange,
  errorMessage, busy, onSubmit, onSwitchToLogin, onBack
}: StaffFields) {
  const form = useAuthFormInteraction(busy, onSubmit);
  const nameError = form.showIssue('name') && !teacherName.trim() ? 'Enter your full name.' : undefined;
  const staffError = form.showIssue('staff') && !staffNumber.trim() ? 'Enter your staff ID.' : undefined;
  const emailError = form.showIssue('email') && !email.trim() ? 'Enter your work email.' : undefined;
  const passwordError = form.showIssue('password') ? passwordIssue(password, password) || undefined : undefined;
  const confirmationError = form.showIssue('confirmation') && password !== confirmPassword ? 'Passwords do not match.' : undefined;
  return (
    <form className="auth-card auth-controls" onSubmit={form.submit} aria-busy={form.busy} noValidate>
      {onBack && <Button color="link-gray" className="auth-card__back" onPress={onBack} isDisabled={form.busy}>
        <IconChevronLeft /><span>Back to home</span>
      </Button>}
      <header className="auth-card__header">
        <h2 className="auth-card__title">Activate your staff account</h2>
        <p className="auth-card__sub">Your email is verified. Confirm your staff details and choose a password.</p>
      </header>
      <div className="auth-form">
        <Input label="Full name" name="fullName" value={teacherName} onChange={onTeacherNameChange}
          autoComplete="name" isRequired isDisabled={form.busy} error={nameError} onBlur={() => form.touch('name')} />
        <Input label="Staff ID" name="staffNumber" value={staffNumber} onChange={onStaffNumberChange}
          placeholder="STAFF-0142" isRequired isDisabled={form.busy} error={staffError} onBlur={() => form.touch('staff')} />
        <Input label="Work email" name="email" type="email" isReadOnly={verifiedEmail} value={email}
          onChange={onEmailChange} placeholder="you@school.org" autoComplete="email" isRequired
          isDisabled={form.busy} error={emailError} onBlur={() => form.touch('email')} />
        <AuthPasswordField label="Password" value={password} onChange={onPasswordChange}
          show={showPassword} onToggleShow={onToggleShowPassword} autoComplete="new-password"
          disabled={form.busy} error={passwordError} onBlur={() => form.touch('password')} />
        <Input label="Confirm password" name="confirmPassword" type={showPassword ? 'text' : 'password'}
          autoComplete="new-password" value={confirmPassword} onChange={onConfirmPasswordChange} isRequired
          isDisabled={form.busy} error={confirmationError} onBlur={() => form.touch('confirmation')} />
        <AuthFormMessage message={nameError || staffError || emailError || passwordError || confirmationError ? undefined : errorMessage} />
        <Button type="submit" color="primary" className="auth-form__submit" isLoading={form.busy}>
          {form.busy ? 'Creating account…' : 'Activate staff account'}
        </Button>
      </div>
      <footer className="auth-card__footer">
        <p className="auth-card__switch">
          Already have an account?{' '}
          <Button color="link-gray" onPress={onSwitchToLogin} isDisabled={form.busy}>Sign in</Button>
        </p>
      </footer>
    </form>
  );
}
