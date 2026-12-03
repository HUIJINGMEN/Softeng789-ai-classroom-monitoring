import { passwordIssue } from '../../features/account-access/accountLinkModel';
import { Input } from './untitled-ui/Input';
import type { ReactNode } from 'react';

interface Props {
  readonly label: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly show: boolean;
  readonly onToggleShow: () => void;
  readonly autoComplete: 'current-password' | 'new-password';
  readonly disabled?: boolean;
  readonly error?: string;
  readonly onBlur?: () => void;
  readonly labelAction?: ReactNode;
}

/** Plain-language guidance for a new password; the rules themselves stay in passwordIssue. */
export function newPasswordHint(value: string): string {
  if (value.length > 0 && !passwordIssue(value, value)) return 'Password meets the requirements.';
  if (value.length > 0 && !value.trim()) return 'Password can’t be only spaces.';
  if (new TextEncoder().encode(value).length > 72) return 'Password is too long.';
  return 'At least 8 characters.';
}

export default function AuthPasswordField({ label, value, onChange, show, onToggleShow,
  autoComplete, disabled, error, onBlur, labelAction }: Props) {
  const creating = autoComplete === 'new-password';
  const valid = creating && value.length > 0 && !passwordIssue(value, value);
  return <Input label={label} labelAction={labelAction} className="uui-input--password" name="password" value={value} onChange={onChange}
    type={show ? 'text' : 'password'} autoComplete={autoComplete} isDisabled={disabled} isRequired
    onBlur={onBlur} error={error} reveal={{ visible: show, onToggle: onToggleShow }}
    hint={creating ? <span data-password-valid={valid || undefined}>{newPasswordHint(value)}</span> : undefined} />;
}
