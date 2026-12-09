import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

// Home hero "curved archive": the live venues stand on a shallow arc that recedes into depth. The centre card is the
// largest and faces us; side cards are narrower slices of the same photo, smaller, darker and lower (a bowl).
// Presentational only: App.jsx passes the same venue list, order, price and openVenue action the old Featured strip used.
//
// Taps: every card is a real <button>, but a pointer tap is resolved by the arc itself. At tap time it reads the
// on-screen box of each visible card and opens the top-most card under the finger. This avoids relying on the
// browser's hit-testing of 3D-transformed elements, which is unreliable on phones. Keyboard "clicks" (detail 0)
// go through the button itself.

const smoothstep = (x) => x * x * (3 - 2 * x);
const bend = (r) => (Math.abs(r) < 1 ? (r + Math.sin(Math.PI * r) / Math.PI) / 2 : 0.5 * Math.sign(r));
const pad2 = (n) => String(n).padStart(2, "0");
const reduceMotion = () => typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
const P = 1400;
const ADVANCE_MS = 4000;
const RESUME_MS = 6000;
const TAP_SLOP = 8;

function cardWidth() {
  return Math.min(window.innerWidth * 0.48, 250);
}

// Opening transition: a fixed overlay holding a clone of the tapped photo grows from the card's box to full screen.
function openWithOverlay(rect, src, onOpen) {
  if (reduceMotion() || !src || !rect) {
    onOpen();
    return;
  }
  const vw = window.innerWidth, vh = window.innerHeight;
  const ov = document.createElement("div");
  ov.className = "arc-open-overlay";
  const img = document.createElement("img");
  img.src = src;
  img.alt = "";
  ov.appendChild(img);
  const from = `inset(${Math.max(0, rect.top)}px ${Math.max(0, vw - rect.right)}px ${Math.max(0, vh - rect.bottom)}px ${Math.max(0, rect.left)}px round 8px)`;
  ov.style.clipPath = from;
  ov.style.webkitClipPath = from;
  document.body.appendChild(ov);
  void ov.offsetWidth; // commit the starting clip before transitioning
  requestAnimationFrame(() => {
    ov.style.clipPath = "inset(0px 0px 0px 0px round 0px)";
    ov.style.webkitClipPath = "inset(0px 0px 0px 0px round 0px)";
  });
  setTimeout(() => {
    onOpen();
    // Wait until the venue page has rendered and painted, then fade the overlay away and remove it.
    requestAnimationFrame(() =>
      requestAnimationFrame(() =>
        setTimeout(() => {
          ov.style.opacity = "0";
          setTimeout(() => ov.remove(), 260);
        }, 200)
      )
    );
  }, 400);
}

export default function VenueArc({ venues, imageOf, priceOf, placeOf, active, onActiveChange, onOpen }) {
  const n = venues.length;
  const boxRef = useRef(null);
  const cardRefs = useRef([]);
  const shown = useRef([]); // is the card drawn (not culled)?
  const lastW = useRef([]); // last width written, so unchanged widths are not rewritten
  const zOf = useRef([]);
  const sim = useRef({ s: active, T: active, dragging: false, raf: 0, last: 0, slowRun: 0 });
  const ptr = useRef(null);
  const resumeAt = useRef(0);
  const fingerDown = useRef(false);
  const [W, setW] = useState(() => (typeof window === "undefined" ? 240 : cardWidth()));
  const [lite, setLite] = useState(false);
  const [near, setNear] = useState(() => new Set([-3, -2, -1, 0, 1, 2, 3].map((d) => active + d)));
  const [caption, setCaption] = useState({ cur: active, prev: null, dir: 1, key: 0 });
  const activeRef = useRef(active);
  activeRef.current = active;

  const H = W * 1.3;
  const sw = W * 0.34;
  const gap = W * 0.03;
  const step = sw + gap;
  const U = W * 1.9;

  // XS[k] = integral of the scale falloff from 0 to 2k px; xsc(u) interpolates it.
  const XS = useMemo(() => {
    const len = Math.ceil((2 * U) / 2) + 4;
    const t = new Float32Array(len);
    for (let k = 0; k < len - 1; k++) t[k + 1] = t[k] + 2 / (1 + Math.pow((2 * k) / U, 1.6));
    return t;
  }, [U]);
  const xsc = useCallback(
    (u) => {
      const a = Math.abs(u) / 2;
      const i = Math.min(XS.length - 2, Math.floor(a));
      const f = Math.min(1, a - i);
      return Math.sign(u) * (XS[i] + (XS[i + 1] - XS[i]) * f);
    },
    [XS]
  );

  const paint = useCallback(() => {
    const { s } = sim.current;
    for (let i = 0; i < n; i++) {
      const el = cardRefs.current[i];
      if (!el) continue;
      const r = i - s;
      const u = r * step + (W - sw + 1.4 * gap) * bend(r);
      if (Math.abs(u) > 1.95 * U) {
        el.style.visibility = "hidden";
        shown.current[i] = false;
        continue;
      }
      const o = smoothstep(Math.max(0, 1 - Math.abs(r)));
      const sc = 1 / (1 + Math.pow(Math.abs(u) / U, 1.6));
      const k = 1 / sc;
      const z = P * (1 - k) + o * H * 0.1;
      const x = xsc(u) * k;
      const y = (H * 0.5 * (1 - sc) * 0.42 + o * H * 0.012) * k;
      const w = sw + (W - sw) * o;
      const rotY = Math.sign(u) * Math.min(1, Math.abs(u) / U) * 26 * (1 - o);
      el.style.visibility = "";
      // Only the one or two cards growing or shrinking change width in a frame; the photo layer inside keeps the
      // full card width and stays centred, so a side card shows a centred slice of the same photo.
      if (Math.abs((lastW.current[i] ?? -1) - w) > 0.05) {
        el.style.width = `${w.toFixed(2)}px`;
        el.style.setProperty("--slice", `${((w - W) / 2).toFixed(2)}px`);
        lastW.current[i] = w;
      }
      el.style.transform = `translate3d(${(x - w / 2).toFixed(2)}px, ${(y - H / 2).toFixed(2)}px, ${z.toFixed(2)}px) rotateZ(${(-3 * o).toFixed(3)}deg) rotateY(${rotY.toFixed(3)}deg)`;
      el.style.zIndex = String(Math.round(3000 + z));
      el.style.setProperty("--o", o.toFixed(3));
      el.style.setProperty("--shade", Math.min(0.45, (1 - o) * 0.35 + (1 - sc) * 0.3).toFixed(3));
      shown.current[i] = true;
      zOf.current[i] = z;
    }
  }, [n, W, H, sw, gap, step, U, xsc]);

  const frame = useCallback(
    (t) => {
      const st = sim.current;
      const raw = st.last ? t - st.last : 16;
      const dt = Math.min(0.05, raw / 1000);
      // 30 frames in a row over 20ms: drop the shading and the floor shadow.
      if (st.last) {
        st.slowRun = raw > 20 ? st.slowRun + 1 : 0;
        if (st.slowRun >= 30) setLite(true);
      }
      st.last = t;
      if (reduceMotion()) st.s = st.T;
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
    if (!sim.current.raf) {
      sim.current.last = 0;
      sim.current.raf = requestAnimationFrame(frame);
    }
  }, [frame]);

  // Settle on a venue: moves the arc, the caption and (through App) the hero background.
  const goTo = useCallback(
    (i, dirHint) => {
      if (!n) return;
      const idx = Math.max(0, Math.min(n - 1, i));
      sim.current.T = idx;
      kick();
      const from = activeRef.current;
      if (idx !== from) onActiveChange(idx, dirHint || (idx > from ? 1 : -1));
    },
    [n, kick, onActiveChange]
  );

  // Follow the active index (first render, list changes) and update the caption and which photos are loaded.
  useEffect(() => {
    if (!n) return;
    if (!sim.current.dragging && sim.current.T !== active) {
      sim.current.T = Math.max(0, Math.min(n - 1, active));
      kick();
    }
    setNear((prev) => {
      const want = [active - 3, active - 2, active - 1, active, active + 1, active + 2, active + 3];
      return want.every((x) => prev.has(x)) ? prev : new Set([...prev, ...want]);
    });
    setCaption((c) => (c.cur === active ? c : { cur: active, prev: c.cur, dir: active > c.cur ? 1 : -1, key: c.key + 1 }));
  }, [active, n, kick]);

  useLayoutEffect(() => {
    paint();
  }, [paint, near]);

  useEffect(() => {
    const onResize = () => setW(cardWidth());
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      cancelAnimationFrame(sim.current.raf);
      sim.current.raf = 0;
    };
  }, []);

  // Auto-advance every 4s; paused while a finger is down and until 6s after the last touch; hidden tab = paused.
  useEffect(() => {
    if (n < 2 || reduceMotion()) return undefined;
    const id = setInterval(() => {
      if (fingerDown.current || document.hidden || Date.now() < resumeAt.current) return;
      const cur = activeRef.current;
      goTo(cur + 1 >= n ? 0 : cur + 1, 1);
    }, ADVANCE_MS);
    return () => clearInterval(id);
  }, [n, goTo]);

  const touchDone = () => {
    fingerDown.current = false;
    resumeAt.current = Date.now() + RESUME_MS;
  };

  const openCard = (i) => {
    const v = venues[i];
    if (!v) return;
    const el = cardRefs.current[i];
    const rect = el ? el.getBoundingClientRect() : null;
    openWithOverlay(rect, imageOf(v), () => onOpen(v));
  };

  // Which visible card is under a screen point? Top-most (nearest) first, from each card's on-screen box.
  const cardAt = (x, y) => {
    let best = -1, bestZ = -Infinity;
    for (let i = 0; i < n; i++) {
      const el = cardRefs.current[i];
      if (!el || !shown.current[i]) continue;
      const b = el.getBoundingClientRect();
      if (x >= b.left && x <= b.right && y >= b.top && y <= b.bottom && zOf.current[i] > bestZ) {
        best = i;
        bestZ = zOf.current[i];
      }
    }
    return best;
  };

  const onPointerDown = (e) => {
    if (e.button !== undefined && e.button !== 0) return;
    ptr.current = { id: e.pointerId, x0: e.clientX, y0: e.clientY, T0: sim.current.T, horizontal: false, vertical: false, captured: false };
    fingerDown.current = true;
  };
  const onPointerMove = (e) => {
    const g = ptr.current;
    if (!g || g.id !== e.pointerId || g.vertical) return;
    const dx = e.clientX - g.x0, dy = e.clientY - g.y0;
    if (!g.horizontal) {
      if (Math.abs(dx) > TAP_SLOP && Math.abs(dx) > Math.abs(dy)) {
        g.horizontal = true;
        sim.current.dragging = true;
        try {
          boxRef.current.setPointerCapture(e.pointerId);
          g.captured = true;
        } catch {
          /* pointer already gone */
        }
      } else if (Math.abs(dy) > TAP_SLOP) {
        g.vertical = true; // a page scroll: leave it to the browser
        return;
      } else return;
    }
    sim.current.T = Math.max(-0.3, Math.min(n - 1 + 0.3, g.T0 - dx / step));
    kick();
  };
  const onPointerUp = (e) => {
    const g = ptr.current;
    if (!g || g.id !== e.pointerId) return;
    ptr.current = null;
    touchDone();
    if (g.captured) {
      try { boxRef.current.releasePointerCapture(e.pointerId); } catch { /* released */ }
    }
    if (g.horizontal) {
      sim.current.dragging = false;
      const dx = e.clientX - g.x0;
      goTo(Math.round(sim.current.T), dx < 0 ? 1 : -1);
      return;
    }
    if (g.vertical) return;
    // A tap (moved 8px or less): open the venue under the finger, centre or side.
    const i = cardAt(e.clientX, e.clientY);
    if (i >= 0) {
      g.opened = true;
      openCard(i);
    }
  };
  const onPointerCancel = (e) => {
    const g = ptr.current;
    if (!g || g.id !== e.pointerId) return;
    ptr.current = null;
    touchDone();
    if (g.horizontal) {
      sim.current.dragging = false;
      goTo(Math.round(sim.current.T));
    }
  };

  // Pointer clicks are handled by onPointerUp above; the button's own click covers the keyboard (detail === 0).
  const onCardClick = (e, i) => {
    if (e.detail === 0) openCard(i);
  };

  const onKeyDown = (e) => {
    if (e.key === "ArrowRight") {
      e.preventDefault();
      resumeAt.current = Date.now() + RESUME_MS;
      goTo(activeRef.current + 1, 1);
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      resumeAt.current = Date.now() + RESUME_MS;
      goTo(activeRef.current - 1, -1);
    }
  };

  const arrow = (d) => {
    resumeAt.current = Date.now() + RESUME_MS;
    goTo(activeRef.current + d, d);
  };

  if (!n) return null;
  const lines = (v) => (v ? [v.name, placeOf(v), priceOf(v) ? `from ${priceOf(v)} / head` : ""] : ["", "", ""]);
  const capCur = venues[caption.cur] || venues[0];
  const capPrev = caption.prev != null ? venues[caption.prev] : null;
  const slide = caption.key > 0 && !reduceMotion();

  return (
    <div className={`venue-arc${lite ? " venue-arc--lite" : ""}`} style={{ "--W": `${W}px`, "--H": `${H}px` }}>
      <div
        ref={boxRef}
        className="venue-arc__box"
        style={{ height: H + 90 }}
        tabIndex={0}
        role="group"
        aria-roledescription="carousel"
        aria-label="Venues. Use the left and right arrow keys to browse."
        onKeyDown={onKeyDown}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        onDragStart={(e) => e.preventDefault()}
      >
        <span className="venue-arc__floor" aria-hidden="true" />
        <div className="venue-arc__stage">
          {venues.map((v, i) => {
            const src = imageOf(v);
            const price = priceOf(v);
            return (
              <button
                key={v.id || i}
                ref={(el) => (cardRefs.current[i] = el)}
                type="button"
                className="venue-arc__card"
                aria-label={`Open ${v.name}`}
                aria-current={i === active ? "true" : undefined}
                onClick={(e) => onCardClick(e, i)}
              >
                <span className="venue-arc__content">
                  {src && near.has(i) ? (
                    <img src={src} alt="" loading="lazy" decoding="async" draggable="false" className="venue-arc__photo" />
                  ) : (
                    <span className="venue-arc__photo venue-arc__photo--empty" />
                  )}
                  <span className="venue-arc__info" aria-hidden="true">
                    <span className="venue-arc__info-name font-cg">{v.name}</span>
                    <span className="venue-arc__info-place">{placeOf(v)}</span>
                    {price && <span className="venue-arc__info-price">from {price} / head</span>}
                  </span>
                </span>
                <span className="venue-arc__shade" aria-hidden="true" />
                <span className="venue-arc__spine-name" aria-hidden="true">{v.name}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="venue-arc__caption-row">
        <button type="button" className="venue-arc__arrow" aria-label="Previous venue" disabled={active <= 0} onClick={() => arrow(-1)}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6" /></svg>
        </button>
        <div className="venue-arc__caption" aria-live="polite">
          {lines(capCur).map((text, li) => (
            <span key={li} className={`venue-arc__mask venue-arc__line${li}`}>
              {slide && capPrev && (
                <span key={`o${caption.key}`} className="venue-arc__out" style={{ "--dir": caption.dir }} aria-hidden="true">
                  {lines(capPrev)[li] || " "}
                </span>
              )}
              <span key={`i${caption.key}`} className={slide ? "venue-arc__in" : ""} style={{ "--dir": caption.dir }}>
                {text || " "}
              </span>
            </span>
          ))}
          <span className="venue-arc__progress" aria-hidden="true">
            <span style={{ transform: `scaleX(${(active + 1) / n})` }} />
          </span>
          <span className="venue-arc__count">
            {pad2(active + 1)} / {pad2(n)}
          </span>
        </div>
        <button type="button" className="venue-arc__arrow" aria-label="Next venue" disabled={active >= n - 1} onClick={() => arrow(1)}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 18l6-6-6-6" /></svg>
        </button>
      </div>
    </div>
  );
}
