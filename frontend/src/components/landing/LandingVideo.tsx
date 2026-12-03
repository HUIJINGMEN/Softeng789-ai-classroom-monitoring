import { useEffect, useRef, useState } from 'react';

/** Decorative background, with reduced-motion preferences respected. */
export default function LandingVideo() {
  const video = useRef<HTMLVideoElement>(null);
  const [autoPlay] = useState(() => typeof window !== 'undefined'
    && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);

  useEffect(() => {
    const preference = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const respectPreference = () => { if (preference?.matches) video.current?.pause(); };
    respectPreference();
    preference?.addEventListener('change', respectPreference);
    return () => preference?.removeEventListener('change', respectPreference);
  }, []);

  return <video ref={video} className="landing__video" src="/media/landing-bg.mp4" autoPlay={autoPlay}
    muted loop playsInline preload="metadata" aria-hidden="true" tabIndex={-1} />;
}
