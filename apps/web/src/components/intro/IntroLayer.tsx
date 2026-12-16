import { useEffect, useRef, useState } from 'react';
import { readAppearance } from '../../lib/appearance';

type IntroChoice = { language: 'ar' | 'en'; theme: 'dark' | 'light' };

/** The four user-provided openings correspond to the saved language and appearance. */
export default function IntroLayer() {
  const [choice, setChoice] = useState<IntroChoice | null>(null);
  const [visible, setVisible] = useState(true);
  const [leaving, setLeaving] = useState(false);
  const finished = useRef(false);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const skipRef = useRef<HTMLButtonElement>(null);

  function finish() {
    if (finished.current) return;
    finished.current = true;
    // The opening is a first-visit greeting: remember it so the next page load
    // goes straight to the site. The brand page can still replay it explicitly.
    try { localStorage.setItem('cloudplay-intro-seen', '1'); } catch { /* Storage is optional. */ }
    setLeaving(true);
    closeTimer.current = setTimeout(() => setVisible(false), 350);
  }

  useEffect(() => {
    let language: IntroChoice['language'] = 'ar';
    let theme: IntroChoice['theme'] = 'dark';
    let reduceMotion = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let seen = false;
    try {
      if (localStorage.getItem('cloudplay-language') === 'en') language = 'en';
      // 'black' (OLED) shares the dark opening film.
      theme = readAppearance() === 'light' ? 'light' : 'dark';
      if (localStorage.getItem('cloudplay-reduce-motion') === 'true') reduceMotion = true;
      seen = localStorage.getItem('cloudplay-intro-seen') === '1';
    } catch { /* Storage is optional. */ }
    if (reduceMotion || seen) {
      finished.current = true;
      Promise.resolve().then(() => setVisible(false));
    } else {
      Promise.resolve().then(() => setChoice({ language, theme }));
    }
    // A stalled or unsupported video must never prevent using the site.
    const safety = setTimeout(() => finish(), 9000);
    // The brand page's “replay intro” action clears the marker and replays here.
    const onReplay = () => {
      try { localStorage.removeItem('cloudplay-intro-seen'); } catch { /* Storage is optional. */ }
      finished.current = false;
      setLeaving(false);
      setChoice({ language, theme });
      setVisible(true);
    };
    window.addEventListener('cp-intro-replay', onReplay);
    return () => {
      clearTimeout(safety);
      window.removeEventListener('cp-intro-replay', onReplay);
      if (closeTimer.current) clearTimeout(closeTimer.current);
    };
  }, []);

  useEffect(() => {
    if (!visible || !choice) return;
    const htmlOverflow = document.documentElement.style.overflow;
    const bodyOverflow = document.body.style.overflow;
    document.documentElement.style.overflow = 'hidden';
    document.body.style.overflow = 'hidden';
    // An arrow key brings TV-remote focus to the skip control.
    const onKeyDown = (event: KeyboardEvent) => {
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key) && document.activeElement !== skipRef.current) {
        event.preventDefault();
        try { skipRef.current?.focus({ preventScroll: true }); } catch { skipRef.current?.focus(); }
      } else if (event.key === 'Escape' || event.key === 'BrowserBack' || event.keyCode === 461) {
        event.preventDefault(); finish();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => { window.removeEventListener('keydown', onKeyDown); document.documentElement.style.overflow = htmlOverflow; document.body.style.overflow = bodyOverflow; };
  }, [visible, choice]);

  if (!visible || !choice) return null;
  const ar = choice.language === 'ar';
  return (
    <div className={`intro-layer reference-intro reference-intro-${choice.theme}${leaving ? ' reference-intro-exit' : ''}`}>
      <video
        className="reference-intro-video"
        src={`/intro/${choice.theme}-${choice.language}.mp4`}
        autoPlay muted playsInline preload="auto"
        aria-hidden="true"
        onEnded={finish}
        onError={finish}
        onCanPlay={event => { const playback = event.currentTarget.play(); if (playback && typeof playback.catch === 'function') void playback.catch(finish); }}
      />
      <button ref={skipRef} type="button" className="reference-intro-skip" onClick={finish} aria-label={ar ? 'تخطي المقدمة' : 'Skip intro'}>
        {ar ? 'تخطي المقدمة' : 'Skip intro'} <span aria-hidden="true">›</span>
      </button>
    </div>
  );
}
