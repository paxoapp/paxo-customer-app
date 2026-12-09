import { useEffect, useRef } from "react";

// Header logo: the P icon + "PAXO" wordmark. On the first visit to the home page in a browser session, a gold
// hairline appears between "PA" and "XO", opens into a slit, a circle, then a small pill holding the P cocktail
// mark while the two halves glide apart (the icon fades as its mark moves into the pill). It holds, then closes back
// to the normal header. Transforms and one absolutely placed pill only, so the header never reflows.
// Skipped for reduced motion, crawlers/headless tools, any other route, and after the first time in a session.

const KEY = "paxo_logo_anim";
const OPEN_MS = 2100;
const HOLD_MS = 1300;
const CLOSE_RATE = 1.75; // the close plays the same timeline in reverse, faster
const AT = [0, 0.14, 0.3, 0.58, 1]; // hairline, held, slit, circle, pill
const EASE = ["linear", "cubic-bezier(.5,0,.3,1)", "cubic-bezier(.45,0,.3,1)", "cubic-bezier(.4,0,.2,1)"];

function shouldPlay(play) {
  if (!play || typeof window === "undefined") return false;
  try {
    if (window.location.pathname !== "/" || window.location.hash) return false;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return false;
    if (/bot|crawl|spider|slurp|lighthouse|pagespeed|headless/i.test(navigator.userAgent)) return false;
    if (sessionStorage.getItem(KEY)) return false;
    sessionStorage.setItem(KEY, "1");
    return true;
  } catch {
    return false;
  }
}

export default function HeaderLogo({ play }) {
  const iconRef = useRef(null);
  const paRef = useRef(null);
  const xoRef = useRef(null);
  const pillRef = useRef(null);

  useEffect(() => {
    if (!shouldPlay(play)) return undefined;
    let cancelled = false;
    const anims = [];
    const timers = [];
    const start = () => {
      if (cancelled) return;
      const icon = iconRef.current, pa = paRef.current, xo = xoRef.current, pill = pillRef.current;
      if (!icon || !pa || !xo || !pill) return;
      const word = pa.parentElement, logo = word.parentElement, row = logo.parentElement;
      // One-time measurements: room on the left (the icon fades and its space is used) and on the right (up to the
      // header's buttons), so the opened pill never overlaps anything at any width.
      const fs = parseFloat(getComputedStyle(word).fontSize);
      const tracking = parseFloat(getComputedStyle(word).letterSpacing) || 0;
      const lr = logo.getBoundingClientRect();
      const next = [...row.children].find((c) => c !== logo);
      const roomL = icon.getBoundingClientRect().width + 10 - 2;
      const roomR = Math.max(0, (next ? next.getBoundingClientRect().left : window.innerWidth) - lr.right - 8);
      const gap = 4;
      let h = fs * 0.95;
      let w = h * 2;
      const need = (pw) => pw + 2 * gap - tracking;
      if (need(w) > roomL + roomR) {
        h = Math.max(14, (roomL + roomR - 2 * gap + tracking) / 2);
        w = h * 2;
      }
      if (h < 14.5 || roomL + roomR < 30) return; // not enough room: keep the header still
      // Pill widths at each keyframe, and how far each half moves (shared in proportion to the room on each side).
      const widths = [1.5, 1.5, h * 0.2, h, w];
      const shareL = roomL / (roomL + roomR);
      const total = widths.map((pw) => Math.max(0, need(pw)));
      const leftShift = total.map((t) => -Math.min(roomL, t * shareL));
      const rightShift = total.map((t, i) => Math.min(roomR, t + leftShift[i]));
      const kf = (fn) => AT.map((offset, i) => ({ offset, easing: EASE[i] || "linear", ...fn(i) }));
      const opts = { duration: OPEN_MS, fill: "both" };

      // The pill sits where A meets X; it follows the midpoint of the two halves.
      const ar = pa.getBoundingClientRect(), wr = word.getBoundingClientRect();
      pill.style.left = `${ar.right - wr.left - tracking / 2}px`;
      pill.style.height = `${h}px`;
      pill.style.display = "block";
      anims.push(
        pill.animate(kf((i) => ({ width: `${widths[i]}px`, transform: `translate(-50%, -50%) translateX(${(leftShift[i] + rightShift[i]) / 2}px)` })), opts),
        pill.animate(
          [
            { offset: 0, clipPath: "inset(50% 0 round 999px)" },
            { offset: 0.14, clipPath: "inset(0% 0 round 999px)" },
            { offset: 1, clipPath: "inset(0% 0 round 999px)" },
          ],
          opts
        ),
        pill.querySelector(".hlogo-line").animate([{ offset: 0, opacity: 1 }, { offset: 0.14, opacity: 1 }, { offset: 0.3, opacity: 0 }, { offset: 1, opacity: 0 }], opts),
        pill.querySelector(".hlogo-mark").animate([{ offset: 0, opacity: 0 }, { offset: 0.3, opacity: 0 }, { offset: 0.58, opacity: 1 }, { offset: 1, opacity: 1 }], opts),
        pa.animate(kf((i) => ({ transform: `translateX(${leftShift[i]}px)` })), opts),
        xo.animate(kf((i) => ({ transform: `translateX(${rightShift[i]}px)` })), opts),
        icon.animate([{ offset: 0, opacity: 1 }, { offset: 0.3, opacity: 1 }, { offset: 0.58, opacity: 0 }, { offset: 1, opacity: 0 }], opts)
      );
      // Hold, then close back to the normal header and clean up.
      const done = anims[0].finished;
      done
        .then(() => {
          if (cancelled) return;
          timers.push(
            setTimeout(() => {
              if (cancelled) return;
              anims.forEach((a) => {
                a.playbackRate = -CLOSE_RATE;
                a.play();
              });
              anims[0].finished.then(cleanup, cleanup);
            }, HOLD_MS)
          );
        })
        .catch(() => {});
    };
    const cleanup = () => {
      anims.forEach((a) => {
        try { a.cancel(); } catch { /* already gone */ }
      });
      if (pillRef.current) pillRef.current.style.display = "none";
    };
    // Start once the header font is ready (or after 600ms), a beat after the page appears.
    const fontsReady = document.fonts?.ready ? Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 600))]) : Promise.resolve();
    fontsReady.then(() => timers.push(setTimeout(start, 250)));
    // Any resize mid-animation: stop and show the normal header.
    const onResize = () => cleanup();
    window.addEventListener("resize", onResize);
    return () => {
      cancelled = true;
      timers.forEach(clearTimeout);
      window.removeEventListener("resize", onResize);
      cleanup();
    };
  }, [play]);

  return (
    <>
      <img ref={iconRef} src="/paxo-icon.png" alt="" className="h-7 w-7 rounded-lg" />
      <span className="hlogo-word font-cg text-2xl font-semibold tracking-[0.3em] text-cg-ink">
        <span ref={paRef} className="hlogo-half">PA</span>
        <span ref={pillRef} className="hlogo-pill" aria-hidden="true">
          <span className="hlogo-line" />
          <svg className="hlogo-mark" viewBox="236 160 580 703" aria-hidden="true">
            <defs>
              <linearGradient id="hlogo-g" gradientUnits="userSpaceOnUse" x1="236" y1="160" x2="816" y2="863">
                <stop offset="0" stopColor="#F8D050" />
                <stop offset="1" stopColor="#CC921A" />
              </linearGradient>
            </defs>
            <g fill="url(#hlogo-g)" stroke="url(#hlogo-g)">
              <path d="M265 836V193H592A188 188 0 0 1 592 569H515" fill="none" strokeWidth="36" strokeLinejoin="miter" />
              <polygon points="246,853 495,698 466,683 284,795" stroke="none" />
              <polygon points="246,820 246,853 284,795 284,780" stroke="none" />
              <rect x="466" y="425" width="29" height="273" stroke="none" />
              <path d="M372 300H606L481 432Z" fill="none" strokeWidth="14" strokeLinejoin="miter" />
            </g>
          </svg>
        </span>
        <span ref={xoRef} className="hlogo-half">XO</span>
      </span>
    </>
  );
}
