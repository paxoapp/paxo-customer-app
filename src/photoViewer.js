// Full-screen photo viewer, in ONE place, used by:
//   - the React app (venue page gallery in App.jsx, Party Pool gallery in partyGallery.jsx): import { openPhotoViewer }
//   - the static venue pages (scripts/make-venue-pages.mjs inlines openPhotoViewer.toString() into a <script>)
// So this function must stay self-contained: no imports and no references to anything outside it.
//
//   openPhotoViewer(photos, startIndex, opener, onClose)
//     photos      [{ src, alt }]  all photos of ONE venue
//     startIndex  the photo that was tapped
//     opener      the element that was tapped (gets focus back on close), optional
//     onClose     called with the index of the last photo shown, optional
//
// Touch: pinch to zoom, double-tap to zoom in/out, drag to pan when zoomed, swipe left/right to change photo (at normal size).
// Mouse: double-click zoom, wheel zoom, drag to pan, arrow buttons. Keyboard: Esc closes, Left/Right change photo, Tab stays inside.
// The phone's Back button closes it (one history entry is added while it is open). The page behind is locked from scrolling.
// It sits above everything (z-index 2147483000), including the green WhatsApp button.
export function openPhotoViewer(photos, startIndex, opener, onClose) {
  if (!photos || !photos.length) return;
  if (document.getElementById("paxo-photo-viewer")) return;

  var GOLD = "#ECBE3E";
  var MAX_ZOOM = 5;
  var DOUBLE_TAP_ZOOM = 2.5;
  var n = photos.length;
  var index = Math.min(Math.max(startIndex || 0, 0), n - 1);
  var s = 1; // zoom of the shown photo
  var tx = 0; // pan, in pixels, from the centre
  var ty = 0;
  var pointers = new Map(); // active fingers (or the mouse): id -> { x, y }
  var drag = null; // one-finger gesture in progress
  var pinch = null; // two-finger gesture in progress
  var lastTap = null;
  var closed = false;
  var pushed = false;
  var reduceMotion = !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  var coarse = !!(window.matchMedia && window.matchMedia("(pointer: coarse)").matches);

  function el(tag, css, parent) {
    var e = document.createElement(tag);
    e.style.cssText = css;
    if (parent) parent.appendChild(e);
    return e;
  }

  var root = el(
    "div",
    "position:fixed;top:0;left:0;right:0;bottom:0;z-index:2147483000;background:#0b0708;color:#f5efe9;" +
      "font-family:Inter,system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;overscroll-behavior:contain;" +
      "touch-action:none;-webkit-user-select:none;user-select:none;-webkit-tap-highlight-color:transparent;"
  );
  root.id = "paxo-photo-viewer";
  root.setAttribute("role", "dialog");
  root.setAttribute("aria-modal", "true");
  root.setAttribute("aria-label", "Photo viewer");

  var stage = el(
    "div",
    "position:absolute;top:0;left:0;right:0;bottom:0;display:flex;align-items:center;justify-content:center;overflow:hidden;touch-action:none;cursor:zoom-in;",
    root
  );
  var img = el(
    "img",
    "max-width:100%;max-height:100%;object-fit:contain;pointer-events:none;-webkit-user-drag:none;transform-origin:50% 50%;will-change:transform;opacity:0;",
    stage
  );
  img.draggable = false;
  var msg = el("div", "position:absolute;left:0;right:0;top:50%;text-align:center;color:#c9bdb4;font-size:16px;display:none;", stage);
  msg.textContent = "This photo could not be loaded";

  var bar = el(
    "div",
    "position:absolute;top:0;left:0;right:0;display:flex;align-items:center;justify-content:space-between;pointer-events:none;" +
      "padding:calc(env(safe-area-inset-top,0px) + 10px) calc(env(safe-area-inset-right,0px) + 14px) 28px calc(env(safe-area-inset-left,0px) + 14px);" +
      "background:linear-gradient(rgba(11,7,8,.85),rgba(11,7,8,0));",
    root
  );
  var counter = el("div", "font-size:16px;font-weight:600;letter-spacing:.06em;color:#f5efe9;font-variant-numeric:tabular-nums;", bar);
  counter.setAttribute("aria-live", "polite");
  var closeBtn = el(
    "button",
    "pointer-events:auto;width:44px;height:44px;border-radius:50%;border:1.5px solid " + GOLD + ";background:rgba(236,190,62,.14);color:" + GOLD +
      ";display:flex;align-items:center;justify-content:center;padding:0;cursor:pointer;",
    bar
  );
  closeBtn.type = "button";
  closeBtn.setAttribute("aria-label", "Close photo viewer");
  closeBtn.innerHTML =
    '<svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M4 4l12 12M16 4L4 16"/></svg>';

  var prevBtn = null;
  var nextBtn = null;
  function arrow(side, label, glyph) {
    var b = el(
      "button",
      "position:absolute;top:50%;" + side + ":calc(env(safe-area-inset-" + side + ",0px) + 12px);transform:translateY(-50%);width:44px;height:44px;border-radius:50%;" +
        "border:1.5px solid " + GOLD + ";background:rgba(11,7,8,.55);color:" + GOLD + ";font-size:26px;line-height:1;padding:0 0 3px;cursor:pointer;" +
        "display:" + (n > 1 && !coarse ? "flex" : "none") + ";align-items:center;justify-content:center;",
      root
    );
    b.type = "button";
    b.setAttribute("aria-label", label);
    b.textContent = glyph;
    return b;
  }
  prevBtn = arrow("left", "Previous photo", "\u2039");
  nextBtn = arrow("right", "Next photo", "\u203A");

  function apply(animate) {
    img.style.transition = animate && !reduceMotion ? "transform .22s ease, opacity .15s ease" : "none";
    img.style.transform = "translate(" + tx + "px," + ty + "px) scale(" + s + ")";
    stage.style.cursor = s > 1.02 ? "grab" : "zoom-in";
  }
  function limits() {
    return {
      x: Math.max(0, (img.clientWidth * s - stage.clientWidth) / 2),
      y: Math.max(0, (img.clientHeight * s - stage.clientHeight) / 2),
    };
  }
  function clampPan() {
    var l = limits();
    tx = Math.min(l.x, Math.max(-l.x, tx));
    ty = Math.min(l.y, Math.max(-l.y, ty));
  }
  function updateButtons() {
    prevBtn.style.opacity = index > 0 ? "1" : ".3";
    nextBtn.style.opacity = index < n - 1 ? "1" : ".3";
  }
  function show(i) {
    index = i;
    s = 1;
    tx = 0;
    ty = 0;
    drag = null;
    pinch = null;
    msg.style.display = "none";
    img.style.transition = "none";
    img.style.opacity = "0";
    img.alt = photos[i].alt || "";
    img.src = photos[i].src;
    apply(false);
    counter.textContent = i + 1 + " / " + n;
    updateButtons();
    [i - 1, i + 1].forEach(function (j) {
      if (j >= 0 && j < n) new Image().src = photos[j].src;
    });
  }
  img.onload = function () {
    msg.style.display = "none";
    img.style.transition = reduceMotion ? "none" : "opacity .15s ease";
    img.style.opacity = "1";
  };
  img.onerror = function () {
    msg.style.display = "block";
  };
  function go(dir) {
    var j = index + dir;
    if (j < 0 || j >= n) {
      tx = 0;
      apply(true);
      return;
    }
    show(j);
  }

  function centre() {
    var r = stage.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }
  function toggleZoom(x, y) {
    var c = centre();
    if (s > 1.05) {
      s = 1;
      tx = 0;
      ty = 0;
    } else {
      s = DOUBLE_TAP_ZOOM;
      tx = -(x - c.x) * (DOUBLE_TAP_ZOOM - 1);
      ty = -(y - c.y) * (DOUBLE_TAP_ZOOM - 1);
      clampPan();
    }
    apply(true);
  }
  function two() {
    var it = pointers.values();
    var a = it.next().value;
    var b = it.next().value;
    return { d: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  }

  stage.addEventListener("pointerdown", function (e) {
    try {
      stage.setPointerCapture(e.pointerId);
    } catch (err) {}
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 2) {
      var t = two();
      var c = centre();
      pinch = { d0: t.d, s0: s, tx0: tx, ty0: ty, fx: t.x - c.x, fy: t.y - c.y };
      drag = null;
    } else if (pointers.size === 1) {
      drag = { x0: e.clientX, y0: e.clientY, t0: Date.now(), tx0: tx, ty0: ty, moved: false };
    }
  });
  stage.addEventListener("pointermove", function (e) {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch && pointers.size >= 2) {
      var t = two();
      var c = centre();
      var ns = Math.min(MAX_ZOOM, Math.max(1, pinch.s0 * (t.d / pinch.d0)));
      var r = ns / pinch.s0;
      s = ns;
      tx = t.x - c.x - (pinch.fx - pinch.tx0) * r;
      ty = t.y - c.y - (pinch.fy - pinch.ty0) * r;
      clampPan();
      apply(false);
    } else if (drag) {
      var dx = e.clientX - drag.x0;
      var dy = e.clientY - drag.y0;
      if (!drag.moved && Math.hypot(dx, dy) > 8) drag.moved = true;
      if (!drag.moved) return;
      if (s > 1.02) {
        tx = drag.tx0 + dx;
        ty = drag.ty0 + dy;
        clampPan();
      } else {
        tx = dx; // follows the finger; released below
        ty = 0;
      }
      apply(false);
    }
  });
  function release(e, cancelled) {
    if (!pointers.has(e.pointerId)) return;
    pointers.delete(e.pointerId);
    if (pinch) {
      if (pointers.size < 2) {
        pinch = null;
        if (s < 1.02) {
          s = 1;
          tx = 0;
          ty = 0;
          apply(true);
        }
        if (pointers.size === 1) {
          var rest = pointers.values().next().value;
          drag = { x0: rest.x, y0: rest.y, t0: Date.now(), tx0: tx, ty0: ty, moved: true };
        } else {
          drag = null;
        }
      }
      return;
    }
    if (!drag || pointers.size > 0) return;
    var g = drag;
    drag = null;
    var dt = Math.max(1, Date.now() - g.t0);
    if (!g.moved && !cancelled && dt < 350) {
      var now = Date.now();
      if (lastTap && now - lastTap.t < 320 && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 40) {
        lastTap = null;
        toggleZoom(e.clientX, e.clientY);
      } else {
        lastTap = { t: now, x: e.clientX, y: e.clientY };
      }
      return;
    }
    if (g.moved && s <= 1.02) {
      var dx = tx;
      if (!cancelled && (Math.abs(dx) > stage.clientWidth * 0.18 || (Math.abs(dx) > 30 && Math.abs(dx) / dt > 0.5))) {
        go(dx < 0 ? 1 : -1);
      } else {
        tx = 0;
        apply(true);
      }
    }
  }
  stage.addEventListener("pointerup", function (e) {
    release(e, false);
  });
  stage.addEventListener("pointercancel", function (e) {
    release(e, true);
  });
  stage.addEventListener(
    "wheel",
    function (e) {
      e.preventDefault();
      var c = centre();
      var ns = Math.min(MAX_ZOOM, Math.max(1, s * (e.deltaY < 0 ? 1.15 : 1 / 1.15)));
      var r = ns / s;
      tx = e.clientX - c.x - (e.clientX - c.x - tx) * r;
      ty = e.clientY - c.y - (e.clientY - c.y - ty) * r;
      s = ns;
      clampPan();
      apply(false);
    },
    { passive: false }
  );

  prevBtn.addEventListener("click", function () {
    go(-1);
  });
  nextBtn.addEventListener("click", function () {
    go(1);
  });
  closeBtn.addEventListener("click", close);

  function onKey(e) {
    if (e.key === "Escape") {
      e.preventDefault();
      close();
    } else if (e.key === "ArrowLeft") {
      go(-1);
    } else if (e.key === "ArrowRight") {
      go(1);
    } else if (e.key === "Tab") {
      var f = [closeBtn, prevBtn, nextBtn].filter(function (b) {
        return b.style.display !== "none";
      });
      var at = f.indexOf(document.activeElement);
      e.preventDefault();
      f[(at + (e.shiftKey ? f.length - 1 : 1)) % f.length].focus();
    }
  }
  function onPop() {
    cleanup(); // the phone's Back button: the history entry is already gone
  }
  var prevHtml = document.documentElement.style.overflow;
  var prevBody = document.body.style.overflow;
  function cleanup() {
    if (closed) return;
    closed = true;
    document.removeEventListener("keydown", onKey, true);
    window.removeEventListener("popstate", onPop);
    document.documentElement.style.overflow = prevHtml;
    document.body.style.overflow = prevBody;
    if (root.parentNode) root.parentNode.removeChild(root);
    try {
      if (opener && opener.focus) opener.focus({ preventScroll: true });
    } catch (err) {}
    if (typeof onClose === "function") onClose(index);
  }
  function close() {
    if (closed) return;
    window.removeEventListener("popstate", onPop);
    var back = pushed && history.state && history.state.paxoViewer;
    cleanup();
    if (back) history.back(); // remove the entry added when it opened
  }

  document.documentElement.style.overflow = "hidden";
  document.body.style.overflow = "hidden";
  document.body.appendChild(root);
  try {
    history.pushState({ paxoViewer: true }, "", location.href);
    pushed = true;
  } catch (err) {}
  window.addEventListener("popstate", onPop);
  document.addEventListener("keydown", onKey, true);
  show(index);
  closeBtn.focus({ preventScroll: true });
}
