import { useCallback, useEffect, useState } from 'react';
import { request } from '../lib/apiClient';

/** The school student ID held for this registration form, and the token that proves it. */
export interface StudentNumberReservation {
  studentNumber: string;
  reservationToken: string;
  expiresAt: string;
}

export type StudentNumberStatus = 'loading' | 'ready' | 'error';

const STORAGE_KEY = 'classlens.studentNumberReservation';
/** Reuse a stored reservation only while enough time is left to finish the form. */
const MIN_REMAINING_MS = 30 * 60 * 1000;
let pendingReservation: Promise<StudentNumberReservation> | null = null;

function storedReservation(now = Date.now()): StudentNumberReservation | null {
  try {
    const value = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as Partial<StudentNumberReservation> | null;
    if (!value || typeof value.studentNumber !== 'string' || !/^\d{9}$/.test(value.studentNumber)
      || typeof value.reservationToken !== 'string' || typeof value.expiresAt !== 'string'
      || Date.parse(value.expiresAt) - now < MIN_REMAINING_MS) return null;
    return value as StudentNumberReservation;
  } catch {
    return null;
  }
}

function storeReservation(value: StudentNumberReservation | null) {
  try {
    if (value) localStorage.setItem(STORAGE_KEY, JSON.stringify(value));
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Without storage a reload reserves a new number; the form still works.
  }
}

/** One request at a time, so a double-mounted form does not reserve two numbers. */
function reserveStudentNumber() {
  pendingReservation ??= request<StudentNumberReservation>('/api/auth/student-number-reservations', { method: 'POST' })
    .finally(() => { pendingReservation = null; });
  return pendingReservation;
}

/**
 * Reserves the school student ID shown on the registration form. The reservation is kept in this
 * browser so a reload shows the same number; it is discarded once used or rejected.
 */
export function useStudentNumberReservation(enabled: boolean) {
  const [reservation, setReservation] = useState<StudentNumberReservation | null>(() => storedReservation());
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!enabled || reservation) return;
    let cancelled = false;
    setFailed(false);
    reserveStudentNumber()
      .then(value => { storeReservation(value); if (!cancelled) setReservation(value); })
      .catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; };
  }, [enabled, reservation, attempt]);

  const retry = useCallback(() => setAttempt(value => value + 1), []);
  const discard = useCallback(() => { storeReservation(null); setReservation(null); }, []);
  return { reservation, status: reservationStatus(reservation, failed), retry, discard };
}

function reservationStatus(reservation: StudentNumberReservation | null, failed: boolean): StudentNumberStatus {
  if (reservation) return 'ready';
  return failed ? 'error' : 'loading';
}
