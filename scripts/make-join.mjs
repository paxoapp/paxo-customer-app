// After `vite build`: write dist/join/index.html, the page behind www.mypaxo.in/join.
// It sends the GA4 event channel_join_click, then after about 300 ms sends the visitor to the WhatsApp channel
// (window.location.replace). A "Continue to WhatsApp" button covers the case where the redirect is blocked or JavaScript is off.
// The page is noindex, is not in the sitemap and is not linked from anywhere. The channel address lives in src/joinChannel.js.
import { writeFileSync, mkdirSync } from "node:fs";
import { WHATSAPP_CHANNEL_URL } from "../src/joinChannel.js";
import { ga4HeadHtml } from "../src/ga4.js";

const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const jsStr = (s) => JSON.stringify(s).replace(/</g, "\\u003c");

const html = `<!doctype html>
<html lang="en-IN">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>PAXO Team Celebrations on WhatsApp</title>
<meta name="robots" content="noindex, nofollow" />
<link rel="canonical" href="https://www.mypaxo.in/join" />
<link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png" />
<link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png" />
${ga4HeadHtml({})}
<style>
  html, body { margin: 0; height: 100%; }
  body { background: #0b0708; color: #f5efe9; font-family: Inter, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; display: flex; align-items: center; justify-content: center; padding: 24px; box-sizing: border-box; text-align: center; }
  .wrap { max-width: 420px; }
  .logo { font-weight: 700; font-size: 28px; letter-spacing: 0.04em; margin: 0 0 24px; }
  p.msg { font-size: 18px; line-height: 1.5; margin: 0 0 28px; color: #c9bdb4; }
  a.btn { display: inline-block; background: #f5a524; color: #1a1208; font-weight: 600; font-size: 16px; text-decoration: none; padding: 14px 28px; border-radius: 12px; }
  a.btn:focus-visible { outline: 3px solid #f5efe9; outline-offset: 3px; }
</style>
</head>
<body>
<main class="wrap">
<p class="logo">PAXO</p>
<p class="msg">Opening the PAXO Team Celebrations channel on WhatsApp...</p>
<a class="btn" id="go" href="${esc(WHATSAPP_CHANNEL_URL)}" data-ga-location="join_page">Continue to WhatsApp</a>
</main>
<script>
(function () {
  var url = ${jsStr(WHATSAPP_CHANNEL_URL)};
  try { gtag("event", "channel_join_click", { page_path: "/join", transport_type: "beacon" }); } catch (e) {}
  setTimeout(function () { window.location.replace(url); }, 300);
})();
</script>
</body>
</html>
`;

mkdirSync("dist/join", { recursive: true });
writeFileSync("dist/join/index.html", html);
console.log("make-join: wrote dist/join/index.html");
