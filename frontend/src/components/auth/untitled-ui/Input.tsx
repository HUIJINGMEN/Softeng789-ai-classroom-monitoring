// Adapted from Untitled UI Free input/input.tsx, label.tsx and hint-text.tsx (MIT; see README.md).
import type { InputHTMLAttributes, ReactNode } from 'react';
import { Button as AriaButton, Group as AriaGroup, Input as AriaInput,
  Label as AriaLabel, Text as AriaText, TextField as AriaTextField,
  type TextFieldProps } from 'react-aria-components';

export interface InputProps extends Omit<TextFieldProps, 'children' | 'className' | 'spellCheck'> {
  readonly label: string;
  readonly labelAction?: ReactNode;
  readonly hint?: ReactNode;
  readonly error?: string;
  readonly placeholder?: string;
  readonly className?: string;
  readonly reserveFeedback?: boolean;
  readonly autoCapitalize?: InputHTMLAttributes<HTMLInputElement>['autoCapitalize'];
  readonly spellCheck?: boolean;
  readonly reveal?: { readonly visible: boolean; readonly onToggle: () => void };
}

export function Input({ label, labelAction, hint, error, placeholder, className = '', reveal,
  autoCapitalize, spellCheck, reserveFeedback = true, ...props }: InputProps) {
  return <AriaTextField {...props} validationBehavior="aria" isInvalid={!!error}
    data-input-wrapper data-input-size="md" className={`field uui-input${labelAction ? ' uui-input--with-action' : ''} ${className}`}>
    <AriaLabel data-label className="uui-input__label">{label}</AriaLabel>
    <AriaGroup isDisabled={props.isDisabled} isInvalid={!!error} className="uui-input__group">
      <AriaInput placeholder={placeholder} autoCapitalize={autoCapitalize} spellCheck={spellCheck} className="uui-input__control" />
      {reveal && <AriaButton type="button" className="uui-input__reveal" isDisabled={props.isDisabled}
        aria-label={reveal.visible ? 'Hide password' : 'Show password'} aria-pressed={reveal.visible}
        onPress={reveal.onToggle} preventFocusOnPress>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"
          strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          {reveal.visible ? <><path d="m3 3 18 18M10.6 6.1 12 6c6 0 9.5 6 9.5 6a15 15 0 0 1-3 3.7M6.2 6.3C3.8 8 2.5 12 2.5 12S6 18 12 18c1.3 0 2.5-.3 3.5-.7" /><path d="M9.9 9.8a3 3 0 0 0 4.2 4.3" /></>
            : <><path d="M2.5 12S6 6 12 6s9.5 6 9.5 6-3.5 6-9.5 6S2.5 12 2.5 12Z" /><circle cx="12" cy="12" r="3" /></>}
        </svg>
      </AriaButton>}
    </AriaGroup>
    {labelAction && <div className="uui-input__label-action">{labelAction}</div>}
    {(reserveFeedback || hint || error) && <AriaText slot="description"
      className="uui-input__feedback" data-error={!!error || undefined}
      aria-live="polite" aria-atomic="true">{error || hint || '\u00a0'}</AriaText>}
  </AriaTextField>;
}
