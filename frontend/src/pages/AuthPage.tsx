import { type FormEvent, useEffect, useState } from 'react';
import LoginForm from '../components/auth/LoginForm';
import StudentFaceRegistrationStep from '../components/auth/StudentFaceRegistrationStep';
import { hasRequiredEnrollmentCaptures } from '../lib/faceEnrollment';
import { request } from '../lib/apiClient';
import type { FaceEnrollmentCapture } from '../types';
import RegisterForm from '../components/auth/RegisterForm';
import { isEmailAddress } from '../lib/emailAddress';
import type { Auth } from '../hooks/useAuth';
import type { UserRole } from '../types';
import { cleanParentContacts, CONTACT_POLICY_VERSION, parentContactIssue, type ParentContactDraft } from '../components/auth/studentRegistrationModel';
import { useStudentNumberReservation } from '../hooks/useStudentNumberReservation';
import AccountLinkRequestForm from '../features/account-access/AccountLinkRequestForm';
import type { AccountLinkDetails } from '../features/account-access/api';
import { passwordIssue } from '../features/account-access/accountLinkModel';

type Mode = 'login' | 'register' | 'recover';

interface Props {
  readonly auth: Auth;
  readonly initialMode?: Mode;
  readonly onBack?: () => void;
  readonly verification?: AccountLinkDetails & { token: string };
  readonly onRegistered?: () => void;
}

export default function AuthPage({ auth, initialMode = 'login', onBack, verification, onRegistered }: Props) {
  const [mode, setMode] = useState<Mode>(initialMode);
  const [role, setRole] = useState<UserRole>(verification && verification.role !== 'STUDENT' ? 'teacher' : 'student');
  const [faceStep, setFaceStep] = useState(false);
  const [consent, setConsent] = useState(false);
  const [contactPolicyAccepted, setContactPolicyAccepted] = useState(false);
  const [parentContacts, setParentContacts] = useState<ParentContactDraft[]>(() => [{ id: crypto.randomUUID(), phone: '', email: '' }]);
  const [captures, setCaptures] = useState<FaceEnrollmentCapture[]>([]);
  const [options, setOptions] = useState<{ faceEnabled: boolean; noticeVersion: string; provider?: 'cares' | 'local'; localBackup?: boolean }>({ faceEnabled: false, noticeVersion: '' });
  const [optionsLoading, setOptionsLoading] = useState(true);
  const [optionsError, setOptionsError] = useState('');
  const [optionsAttempt, setOptionsAttempt] = useState(0);
  useEffect(() => {
    let cancelled = false;
    setOptionsLoading(true);
    setOptionsError('');
    request<{ faceEnabled: boolean; noticeVersion: string; provider?: 'cares' | 'local'; localBackup?: boolean }>('/api/auth/registration-options')
      .then(value => { if (!cancelled) setOptions(value); })
      .catch(() => { if (!cancelled) setOptionsError('Could not check face registration availability. Please try again.'); })
      .finally(() => { if (!cancelled) setOptionsLoading(false); });
    return () => { cancelled = true; };
  }, [optionsAttempt]);
  const [showPassword, setShowPassword] = useState(false);
  const [localError, setLocalError] = useState('');

  const [email, setEmail] = useState(verification?.email ?? '');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  // The school assigns student IDs: the server reserves one for this form so it can be shown before submission.
  const studentId = useStudentNumberReservation(mode === 'register' && role === 'student');
  const studentNumber = studentId.reservation?.studentNumber ?? '';
  const [fullName, setFullName] = useState('');

  const [staffNumber, setStaffNumber] = useState('');
  const [teacherName, setTeacherName] = useState('');

  const errorMessage = localError || auth.error;
  // A reservation the server rejected (expired or already used) is replaced with a fresh student ID.
  const discardStudentId = studentId.discard;
  useEffect(() => {
    if (auth.errorCode === 'STUDENT_NUMBER_RESERVATION_INVALID') discardStudentId();
  }, [auth.errorCode, discardStudentId]);

  // Editing clears stale presentation errors; submission still uses the existing validators and APIs.
  const editField = (setValue: (value: string) => void) => (value: string) => {
    setValue(value);
    setLocalError('');
    auth.clearError();
  };

  const switchMode = (next: Mode) => {
    setShowPassword(false);
    setMode(next); setFaceStep(false); setCaptures([]); setConsent(false);
    setContactPolicyAccepted(false);
    setLocalError('');
    auth.clearError();
  };

  const switchRole = (next: UserRole) => {
    setShowPassword(false);
    setRole(next); setFaceStep(false); setCaptures([]); setConsent(false);
    setContactPolicyAccepted(false);
    setLocalError('');
    auth.clearError();
  };

  const submitLogin = async (event: FormEvent) => {
    event.preventDefault();
    setLocalError('');
    if (!email.trim() || !password) {
      setLocalError('Enter your email and password.');
      return;
    }
    if (!isEmailAddress(email.trim())) {
      setLocalError('Enter a valid email address.');
      return;
    }
    await auth.login({ email: email.trim(), password });
  };

  const prepareFaceRegistration = () => {
    if (!options.faceEnabled) {
      setLocalError('AI face registration is currently unavailable. Please try again later or contact the school.');
      return false;
    }
    if (!consent) {
      setLocalError('Read and accept the face recognition policy before continuing.');
      return false;
    }
    if (!faceStep) {
      setFaceStep(true);
      return false;
    }
    if (!consent || !hasRequiredEnrollmentCaptures(captures)) {
      setLocalError('Confirm consent and complete all seven captures.');
      return false;
    }
    return true;
  };

  const submitStudentRegistration = async () => {
    if (!prepareFaceRegistration()) return;
    if (!studentId.reservation) { setLocalError('Your student ID is still being assigned. Try again in a moment.'); return; }
    const registered = await auth.registerStudent({ studentNumber: studentId.reservation.studentNumber,
      studentNumberReservation: studentId.reservation.reservationToken, universityEmail: email.trim(),
      fullName: fullName.trim(), password, consentGiven: consent, attendanceMode: 'FACE',
      adultConfirmed: consent, noticeVersion: options.noticeVersion, emailProof: verification?.token,
      parentContacts: cleanParentContacts(parentContacts), contactPolicyAccepted,
      contactPolicyVersion: CONTACT_POLICY_VERSION }, captures);
    if (registered) { studentId.discard(); onRegistered?.(); }
  };

  const submitRegister = async (event: FormEvent) => {
    event.preventDefault();
    setLocalError('');

    const issue = passwordIssue(password, confirmPassword);
    if (issue) { setLocalError(issue); return; }

    if (role === 'student') {
      if (!email.trim() || !fullName.trim()) {
        setLocalError('Fill in every field.');
        return;
      }
      if (!isEmailAddress(email.trim())) {
        setLocalError('Enter a valid email address.');
        return;
      }
      const contactIssue = parentContactIssue(parentContacts);
      if (contactIssue) { setLocalError(contactIssue); return; }
      if (!contactPolicyAccepted) { setLocalError('Read and accept the contact information policy before continuing.'); return; }
      await submitStudentRegistration();
      return;
    }

    if (!staffNumber.trim() || !email.trim() || !teacherName.trim()) {
      setLocalError('Fill in every field.');
      return;
    }
    const registered = await auth.registerTeacher({
      staffNumber: staffNumber.trim(),
      email: email.trim(),
      name: teacherName.trim(),
      password,
      emailProof: verification?.token ?? ''
    });
    if (registered) onRegistered?.();
  };

  const checkStudentAccountDetails = () => {
    const issue = passwordIssue(password, confirmPassword);
    const message = !email.trim() || !fullName.trim()
      ? 'Enter your full name and email.'
      : !isEmailAddress(email.trim()) ? 'Enter a valid email address.'
      : issue || (studentId.reservation ? '' : 'Your student ID is still being assigned. Try again in a moment.');
    setLocalError(message || '');
    return !message;
  };

  if (mode === 'login') {
    return <LoginForm
      email={email}
      onEmailChange={editField(setEmail)}
      password={password}
      onPasswordChange={editField(setPassword)}
      showPassword={showPassword}
      onToggleShowPassword={() => setShowPassword((current) => !current)}
      errorMessage={errorMessage}
      busy={auth.busy}
      onSubmit={submitLogin}
      onSwitchToRegister={() => switchMode('register')}
      onForgotPassword={() => switchMode('recover')}
      onBack={onBack}
    />;
  }

  if (mode === 'recover' || (mode === 'register' && role !== 'student' && !verification)) {
    const registrationPurpose = role === 'student' ? 'STUDENT_REGISTRATION' : 'STAFF_ACTIVATION';
    const purpose = mode === 'recover' ? 'PASSWORD_RESET' : registrationPurpose;
    return <AccountLinkRequestForm purpose={purpose}
      onPurposeChange={purpose => switchRole(purpose === 'STUDENT_REGISTRATION' ? 'student' : 'teacher')}
      onBack={() => switchMode('login')} />;
  }


  if (faceStep && role === 'student') return <StudentFaceRegistrationStep
    visionProvider={options.provider} localBackup={options.localBackup}
    noticeVersion={options.noticeVersion}
    fullName={fullName}
    consentGiven={consent} onConsentChange={value => { setConsent(value); if (!value) setCaptures([]); }}
    captures={captures} onCapturesChange={(next) => { setCaptures(next); setLocalError(''); auth.clearError(); }} busy={auth.busy} errorMessage={errorMessage}
    onSubmit={submitRegister} onBackToDetails={() => { setFaceStep(false); setCaptures([]); setConsent(false); setLocalError(''); auth.clearError(); }}
  />;

  return (
    <RegisterForm
      faceEnabled={options.faceEnabled} visionProvider={options.provider} localBackup={options.localBackup}
      faceOptionsLoading={optionsLoading} faceOptionsError={optionsError}
      onRetryFaceOptions={() => setOptionsAttempt(attempt => attempt + 1)}
      faceConsent={consent} onFaceConsentChange={setConsent}
      contactPolicyAccepted={contactPolicyAccepted} onContactPolicyChange={setContactPolicyAccepted}
      parentContacts={parentContacts} onParentContactsChange={contacts => { setParentContacts(contacts); setLocalError(''); }}
      onCheckAccountDetails={checkStudentAccountDetails}
      verifiedEmail={!!verification}
      role={role}
      studentNumber={studentNumber} studentNumberStatus={studentId.status} onRetryStudentNumber={studentId.retry}
      onSwitchRole={switchRole}
      email={email}
      onEmailChange={editField(setEmail)}
      password={password}
      onPasswordChange={editField(setPassword)}
      confirmPassword={confirmPassword}
      onConfirmPasswordChange={editField(setConfirmPassword)}
      showPassword={showPassword}
      onToggleShowPassword={() => setShowPassword((current) => !current)}
      fullName={fullName}
      onFullNameChange={editField(setFullName)}
      staffNumber={staffNumber}
      onStaffNumberChange={editField(setStaffNumber)}
      teacherName={teacherName}
      onTeacherNameChange={editField(setTeacherName)}
      errorMessage={errorMessage}
      busy={auth.busy}
      onSubmit={submitRegister}
      onSwitchToLogin={() => switchMode('login')}
      onBack={onBack}
    />
  );
}
