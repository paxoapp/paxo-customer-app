// Light / Dark theme. Light for everyone unless "dark" is saved on this device (localStorage); the system dark-mode
// setting is not followed, and an older saved "system" value counts as Light. Applied as data-theme="light|dark" on
// <html>. index.html runs the same logic inline before the app renders (no flash); this module reads and changes the
// choice from the Profile page.
export const THEME_KEY = "paxo_theme";
export const THEME_OPTIONS = [
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

export function getThemePref() {
  try {
    return window.localStorage.getItem(THEME_KEY) === "dark" ? "dark" : "light";
  } catch {
    return "light"; // storage blocked: Light
  }
}

export function setThemePref(pref) {
  try {
    window.localStorage.setItem(THEME_KEY, pref);
  } catch {
    /* storage blocked: the choice applies until the page is reloaded */
  }
  if (window.__paxoTheme) window.__paxoTheme.apply(pref);
}
