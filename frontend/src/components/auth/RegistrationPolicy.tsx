import { useState } from 'react';
import { createPortal } from 'react-dom';
import Modal from '../Modal';
import { Checkbox } from './untitled-ui/Checkbox';
import { Button } from './untitled-ui/Button';

type Policy = 'face' | 'contacts';
interface Props {
  readonly kind: Policy;
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
  readonly disabled: boolean;
  readonly visionProvider?: 'cares' | 'local';
  readonly localBackup?: boolean;
}

export default function RegistrationPolicy({ kind, checked, onChange, disabled, visionProvider, localBackup = false }: Props) {
  const [open, setOpen] = useState(false);
  const face = kind === 'face';
  const title = face ? 'Face recognition policy' : 'Contact information policy';
  return <>
    <div className="registration-policy">
      <Checkbox isSelected={checked} onChange={onChange}
        aria-label={face ? 'I am 18 or older and agree to the face recognition policy' : 'I confirm these guardian details are accurate and accept the contact information policy'}
        isDisabled={disabled} isRequired label={face ? 'I am 18 or older and agree to the face recognition policy.'
          : 'I confirm these guardian details are accurate and accept the contact information policy.'} />
      <Button color="link-gray" aria-haspopup="dialog" aria-label={`Read ${title.toLowerCase()}`}
        onPress={() => setOpen(true)}>Read policy</Button>
    </div>
    {open && createPortal(<Modal size="narrow" className="registration-policy-modal" title={title}
      onClose={() => setOpen(false)} closeButton
      footer={<button type="button" className="btn btn--primary" onClick={() => setOpen(false)}>Done</button>}>
      <div className="registration-policy-modal__body">
        {face ? <>
          <h3>What you agree to</h3>
          <p>You confirm you are 18 or older and consent to seven face photos being processed for AI-assisted attendance and administrator review. Face matches can be incorrect and do not prove live presence.</p>
          <h3>Where your photos go</h3>
          <p>{visionProvider === 'local'
            ? 'The configured local visual service processes your photos to create face templates.'
            : 'The CARES laboratory service receives your photos and stores enrolment photos under a random reference. This reference does not contain your name or student ID.'}</p>
          {visionProvider !== 'local' && localBackup && <p>We also keep an encrypted face template on the ClassLens server, used only when the laboratory service is unavailable. Withdrawing consent deletes it.</p>}
          <h3>Storage and withdrawal</h3>
          <p>ClassLens encrypts pending review photos, keeps them for up to seven days, and removes them after approval, rejection or expiry. Approved face profiles expire after 30 days.</p>
          {visionProvider !== 'local' && <p>Removing a ClassLens profile does not delete laboratory photos. The current CARES interface has no remote deletion operation; laboratory staff must handle requests to remove those copies.</p>}
          <p>You can stop before submitting. Contact the school about withdrawal, corrections or help with attendance if you cannot use face registration. Camera observation and live video sharing have separate consent controls.</p>
        </> : <>
          <h3>Your main parent or guardian</h3>
          <p>Add the full name, relationship, email and phone number of your main parent or guardian. You can add up to two more. You confirm you are authorised to provide these details and that each person knows their details are being shared with the school.</p>
          <h3>Guardian checks for students under 18</h3>
          <p>If you are under 18, your main guardian receives an email to verify their address and give permission for this signup, and the school confirms the relationship before approving your account. This permission does not cover face recognition or camera features.</p>
          <h3>Why accurate details matter</h3>
          <p>The school may use these contacts for student administration, attendance, account enquiries and urgent communication. False, borrowed or unreachable details can prevent important messages from reaching the right person and delay account review or assistance.</p>
          <h3>Keep information up to date</h3>
          <p>Check the details before submitting and contact the school if they change. You are responsible for providing accurate information. Apart from the main guardian’s email check above, entering a phone number or email does not verify ownership or deliverability.</p>
        </>}
      </div>
    </Modal>, document.body)}
  </>;
}
