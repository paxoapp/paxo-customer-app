import {
  HOME_HOW_TITLE,
  HOME_HOW_STEPS,
  HOME_CITIES_TITLE,
  HOME_CITIES_TEXT,
  HOME_CITY_LINKS,
  HOME_PACKAGES_TITLE,
  HOME_PACKAGE_LINKS,
  HOME_FAQ_TITLE,
  HOME_FAQ,
} from "./homeContent";

// Plain, visible content below the venue list on the home page. Same words as the crawlable block and the FAQ
// structured data (all three come from homeContent.js). Static: no animation, no data loading.
export default function HomeSeoSection() {
  const h2 = "font-display text-2xl font-semibold text-ink mb-3";
  const body = "text-[16px] leading-relaxed text-haze";
  const link = "text-amber underline underline-offset-2 hover:brightness-110";
  return (
    <section className="mt-14 pt-10 border-t border-white/10 max-w-3xl" data-testid="home-seo-content">
      <h2 className={h2}>{HOME_HOW_TITLE}</h2>
      <ol className="list-decimal pl-6 mb-10 flex flex-col gap-2">
        {HOME_HOW_STEPS.map((s) => (
          <li key={s.title} className={body}>
            <strong className="text-ink font-semibold">{s.title}</strong> {s.text}
          </li>
        ))}
      </ol>

      <h2 className={h2}>{HOME_CITIES_TITLE}</h2>
      <p className={`${body} mb-3`}>{HOME_CITIES_TEXT}</p>
      <ul className="flex flex-wrap gap-3 mb-10">
        {HOME_CITY_LINKS.map((c) => (
          <li key={c.href}>
            <a
              href={c.href}
              className="inline-block border border-amber/50 text-amber text-[16px] font-medium px-4 py-2 rounded-xl hover:bg-amber/10"
            >
              {c.label}
            </a>
          </li>
        ))}
      </ul>

      <h2 className={h2}>{HOME_PACKAGES_TITLE}</h2>
      <ul className="list-disc pl-6 mb-10 flex flex-col gap-2">
        {HOME_PACKAGE_LINKS.map((l) => (
          <li key={l.href} className={body}>
            <a href={l.href} className={link}>
              {l.label}
            </a>
            : {l.text}
          </li>
        ))}
      </ul>

      <h2 className={h2}>{HOME_FAQ_TITLE}</h2>
      <div className="flex flex-col gap-5 mb-4">
        {HOME_FAQ.map((f) => (
          <div key={f.q}>
            <h3 className="text-lg font-semibold text-ink mb-1">{f.q}</h3>
            <p className={body}>{f.a}</p>
          </div>
        ))}
      </div>
    </section>
  );
}
