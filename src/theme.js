// Light / Dark / System theme. The choice is kept on this device (localStorage) and applied as data-theme="light|dark"
// on <html>. index.html runs the same logic inline before the app renders (no flash) and follows live changes of the
// system setting while "system" is chosen; this module only reads and changes the choice from the Profile page.
export const THEME_KEY = "paxo_theme";
export const THEME_OPTIONS = [
  { value: "system", label: "System default" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

export function getThemePref() {
  try {
    const v = window.localStorage.getItem(THEME_KEY);
    return v === "light" || v === "dark" ? v : "system";
  } catch {
    return "system"; // storage blocked: follow the system setting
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
