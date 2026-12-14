import { useId, useState } from 'react';
import { createPortal } from 'react-dom';
import Modal from '../Modal';
import ContactPolicyContent from './ContactPolicyContent';
import { Checkbox } from './untitled-ui/Checkbox';
import { Button } from './untitled-ui/Button';
import type { RegistrationVisionProvider } from './registrationVision';

type Policy = 'face' | 'contacts';
interface Props {
  readonly kind: Policy;
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
  readonly disabled: boolean;
  readonly error?: string;
  readonly visionProvider?: RegistrationVisionProvider;
  readonly localBackup?: boolean;
}

export default function RegistrationPolicy({ kind, checked, onChange, disabled, error, visionProvider, localBackup = false }: Props) {
  const [open, setOpen] = useState(false);
  const errorId = useId();
  const face = kind === 'face';
  const title = face ? 'Face recognition policy' : 'Contact information policy';
  return <>
    <div className="registration-policy">
      <Checkbox isSelected={checked} onChange={onChange}
        aria-label={face ? 'I agree to the face recognition policy' : 'I confirm these guardian details are accurate and accept the contact information policy'}
        isDisabled={disabled} isRequired isInvalid={!!error} aria-describedby={error ? errorId : undefined} label={face ? 'I agree to the face recognition policy.'
          : 'I confirm these guardian details are accurate and accept the contact information policy.'} />
      <Button color="link-gray" aria-haspopup="dialog" aria-label={`Read ${title.toLowerCase()}`}
        onPress={() => setOpen(true)}>Read policy</Button>
      {error && <p className="registration-policy__error" id={errorId}>{error}</p>}
    </div>
    {open && createPortal(<Modal size="narrow" className="registration-policy-modal" title={title}
      onClose={() => setOpen(false)} closeButton
      footer={<button type="button" className="btn btn--primary" onClick={() => setOpen(false)}>Done</button>}>
      <div className="registration-policy-modal__body">
        {face ? <>
          <h3>What you agree to</h3>
          <p>You confirm you are 18 or older and consent to seven face photos being processed for AI-assisted attendance and administrator review. Face matches can be incorrect and do not prove live presence.</p>
          <h3>Where your photos go</h3>
          <p>Each photo is sent for a quality check as soon as it is taken, before you submit. ClassLens does not save photos during this check.</p>
          <p>{visionProvider === 'cares'
            ? 'The CARES laboratory service receives your photos and stores enrolment photos under a random reference. This reference does not contain your name or student ID.'
            : visionProvider === 'openvino'
              ? 'The ClassLens visual service checks your head position and creates face templates. It does not send your photos to the CARES laboratory service.'
              : 'The configured local visual service processes your photos to create face templates.'}</p>
          {visionProvider === 'cares' && localBackup && <p>We also keep an encrypted face template on the ClassLens server, used only when the laboratory service is unavailable. Withdrawing consent deletes it.</p>}
          <h3>Storage and withdrawal</h3>
          <p>ClassLens encrypts pending review photos, keeps them for up to seven days, and removes them after approval, rejection or expiry. Approved face profiles expire after 30 days.</p>
          {visionProvider === 'cares' && <p>Removing a ClassLens profile does not delete laboratory photos. The current CARES interface has no remote deletion operation; laboratory staff must handle requests to remove those copies.</p>}
          <p>You can stop before submitting. Contact the school about withdrawal, corrections or help with attendance if you cannot use face registration. Camera observation and live video sharing have separate consent controls.</p>
        </> : <ContactPolicyContent />}
      </div>
    </Modal>, document.body)}
  </>;
}
