// Builds the store page (index.html, store.css, store.js) from catalog.json.
// Usage: node store/build.mjs <out-dir>
// The page is static HTML: it works with scripts off. store.js only switches
// between the Malaysia and Singapore editions (?region=sg, or the Sera app's
// window.__SERA_HOST__.region).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const out = process.argv[2] ?? path.join(here, "out");
const catalog = JSON.parse(fs.readFileSync(path.join(here, "../catalog.json"), "utf8"));

const esc = (s) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );

const card = (a) => {
  const sg = a.regions?.sg ?? {};
  return `
    <li class="app${a.featured ? " featured" : ""}">
      <a class="open" href="${esc(a.url)}" data-my-href="${esc(a.url)}" data-sg-href="${esc(sg.url ?? a.url)}">
        <span class="icon" aria-hidden="true" data-my="${esc(a.name.slice(0, 1))}" data-sg="${esc((sg.name ?? a.name).slice(0, 1))}">${esc(a.name.slice(0, 1))}</span>
        <span class="text">
          <span class="name">
            <span data-my="${esc(a.name)}" data-sg="${esc(sg.name ?? a.name)}">${esc(a.name)}</span>
            <span class="romanised" data-my="" data-sg="${esc(sg.romanised ?? "")}"></span>
          </span>
          <span class="summary" data-my="${esc(a.summary)}" data-sg="${esc(sg.summary ?? a.summary)}">${esc(a.summary)}</span>
          <span class="meta">${esc(a.category)}${a.featured ? " · Featured" : ""}</span>
        </span>
      </a>
      <a class="code" href="${esc(a.source)}" target="_blank" rel="noreferrer">View code</a>
    </li>`;
};

const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Apps built on Sera</title>
<meta name="description" content="Open-source apps that move money through Sera: payroll, split bills, send home, invoices and more.">
<link rel="stylesheet" href="store.css">
<script src="store.js" defer></script>
</head>
<body>
<main>
  <header>
    <span class="logo" aria-hidden="true">S</span>
    <div>
      <h1>Apps built on Sera</h1>
      <p>Open-source apps for everyday money. Each one pays through Sera and never holds your funds or keys.</p>
    </div>
  </header>
  <nav class="editions" aria-label="Edition">
    <a href="./" data-region="my">Malaysia</a>
    <a href="./?region=sg" data-region="sg">Singapore</a>
  </nav>
  <ul class="apps">${catalog.apps.map(card).join("")}
  </ul>
  <footer>
    <p><strong>Settlement by Sera.cx</strong>. Fork any app under the Sera.cx Settlement Licence: change it, rebrand it and ship it on your own domain.</p>
    <p><a href="catalog.json">catalog.json</a> · <a href="https://github.com/sera-cx/sera-agents/tree/main/apps" target="_blank" rel="noreferrer">Source on GitHub</a></p>
  </footer>
</main>
</body>
</html>
`;

const css = `@import url("https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=Noto+Serif+SC:wght@600&display=swap");
:root { --sera: #00c853; --sera-deep: #00a341; --ink: #0b0b0f; --muted: #5b5b66; --line: #e4e4ea; --canvas: #f4f4f7; color-scheme: light; }
* { box-sizing: border-box; }
body { margin: 0; background: var(--canvas); color: var(--ink); font: 15px/1.45 Inter, system-ui, sans-serif; font-feature-settings: "tnum", "lnum"; }
main { max-width: 760px; margin: 0 auto; padding: 32px 20px 48px; }
header { display: flex; gap: 14px; align-items: flex-start; }
.logo { flex: none; width: 44px; height: 44px; border-radius: 12px; background: var(--sera); color: #fff; font-weight: 600; font-size: 22px; display: grid; place-items: center; }
h1 { margin: 0; font-size: 26px; letter-spacing: -0.02em; }
header p { margin: 4px 0 0; color: var(--muted); }
.editions { display: flex; gap: 8px; margin: 22px 0 14px; }
.editions a { padding: 7px 14px; border-radius: 999px; border: 1px solid var(--line); background: #fff; color: var(--ink); text-decoration: none; font-weight: 500; }
.editions a[aria-current="true"] { background: var(--ink); border-color: var(--ink); color: #fff; }
.apps { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 12px; }
.app { background: #fff; border: 1px solid var(--line); border-radius: 18px; display: flex; flex-direction: column; transition: transform .15s ease, box-shadow .15s ease; }
.app:hover { transform: translateY(-2px); box-shadow: 0 8px 24px rgba(11, 11, 15, .08); }
.app.featured { border-color: var(--sera); }
.open { display: flex; gap: 12px; padding: 16px 16px 8px; color: inherit; text-decoration: none; flex: 1; }
.icon { flex: none; width: 40px; height: 40px; border-radius: 11px; background: #e8f8ef; color: var(--sera-deep); font-weight: 600; display: grid; place-items: center; }
.text { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.name { font-weight: 600; font-size: 16px; }
html[lang="zh-Hans"] .name > span:first-child { font-family: "Noto Serif SC", serif; }
.romanised { color: var(--muted); font-weight: 400; font-size: 13px; margin-left: 4px; }
.summary { color: var(--muted); }
.meta { color: var(--muted); font-size: 12px; margin-top: 4px; }
.code { align-self: flex-start; margin: 0 16px 14px 68px; font-size: 13px; color: var(--sera-deep); text-decoration: none; }
.code:hover, footer a:hover { text-decoration: underline; }
footer { margin-top: 28px; color: var(--muted); font-size: 13px; }
footer a { color: var(--sera-deep); text-decoration: none; }
@media (prefers-reduced-motion: reduce) { .app { transition: none; } .app:hover { transform: none; } }
`;

const js = `(function () {
  var host = window.__SERA_HOST__ && window.__SERA_HOST__.region;
  var q = new URLSearchParams(location.search).get("region");
  var region = host === "sg" || q === "sg" ? "sg" : "my";
  document.documentElement.lang = region === "sg" ? "zh-Hans" : "en";
  document.querySelectorAll("[data-" + region + "]").forEach(function (el) {
    el.textContent = el.getAttribute("data-" + region);
  });
  document.querySelectorAll("[data-" + region + "-href]").forEach(function (el) {
    el.setAttribute("href", el.getAttribute("data-" + region + "-href"));
  });
  document.querySelectorAll(".editions a").forEach(function (a) {
    a.setAttribute("aria-current", String(a.getAttribute("data-region") === region));
  });
  if (region === "sg") document.title = "Sera 应用 · Apps built on Sera";
})();
`;

fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, "index.html"), html);
fs.writeFileSync(path.join(out, "store.css"), css);
fs.writeFileSync(path.join(out, "store.js"), js);
console.log(`store page: ${catalog.apps.length} apps -> ${out}`);
