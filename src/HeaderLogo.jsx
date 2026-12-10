import { useLayoutEffect, useRef } from "react";

// Header logo: the P icon + "PAXO" wordmark. When someone opens the web app (once per browser session), the icon
// drops in and then each letter jumps up and lands in its place, one after another, with a small squash on landing.
// Transforms and opacity only, so the header never reflows. Skipped for reduced motion and for crawlers/headless tools.

const KEY = "paxo_logo_anim";
const LETTERS = ["P", "A", "X", "O"];

function shouldPlay() {
  if (typeof window === "undefined") return false;
  try {
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return false;
    if (/bot|crawl|spider|slurp|lighthouse|pagespeed|headless/i.test(navigator.userAgent)) return false;
    if (sessionStorage.getItem(KEY)) return false;
    sessionStorage.setItem(KEY, "1");
    return true;
  } catch {
    return false;
  }
}

// One jump: from just below and small, up past its place, land with a squash, a tiny rebound, then settle.
const JUMP = [
  { offset: 0, opacity: 0, transform: "translateY(55%) scale(0.6)" },
  { offset: 0.38, opacity: 1, transform: "translateY(-60%) scale(1.06, 1.06)", easing: "cubic-bezier(.4,0,.8,.6)" },
  { offset: 0.62, transform: "translateY(0) scale(1.14, 0.84)", easing: "cubic-bezier(.2,.6,.4,1)" },
  { offset: 0.8, transform: "translateY(-10%) scale(0.97, 1.04)", easing: "cubic-bezier(.4,0,.6,1)" },
  { offset: 1, opacity: 1, transform: "translateY(0) scale(1, 1)" },
];
const DROP = [
  { offset: 0, opacity: 0, transform: "translateY(-120%) rotate(-12deg)" },
  { offset: 0.55, opacity: 1, transform: "translateY(0) rotate(0deg) scale(1.08, 0.9)", easing: "cubic-bezier(.3,0,.7,.4)" },
  { offset: 0.78, transform: "translateY(-12%) scale(0.97, 1.03)", easing: "cubic-bezier(.3,.6,.5,1)" },
  { offset: 1, opacity: 1, transform: "translateY(0) scale(1, 1)" },
];

export default function HeaderLogo() {
  const iconRef = useRef(null);
  const letterRefs = useRef([]);

  // Layout effect: the hidden starting pose is applied before the first paint, so nothing flashes.
  useLayoutEffect(() => {
    if (!shouldPlay()) return undefined;
    const icon = iconRef.current;
    const letters = letterRefs.current.filter(Boolean);
    if (!icon || letters.length !== LETTERS.length) return undefined;
    const anims = [
      icon.animate(DROP, { duration: 620, delay: 0, fill: "both" }),
      ...letters.map((el, i) => el.animate(JUMP, { duration: 640, delay: 260 + i * 110, fill: "both" })),
    ];
    anims.forEach((a) => a.pause());
    let cancelled = false;
    // Start once the header font is ready (or after 600ms), so the letters never swap font mid-jump.
    const ready = document.fonts?.ready ? Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 600))]) : Promise.resolve();
    ready.then(() => {
      if (!cancelled) anims.forEach((a) => a.play());
    });
    // Remove the animations when done, leaving the plain header.
    Promise.all(anims.map((a) => a.finished))
      .then(() => anims.forEach((a) => a.cancel()))
      .catch(() => {});
    return () => {
      cancelled = true;
      anims.forEach((a) => {
        try { a.cancel(); } catch { /* already gone */ }
      });
    };
  }, []);

  return (
    <>
      <img ref={iconRef} src="/paxo-icon.png" alt="" className="hlogo-icon h-7 w-7 rounded-lg" />
      <span className="hlogo-word font-cg text-2xl font-semibold tracking-[0.3em] text-cg-ink">
        {LETTERS.map((ch, i) => (
          <span key={ch} ref={(el) => (letterRefs.current[i] = el)} className="hlogo-letter">
            {ch}
          </span>
        ))}
      </span>
    </>
  );
}
