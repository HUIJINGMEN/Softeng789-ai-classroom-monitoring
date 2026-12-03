import './registrationFace.css';
import './studentRegistration.css';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import AuthPasswordField, { newPasswordHint } from './AuthPasswordField';
import { IconChevronLeft } from '../icons';
import type { UserRole } from '../../types';
import ParentContactFields from './ParentContactFields';
import RegistrationPolicy from './RegistrationPolicy';
import RegistrationShell from './RegistrationShell';
import RegistrationStudentId from './RegistrationStudentId';
import type { StudentNumberStatus } from '../../hooks/useStudentNumberReservation';
import { parentContactIssue, type ParentContactDraft } from './studentRegistrationModel';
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

interface StudentFields extends SharedFields {
  readonly faceEnabled: boolean;
  readonly faceOptionsLoading?: boolean;
  readonly faceOptionsError?: string;
  readonly onRetryFaceOptions?: () => void;
  readonly visionProvider?: 'cares' | 'local';
  /** CARES with an encrypted local backup template (`CV_FALLBACK_PROVIDER=local`). */
  readonly localBackup?: boolean;
  readonly faceConsent: boolean;
  readonly onFaceConsentChange: (value: boolean) => void;
  readonly contactPolicyAccepted: boolean;
  readonly onContactPolicyChange: (value: boolean) => void;
  readonly parentContacts: readonly ParentContactDraft[];
  readonly onParentContactsChange: (contacts: ParentContactDraft[]) => void;
  readonly onCheckAccountDetails: () => boolean;
  readonly onSwitchRole: (role: UserRole) => void;

  readonly fullName: string;
  readonly studentNumber: string;
  /** The school student ID is reserved by the server when the form opens. */
  readonly studentNumberStatus?: StudentNumberStatus;
  readonly onRetryStudentNumber?: () => void;
  readonly onFullNameChange: (value: string) => void;
}

interface StaffFields extends SharedFields {
  readonly staffNumber: string;
  readonly onStaffNumberChange: (value: string) => void;
  readonly teacherName: string;
  readonly onTeacherNameChange: (value: string) => void;
}

type Props = StudentFields & StaffFields & { readonly role: UserRole };

type Section = 'account' | 'contacts';

const STUDENT_COPY: Record<Section, { title: string; sub: string }> = {
  account: {
    title: 'Create your student account',
    sub: 'Your school approves new accounts before you can sign in.'
  },
  contacts: {
    title: 'Parent or guardian',
    sub: 'Add a phone number and email for at least one parent or guardian.'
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
  contactPolicyAccepted, onContactPolicyChange, parentContacts, onParentContactsChange,
  onCheckAccountDetails, verifiedEmail = false, onSwitchRole,
  email, onEmailChange, password, onPasswordChange, confirmPassword, onConfirmPasswordChange,
  showPassword, onToggleShowPassword, fullName, onFullNameChange, studentNumber,
  studentNumberStatus = 'ready', onRetryStudentNumber,
  errorMessage, busy, onSubmit, onSwitchToLogin, onBack
}: StudentFields) {
  const [section, setSection] = useState<Section>('account');
  const [activeContactId, setActiveContactId] = useState<string>();
  const [contactsAttempted, setContactsAttempted] = useState(false);
  const title = useRef<HTMLHeadingElement>(null);

  // Moving between steps hands focus to the new heading so keyboard and screen-reader users land at its top.
  useEffect(() => {
    title.current?.focus();
  }, [section]);

  const continueToContacts = () => {
    if (onCheckAccountDetails()) setSection('contacts');
  };
  const handleSubmit = async (event: FormEvent) => {
    if (section === 'account') {
      event.preventDefault(); continueToContacts(); return;
    }
    if (!onCheckAccountDetails()) {
      event.preventDefault(); setSection('account'); return;
    }
    setContactsAttempted(true);
    const invalid = parentContacts.find(contact => parentContactIssue([contact]));
    if (invalid) setActiveContactId(invalid.id);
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

  const copy = STUDENT_COPY[section];
  const accountHasErrors = !!(nameError || emailError || passwordError || confirmationError);
  const error = <AuthFormMessage message={section === 'account' && accountHasErrors ? undefined : errorMessage} />;

  return (
    <form className="auth-card auth-card--wide auth-card--registration registration-details auth-controls" data-section={section}
      onSubmit={form.submit} aria-busy={form.busy} noValidate>
      <RegistrationShell currentStep={section === 'account' ? 1 : 2} onExit={onBack} busy={form.busy}>
        <header className="auth-card__header">
          <h2 className="auth-card__title" ref={title} tabIndex={-1}>{copy.title}</h2>
          <p className="auth-card__sub">{copy.sub}</p>
        </header>

        <section className="auth-form registration-account" aria-label="Your account" hidden={section !== 'account'}>
          <RegistrationStudentId value={studentNumber} status={studentNumberStatus} onRetry={onRetryStudentNumber} />
          <Input label="Full name" name="fullName" value={fullName} onChange={onFullNameChange}
            autoComplete="name" isDisabled={form.busy} isRequired
            onBlur={() => form.touch('name')} error={nameError} />
          <Input label="Email" name="email" type="email" isReadOnly={verifiedEmail} value={email}
            onChange={onEmailChange} placeholder="you@example.com" autoComplete="email"
            autoCapitalize="none" spellCheck={false} isDisabled={form.busy} isRequired
            hint={verifiedEmail ? undefined : 'Use your own email, not a parent’s.'}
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

        <section className="auth-form registration-contact-section" aria-label="Parent or guardian and consent"
          hidden={section !== 'contacts'}>
          <ParentContactFields contacts={parentContacts} onChange={onParentContactsChange} disabled={form.busy} showErrors={contactsAttempted}
            activeContactId={activeContactId} onActiveContactChange={setActiveContactId} />
          <div className="registration-policies" role="group" aria-label="Agreements">
            <RegistrationPolicy kind="face" checked={faceConsent} onChange={onFaceConsentChange}
              disabled={form.busy} visionProvider={visionProvider} localBackup={localBackup} />
            <RegistrationPolicy kind="contacts" checked={contactPolicyAccepted} onChange={onContactPolicyChange} disabled={form.busy} />
          </div>
          {faceOptionsLoading ? <p className="registration-unavailable" role="status">Checking face registration availability…</p>
            : faceOptionsError ? <div className="registration-unavailable" role="alert">
              <p>{faceOptionsError}</p>
              <Button onPress={onRetryFaceOptions} isDisabled={form.busy}>Try again</Button>
            </div>
              : !faceEnabled && <p className="registration-unavailable" role="status">AI face registration is currently unavailable. Please try again later or contact the school.</p>}
          <div className="registration-actions registration-actions--split">
            <Button className="registration-actions__back" onPress={() => setSection('account')} isDisabled={form.busy}>
              <IconChevronLeft /><span>Back</span>
            </Button>
            <Button type="submit" color="primary" className="auth-form__submit" isLoading={form.busy}
              isDisabled={faceOptionsLoading || !faceEnabled || !!faceOptionsError}>
              {form.busy ? 'Creating account…' : faceOptionsLoading ? 'Checking availability…' : 'Continue to face photos'}
            </Button>
          </div>
          {section === 'contacts' && error}
        </section>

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
