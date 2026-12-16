import { useEffect, useRef, useState } from 'react';
import type { FrameResult } from '../../lib/camera';
import { IconMonitor } from '../../components/icons';
import { cameraProviderFor, createVisionCameraSession, type CameraProvider } from './cameraProvider';
import { getProfile } from '../photo-attendance';
import { classify, labels, matrixPose, ObservationTimeline, poseDifference, type Observation, type ObservationEvent, type Pose } from './observationModel';
import './webcamEvents.css';
import { sharingApi, type SharingWorkspace } from './sharingApi';
import { createSharingChannel } from './sharingChannel';
import { StudentLiveVideo } from '../live-video';
import { videoApi, type Workspace as VideoWorkspace } from '../live-video';
import LocalEyeHeadPanel from './LocalEyeHeadPanel';

function cameraSummary(provider: CameraProvider | null, localBackup: boolean, error: string): string {
  if (provider === 'cares') {
    return localBackup ? 'CARES laboratory processing · local backup for face detection' : 'CARES laboratory processing · no local model fallback';
  }
  if (provider === 'local') return 'On-device analysis';
  return error ? 'Camera configuration unavailable' : 'Loading camera configuration…';
}

export default function WebcamEventsPanel({ studentId }: Readonly<{ studentId?: string }>) {
  const video = useRef<HTMLVideoElement>(null);
  const session = useRef<ReturnType<typeof createVisionCameraSession> | null>(null);
  const [provider, setProvider] = useState<CameraProvider | null>(null);
  const [localBackup, setLocalBackup] = useState(false);
  const usesCares = provider === 'cares';
  const usesLocal = provider === 'local';
  const timeline = useRef(new ObservationTimeline());
  const reference = useRef<Pose | null>(null);
  const latest = useRef<{ pose: Pose; at: number } | null>(null);
  const [consent, setConsent] = useState(false);
  const [adult, setAdult] = useState(false);
  const [active, setActive] = useState(false);
  const [state, setState] = useState('Camera off');
  const [error, setError] = useState('');
  const [sample, setSample] = useState<FrameResult | null>(null);
  const [observation, setObservation] = useState<Observation | null>(null);
  const [delta, setDelta] = useState<Pose | null>(null);
  const [calibrated, setCalibrated] = useState(false);
  const [events, setEvents] = useState<ObservationEvent[]>([]);
  const [startedAt, setStartedAt] = useState(0);
  const [workspace, setWorkspace] = useState<SharingWorkspace | null>(null);
  const [selected, setSelected] = useState('');
  const [share, setShare] = useState(false);
  const [sharingState, setSharingState] = useState('Local test only · not sharing');
  const [withdrawing, setWithdrawing] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [camera, setCamera] = useState<MediaStream | null>(null);
  const [videoWorkspace, setVideoWorkspace] = useState<VideoWorkspace | null>(null);
  const [workspaceError, setWorkspaceError] = useState('');
  const [videoWorkspaceError, setVideoWorkspaceError] = useState('');
  const [experimentEnabled, setExperimentEnabled] = useState(false);
  const channel = useRef<ReturnType<typeof createSharingChannel> | null>(null);
  const closing = useRef<Promise<void>>(Promise.resolve());
  const mounted = useRef(true);

  useEffect(() => {
    if (!studentId) return;
    const abort = new AbortController();
    setWorkspaceError(''); setVideoWorkspaceError('');
    setWorkspace(null); setVideoWorkspace(null);
    setProvider(null); setLocalBackup(false); setConsent(false);
    getProfile(studentId).then(value => {
      if (abort.signal.aborted) return;
      setProvider(cameraProviderFor(value)); setLocalBackup(value.localBackup === true);
    }).catch(error => { if (!abort.signal.aborted) setError(error instanceof Error ? error.message : 'Could not load visual provider.'); });
    sharingApi.workspace(studentId, abort.signal).then(value => {
      if (!abort.signal.aborted) { setWorkspace(value); setWorkspaceError(''); }
    }).catch(error => {
      if (!abort.signal.aborted) setWorkspaceError(error instanceof Error ? error.message : 'Please retry.');
    });
    videoApi.workspace(studentId).then(value => {
      if (!abort.signal.aborted) { setVideoWorkspace(value); setVideoWorkspaceError(''); }
    }).catch(error => {
      if (!abort.signal.aborted) setVideoWorkspaceError(error instanceof Error ? error.message : 'Please retry.');
    });
    return () => abort.abort();
  }, [studentId, refresh]);

  function clearGeometry() {
    setSample(null); setObservation(null); setDelta(null); setCalibrated(false);
    latest.current = null; reference.current = null; timeline.current = new ObservationTimeline();
  }
  function stop(message = 'Camera off') {
    setAdult(false); setConsent(false);
    setSharingState('Event sharing off');
    session.current?.stop(); session.current = null;
    const current = channel.current; channel.current = null;
    if (current) {
      setSharingState('Sharing stopped');
      closing.current = current.stop().catch(() => {
        if (mounted.current) setSharingState('Stopped locally · server confirmation unavailable; connection expires within 35 seconds.');
      });
    }
    setCamera(null); setShare(false); setActive(false); setState(message); clearGeometry();
  }
  useEffect(() => {
    mounted.current = true;
    const hidden = () => {
      // A coding window or minimized tab is not absence. Retain capture, reset continuity.
      timeline.current = new ObservationTimeline(); latest.current = null;
      setSample(null); setObservation(null); setDelta(null);
      channel.current?.unavailable();
    };
    const leave = () => stop('Camera off');
    document.addEventListener('visibilitychange', hidden); window.addEventListener('pagehide', leave);
    return () => {
      mounted.current = false;
      document.removeEventListener('visibilitychange', hidden); window.removeEventListener('pagehide', leave);
      session.current?.stop(); session.current = null;
      void channel.current?.stop().catch(() => {}); channel.current = null;
    };
  }, []);

  // Sharing can be changed while the same camera keeps running. Serialize teardown
  // before a new run, including rapid off/on and consent withdrawal during startup.
  useEffect(() => {
    if (!camera || !share || !studentId || !workspace?.enabled || !adult || !consent) return;
    let cancelled = false;
    let sharing: ReturnType<typeof createSharingChannel> | null = null;
    timeline.current = new ObservationTimeline();
    setError('');
    setSharingState('Connecting event sharing…');
    void (async () => {
      await closing.current;
      if (cancelled) return;
      sharing = createSharingChannel(studentId, selected, workspace.noticeVersion, {
        onState: message => { if (!cancelled) setSharingState(message); },
        onFailure: message => {
          if (!cancelled) { setShare(false); setSharingState('Event sharing interrupted · camera continues'); setError(message); }
        }
      });
      channel.current = sharing;
      await sharing.start();
    })();
    return () => {
      cancelled = true;
      if (channel.current === sharing) channel.current = null;
      if (sharing) closing.current = sharing.stop().catch(() => {
        if (mounted.current) setSharingState('Stopped locally · server confirmation unavailable; connection expires within 35 seconds.');
      });
    };
  }, [camera, share, studentId, selected, workspace, adult, consent]);

  async function start() {
    if (!provider || !consent || !adult || session.current || !video.current) return;
    clearGeometry(); setEvents([]); setError(''); setActive(true); setStartedAt(performance.now());
    setSharingState(usesCares ? 'Teacher event sharing off · laboratory processing enabled' : 'Event sharing off · local analysis only');
    const current = createVisionCameraSession(video.current, {
      onState: setState,
      onMedia: setCamera,
      onFailure: message => { stop('Camera off · test interrupted'); setError(message); },
      onUnavailable: () => {
        timeline.current = new ObservationTimeline(); latest.current = null;
        setSample(null); setObservation(null); setDelta(null); channel.current?.unavailable();
      },
      onFrame: result => {
        setSample(result);
        const pose = result.count === 1 ? matrixPose(result.matrix) : null;
        latest.current = pose ? { pose, at: performance.now() } : null;
        const change = pose && reference.current ? poseDifference(pose, reference.current) : null;
        setDelta(change);
        const kind = result.count === 1 && (usesCares || pose && !reference.current) ? 'ONE_FACE' : classify(result.count, change);
        setObservation(kind);
        const event = timeline.current.update(kind, result.timestamp);
        channel.current?.frame(event);
        if (event) setEvents(previous => [event, ...previous].slice(0, 50));
      }
    }, provider, studentId);
    session.current = current;
    try {
      await current.start();
    } catch {
      if (session.current === current) {
        stop('Camera off · test interrupted');
        setError('Could not start the camera. Try again.');
      }
    }
  }
  async function withdraw() {
    if (!studentId) return;
    setWithdrawing(true); setShare(false); setError('');
    const current = channel.current; channel.current = null;
    if (current) closing.current = current.stop().catch(() => {});
    try {
      await closing.current;
      await sharingApi.withdraw(studentId);
      if (mounted.current) setSharingState('Sharing withdrawn · all your retained shared observations deleted');
    } catch (error) {
      if (mounted.current) setError(`Event sharing is off, but deletion was not confirmed. Retry Withdraw and delete. ${error instanceof Error ? error.message : ''}`);
    } finally { if (mounted.current) setWithdrawing(false); }
  }
  function calibrate() {
    if (!latest.current || performance.now() - latest.current.at > 1500) { setError('Wait for a fresh, single-face result before setting the reference.'); return; }
    reference.current = latest.current.pose; timeline.current = new ObservationTimeline();
    setCalibrated(true); setDelta({ yaw: 0, pitch: 0, roll: 0 }); setError('');
  }
  const sessions = [...new Map([...(workspace?.sessions ?? []), ...(videoWorkspace?.sessions ?? [])].map(s => [s.id, s])).values()];
  return <section className="webcam-events webcam-events--workspace" aria-label="Classroom camera">
    <header className="webcam-events__page-heading">
      <h1>Camera &amp; activity</h1>
      <p>Check your camera, follow observations, and choose what to share.</p>
    </header>
    <nav className="webcam-events__sections" aria-label="Camera sections">
      <a href="#camera-detection">Camera</a>
      <a href="#camera-observations">Observations</a>
      {studentId && <a href="#camera-sharing">Sharing</a>}
      <a href="#camera-experiments">Experiments</a>
    </nav>
    <section id="camera-detection" className="webcam-events__card" aria-labelledby="camera-detection-title">
    <div className="webcam-events__card-heading">
      <h2 id="camera-detection-title">Camera &amp; detection</h2>
      <p>{cameraSummary(provider, localBackup, error)}</p>
    </div>
    <div className="webcam-events__camera-grid">
      <div className="webcam-events__viewfinder">
        <div className="webcam-events__preview">
          <video ref={video} muted playsInline hidden={!active} aria-label="Local webcam preview" />
          {!active && <div className="webcam-events__placeholder"><span aria-hidden="true"><IconMonitor /></span><span>Preview appears after you start the camera</span></div>}
          {active && sample?.boxes.map((box, index) => <span key={index} className="webcam-events__box" style={{ left: `${box.x * 100}%`, top: `${box.y * 100}%`, width: `${box.width * 100}%`, height: `${box.height * 100}%` }}><b>Face {index + 1}</b></span>)}
        </div>
        <p className="webcam-events__camera-status" role="status"><span className="webcam-events__status-dot" data-active={Boolean(camera)} aria-hidden="true" />{state}</p>
      </div>
      <div className="webcam-events__setup">
        <fieldset className="webcam-events__consent">
          <legend>Before you start</legend>
          <p>Audio is off. No video is recorded by this app. Keep other people out of view unless they agree.</p>
          <label><input type="checkbox" checked={adult} onChange={e => { setAdult(e.target.checked); if (!e.target.checked) { stop(); setEvents([]); } }} /> I am 18 or older and volunteering to test this feature.</label>
          {provider && <label><input type="checkbox" checked={consent} onChange={e => { setConsent(e.target.checked); if (!e.target.checked) { stop(); setEvents([]); } }} /> {usesCares ? `I agree to send sampled camera images to the CARES laboratory AI service for face detection and pose estimation.${localBackup ? ' If CARES is unavailable, the ClassLens server detects faces instead.' : ''} I can stop at any time.` : 'I agree to camera analysis in this browser. Analysis does not upload images. I can stop at any time.'}</label>}
        </fieldset>
        {studentId && <div className="webcam-events__session">
          <label htmlFor="webcam-session">Class session for sharing</label>
          <select id="webcam-session" value={selected} disabled={active || withdrawing} onChange={e => setSelected(e.target.value)} aria-describedby="webcam-session-help">
            <option value="">Choose a class (optional)</option>
            {sessions.map(s => <option key={s.id} value={s.id} disabled={!s.open}>{s.course} · {new Date(s.startTime).toLocaleString()} {s.open ? '' : '(closed)'}</option>)}
          </select>
          <small id="webcam-session-help">Choose before starting to share. Opens 15 minutes before class until its end. Stop camera to change class.</small>
        </div>}
        <div className="webcam-events__controls">
          <button className={active ? 'btn' : 'btn btn--primary'} type="button" onClick={() => void start()} disabled={active || withdrawing || !provider || !adult || !consent}>Start camera</button>
          <button className={active ? 'btn btn--primary' : 'btn'} type="button" onClick={() => stop()} disabled={!active}>Stop camera</button>
        </div>
        {error && <p className="webcam-events__error" role="alert">{error}</p>}
      </div>
    </div>
    {usesLocal && <div className="webcam-events__reference">
      <div><h3>Head direction reference</h3><p>{calibrated ? 'Reference set for this camera session.' : 'Look straight at the camera, then set your forward position.'}</p></div>
      <button className="btn" type="button" onClick={calibrate} disabled={!active || sample?.count !== 1 || !latest.current}>Set forward reference</button>
    </div>}
    {usesCares && <p>Pose keypoints: {sample?.pose ? 'received from CARES' : sample?.pose === null ? 'not available from CARES right now' : 'waiting for laboratory results'}. This connection does not classify fighting or falls. Legacy head-direction and eye models are inactive.</p>}
    <details className="webcam-events__details"><summary>Camera privacy and stopping</summary>
      <p>This camera does not record attendance, verify identity or measure attention or sleep.</p>
      <p className="webcam-events__lifecycle">Camera stays on when switching windows. Stop it or leave this screen to release it. Both sharing switches and camera-processing consent reset when stopped.</p>
    </details>
    </section>
    <div className="webcam-events__workspace-grid">
    <section id="camera-observations" className="webcam-events__card webcam-events__observations" aria-label="Recent camera observations">
      <div className="webcam-events__card-heading"><h2>Recent observations</h2><p>{usesCares ? 'Laboratory face visibility · page-local history' : 'Face visibility and head movement · local history'}</p></div>
      <div className="webcam-events__readout" aria-label="Current face visibility">
        <span>Current detection</span>
        <strong>{observation ? labels[observation] : active ? 'Waiting for a usable camera frame' : 'Face detection is off'}</strong>
        <span>Does not record attendance or measure attention or sleep</span>
      </div>
      <div className="webcam-events__heading webcam-events__history-heading"><h3>Session history <small>{events.length}/50</small></h3><button className="btn" type="button" disabled={!events.length} onClick={() => setEvents([])}>Clear observations</button></div>
      {!events.length ? <p className="webcam-events__empty">{active ? 'No sustained observations yet.' : 'Start the camera to see observations here.'}</p> : <ol className="webcam-events__history">{events.map((event, index) => <li key={`${event.at}-${index}`}><strong>{labels[event.kind]}</strong><span>{Math.round((event.at - startedAt) / 1000)}s after start · observed for {(event.durationMs / 1000).toFixed(1)}s</span></li>)}</ol>}
      <small>Kept in this page's memory. Starting again or leaving clears this list. Sharing is optional below.</small>
      <details className="webcam-events__details"><summary>Detection details and reference settings</summary>
        {usesLocal && <p>{calibrated ? 'Reference set. Slowly turn or tilt your head to test direction changes.' : 'Look straight at the camera, then choose Set forward reference to test head direction.'} Preview is not mirrored. Reference resets when the test stops.</p>}
        {sample && <div className="webcam-events__readout">
          <span>{usesCares ? 'Laboratory round trip' : 'Inference'}: {Math.round(sample.inferenceMs)} ms</span>
          {delta && <span>Change from reference: yaw {delta.yaw.toFixed(0)}° · pitch {delta.pitch.toFixed(0)}° · roll {delta.roll.toFixed(0)}°</span>}
        </div>}
        <p>Observation thresholds: no face for 10 seconds; multiple faces for 2 seconds. {usesCares ? 'Delayed laboratory replies reset observation timing.' : 'Changed head direction uses a 2-second threshold.'} Poor lighting and occlusion can cause missed detections. Camera errors and stalled frames are not absence events.</p>
        <p>Only the latest 50 local observations are kept in this page's memory. Clearing this list does not delete shared records; use Withdraw and delete for that.</p>
        <p>Your browser may pause analysis in the background; missing samples are never counted as absence.</p>
      </details>
    </section>
    {studentId && <section id="camera-sharing" className="webcam-events__card webcam-events__card--sharing" aria-labelledby="camera-sharing-title">
      <div className="webcam-events__card-heading"><h2 id="camera-sharing-title">Share with your teacher</h2><p>Optional · choose each type independently</p></div>
      <div className="webcam-events__sharing-context"><p>{selected ? `Selected class: ${sessions.find(s => s.id === selected)?.course ?? 'Class session'}` : 'To share, choose a class in Camera & detection before starting.'} Neither switch is enabled automatically.</p><button className="btn" type="button" disabled={active || withdrawing} onClick={() => setRefresh(v => v + 1)}>Refresh sharing sessions</button></div>
      <div className="webcam-events__sharing-grid">
      <fieldset className="webcam-events__sharing">
      <legend>Observation event sharing</legend>
      <p>Share event types, durations and connection metadata with class teachers/admins. This sharing channel sends no images; {usesCares ? 'camera analysis separately sends sampled images to CARES. ' : ''}Records expire 24 hours after sharing starts.</p>
      {workspaceError ? <p role="alert">Could not load event sharing availability. {workspaceError}</p> : !workspace ? <p>Loading event sharing availability…</p> : !workspace.enabled ? <p>Event sharing is disabled on this server. Camera analysis and separately enabled video sharing have their own controls.</p> : null}
      <label><input type="checkbox" checked={share} disabled={withdrawing || !camera || !workspace?.enabled || !workspace.sessions.some(s => s.id === selected && s.open)} onChange={e => {
        setShare(e.target.checked);
        if (!e.target.checked) {
          const current = channel.current; channel.current = null;
          if (current) closing.current = current.stop().catch(() => {});
          setSharingState('Event sharing off · camera continues');
        }
      }} /> Share observation events — I voluntarily agree to this sharing.</label>
      <div className="webcam-events__controls">
        <button className="btn" type="button" disabled={withdrawing} onClick={() => void withdraw()}>{withdrawing ? 'Deleting…' : 'Withdraw and delete shared observations'}</button>
      </div>
      <p><output>{sharingState}</output></p>
      <details><summary>Event privacy and deletion</summary><p>Stopping retains records until expiry. Withdraw and delete removes all your retained shared observations without stopping live video. Observations do not verify identity, attendance, attention or sleep. Manual/photo attendance remains available.</p></details>
    </fieldset>
    <StudentLiveVideo studentId={studentId} camera={camera} selected={selected} workspace={videoWorkspace} loadError={videoWorkspaceError} />
    </div></section>}
    <section id="camera-experiments" className="webcam-events__card webcam-events__experiments" aria-labelledby="camera-experiments-title">
    <div className="webcam-events__card-heading"><h2 id="camera-experiments-title">Experimental tools</h2></div>
    <details className="webcam-events__details"><summary>Experimental eye and head observations · local only · {experimentEnabled ? 'On' : 'Off'}</summary>
      {usesLocal ? <LocalEyeHeadPanel sample={sample} camera={camera} onEnabledChange={setExperimentEnabled} />
        : <p>The eye and head experiment is available only with browser-local analysis.</p>}
    </details>
    </section>
    </div>
  </section>;
}
