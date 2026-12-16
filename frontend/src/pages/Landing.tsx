import { useCallback, useEffect, useRef, useState } from 'react';
import BrandMark, { BRAND_NAME } from '../components/BrandMark';
import AuthPage from './AuthPage';
import type { Auth } from '../hooks/useAuth';
import type { ExitGuard } from '../hooks/useLeaveGuard';
import LandingVideo from '../components/landing/LandingVideo';

type AuthMode = 'login' | 'register';

/** Matches the slide transition duration on .landing__auth-slot .auth-card. */
const CLOSE_ANIMATION_MS = 220;

export default function Landing({ auth }: { readonly auth: Auth }) {
  // authOpen controls whether the auth layer is mounted at all.
  // authVisible controls the entered/exited transform+opacity state, so the
  // same CSS transition plays in reverse on close instead of an instant unmount.
  const [authOpen, setAuthOpen] = useState(false);
  const [authVisible, setAuthVisible] = useState(false);
  const [authMode, setAuthMode] = useState<AuthMode>('login');
  const closeTimeoutRef = useRef<number>();
  const openAnimationRef = useRef<number>();
  const openerRef = useRef<HTMLButtonElement | null>(null);
  const authSlotRef = useRef<HTMLDivElement | null>(null);
  const exitGuard: ExitGuard = useRef(null);

  // The teacher/student console sets body[data-theme="dark"] and leaves it
  // there after logout — several shared classes (e.g. .field input's text
  // colour) key off that attribute, so a stale value here would silently
  // wash out text against this page's own dark video. Landing always wants
  // the light-theme CSS variable defaults, so clear it on arrival.
  useEffect(() => {
    delete document.body.dataset.theme;
  }, []);

  const playCloseAnimation = useCallback(() => {
    window.clearTimeout(closeTimeoutRef.current);
    window.cancelAnimationFrame(openAnimationRef.current ?? 0);
    setAuthVisible(false);
    closeTimeoutRef.current = window.setTimeout(() => {
      setAuthOpen(false);
    }, window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 0 : CLOSE_ANIMATION_MS);
  }, []);

  useEffect(() => () => {
    window.clearTimeout(closeTimeoutRef.current);
    window.cancelAnimationFrame(openAnimationRef.current ?? 0);
  }, []);

  useEffect(() => {
    if (authVisible) authSlotRef.current?.querySelector<HTMLElement>('.auth-card__title')?.focus();
  }, [authVisible]);

  // Wait for React to reveal the landing controls before restoring keyboard focus.
  useEffect(() => {
    if (!authOpen) openerRef.current?.focus();
  }, [authOpen]);

  // Opening the panel is only a state change, not a real navigation — with
  // no history entry pushed, the browser's Back button skips straight past
  // it and leaves the whole app. Pushing a history entry here means Back
  // closes the panel first, same as clicking outside it or "Back to home".
  useEffect(() => {
    const handlePopState = () => {
      if (!authOpen) return;
      // Back has already left the panel's history entry, so put it back while the user decides.
      if (exitGuard.current?.()) { window.history.pushState({ authPanel: true }, ''); return; }
      playCloseAnimation();
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [authOpen, playCloseAnimation]);

  const openAuth = (mode: AuthMode, opener: HTMLButtonElement) => {
    window.clearTimeout(closeTimeoutRef.current);
    openerRef.current = opener;
    setAuthMode(mode);
    setAuthOpen(true);
    window.history.pushState({ authPanel: true }, '');
    // Double rAF: let the browser paint the off-screen starting state first,
    // then flip to the entered state so the transition actually animates.
    openAnimationRef.current = window.requestAnimationFrame(() => {
      openAnimationRef.current = window.requestAnimationFrame(() => setAuthVisible(true));
    });
  };

  // Route the close button/backdrop click through the same history entry
  // popState created, so browser Back and our own close control agree.
  const closeAuth = () => {
    if (window.history.state?.authPanel) {
      window.history.back();
    } else {
      playCloseAnimation();
    }
  };

  return (
    <div className={`landing${authOpen ? ' landing--auth-open' : ''}`}>
      <LandingVideo />
      <div className="landing__scrim" aria-hidden="true" />

      <header className="landing__top">
        <div className="landing__brand" aria-label={BRAND_NAME}>
          <span className="landing__brand-badge" aria-hidden="true">
            <BrandMark />
          </span>
          <strong className="landing__brand-name">{BRAND_NAME}</strong>
        </div>
      </header>

      <main className={`landing__main${authOpen ? ' landing__main--hidden' : ''}`} aria-hidden={authOpen}>
        <h1 className="landing__headline">
          <span className="landing__headline-line">See the classroom.</span>
          <span className="landing__headline-line">Support every student.</span>
        </h1>
        <div className="landing__actions">
          <button
            type="button"
            className="landing-btn landing-btn--primary"
            onClick={event => openAuth('login', event.currentTarget)}
          >
            Sign in
          </button>
          <button
            type="button"
            className="landing-btn landing-btn--ghost"
            onClick={event => openAuth('register', event.currentTarget)}
          >
            Create account
          </button>
        </div>
      </main>

      {authOpen && (
        <div ref={authSlotRef} className={`landing__auth-slot${authVisible ? ' landing__auth-slot--visible' : ''}`} role="main" aria-label="Account access">
          <AuthPage auth={auth} initialMode={authMode} onBack={closeAuth} exitGuard={exitGuard} />
        </div>
      )}
    </div>
  );
}
