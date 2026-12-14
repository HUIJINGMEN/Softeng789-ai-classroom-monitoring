import { useEffect, useRef, type ReactNode } from 'react';
import { poseOutlines } from './registrationPoseOutline';

/** Replaces the camera once every pose is taken, or when the school's final check sends one photo back. */
export default function RegistrationCaptureResult({ rejected = false, title, message, children }: Readonly<{
  rejected?: boolean; title: string; message: string; children: ReactNode;
}>) {
  const heading = useRef<HTMLHeadingElement>(null);
  // The camera disappears without a click, so take keyboard and screen-reader users to the result.
  useEffect(() => { heading.current?.focus(); }, [title]);
  return <div className="registration-result" data-rejected={rejected || undefined}>
    <svg className="registration-result__mark" viewBox="-68 -80 136 160" fill="none" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={poseOutlines.front.head} />
      {poseOutlines.front.ears.map(ear => <path key={ear} d={ear} />)}
      <path className="registration-result__sign" pathLength="1" d={rejected ? 'M0-26V8M0 25V25.5' : 'M-22 3-6 19 24-15'} />
    </svg>
    <h3 ref={heading} tabIndex={-1}>{title}</h3>
    <p>{message}</p>
    {children}
  </div>;
}
