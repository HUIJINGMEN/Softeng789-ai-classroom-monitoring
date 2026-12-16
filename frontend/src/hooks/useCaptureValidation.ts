import { useEffect, useRef, useState } from 'react';
import { apiMessage, request } from '../lib/apiClient';

interface CaptureCheck { accepted: boolean; reasons: string[]; message: string }
/** An error keeps the HTTP status when there was one, so a caller can tell a lost permission from a busy service. */
type CaptureOutcome = { status: 'accepted' | 'cancelled' }
  | { status: 'error'; message: string; httpStatus?: number }
  | { status: 'rejected'; reasons: string[]; message: string };

/** A late response must never restore a photo after consent withdrawal, cancellation or navigation. */
export function useCaptureValidation(path: string, noticeVersion?: string) {
  const active = useRef<AbortController | null>(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState('');
  const [rejectedPhoto, setRejectedPhoto] = useState('');
  useEffect(() => () => { active.current?.abort(); active.current = null; }, [path, noticeVersion]);

  function clear() { setError(''); setRejectedPhoto(''); }
  function cancel() {
    active.current?.abort(); active.current = null;
    setChecking(false); clear();
  }
  async function checkResult(photo: string, expectedPose?: string): Promise<CaptureOutcome> {
    if (active.current) return { status: 'cancelled' };
    const controller = new AbortController(); active.current = controller;
    setChecking(true); clear();
    const timer = window.setTimeout(() => controller.abort(), 25_000);
    try {
      const form = new FormData();
      form.append('image', await (await fetch(photo, { signal: controller.signal })).blob(), 'capture.jpg');
      if (expectedPose) form.append('expectedPose', expectedPose);
      if (noticeVersion !== undefined) {
        form.append('consentGiven', 'true'); form.append('adultConfirmed', 'true');
        form.append('noticeVersion', noticeVersion);
      }
      const result = await request<CaptureCheck>(path, { method: 'POST', body: form, signal: controller.signal });
      if (active.current !== controller) return { status: 'cancelled' };
      if (controller.signal.aborted) return timeout();
      if (typeof result?.accepted !== 'boolean' || !Array.isArray(result.reasons)
        || result.reasons.some(reason => typeof reason !== 'string')
        || result.accepted !== (result.reasons.length === 0) || typeof result.message !== 'string')
        throw new Error('Photo validation returned an invalid result. Please try again.');
      if (result.accepted) return { status: 'accepted' };
      setError(result.message); setRejectedPhoto(photo);
      return { status: 'rejected', message: result.message, reasons: result.reasons };
    } catch (error) {
      if (active.current !== controller) return { status: 'cancelled' };
      if (controller.signal.aborted) return timeout();
      const message = apiMessage(error);
      setError(message);
      const httpStatus = (error as { status?: unknown } | null)?.status;
      return typeof httpStatus === 'number' ? { status: 'error', message, httpStatus } : { status: 'error', message };
    } finally {
      window.clearTimeout(timer);
      if (active.current === controller) { active.current = null; setChecking(false); }
    }
  }
  function timeout(): CaptureOutcome {
    const message = noticeVersion === undefined ? 'Photo check timed out. Capture again, or choose manual attendance.' : 'Photo check timed out. Try the capture again.';
    setError(message);
    return { status: 'error', message };
  }
  async function check(photo: string, expectedPose?: string) {
    return (await checkResult(photo, expectedPose)).status === 'accepted';
  }
  return { checking, error, rejectedPhoto, check, checkResult, cancel, clear };
}
