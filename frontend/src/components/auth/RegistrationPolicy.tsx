import { useId, useState } from 'react';
import { createPortal } from 'react-dom';
import Modal from '../Modal';
import ContactPolicyContent from './ContactPolicyContent';
import { Checkbox } from './untitled-ui/Checkbox';
import { Button } from './untitled-ui/Button';
import type { RegistrationVisionProvider } from './registrationVision';
import { PolicyDialog, faceProvider, type PolicyKind } from '../../features/legal-notices';

export type RegistrationPolicyKind = 'face-adult' | 'face-minor' | 'contacts' | 'terms';

interface Props {
  readonly kind: RegistrationPolicyKind;
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
  readonly disabled: boolean;
  readonly error?: string;
  readonly visionProvider?: RegistrationVisionProvider;
  readonly localBackup?: boolean;
  /** Server version shown under the dialog title. */
  readonly version?: string;
}

/** The date of birth confirms an adult, so the adult label no longer repeats the age (upstream #41). */
const LABELS: Record<RegistrationPolicyKind, string> = {
  'face-adult': 'I agree to the face recognition policy.',
  'face-minor': 'I agree to face attendance under the face-data notice for students under 18.',
  contacts: 'I confirm these guardian details are accurate and accept the contact information policy.',
  terms: 'I accept the Terms of Use and the Privacy Statement.',
};

/** Each "Read" button opens one document; the label never contains a button, and opening never ticks the box. */
const DOCUMENTS: Record<RegistrationPolicyKind, readonly { kind: PolicyKind | 'contacts'; label: string }[]> = {
  'face-adult': [{ kind: 'face-adult', label: 'Read face recognition policy' }],
  'face-minor': [{ kind: 'face-minor', label: 'Read face-data notice for students under 18' }],
  contacts: [{ kind: 'contacts', label: 'Read contact information policy' }],
  terms: [{ kind: 'terms', label: 'Read the Terms of Use' }, { kind: 'privacy', label: 'Read the Privacy Statement' }],
};

export default function RegistrationPolicy({ kind, checked, onChange, disabled, error, visionProvider, localBackup = false, version }: Props) {
  const [open, setOpen] = useState<PolicyKind | 'contacts' | null>(null);
  const errorId = useId();
  const label = LABELS[kind];
  return <>
    <div className="registration-policy">
      <Checkbox isSelected={checked} onChange={onChange} aria-label={label.replace(/\.$/, '')}
        isDisabled={disabled} isRequired isInvalid={!!error} aria-describedby={error ? errorId : undefined} label={label} />
      <span className="registration-policy__actions">
        {DOCUMENTS[kind].map(document => <Button key={document.kind} color="link-gray" aria-haspopup="dialog"
          aria-label={document.label} onPress={() => setOpen(document.kind)}>
          {DOCUMENTS[kind].length > 1 ? document.label.replace('Read the ', '') : 'Read policy'}</Button>)}
      </span>
      {error && <p className="registration-policy__error" id={errorId}>{error}</p>}
    </div>
    {open === 'contacts' && createPortal(<Modal size="narrow" className="registration-policy-modal"
      title="Contact information policy" onClose={() => setOpen(null)} closeButton
      footer={<button type="button" className="btn btn--primary" onClick={() => setOpen(null)}>Done</button>}>
      <div className="registration-policy-modal__body"><ContactPolicyContent /></div>
    </Modal>, document.body)}
    {open && open !== 'contacts' && <PolicyDialog kind={open} provider={faceProvider(visionProvider, localBackup)}
      version={kind === 'terms' ? undefined : version} className="registration-policy-modal"
      bodyClassName="registration-policy-modal__body" onClose={() => setOpen(null)} />}
  </>;
}
