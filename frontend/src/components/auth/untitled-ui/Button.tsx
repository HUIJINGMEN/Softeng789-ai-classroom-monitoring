// Adapted from Untitled UI Free buttons/button.tsx (MIT; see README.md).
import { Button as AriaButton, type ButtonProps as AriaButtonProps } from 'react-aria-components';
import type { ReactNode } from 'react';

interface Props extends Omit<AriaButtonProps, 'className' | 'children'> {
  readonly color?: 'primary' | 'secondary' | 'link-gray';
  readonly isLoading?: boolean;
  readonly className?: string;
  readonly children: ReactNode;
}

export function Button({ color = 'secondary', isLoading = false, isDisabled,
  children, className = '', type = 'button', ...props }: Props) {
  return <AriaButton {...props} type={type} isDisabled={isDisabled || isLoading} isPending={isLoading}
    data-loading={isLoading || undefined} aria-busy={isLoading || undefined}
    className={`uui-button uui-button--${color} ${className}`}>
    {isLoading && <svg aria-hidden="true" data-icon="loading" viewBox="0 0 20 20" className="uui-button__spinner" fill="none">
      <circle cx="10" cy="10" r="8" stroke="currentColor" strokeWidth="2" opacity=".3" />
      <circle className="uui-button__spinner-arc" cx="10" cy="10" r="8" stroke="currentColor"
        strokeWidth="2" strokeDasharray="12.5 50" strokeLinecap="round" />
    </svg>}
    <span data-text>{children}</span>
  </AriaButton>;
}
