import { useId } from 'react';
import type { StudentNumberStatus } from '../../hooks/useStudentNumberReservation';

/** Shows a 9-digit ID as its two parts, sign-up date (YYMMDD) and daily number; copying still yields the plain digits. */
function GroupedDigits({ value }: { readonly value: string }) {
  if (!/^\d{9}$/.test(value)) return <>{value}</>;
  return <><span>{value.slice(0, 6)}</span><span className="registration-id__sequence">{value.slice(6)}</span></>;
}

function IdCardIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"
      strokeLinejoin="round" aria-hidden="true" focusable="false">
      <rect x="3" y="5" width="18" height="14" rx="2.5" />
      <circle cx="9" cy="11" r="2" />
      <path d="M6.5 15.5c.6-1.2 1.5-1.8 2.5-1.8s1.9.6 2.5 1.8M14.5 10h3.5M14.5 13.5h2.5" />
    </svg>
  );
}

interface Props {
  readonly value: string;
  readonly status?: StudentNumberStatus;
  readonly onRetry?: () => void;
}

/** The school student ID reserved for this registration. Shown, never typed; sign-in uses the email. */
export default function RegistrationStudentId({ value, status = 'ready', onRetry }: Props) {
  const labelId = useId();
  const descriptionId = useId();
  return (
    <section className="registration-id" aria-labelledby={labelId} aria-busy={status === 'loading' || undefined}>
      <span className="registration-id__icon" aria-hidden="true"><IdCardIcon /></span>
      <div className="registration-id__heading">
        <span id={labelId} className="registration-id__label">Student ID</span>
      </div>
      <output className="registration-id__value" aria-labelledby={labelId} aria-describedby={descriptionId}
        data-status={status === 'ready' ? undefined : status}>
        {status === 'ready' ? <GroupedDigits value={value} />
          : status === 'loading' ? 'Assigning…'
          : <button type="button" className="registration-id__retry" onClick={onRetry}>Try again</button>}
      </output>
      <p id={descriptionId}>{status === 'error'
        ? 'Your student ID could not be assigned. Check your connection and try again.'
        : 'Assigned by the school. You’ll sign in with your email.'}</p>
    </section>
  );
}
