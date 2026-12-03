// Adapted from Untitled UI Free checkbox/checkbox.tsx (MIT; see README.md).
import { Checkbox as AriaCheckbox, type CheckboxProps as AriaCheckboxProps } from 'react-aria-components';
import type { ReactNode } from 'react';

interface CheckboxBaseProps {
  readonly isSelected?: boolean;
  readonly isIndeterminate?: boolean;
  readonly isFocusVisible?: boolean;
  readonly isDisabled?: boolean;
}
export function CheckboxBase({ isSelected, isIndeterminate, isFocusVisible, isDisabled }: CheckboxBaseProps) {
  return <span className="uui-checkbox__box" data-selected={isSelected || isIndeterminate || undefined}
    data-focus-visible={isFocusVisible || undefined} data-disabled={isDisabled || undefined}>
    <svg aria-hidden="true" viewBox="0 0 14 14" fill="none">
      <path d={isIndeterminate ? 'M2.91675 7H11.0834' : 'M11.6666 3.5L5.24992 9.91667L2.33325 7'}
        stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  </span>;
}
interface Props extends Omit<AriaCheckboxProps, 'children' | 'className'> { readonly label: ReactNode }
export function Checkbox({ label, ...props }: Props) {
  return <AriaCheckbox {...props} validationBehavior="aria" className="uui-checkbox">
    {({ isSelected, isIndeterminate, isDisabled, isFocusVisible }) => <>
      <CheckboxBase {...{ isSelected, isIndeterminate, isDisabled, isFocusVisible }} />
      <span className="uui-checkbox__label">{label}</span>
    </>}
  </AriaCheckbox>;
}
