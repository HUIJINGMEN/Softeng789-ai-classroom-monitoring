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
import { studentRegistrationPayload } from '../components/auth/studentRegistrationModel';
import {
  AccountLinkRequestForm, ContactVerification, GuardianFaceLink, passwordIssue, type AccountLinkDetails,
} from '../features/account-access';
import { emptyProfileDraft, isMinor, profileIssue, schoolDate, type ProfileDraft } from '../features/student-signup';

type Mode = 'login' | 'register' | 'recover' | 'guardian-withdrawal';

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
  const [profile, setProfile] = useState<ProfileDraft>(emptyProfileDraft);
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

  const [fullName, setFullName] = useState('');

  const [staffNumber, setStaffNumber] = useState('');
  const [teacherName, setTeacherName] = useState('');

  const errorMessage = localError || auth.error;
  // The server issues the Student ID on approval. The age rule uses the Auckland date, as the server does.
  const today = schoolDate();
  const minor = isMinor(profile.dateOfBirth, today);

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

  // Students under 18 register with manual attendance: no face consent, no camera step and no photos.
  const submitStudentRegistration = async () => {
    if (!minor && !prepareFaceRegistration()) return;
    const registered = await auth.registerStudent(studentRegistrationPayload({
      email, fullName, password, profile, faceConsent: consent, noticeVersion: options.noticeVersion,
      contactPolicyAccepted, emailProof: verification?.token, today,
    }), minor ? [] : captures);
    if (registered) onRegistered?.();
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
      const detailsIssue = profileIssue(profile, { loginEmail: email.trim(), today });
      if (detailsIssue) { setLocalError(detailsIssue); return; }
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
      : issue;
    setLocalError(message || '');
    return !message;
  };

  // Login-email and guardian verification links confirm a contact; they never open a registration form.
  if (verification && (verification.purpose === 'STUDENT_EMAIL' || verification.purpose === 'GUARDIAN_VERIFICATION')) {
    return <ContactVerification token={verification.token} details={verification} />;
  }
  // Guardian face-data links record consent or withdrawal only; signup permission is a different link.
  if (verification && (verification.purpose === 'GUARDIAN_FACE_CONSENT' || verification.purpose === 'GUARDIAN_FACE_WITHDRAWAL')) {
    return <GuardianFaceLink token={verification.token} details={verification} />;
  }

  if (mode === 'guardian-withdrawal') {
    return <AccountLinkRequestForm purpose="GUARDIAN_FACE_WITHDRAWAL" onBack={() => switchMode('login')} />;
  }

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
      onGuardianWithdrawal={() => switchMode('guardian-withdrawal')}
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
      profile={profile} onProfileChange={next => { setProfile(next); setLocalError(''); auth.clearError(); }}
      minor={minor}
      onCheckAccountDetails={checkStudentAccountDetails}
      verifiedEmail={!!verification}
      role={role}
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
