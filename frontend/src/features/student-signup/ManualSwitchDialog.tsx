import Modal from '../../components/Modal';

interface Props {
  /** ClassLens holds face photos waiting for review: switching deletes them. */
  readonly photosPending: boolean;
  /** The photos may also have been checked by the CARES laboratory service, which keeps its own copies. */
  readonly externalCopies: boolean;
  readonly busy: boolean;
  readonly error: string;
  readonly onConfirm: () => void;
  /** Cancel, Esc and the close button all end here and send nothing. */
  readonly onCancel: () => void;
}

/** The pending student's last check before the switch to manual attendance, which cannot be undone from this page. */
export default function ManualSwitchDialog({ photosPending, externalCopies, busy, error, onConfirm, onCancel }: Props) {
  const consequence = photosPending
    ? 'Your face consent for this signup ends and the face photos waiting in ClassLens are deleted.'
    : 'Your face consent for this signup ends.';
  const laboratory = photosPending && externalCopies
    ? ' The CARES laboratory service may keep copies of photos it checked. They are not deleted from here: ask the school if '
      + 'you want laboratory staff to delete them.'
    : '';
  return <Modal size="confirm" role="alertdialog" onClose={onCancel} closeButton closeDisabled={busy}
    title="Switch to manual attendance?"
    subtitle={`${consequence} Staff will record your attendance, and you can ask about face attendance after approval.${laboratory}`}
    footer={<>
      <button type="button" className="btn" disabled={busy} onClick={onCancel}>Cancel</button>
      <button type="button" className="btn btn--primary" disabled={busy} onClick={onConfirm}>
        {busy ? 'Switching…' : photosPending ? 'Remove photos and switch' : 'Switch to manual attendance'}</button>
    </>}>
    {/* A failure is never shown as done; after a timeout the server may still have switched, so a refresh shows the truth. */}
    {error && <p className="form-error" role="alert">{error} Try again, or cancel and refresh to see your current status.</p>}
  </Modal>;
}
