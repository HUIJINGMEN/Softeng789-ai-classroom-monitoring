import { useEffect, useId, useRef, useState } from 'react';
import { apiMessage } from '../../lib/apiClient';
import {
  classifyClip, clipAnalysisAvailable, describeClip, validateClip,
  type ActionCandidates, type ClipAnalysisMode, type SceneDescription,
} from './clipAnalysisApi';
import './lessonClipAnalysis.css';

export default function LessonClipAnalysis({ sessionId }: Readonly<{ sessionId: string }>) {
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    void clipAnalysisAvailable(sessionId, controller.signal)
      .then(result => { if (!controller.signal.aborted) setEnabled(result.enabled); })
      .catch(() => { if (!controller.signal.aborted) setEnabled(false); });
    return () => controller.abort();
  }, [sessionId]);
  return enabled ? <details className="lesson-clip-analysis">
    <summary>Analyse a short clip</summary>
    <ClipReview key={sessionId} sessionId={sessionId} />
  </details> : null;
}

function ClipReview({ sessionId }: Readonly<{ sessionId: string }>) {
  const [file, setFile] = useState<File>();
  const [preview, setPreview] = useState('');
  const [approved, setApproved] = useState(false);
  const [busy, setBusy] = useState<ClipAnalysisMode>();
  const [error, setError] = useState('');
  const [actions, setActions] = useState<ActionCandidates>();
  const [scene, setScene] = useState<SceneDescription>();
  const requestRef = useRef<AbortController | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const heading = useId();
  const help = useId();

  useEffect(() => () => requestRef.current?.abort(), []);
  useEffect(() => {
    if (!file || !approved) { setPreview(''); return; }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file, approved]);

  function cancel() {
    requestRef.current?.abort();
    requestRef.current = null;
    setBusy(undefined);
  }

  function select(value?: File) {
    cancel();
    setApproved(false); setActions(undefined); setScene(undefined);
    const issue = value ? validateClip(value) : '';
    setError(issue);
    setFile(issue ? undefined : value);
    if ((!value || issue) && input.current) input.current.value = '';
  }

  async function run(mode: ClipAnalysisMode) {
    if (!file || !approved || requestRef.current) return;
    const controller = new AbortController();
    requestRef.current = controller;
    setBusy(mode); setError('');
    try {
      if (mode === 'actions') {
        setActions(undefined);
        const result = await classifyClip(sessionId, file, controller.signal);
        if (!controller.signal.aborted) setActions(result);
      } else {
        setScene(undefined);
        const result = await describeClip(sessionId, file, controller.signal);
        if (!controller.signal.aborted) setScene(result);
      }
    } catch (failure) {
      if (!controller.signal.aborted) setError(apiMessage(failure));
    } finally {
      if (requestRef.current === controller) {
        requestRef.current = null;
        setBusy(undefined);
      }
    }
  }

  return <section className="lesson-clip-review" aria-labelledby={heading}>
    <div className="lesson-clip-review__setup">
      <h2 id={heading}>Review a clip</h2>
      <p>Use one test clip or a recording of consenting adults. Results stay in this view and do not create records or alerts.</p>
      <label className="lesson-clip-review__file">
        <span>Video clip</span>
        <input ref={input} type="file" accept="video/mp4,.mp4" aria-describedby={help}
          onChange={event => select(event.currentTarget.files?.[0])} />
      </label>
      <p id={help} className="lesson-clip-review__help">H.264 MP4 · 0.5–12 seconds · up to 8 MB and 720p</p>
      {file && <label className="lesson-clip-review__confirm">
        <input type="checkbox" checked={approved} onChange={event => {
          const next = event.currentTarget.checked;
          setApproved(next);
          if (!next) { cancel(); setActions(undefined); setScene(undefined); setError(''); }
        }} />
        <span>This clip is synthetic, or everyone shown is an adult who agreed to this analysis.</span>
      </label>}
      <div className="lesson-clip-review__actions">
        <button type="button" className="btn btn--primary" disabled={!file || !approved || !!busy}
          onClick={() => void run('actions')}>Find action candidates</button>
        <button type="button" className="btn" disabled={!file || !approved || !!busy}
          onClick={() => void run('scene')}>Describe sampled frames</button>
        {busy ? <button type="button" className="btn" onClick={cancel}>Cancel</button>
          : file && <button type="button" className="btn" onClick={() => select()}>Clear clip</button>}
      </div>
      {busy && <p role="status">{busy === 'actions' ? 'Finding possible actions…' : 'Describing four sampled frames. This may take a moment…'}</p>}
      {error && <p className="notice notice--warn" role="alert">{error}</p>}
    </div>
    {preview && <div className="lesson-clip-review__evidence">
      <video src={preview} controls muted playsInline preload="metadata" aria-label="Preview of selected clip" />
      {actions && <section className="lesson-clip-review__result" aria-label="Action candidates">
        <h3>Action candidates</h3>
        <p>MMAction2 · model scores, not confirmed actions</p>
        <ol>{actions.predictions.map(item => <li key={item.label}>
          <span>{item.label}</span><span>{new Intl.NumberFormat('en-NZ', { style: 'percent', maximumFractionDigits: 1 }).format(item.score)}</span>
        </li>)}</ol>
      </section>}
      {scene && <section className="lesson-clip-review__result" aria-label="Scene description">
        <h3>Scene description</h3>
        <p>Qwen3-VL · four sampled frames, not continuous footage</p>
        <p>{scene.description.summary}</p>
        {scene.description.observations.length > 0 && <ul>{scene.description.observations.map((item, index) => <li key={index}>
          <strong>{item.frames.length === 1 ? 'Frame' : 'Frames'} {item.frames.join(', ')}:</strong> {item.detail}
        </li>)}</ul>}
      </section>}
      {(actions || scene) && <p role="status">Review the clip before acting on these suggestions.</p>}
    </div>}
  </section>;
}
