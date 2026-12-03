import { useEffect, useState } from 'react';
import { apiMessage } from '../../lib/apiClient';
import { listStudentMakeupOptions, submitStudentMakeupRequest, type StudentMakeupOption } from '../../lib/studentPortalApi';

/** Owns make-up option loading and submission, independently of timetable layout. */
export function useMakeupRequest(studentId: string, lessonCreditId: string | null, onSubmitted: () => void) {
  const [options, setOptions] = useState<StudentMakeupOption[]>([]);
  const [selected, setSelected] = useState('');
  const [note, setNote] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    if (!lessonCreditId) return undefined;
    setLoading(true);
    listStudentMakeupOptions(studentId, lessonCreditId)
      .then(result => {
        if (!active) return;
        setOptions(result);
        setSelected(result[0]?.sessionId ?? '');
      })
      .catch(cause => active && setError(apiMessage(cause)))
      .finally(() => active && setLoading(false));
    return () => { active = false; };
  }, [lessonCreditId, studentId]);

  async function submit() {
    if (!lessonCreditId || !selected) return;
    setSaving(true);
    setError('');
    try {
      await submitStudentMakeupRequest(studentId, {
        lessonCreditId, preferredSessionId: selected, note: note.trim() || undefined
      });
      onSubmitted();
    } catch (cause) {
      setError(apiMessage(cause));
    } finally {
      setSaving(false);
    }
  }

  return { options, selected, setSelected, note, setNote, loading, saving, error, submit };
}
