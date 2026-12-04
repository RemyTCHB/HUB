// Builds the three guide PDFs that Help offers (help/pdf/*.pdf) from help/guides.json, the same text as the in-app
// Help, so the two never drift apart:   node tools/help-pdf.mjs
// Each PDF: a cover, a contents page with page numbers, then the guide, each section on a new page, with the guide's
// name and the page number at the foot. Needs Playwright (Chromium) and pdftotext (poppler).
// The shared PDFs never hold passwords: where Help loads a person's passwords after sign-in, the PDF says their own
// copy (Help → Open / Download) ends with a page of them. That page is added in the browser (app: pdf-lib).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const { PDFDocument } = require(path.join(ROOT, 'help/vendor/pdf-lib-1.17.1.min.js'));

const GUIDES = [
  { key: 'member', file: 'Universal-Team-Hub-User-Guide.pdf', name: 'User Guide', who: 'For team members',
    blurb: 'Your own list, tasks people share with you, and the optional tools you can use. Team Leaders and managers have their own guides.' },
  { key: 'lead', file: 'Universal-Team-Hub-Team-Leader-Guide.pdf', name: 'Team Leader Guide', who: 'For Team Leaders',
    blurb: "Everything a team member does, plus running your department's tasks.", pw: 'the passwords for the departments you lead' },
  { key: 'manager', file: 'Universal-Team-Hub-Manager-Guide.pdf', name: 'Manager Guide', who: 'For managers',
    blurb: 'Every list, the people settings, deleting, and running the hub. Share with managers only: it covers the admin settings.', pw: 'every delete password' },
];
const MONTH = new Date().toLocaleDateString('en-US', { timeZone: 'America/New_York', month: 'long', year: 'numeric' });
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const url = p => 'file://' + path.join(ROOT, p);

// The hub's tokens (docs/app-kit/tokens.css) with the fonts from help/fonts instead of Google Fonts.
const FONTS = `@font-face{font-family:'Baloo 2';font-weight:700 800;src:url('${url('help/fonts/Baloo2-700-latin.ttf')}')}
@font-face{font-family:'Nunito Sans';font-weight:400;src:url('${url('help/fonts/NunitoSans-400-latin.ttf')}')}
@font-face{font-family:'Nunito Sans';font-weight:600 700;src:url('${url('help/fonts/NunitoSans-700-latin.ttf')}')}`;
const TOKENS = fs.readFileSync(path.join(ROOT, 'docs/app-kit/tokens.css'), 'utf8').replace(/^@import[^\n]*\n/m, '');
const page = (css, body) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><base href="${url('')}/"><style>${FONTS}\n${TOKENS}\n
html,body{background:#fff}body{margin:0;font-family:'Nunito Sans',Arial,sans-serif;color:var(--text-body);-webkit-print-color-adjust:exact;print-color-adjust:exact}${css}</style></head><body>${body}</body></html>`;

function cover(g) {
  return page(`@page{size:Letter;margin:0}.c{position:relative;width:8.5in;height:11in;overflow:hidden}
.logos{position:absolute;top:.9in;left:.8in;display:flex;align-items:center;gap:16px}.logos img{display:block}.bar{width:1px;height:34px;background:#d6d4e2}
.mid{position:absolute;top:3.55in;left:.8in;right:.8in}.eb{font-family:'Baloo 2';font-weight:700;font-size:10px;letter-spacing:.16em;color:var(--tchb-red-500);text-transform:uppercase}
h1{font-family:'Baloo 2';font-weight:800;font-size:44px;line-height:1.1;color:var(--tchb-indigo-700);margin:8px 0 6px}h1 span{color:var(--tchb-red-500)}
.sub{font-family:'Baloo 2';font-weight:700;font-size:20px;color:var(--tchb-indigo-700)}.rule{width:46px;height:3px;border-radius:3px;background:var(--tchb-red-500);margin:18px 0}
.who{font-size:12px;color:var(--text-muted)}.who b{color:var(--tchb-indigo-700)}
.band{position:absolute;left:0;right:0;bottom:0;height:2.6in;background:linear-gradient(160deg,#bd2239 0%,#992849 38%,#4d458a 100%)}
.foot{position:absolute;left:.8in;right:.8in;bottom:.55in;display:flex;justify-content:space-between;font-family:'Baloo 2';font-weight:700;font-size:10px;letter-spacing:.06em;color:#fff}`,
  `<div class="c"><div class="logos"><img src="tchb-logo.png" height="52" alt=""><span class="bar"></span><img src="kpi-driver-email.png" height="19" alt=""></div>
<div class="mid"><div class="eb">Total Cash Home Buyers · KPI Driver</div><h1>Universal <span>Team Hub</span></h1><div class="sub">${esc(g.name)}</div><div class="rule"></div>
<div class="who">${esc(g.who)}<br><b>hub.totalchb.com</b> · ${esc(MONTH)}</div></div>
<div class="band"></div><div class="foot"><span>Internal use only</span><span>hub.totalchb.com</span></div></div>`);
}

function contents(g, sections, pages) {
  const rows = sections.map((s, i) => `<div class="r"><span class="n">${String(i + 1).padStart(2, '0')}</span><span class="t">${esc(s.title)}</span><span class="d"></span><span class="p">${pages[i]}</span></div>`).join('');
  return page(`@page{size:Letter;margin:.8in .85in}h2{font-family:'Baloo 2';font-weight:800;font-size:24px;color:var(--tchb-indigo-700);margin:0}
.rule{width:46px;height:3px;border-radius:3px;background:var(--tchb-red-500);margin:8px 0 22px}.r{display:flex;align-items:baseline;gap:12px;padding:9px 0;border-bottom:1px solid var(--border-default);font-family:'Baloo 2';font-weight:700;font-size:13px}
.n{color:var(--tchb-red-500);width:20px}.t{color:var(--tchb-indigo-700)}.d{flex:1;border-bottom:1px dotted #c9c6d8;transform:translateY(-4px)}.p{color:var(--tchb-indigo-700);min-width:18px;text-align:right}
.b{margin-top:26px;padding:14px 16px;border-radius:12px;background:var(--tchb-indigo-050);font-size:12px;line-height:1.55;color:var(--text-body)}`,
  `<h2>Contents</h2><div class="rule"></div>${rows}<div class="b">${esc(g.blurb)}</div>`);
}

function body(g, html) {
  // Images load at once in print; a password table's place says where the person's own copy has them.
  html = html.replace(/ loading="lazy"/g, '').replace(/<div data-hub-pw><\/div>/g, g.pw
    ? `<p style="margin: 0 0 12px; font-size: 15px; line-height: 1.6;">Your copy of this guide, opened or downloaded from Help in the hub, ends with a page called <b>Your Delete Passwords</b> with ${g.pw}.</p>` : '');
  if (/data-hub-pw/.test(html)) throw new Error(g.key + ': a password slot is left in');
  return page(`@page{size:Letter;margin:.75in .8in .85in}
h2[data-sec]{break-before:page;border-top:none !important;margin-top:0 !important;padding-top:0 !important}h2[data-sec="0"]{break-before:auto}
img,figure,table,pre{break-inside:avoid}tr{break-inside:avoid}h2,h3{break-after:avoid}`, html);
}

const text = (pdf, n) => execFileSync('pdftotext', ['-f', String(n), '-l', String(n), '-layout', pdf, '-'], { encoding: 'utf8' }).replace(/\s+/g, ' ').trim();

async function pdfOf(browser, html, opts = {}) {
  const f = path.join(os.tmpdir(), 'help-pdf-' + process.pid + '.html');
  fs.writeFileSync(f, html);
  const p = await browser.newPage();
  await p.goto('file://' + f, { waitUntil: 'load' });
  await p.evaluate(() => Promise.all([...document.images].map(i => i.complete ? 0 : new Promise(r => { i.onload = i.onerror = r; }))).then(() => document.fonts.ready));
  const buf = await p.pdf({ format: 'Letter', printBackground: true, preferCSSPageSize: true, ...opts });
  await p.close(); fs.unlinkSync(f);
  return buf;
}

const guides = JSON.parse(fs.readFileSync(path.join(ROOT, 'help/guides.json'), 'utf8'));
const browser = await chromium.launch();
for (const g of GUIDES) {
  const data = guides[g.key], foot = `<div style="width:100%;padding:0 .8in;display:flex;justify-content:space-between;font-family:Arial,sans-serif;font-size:7px;color:#4d458a"><span><b>Universal Team Hub</b> · ${esc(g.name)}</span><span class="pageNumber"></span></div>`;
  const main = await pdfOf(browser, body(g, data.html), { displayHeaderFooter: true, headerTemplate: '<span></span>', footerTemplate: foot });
  // Where each section starts (each begins a page, with its number and title at the top).
  const tmp = path.join(os.tmpdir(), 'help-pdf-body-' + process.pid + '.pdf'); fs.writeFileSync(tmp, main);
  const n = (await PDFDocument.load(main)).getPageCount(), starts = [];
  data.sections.forEach((s, i) => {
    const want = `${String(i + 1).padStart(2, '0')} ${s.title}`.replace(/\s+/g, ' ');
    let at = 0; for (let p = 1; p <= n && !at; p++) if (text(tmp, p).startsWith(want)) at = p;
    for (let p = 1; p <= n && !at; p++) if (text(tmp, p).includes(s.title)) at = p;
    starts.push(at || '');
  });
  fs.unlinkSync(tmp);
  const out = await PDFDocument.create();
  for (const part of [await pdfOf(browser, cover(g)), await pdfOf(browser, contents(g, data.sections, starts)), main]) {
    const src = await PDFDocument.load(part); (await out.copyPages(src, src.getPageIndices())).forEach(p => out.addPage(p));
  }
  out.setTitle(`Universal Team Hub · ${g.name}`); out.setAuthor('Total Cash Home Buyers'); out.setSubject(g.blurb);
  fs.writeFileSync(path.join(ROOT, 'help/pdf', g.file), await out.save());
  console.log(`${g.file}: ${out.getPageCount()} pages, sections on ${starts.join(', ')}`);
}
await browser.close();
