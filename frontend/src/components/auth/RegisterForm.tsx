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
import type { RegistrationVisionProvider } from './registrationVision';
import type { RegistrationStep } from './StudentRegistrationProgress';
import {
  guardiansIssue, profileDetailsIssue, studentEmails, type GuardianDraft, type ProfileDraft, type ProfileField,
} from '../../features/student-signup';
import { Input } from './untitled-ui/Input';
import { Button } from './untitled-ui/Button';
import { useAuthFormInteraction } from './authFormInteraction';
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

/** Face registration availability and consent; only adults see them. */
interface FaceFields {
  readonly faceEnabled: boolean;
  readonly faceOptionsLoading?: boolean;
  readonly faceOptionsError?: string;
  readonly onRetryFaceOptions?: () => void;
  readonly visionProvider?: RegistrationVisionProvider;
  /** CARES with an encrypted local backup template (`CV_FALLBACK_PROVIDER=local`). */
  readonly localBackup?: boolean;
  readonly faceConsent: boolean;
  readonly onFaceConsentChange: (value: boolean) => void;
  readonly onManualAttendanceChange: (manual: boolean) => void;
}

/** The steps inside this form; face photos are a separate page. */
export type RegistrationSection = 'account' | 'about' | 'guardians';

interface StudentFields extends SharedFields, FaceFields {
  readonly contactPolicyAccepted: boolean;
  readonly onContactPolicyChange: (value: boolean) => void;
  readonly profile: ProfileDraft;
  readonly onProfileChange: (profile: ProfileDraft) => void;
  /** Under 18 on the signup date: manual attendance, so no face consent and no face step. */
  readonly minor: boolean;
  /** An adult chose to register without face photos. */
  readonly manualAttendance: boolean;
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
  faceEnabled, visionProvider, localBackup, faceConsent, onFaceConsentChange,
  faceOptionsLoading = false, faceOptionsError = '', onRetryFaceOptions,
  contactPolicyAccepted, onContactPolicyChange, profile, onProfileChange, minor,
  manualAttendance, onManualAttendanceChange, initialSection = 'account', leavePrompt,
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
  const manual = minor || manualAttendance;
  const agreementMissing = !contactPolicyAccepted || (!manual && !faceConsent);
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
      <RegistrationShell currentStep={STEP[section]} includeFace={!manual} busy={form.busy} leavePrompt={leavePrompt}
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

        <GuardianSection hidden={section !== 'guardians'} busy={form.busy} minor={minor} manualAttendance={manualAttendance}
          guardians={profile.guardians} onGuardiansChange={guardians => onProfileChange({ ...profile, guardians })}
          showErrors={guardiansAttempted} studentEmails={emails}
          activeGuardianId={activeGuardianId} onActiveGuardianChange={setActiveGuardianId}
          contactPolicyAccepted={contactPolicyAccepted} onContactPolicyChange={onContactPolicyChange}
          face={{ faceEnabled, faceOptionsLoading, faceOptionsError, onRetryFaceOptions, visionProvider, localBackup,
            faceConsent, onFaceConsentChange, onManualAttendanceChange }}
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
  readonly manualAttendance: boolean;
  readonly guardians: readonly GuardianDraft[];
  readonly onGuardiansChange: (guardians: GuardianDraft[]) => void;
  readonly showErrors: boolean;
  readonly studentEmails: readonly string[];
  readonly activeGuardianId?: string;
  readonly onActiveGuardianChange: (id: string) => void;
  readonly contactPolicyAccepted: boolean;
  readonly onContactPolicyChange: (value: boolean) => void;
  readonly face: FaceFields;
  readonly error: ReactNode;
}

/** Guardians and agreements. Adults continue to face photos; manual attendance (always used under 18) submits here. */
function GuardianSection({
  hidden, busy, minor, manualAttendance, guardians, onGuardiansChange, showErrors, studentEmails: emails, activeGuardianId,
  onActiveGuardianChange, contactPolicyAccepted, onContactPolicyChange, face, error,
}: GuardianSectionProps) {
  const { faceOptionsLoading = false, faceOptionsError = '', faceEnabled } = face;
  const manual = minor || manualAttendance;
  const faceBlocked = !manual && (faceOptionsLoading || !faceEnabled || !!faceOptionsError);
  const busyLabel = manual ? 'Submitting application…' : 'Creating account…';
  const idleLabel = manual ? 'Submit application' : faceOptionsLoading ? 'Checking availability…' : 'Continue to face photos';
  return <section className="auth-form registration-contact-section" aria-label="Parent or guardian and consent" hidden={hidden}>
    <GuardianFields guardians={guardians} onChange={onGuardiansChange} disabled={busy} showErrors={showErrors}
      studentEmails={emails} activeGuardianId={activeGuardianId} onActiveGuardianChange={onActiveGuardianChange} />
    <div className="registration-policies" role="group" aria-label="Agreements">
      {!manual && <RegistrationPolicy kind="face" checked={face.faceConsent} onChange={face.onFaceConsentChange}
        disabled={busy} visionProvider={face.visionProvider} localBackup={face.localBackup}
        error={showErrors && !face.faceConsent ? 'Agree to this policy, or use manual attendance below.' : undefined} />}
      <RegistrationPolicy kind="contacts" checked={contactPolicyAccepted} onChange={onContactPolicyChange} disabled={busy}
        error={showErrors && !contactPolicyAccepted ? 'Agree to this policy to continue.' : undefined} />
    </div>
    {minor ? <p className="registration-minor-note" role="status">
      Students under 18 use manual attendance, so no face photos are needed. Before approval, your main guardian
      verifies their email and gives permission, and the school confirms the relationship.
    </p> : manualAttendance ? <p className="registration-minor-note" role="status">
      You’ll use manual attendance: staff record it for you, so no face photos are needed. You can arrange face photos
      with your school after approval.{' '}
      <Button color="link-gray" onPress={() => face.onManualAttendanceChange(false)} isDisabled={busy}>Use face photos instead</Button>
    </p> : <>
      <FaceAvailability face={face} busy={busy} />
      <p className="registration-minor-note">
        Prefer not to use face photos?{' '}
        <Button color="link-gray" onPress={() => face.onManualAttendanceChange(true)} isDisabled={busy}>Use manual attendance</Button>
      </p>
    </>}
    <div className="registration-actions">
      <Button type="submit" color="primary" className="auth-form__submit" isLoading={busy} isDisabled={faceBlocked}>
        {busy ? busyLabel : idleLabel}
      </Button>
    </div>
    {error}
  </section>;
}

function FaceAvailability({ face, busy }: { readonly face: FaceFields; readonly busy: boolean }) {
  if (face.faceOptionsLoading) return <p className="registration-unavailable" role="status">Checking face registration availability…</p>;
  if (face.faceOptionsError) return <div className="registration-unavailable" role="alert">
    <p>{face.faceOptionsError}</p>
    <Button onPress={face.onRetryFaceOptions} isDisabled={busy}>Try again</Button>
  </div>;
  if (!face.faceEnabled) return <p className="registration-unavailable" role="status">
    AI face registration is currently unavailable. Try again later, or use manual attendance.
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
