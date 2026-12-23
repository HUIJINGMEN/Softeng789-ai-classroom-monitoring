import './legal-notices.css';
import { createPortal } from 'react-dom';
import Modal from '../../components/Modal';
import { policyDocument, type FaceProvider, type PolicyKind } from './policyContent';

/** The sections of one policy, for a dialog or any page that shows the text in place. */
export function PolicySections({ kind, provider }: Readonly<{ kind: PolicyKind; provider?: FaceProvider }>) {
  return <>{policyDocument(kind, provider).sections.map(section => <section key={section.heading}>
    <h3>{section.heading}</h3>
    {section.body.map(paragraph => <p key={paragraph}>{paragraph}</p>)}
  </section>)}</>;
}

/**
 * Read-only policy text. Opening it never records acceptance; only the form's own checkbox does.
 * It renders in a portal so it never sits inside the form that opened it.
 */
export default function PolicyDialog({ kind, provider, version, className, bodyClassName, onClose }: Readonly<{
  kind: PolicyKind; provider?: FaceProvider; version?: string;
  /** The dark sign-in and guardian pages pass their own modal classes; the portal pages keep the theme's. */
  className?: string; bodyClassName?: string; onClose: () => void;
}>) {
  return createPortal(<Modal size="wide" className={['policy-modal', className].filter(Boolean).join(' ')}
    title={policyDocument(kind, provider).title} titleId="policy-dialog-title" onClose={onClose} closeButton
    subtitle={<>Draft pending legal review{version ? ` · version ${version}` : ''}</>}
    footer={<button type="button" className="btn btn--primary" onClick={onClose}>Done</button>}>
    <div className={bodyClassName ?? 'policy-dialog'}><PolicySections kind={kind} provider={provider} /></div>
  </Modal>, document.body);
}
