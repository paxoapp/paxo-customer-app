// One shared "venue opens with motion" effect for every venue card in the customer app (home arc, venue list,
// "Find my venue" results). A fixed overlay holding a clone of the tapped card's photo grows from the card's exact
// on-screen box to full screen (clip-path, 550ms); the app's normal openVenue(venue) runs at ~400ms underneath; the
// overlay fades away once the venue page has replaced the old screen. Cards without a photo grow a solid panel in the
// page's background colour instead.
//
// Rules: a second tap while an opening runs is ignored; the overlay never sticks (gone by 1.5s at the latest);
// reduced motion opens straight away; transform/opacity/clip-path only; aria-hidden, no focus trap, above everything.

const GROW_MS = 550;
const OPEN_AT_MS = 400;
const MAX_MS = 1500;
const EASE = "cubic-bezier(.76,0,.18,1)";
let busy = false;

const reduceMotion = () => typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

function pageColour() {
  const root = document.querySelector(".theme-cream") || document.body;
  const c = getComputedStyle(root).backgroundColor;
  if (c && c !== "transparent" && !/rgba\(\s*0,\s*0,\s*0,\s*0\s*\)/.test(c)) return c;
  return document.documentElement.getAttribute("data-theme") === "dark" ? "#170D0B" : "#EFEBE2";
}

// The card's photo: an explicit URL from the call site, else the first visible <img> inside the card.
function photoOf(card, explicit) {
  if (explicit) return explicit;
  const img = [...card.querySelectorAll("img")].find((i) => i.complete && i.naturalWidth > 0 && i.offsetParent !== null);
  return img ? img.currentSrc || img.src : "";
}

/**
 * Open a venue from a card with the grow-to-full-screen motion.
 * @param {Element} card     the tapped card (its box is where the motion starts)
 * @param {object}  venue    the venue
 * @param {(venue) => void} openVenue  the app's existing navigation (unchanged)
 * @param {{photo?: string, radius?: number}} [opts]
 */
export function openVenueWithMotion(card, venue, openVenue, opts = {}) {
  if (busy) return;
  if (!card || !venue || reduceMotion() || typeof card.getBoundingClientRect !== "function") {
    openVenue(venue);
    return;
  }
  busy = true;
  const vw = window.innerWidth, vh = window.innerHeight;
  const b = card.getBoundingClientRect();
  // Clamp the start box to the viewport (a card can be partly off-screen).
  const top = Math.min(Math.max(0, b.top), vh), left = Math.min(Math.max(0, b.left), vw);
  const bottom = Math.max(top, Math.min(vh, b.bottom)), right = Math.max(left, Math.min(vw, b.right));
  const radius = opts.radius ?? (parseFloat(getComputedStyle(card).borderTopLeftRadius) || 8);
  const src = photoOf(card, opts.photo);

  const ov = document.createElement("div");
  ov.className = "venue-open-overlay";
  ov.setAttribute("aria-hidden", "true");
  if (src) {
    const img = document.createElement("img");
    img.src = src;
    img.alt = "";
    img.decoding = "sync";
    ov.appendChild(img);
  } else {
    ov.style.background = pageColour();
  }
  const from = `inset(${top}px ${vw - right}px ${vh - bottom}px ${left}px round ${radius}px)`;
  ov.style.clipPath = from;
  ov.style.webkitClipPath = from;
  document.body.appendChild(ov);

  let opened = false, finished = false;
  const timers = [];
  const finish = () => {
    if (finished) return;
    finished = true;
    timers.forEach(clearTimeout);
    if (!opened) {
      opened = true;
      try { openVenue(venue); } catch { /* the app's own error handling applies */ }
    }
    ov.style.opacity = "0";
    setTimeout(() => {
      ov.remove();
      busy = false;
    }, 220);
  };

  // Grow (one transition; the start clip was committed above).
  void ov.offsetWidth;
  requestAnimationFrame(() => {
    ov.style.transition = `clip-path ${GROW_MS}ms ${EASE}, -webkit-clip-path ${GROW_MS}ms ${EASE}, opacity 200ms ease`;
    ov.style.clipPath = "inset(0px 0px 0px 0px round 0px)";
    ov.style.webkitClipPath = "inset(0px 0px 0px 0px round 0px)";
  });

  // Open the venue underneath, then fade the overlay once the old screen is gone (the tapped card unmounts) and the
  // grow has finished. Never later than 1.5s.
  timers.push(
    setTimeout(() => {
      opened = true;
      try {
        openVenue(venue);
      } catch {
        finish();
        return;
      }
      const t0 = performance.now();
      const check = () => {
        if (finished) return;
        const gone = !card.isConnected;
        const grown = performance.now() - t0 >= GROW_MS - OPEN_AT_MS;
        if (gone && grown) requestAnimationFrame(() => requestAnimationFrame(finish));
        else requestAnimationFrame(check);
      };
      requestAnimationFrame(check);
    }, OPEN_AT_MS),
    setTimeout(finish, MAX_MS)
  );
}

// Hook form for call sites that prefer it: const open = useVenueOpen(openVenue); open(cardEl, venue, opts)
export function useVenueOpen(openVenue) {
  return (card, venue, opts) => openVenueWithMotion(card, venue, openVenue, opts);
}

export default openVenueWithMotion;
