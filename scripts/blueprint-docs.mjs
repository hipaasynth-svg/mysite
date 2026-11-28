// Builds the blueprint for GitHub from js/blueprint-data.js, the same data the
// site's own first screen draws: an SVG picture (where it starts + the home
// page top to bottom) and Markdown tables of every button and text box.
// scripts/export-blueprint.mjs puts both into the exported README, so the
// first thing anyone sees on the repo is the blueprint.
//
//   node scripts/blueprint-docs.mjs   → prints the Markdown (to check it)
import { fileURLToPath } from 'node:url';

await import('../js/blueprint-data.js');
const B = globalThis.BLUEPRINT;

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const cell = (s) => String(s).replace(/\|/g, '\\|').replace(/\n/g, ' ');
const SOURCE = { cfg: 'Settings file', adm: 'Admin', auto: 'Automatic' };

// The steps from a fresh copy to selling, before the admin's own five.
export const START = [
  ['On the web', 'Import the repo into Vercel and Deploy.'],
  ['Storage connected', 'Vercel → Storage → Create → Blob.'],
  ['Admin password set', 'Vercel → Environment Variables → ADMIN_PASSWORD, 16+ characters.'],
  ['Your name in the settings file', 'js/config.js → site.name. Home page appears.'],
];

// The admin's own steps, less "Your details": start step 4 already covers it.
const ADMIN_STEPS = () => B.steps.filter((s) => s.id !== 'details');

export function blueprintSvg() {
  const W = 920, pad = 28;
  const colL = pad, colLW = 470, colR = colL + colLW + 36, colRW = W - colR - pad;
  const steps = [
    ...START.map(([t, h]) => ({ t, h, where: 'Vercel + js/config.js' })),
    ...ADMIN_STEPS().map((s) => ({ t: s.title, h: s.how, where: 'in /admin' })),
  ];
  const out = [];
  const top = 92;
  // Left: where it starts.
  let y = top;
  const stepH = 58;
  steps.forEach((s, i) => {
    const phase = i < START.length ? 'a' : 'b';
    out.push(`<rect x="${colL}" y="${y}" width="${colLW}" height="${stepH - 8}" rx="10" class="card ${phase}"/>`);
    out.push(`<circle cx="${colL + 26}" cy="${y + (stepH - 8) / 2}" r="14" class="num ${phase}"/>`);
    out.push(`<text x="${colL + 26}" y="${y + (stepH - 8) / 2 + 5}" class="numt" text-anchor="middle">${i + 1}</text>`);
    out.push(`<text x="${colL + 52}" y="${y + 21}" class="t">${esc(s.t)}</text>`);
    const how = s.h.length > 66 ? s.h.slice(0, 63).replace(/\s+\S*$/, '') + '…' : s.h;
    out.push(`<text x="${colL + 52}" y="${y + 39}" class="d">${esc(how)}</text>`);
    y += stepH;
    if (i === START.length - 1) {
      out.push(`<text x="${colL}" y="${y + 14}" class="h2s">then, signed in at /admin</text>`);
      y += 26;
    }
  });
  const leftBottom = y;
  // Right: the home page, top to bottom.
  let ry = top + 18;
  const unit = 30, gap = 6, inner = colR + 12;
  const bands = B.layout.map(([label, fill, w, optional]) => {
    const h = Math.max(38, w * unit);
    const b = { label, fill, h, y: ry, optional };
    ry += h + gap;
    return b;
  });
  const phoneBottom = ry + 6;
  out.push(`<rect x="${colR}" y="${top}" width="${colRW}" height="${phoneBottom - top}" rx="18" class="phone"/>`);
  out.push(`<circle cx="${colR + colRW / 2}" cy="${top + 9}" r="3" class="dot"/>`);
  bands.forEach((b) => {
    out.push(`<rect x="${inner}" y="${b.y}" width="${colRW - 24}" height="${b.h}" rx="7" class="band${b.optional ? ' opt' : ''}"/>`);
    out.push(`<text x="${inner + 10}" y="${b.y + b.h / 2 - 2}" class="bl">${esc(b.label)}</text>`);
    out.push(`<text x="${inner + 10}" y="${b.y + b.h / 2 + 13}" class="bf">${esc(b.fill)}</text>`);
  });
  const H = Math.max(leftBottom, phoneBottom) + 52;
  const legendY = H - 22;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-labelledby="t">
<title id="t">Site blueprint: where it starts, and the home page top to bottom</title>
<style>
  .bg{fill:#0f1a2b}.card{fill:#16243a;stroke:#2e4566}.card.a{stroke:#7cc4ff}
  .num{fill:#2e4566}.num.a{fill:#7cc4ff}.numt{fill:#eef3fa;font:600 13px sans-serif}
  .t{fill:#eef3fa;font:600 15px sans-serif}.d{fill:#b7c4d6;font:12.5px sans-serif}
  .h1{fill:#eef3fa;font:700 24px Georgia,serif}.h2{fill:#7cc4ff;font:600 12px sans-serif;letter-spacing:.08em}
  .h2s{fill:#b7c4d6;font:italic 13px sans-serif}
  .phone{fill:#16243a;stroke:#2e4566;stroke-width:2}.dot{fill:#2e4566}
  .band{fill:rgba(124,196,255,.1);stroke:#7cc4ff;stroke-width:1.4}.band.opt{fill:none;stroke:#b7c4d6;stroke-dasharray:6 5}
  .bl{fill:#eef3fa;font:600 13px sans-serif}.bf{fill:#b7c4d6;font:11px monospace}.lg{fill:#b7c4d6;font:12.5px sans-serif}
</style>
<rect width="${W}" height="${H}" rx="16" class="bg"/>
<text x="${pad}" y="40" class="h2">SITE BLUEPRINT</text>
<text x="${pad}" y="70" class="h1">Where it starts</text>
<text x="${colR}" y="70" class="h1">The home page, top to bottom</text>
${out.join('\n')}
<rect x="${colR}" y="${legendY - 11}" width="22" height="13" rx="3" class="band"/><text x="${colR + 30}" y="${legendY}" class="lg">Always shown</text>
<rect x="${colR + 140}" y="${legendY - 11}" width="22" height="13" rx="3" class="band opt"/><text x="${colR + 170}" y="${legendY}" class="lg">Hidden until filled in</text>
</svg>
`;
}

export function blueprintMarkdown(svgPath = 'docs/blueprint.svg') {
  const L = [];
  L.push('## The blueprint: start here');
  L.push('');
  L.push(`![Site blueprint: the steps from a fresh copy to selling, and the home page from top to bottom. Solid sections always show; dashed ones stay hidden until you fill them in.](${svgPath})`);
  L.push('');
  L.push('A fresh copy opens on this same blueprint at its own web address (`/`), with each start step checked live. It stays there until you put a name in `js/config.js`; then `/` becomes your home page and the map moves to `/blueprint` and the admin\'s **Blueprint** screen.');
  L.push('');
  L.push('**Where it starts**');
  L.push('');
  START.forEach(([t, h], i) => L.push(`${i + 1}. **${t}**: ${h}`));
  ADMIN_STEPS().forEach((s, i) => L.push(`${START.length + i + 1}. **${s.title}** (in /admin): ${s.how}`));
  L.push('');
  if (B.costs) {
    const kind = { required: 'Needed', optional: 'Optional', 'per-sale': 'Per sale' };
    L.push('**What it costs to run.** ' + B.costs.summary);
    L.push('');
    L.push('| What | Cost | | Why |');
    L.push('|---|---|---|---|');
    for (const [what, cost, why, k] of B.costs.rows) L.push(`| **${cell(what)}** | ${cell(cost)} | ${kind[k] || ''} | ${cell(why)} |`);
    L.push('');
    L.push(`*Approximate prices as of ${B.costs.asOf}. Each company sets its own; check its pricing page before you sign up.*`);
    L.push('');
  }
  L.push('**Every button and text box.** *Set in* says where: **Settings file** is a line in `js/config.js`, **Admin** is a screen in /admin, **Automatic** means the site works it out. *While blank* is what it does before you fill it in; nothing blank ever shows a placeholder or a stock photo.');
  L.push('');
  for (const [name, route, what, rows] of B.pages) {
    L.push('<details>');
    L.push(`<summary><b>${esc(name)}</b> <code>${esc(route)}</code>: ${esc(what)}</summary>`);
    L.push('');
    L.push('| Part | What it does | Set in | While blank |');
    L.push('|---|---|---|---|');
    for (const [part, kind, does, [src, where], blank] of rows) {
      const set = SOURCE[src] + (where ? `: \`${cell(where)}\`` : '');
      L.push(`| **${cell(part)}** (${cell(kind.toLowerCase())}) | ${cell(does)} | ${set} | ${cell(blank)} |`);
    }
    L.push('');
    L.push('</details>');
    L.push('');
  }
  return L.join('\n');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.stdout.write(blueprintMarkdown());
