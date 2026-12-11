import { useEffect, useId, useRef, type FormEvent } from 'react';
import AuthPasswordField from './AuthPasswordField';
import BrandMark, { BRAND_NAME } from '../BrandMark';
import { IconChevronLeft } from '../icons';
import { Input } from './untitled-ui/Input';
import { Button } from './untitled-ui/Button';
import AuthFormMessage from './AuthFormMessage';
import { useAuthFormInteraction } from './authFormInteraction';
import { isEmailAddress } from '../../lib/emailAddress';
import './authControls.css';
import './loginLayout.css';

interface Props {
  readonly email: string;
  readonly onEmailChange: (value: string) => void;
  readonly password: string;
  readonly onPasswordChange: (value: string) => void;
  readonly showPassword: boolean;
  readonly onToggleShowPassword: () => void;
  readonly errorMessage: string;
  readonly busy: boolean;
  readonly onSubmit: (event: FormEvent) => void | Promise<void>;
  readonly onSwitchToRegister: () => void;
  readonly onForgotPassword: () => void;
  readonly onBack?: () => void;
  /** Opens the guardian face-data withdrawal request; guardians have no account of their own. */
  readonly onGuardianWithdrawal?: () => void;
}

export default function LoginForm({
  email,
  onEmailChange,
  password,
  onPasswordChange,
  showPassword,
  onToggleShowPassword,
  errorMessage,
  busy,
  onSubmit,
  onSwitchToRegister,
  onForgotPassword,
  onBack,
  onGuardianWithdrawal
}: Props) {
  const titleId = useId();
  const title = useRef<HTMLHeadingElement>(null);
  const form = useAuthFormInteraction(busy, onSubmit);
  const emailError = form.showIssue('email') ? !email.trim() ? 'Enter your email address.'
    : !isEmailAddress(email.trim()) ? 'Enter a valid email address.' : undefined : undefined;
  const passwordError = form.showIssue('password') && !password ? 'Enter your password.' : undefined;
  useEffect(() => { title.current?.focus(); }, []);
  return (
    <form className="auth-card auth-card--login auth-controls" onSubmit={form.submit} aria-labelledby={titleId} aria-busy={form.busy} noValidate>
      {onBack && (
        <div className="login-navigation">
          <Button className="login-back" onPress={onBack} isDisabled={form.busy}>
            <IconChevronLeft /><span>Back to home</span>
          </Button>
        </div>
      )}
      <header className="auth-card__header">
        <p className="login-brand"><BrandMark className="login-brand__mark" /><span>{BRAND_NAME}</span></p>
        <h2 className="auth-card__title" id={titleId} ref={title} tabIndex={-1}>Welcome back</h2>
        <p className="auth-card__sub">Sign in with your email address, not your student ID.</p>
      </header>

      <div className="auth-form">
        <Input label="Email address" name="email" type="email" autoComplete="username"
          inputMode="email" autoCapitalize="none" spellCheck={false} isDisabled={form.busy} isRequired
          value={email} onChange={onEmailChange} placeholder="you@example.com"
          onBlur={() => form.touch('email')} error={emailError} />

        <AuthPasswordField
          label="Password"
          value={password}
          onChange={onPasswordChange}
          show={showPassword}
          onToggleShow={onToggleShowPassword}
          autoComplete="current-password"
          disabled={form.busy}
          onBlur={() => form.touch('password')} error={passwordError}
          labelAction={<Button color="link-gray" className="login-recovery" slot={null}
            onPress={onForgotPassword} isDisabled={form.busy}>Forgot password?</Button>}
        />
        <div className="login-submit">
          <Button type="submit" color="primary" className="auth-form__submit" isLoading={form.busy}>
            {form.busy ? 'Signing in…' : 'Sign in'}
          </Button>
          <AuthFormMessage message={emailError || passwordError ? undefined : errorMessage} />
        </div>
      </div>

      <div className="auth-card__switch auth-card__switch--divided">
        New here?{' '}
        <Button color="link-gray" onPress={onSwitchToRegister} isDisabled={form.busy}>
          Create an account
        </Button>
        {onGuardianWithdrawal && <div className="login-guardian">
          Parent or guardian?{' '}
          <Button color="link-gray" onPress={onGuardianWithdrawal} isDisabled={form.busy}>
            Withdraw face-data consent
          </Button>
        </div>}
      </div>
    </form>
  );
}
