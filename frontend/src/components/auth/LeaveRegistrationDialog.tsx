import { createPortal } from 'react-dom';
import Modal from '../Modal';
import type { LeavePrompt } from '../../hooks/useLeaveGuard';

export default function LeaveRegistrationDialog({ onStay, onLeave }: LeavePrompt) {
  return createPortal(<Modal size="confirm" role="alertdialog" className="registration-policy-modal" title="Leave registration?"
    onClose={onStay} footer={<>
      <button type="button" className="btn" onClick={onLeave}>Leave</button>
      <button type="button" className="btn btn--primary" data-initial-focus onClick={onStay}>Keep editing</button>
    </>}>
    <div className="registration-policy-modal__body"><p>Your details and photos aren’t saved yet. If you leave now, you’ll need to enter them again.</p></div>
  </Modal>, document.body);
}
