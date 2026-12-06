/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,jsx}"],
  theme: {
    extend: {
      colors: {
        // Nightlife palette — matched to the existing login screen:
        // warm near-black ground, one amber accent, warm-neutral text.
        // The five names below read CSS variables (src/index.css): dark by default, cream inside .theme-cream.
        base: "rgb(var(--c-base) / <alpha-value>)", // page background
        surface: "rgb(var(--c-surface) / <alpha-value>)", // cards and raised surfaces
        amber: "rgb(var(--c-amber) / <alpha-value>)", // the single accent — every CTA and every tier/price signal
        ink: "rgb(var(--c-ink) / <alpha-value>)", // primary text
        haze: "rgb(var(--c-haze) / <alpha-value>)", // secondary / muted text
        // "Cream and Gold" — the home page only (src/HomeCream.jsx and the home block in App.jsx).
        cg: {
          // light values in src/index.css :root (#efebe2, #1b1713, #4a4236, #f8f5ee, #ddd3bf); dark values under data-theme="dark"
          bg: "rgb(var(--cg-bg) / <alpha-value>)",
          ink: "rgb(var(--cg-ink) / <alpha-value>)",
          muted: "rgb(var(--cg-muted) / <alpha-value>)",
          card: "rgb(var(--cg-card) / <alpha-value>)",
          line: "rgb(var(--cg-line) / <alpha-value>)",
          gold: "rgb(var(--paxo-gold-rgb) / <alpha-value>)", // #ECBE3E
          goldtext: "rgb(var(--paxo-gold-text-rgb) / <alpha-value>)", // #7A5A00, gold text on cream
          golddark: "rgb(var(--paxo-gold-rgb) / <alpha-value>)", // gold on dark backgrounds
        },
        // Maroon + Gold brand tokens (values in src/index.css :root).
        paxo: {
          gold: "rgb(var(--paxo-gold-rgb) / <alpha-value>)",
          goldtext: "rgb(var(--paxo-gold-text-rgb) / <alpha-value>)",
          maroon: "rgb(var(--paxo-maroon-rgb) / <alpha-value>)",
          offer: "rgb(var(--paxo-offer-rgb) / <alpha-value>)",
          offertext: "rgb(var(--paxo-offer-text-rgb) / <alpha-value>)",
          maroondeep: "var(--paxo-maroon-deep)",
          maroonsoft: "var(--paxo-maroon-soft)",
          soon: "var(--paxo-soon-bg)",
        },
      },
      fontFamily: {
        // Home page headings only (Cream and Gold). Every other page keeps font-display / font-sans.
        cg: ['"Playfair Display"', "Georgia", "serif"],
        display: ['"Space Grotesk"', "ui-sans-serif", "system-ui", "sans-serif"],
        sans: [
          "Inter",
          "ui-sans-serif",
          "system-ui",
          "-apple-system",
          "sans-serif",
        ],
      },
      boxShadow: {
        hero: "0 24px 60px -20px rgba(0,0,0,0.7)",
        card: "0 8px 24px -12px rgba(0,0,0,0.55)",
      },
    },
  },
  plugins: [],
}
