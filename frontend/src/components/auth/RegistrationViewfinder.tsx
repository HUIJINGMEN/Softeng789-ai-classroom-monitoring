import { useState, type RefObject } from 'react';
import type { FaceEnrollmentPose } from '../../types';
import type { GuideDirection } from '../../lib/registrationCaptureGuide';
import { poseOutlines } from './registrationPoseOutline';

const move: Partial<Record<FaceEnrollmentPose, { title: string; point: GuideDirection }>> = {
  slight_left: { title: 'Turn slightly left', point: 'left' },
  left: { title: 'Turn farther left', point: 'left' },
  slight_right: { title: 'Turn slightly right', point: 'right' },
  right: { title: 'Turn farther right', point: 'right' },
  chin_up: { title: 'Raise your chin slightly', point: 'up' },
  chin_down: { title: 'Lower your chin slightly', point: 'down' },
};
const angles: Record<GuideDirection, number> = { left: -90, right: 90, up: 0, down: 180 };

interface Props {
  videoRef: RefObject<HTMLVideoElement>;
  pose?: FaceEnrollmentPose;
  direction?: GuideDirection;
  step: number;
  total: number;
  state: 'starting' | 'no-camera' | 'unavailable' | 'paused' | 'guiding' | 'checking' | 'retrying' | 'accepted';
  hint: string;
  hold: number;
  soundOn: boolean;
  onSoundToggle: () => void;
}

/** Draw the pose and hold progress in the mirrored preview; the actual captured image is unmirrored. */
export default function RegistrationViewfinder({ videoRef, pose, direction, step, total, state, hint, hold, soundOn, onSoundToggle }: Props) {
  const [aspect, setAspect] = useState(4 / 3);
  const cue = pose ? move[pose] : undefined;
  const point = direction ?? cue?.point;
  const outline = poseOutlines[pose ?? 'front'];
  const accepted = state === 'accepted';
  const moving = state === 'retrying' || (state === 'guiding' && hold === 0);
  const trace = accepted || state === 'checking' ? 1 : hold;
  const title = state === 'starting' ? 'Starting camera…'
    : state === 'no-camera' ? 'Camera unavailable'
    : state === 'unavailable' ? 'Face guide unavailable'
    : state === 'paused' ? 'Capture paused'
    : state === 'checking' ? 'Checking photo…'
    : state === 'retrying' ? 'Adjust your pose · auto capture is on'
    : accepted ? 'Photo accepted'
    : hold > 0 ? 'Hold still'
    : direction && direction !== cue?.point ? 'Adjust your pose'
    : cue?.title ?? 'Look straight ahead';
  return <div className="registration-viewfinder" data-state={state} hidden={!pose && !accepted}>
    <div className="registration-viewfinder__caption" role="status" aria-atomic="true">
      <svg className="registration-viewfinder__icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {accepted ? <path d="m5 12 4 4L19 6" />
          : moving && point ? <path d="M12 19V5m-5 5 5-5 5 5" transform={`rotate(${angles[point]} 12 12)`} />
          : <path d="M8 4H4v4m12-4h4v4M4 16v4h4m12-4v4h-4" />}
      </svg>
      <div className="registration-viewfinder__copy"><strong>{title}</strong>{hint && <span>{hint}</span>}</div>
      <span className="registration-viewfinder__step" aria-label={`Pose ${step} of ${total}`}>{step} / {total}</span>
    </div>
    <div className="registration-viewfinder__stage" style={{ aspectRatio: aspect }}>
      <video ref={videoRef} muted playsInline className="registration-face-camera"
        onLoadedMetadata={({ currentTarget: video }) => { if (video.videoWidth && video.videoHeight) setAspect(video.videoWidth / video.videoHeight); }} />
      <svg className="registration-viewfinder__outline" viewBox="-80 -100 160 200" fill="none" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <g key={pose} className="registration-viewfinder__head" transform={outline.mirrored ? 'scale(-1 1)' : undefined}>
          <path className="registration-viewfinder__shade" fillRule="evenodd" d={`M-600-600H600V600H-600Z${outline.head}`} />
          {outline.guides.map(line => <path key={line} className="registration-viewfinder__guide" d={line} />)}
          <g className="registration-viewfinder__line">
            <path d={outline.head} />
            {outline.ears.map(ear => <path key={ear} d={ear} />)}
          </g>
          {trace > 0 && <path className="registration-viewfinder__trace" d={outline.head} pathLength="1" strokeDasharray={`${trace} 1`} />}
        </g>
        {moving && point && <g transform={`rotate(${angles[point]})`}>
          <path className={`registration-viewfinder__direction registration-viewfinder__direction--${point}`}
            d={point === 'up' || point === 'down' ? 'm-6-82 6-5 6 5' : 'm-6-73 6-5 6 5'} />
        </g>}
      </svg>
      <button type="button" className="registration-viewfinder__sound" aria-label="Capture sound" aria-pressed={soundOn}
        title={soundOn ? 'Turn sound off' : 'Turn sound on'} onClick={onSoundToggle}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M11 5.5 7 9H4v6h3l4 3.5z" />
          <path d={soundOn ? 'M14.5 9.2a4 4 0 0 1 0 5.6M17 6.7a7.5 7.5 0 0 1 0 10.6' : 'm15.5 9.5 5 5m0-5-5 5'} />
        </svg>
      </button>
    </div>
  </div>;
}
