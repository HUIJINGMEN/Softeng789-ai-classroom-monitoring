import { useRef, useState, type FormEvent } from 'react';

/** Presentation state only: validation decisions and network requests stay with the existing controller. */
export function useAuthFormInteraction(externalBusy: boolean, onSubmit: (event: FormEvent) => void | Promise<void>) {
  const [submitted, setSubmitted] = useState(false);
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [pending, setPending] = useState(false);
  const inFlight = useRef(false);
  const busy = externalBusy || pending;
  const showIssue = (field: string) => submitted || touched[field];
  const touch = (field: string) => setTouched(previous => ({ ...previous, [field]: true }));
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (externalBusy || inFlight.current) return;
    setSubmitted(true);
    inFlight.current = true;
    setPending(true);
    const form = event.currentTarget as HTMLFormElement;
    try {
      await onSubmit(event);
      // Wait for inline validation to render before moving focus; never move focus after navigation.
      window.requestAnimationFrame(() => {
        if (form.isConnected) form.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
      });
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }
  return { busy, submitted, showIssue, touch, submit };
}
