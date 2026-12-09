import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

// Home page "venue shelf": every live venue stands like a tape on a shelf, spine out. The active venue turns its cover
// toward the viewer. Presentational only: App.jsx passes the same venue list, order, price and open action the old
// Featured strip used. Transforms are written only inside one requestAnimationFrame loop, which stops when settled.

const smoothstep = (x) => x * x * (3 - 2 * x);
const bend = (r) => (Math.abs(r) < 1 ? (r + Math.sin(Math.PI * r) / Math.PI) / 2 : 0.5 * Math.sign(r));
const pad2 = (n) => String(n).padStart(2, "0");
const reducedMotion = () => typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

function tapeHeight() {
  return Math.min(window.innerWidth * 0.62, 300);
}

export default function VenueShelf({ venues, imageOf, priceOf, placeOf, active, onActiveChange, onOpen }) {
  const n = venues.length;
  const boxRef = useRef(null);
  const tapeRefs = useRef([]);
  const sim = useRef({ s: active, T: active, dragging: false, raf: 0, last: 0, slow: 0, frames: 0 });
  const drag = useRef(null);
  const touched = useRef(false);
  const [H, setH] = useState(() => (typeof window === "undefined" ? 240 : tapeHeight()));
  const [lite, setLite] = useState(false);
  const [covers, setCovers] = useState(() => new Set([active - 1, active, active + 1]));
  const [caption, setCaption] = useState({ cur: active, prev: null, dir: 1, key: 0 });
  const activeRef = useRef(active);
  activeRef.current = active;

  const ws = H * 0.169;
  const d = H * 0.62;
  const gap = H * 0.03;
  const step = ws + gap;

  // Write every tape's transform for the current scroll position s.
  const paint = useCallback(() => {
    const box = boxRef.current;
    if (!box) return;
    const half = box.clientWidth / 2 + d;
    const { s } = sim.current;
    for (let i = 0; i < n; i++) {
      const el = tapeRefs.current[i];
      if (!el) continue;
      const r = i - s;
      const x = r * step + (d - ws + 1.6 * gap) * bend(r);
      if (Math.abs(x) > half) {
        el.style.visibility = "hidden";
        continue;
      }
      const o = smoothstep(Math.max(0, 1 - Math.abs(r)));
      el.style.visibility = "";
      el.style.transform = `translate3d(${x.toFixed(2)}px, ${(-o * 0.025 * H).toFixed(2)}px, ${(o * 0.2 * H).toFixed(2)}px) rotateZ(${(-4 * o).toFixed(3)}deg) rotateY(${(-90 * o).toFixed(3)}deg)`;
      el.style.zIndex = String(Math.round(100 - Math.abs(r) * 4));
      el.style.setProperty("--o", o.toFixed(3));
    }
  }, [n, H, d, ws, gap, step]);

  const frame = useCallback(
    (t) => {
      const st = sim.current;
      const dt = Math.min(0.05, st.last ? (t - st.last) / 1000 : 1 / 60);
      // Frame-budget watch: if frames run long, drop the shadow and shading first.
      if (st.last) {
        st.frames += 1;
        if (t - st.last > 24) st.slow += 1;
        if (st.frames >= 40) {
          if (st.slow > 12) setLite(true);
          st.frames = 0;
          st.slow = 0;
        }
      }
      st.last = t;
      if (reducedMotion()) st.s = st.T;
      else st.s += (st.T - st.s) * (1 - Math.exp(-(st.dragging ? 18 : 5.2) * dt));
      const done = !st.dragging && Math.abs(st.T - st.s) < 0.0001;
      if (done) st.s = st.T;
      paint();
      if (done) {
        st.raf = 0;
        st.last = 0;
      } else st.raf = requestAnimationFrame(frame);
    },
    [paint]
  );

  const kick = useCallback(() => {
    const st = sim.current;
    if (!st.raf) {
      st.last = 0;
      st.raf = requestAnimationFrame(frame);
    }
  }, [frame]);

  // Move the target. Integer targets also update the caption, the hero photo and which covers are loaded.
  const goTo = useCallback(
    (i) => {
      const idx = Math.max(0, Math.min(n - 1, i));
      sim.current.T = idx;
      kick();
      if (idx !== activeRef.current) onActiveChange(idx);
    },
    [n, kick, onActiveChange]
  );

  // Keep the target in step with the active index from App (e.g. the first render, or a list change).
  useEffect(() => {
    if (!sim.current.dragging && Math.round(sim.current.T) !== active) {
      sim.current.T = Math.max(0, Math.min(n - 1, active));
      kick();
    }
    setCovers((prev) => {
      if (prev.has(active - 1) && prev.has(active) && prev.has(active + 1)) return prev;
      return new Set([...prev, active - 1, active, active + 1]);
    });
    setCaption((c) => (c.cur === active ? c : { cur: active, prev: c.cur, dir: active > c.cur ? 1 : -1, key: c.key + 1 }));
  }, [active, n, kick]);

  useLayoutEffect(() => {
    paint();
  }, [paint, covers]);

  useEffect(() => {
    const onResize = () => setH(tapeHeight());
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      cancelAnimationFrame(sim.current.raf);
      sim.current.raf = 0;
    };
  }, []);

  // Auto-advance every 4s until the shelf is first touched; paused while the tab is hidden; off for reduced motion.
  useEffect(() => {
    if (n < 2 || reducedMotion()) return;
    const id = setInterval(() => {
      if (touched.current || document.hidden || sim.current.dragging) return;
      const next = activeRef.current + 1 >= n ? 0 : activeRef.current + 1;
      sim.current.T = next;
      kick();
      onActiveChange(next);
    }, 4000);
    return () => clearInterval(id);
  }, [n, kick, onActiveChange]);

  // Swipe to scrub. Window listeners (no pointer capture) so a plain tap still clicks the tape button.
  const onPointerDown = (e) => {
    if (e.button !== undefined && e.button !== 0) return;
    touched.current = true;
    drag.current = { x0: e.clientX, y0: e.clientY, T0: sim.current.T, moved: false };
    const move = (ev) => {
      const g = drag.current;
      if (!g) return;
      const dx = ev.clientX - g.x0;
      if (!g.moved && Math.abs(dx) > 5 && Math.abs(dx) > Math.abs(ev.clientY - g.y0)) {
        g.moved = true;
        sim.current.dragging = true;
      }
      if (g.moved) {
        sim.current.T = Math.max(-0.35, Math.min(n - 1 + 0.35, g.T0 - dx / step));
        kick();
      }
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      const g = drag.current;
      sim.current.dragging = false;
      if (g?.moved) {
        g.suppressUntil = performance.now() + 400;
        goTo(Math.round(sim.current.T));
      }
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };

  const onTapeClick = (i) => {
    // Swallow only the click that ends a drag of more than 5px (it fires right after pointerup).
    const g = drag.current;
    if (g && g.suppressUntil && performance.now() < g.suppressUntil) return;
    touched.current = true;
    if (i === active) onOpen(venues[i]);
    else goTo(i);
  };

  const arrow = (dir) => {
    touched.current = true;
    goTo(activeRef.current + dir);
  };

  if (!n) return null;
  const cur = venues[caption.cur] || venues[0];
  const prev = caption.prev != null ? venues[caption.prev] : null;
  const lines = (v) => [v.name, placeOf(v), priceOf(v) ? `from ${priceOf(v)} / head` : ""];

  return (
    <div className={`venue-shelf${lite ? " venue-shelf--lite" : ""}`} style={{ "--H": `${H}px`, "--ws": `${ws}px`, "--d": `${d}px` }}>
      <div
        ref={boxRef}
        className="venue-shelf__stage"
        style={{ height: H * 1.18 }}
        onPointerDown={onPointerDown}
        onDragStart={(e) => e.preventDefault()}
      >
        {venues.map((v, i) => {
          const img = imageOf(v);
          return (
            <button
              key={v.id || i}
              ref={(el) => (tapeRefs.current[i] = el)}
              type="button"
              className="venue-shelf__tape"
              aria-label={`Open ${v.name}`}
              aria-current={i === active ? "true" : undefined}
              onClick={() => onTapeClick(i)}
            >
              <span className="venue-shelf__face venue-shelf__spine">
                {img ? (
                  <img src={img} alt="" loading="lazy" decoding="async" draggable="false" className="venue-shelf__thumb" />
                ) : (
                  <span className="venue-shelf__thumb" />
                )}
                <span className="venue-shelf__spine-name font-cg">{v.name}</span>
                <span className="venue-shelf__brand">PAXO</span>
              </span>
              <span className="venue-shelf__face venue-shelf__cover">
                {img && covers.has(i) && <img src={img} alt="" decoding="async" draggable="false" className="venue-shelf__photo" />}
                <span className="venue-shelf__cover-text">
                  <span className="venue-shelf__cover-name font-cg">{v.name}</span>
                  {priceOf(v) && <span className="venue-shelf__cover-price">from {priceOf(v)} / head</span>}
                </span>
              </span>
            </button>
          );
        })}
      </div>

      <div className="venue-shelf__caption-row">
        <button type="button" className="venue-shelf__arrow" aria-label="Previous venue" disabled={active <= 0} onClick={() => arrow(-1)}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6" /></svg>
        </button>
        <div className="venue-shelf__caption" aria-live="polite">
          {lines(cur).map((text, li) => (
            <span key={li} className={`venue-shelf__mask venue-shelf__line${li}`}>
              {prev && caption.key > 0 && (
                <span key={`o${caption.key}`} className="venue-shelf__out" style={{ "--dir": caption.dir }} aria-hidden="true">
                  {lines(prev)[li] || " "}
                </span>
              )}
              <span key={`i${caption.key}`} className={caption.key > 0 ? "venue-shelf__in" : ""} style={{ "--dir": caption.dir }}>
                {text || " "}
              </span>
            </span>
          ))}
          <span className="venue-shelf__progress" aria-hidden="true">
            <span style={{ transform: `scaleX(${(active + 1) / n})` }} />
          </span>
          <span className="venue-shelf__count">
            {pad2(active + 1)} / {pad2(n)}
          </span>
        </div>
        <button type="button" className="venue-shelf__arrow" aria-label="Next venue" disabled={active >= n - 1} onClick={() => arrow(1)}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 18l6-6-6-6" /></svg>
        </button>
      </div>
    </div>
  );
}
