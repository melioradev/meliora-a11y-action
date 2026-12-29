// Takes the pictures in docs/screenshots/ again, from a real run against the test pages: npm run screenshots
// The report.md and the log of that run are shown as they are, in a plain style of our own.
import {execFile} from 'node:child_process';
import {mkdtemp, mkdir, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';
import {marked} from 'marked';
import {serve} from '../tests/fixtures/server.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const out = path.join(root, 'docs/screenshots');
const dir = await mkdtemp(path.join(tmpdir(), 'meliora-a11y-'));

const run = (...args) => new Promise(resolve => {
  execFile(process.execPath, [path.join(root, 'src/cli.mjs'), '--base-url', 'http://127.0.0.1:8799', ...args],
    {cwd: dir, env: {...process.env, GITHUB_ACTIONS: '', GITHUB_STEP_SUMMARY: '', GITHUB_OUTPUT: '', NO_COLOR: '', FORCE_COLOR: '1'}}, (error, stdout) => resolve(stdout));
});

const escape = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const COLORS = {1: 'bold', 2: 'dim', 31: 'red', 32: 'green'};
function terminal(log) {
  let open = 0;
  return escape(log).replace(/\x1b\[(\d+)m/g, (_, code) => {
    if (code === '0') { const close = '</span>'.repeat(open); open = 0; return close; }
    open++;
    return `<span class="${COLORS[code]}">`;
  });
}

const page = (style, body) => `<!doctype html><html lang="en"><meta charset="utf-8"><style>
  * { box-sizing: border-box; }
  body { margin: 0; font: 15px/1.55 system-ui, sans-serif; }
  ${style}</style><body>${body}`;
const REPORT = `
  body { background: #f3f5f9; color: #1c2430; padding: 24px; }
  main { background: #fff; border-radius: 14px; padding: 12px 32px 20px; box-shadow: 0 1px 4px #1c243026; }
  h2 { font-size: 23px; margin: 14px 0; } h3 { font-size: 19px; margin: 26px 0 6px; } h4 { font-size: 15px; margin: 18px 0 6px; }
  table { border-collapse: collapse; width: 100%; } th, td { padding: 8px 10px; text-align: center; border-bottom: 1px solid #dfe4ec; }
  th { background: #eef2f9; font-size: 13.5px; } th:first-child, td:first-child { text-align: left; }
  code { font: 13px/1.5 ui-monospace, monospace; background: #eef2f9; border-radius: 5px; padding: 2px 5px; overflow-wrap: anywhere; } td code { white-space: nowrap; }
  a { color: #2557b4; } ul { margin: 6px 0; padding-left: 22px; } li { margin: 4px 0; } details { margin: 4px 0; } sub { color: #55607a; font-size: 13px; vertical-align: baseline; }`;
const TERMINAL = `
  body { background: #161b26; color: #e4e8f0; padding: 22px 28px; }
  pre { margin: 0; font: 13.5px/1.55 ui-monospace, monospace; white-space: pre-wrap; overflow-wrap: anywhere; }
  .bold { font-weight: 700; } .dim { color: #a3adc2; } .red { color: #ff8f8f; } .green { color: #7fd99a; } .prompt { color: #8ab4f8; }`;

let browser;
const server = await serve(8799);
try {
  await mkdir(out, {recursive: true});
  await run('/good.html', '/he.html', '/dark.html', '/keyboard.html', '/reflow.html');
  const report = await readFile(path.join(dir, 'a11y-report/report.md'), 'utf8');
  const args = ['/he.html', '/dark.html', '/keyboard.html'];
  const log = await run(...args);
  // From the first page of the report to the credit. An … stands for the progress lines before it.
  const lines = log.split('\n');
  const from = lines.findIndex((line, i) => line === '' && /he\.html/.test(lines[i + 1]));
  const to = lines.findIndex(line => /Made by Meliora/.test(line));

  browser = await chromium.launch();
  // With `before`, the picture ends above that element.
  const shoot = async (name, content, before) => {
    const context = await browser.newContext({viewport: {width: 1000, height: 400}, deviceScaleFactor: 2});
    const tab = await context.newPage();
    await tab.setContent(content);
    const end = before && await tab.locator(before).evaluate(el => Math.floor(el.getBoundingClientRect().top));
    await tab.screenshot({path: path.join(out, `${name}.png`), fullPage: true, ...(end && {clip: {x: 0, y: 0, width: 1000, height: end}})});
    await context.close();
  };
  await shoot('job-summary', page(REPORT, `<main>${marked.parse(report)}</main>`), 'h4 >> nth=2');
  await shoot('terminal', page(TERMINAL, `<pre><span class="prompt">$</span> npx meliora-a11y-action --base-url http://127.0.0.1:8799 ${args.join(' ')}\n<span class="dim">…</span>\n${terminal(lines.slice(from, to + 1).join('\n'))}</pre>`));
} finally {
  await browser?.close();
  server.close();
  await rm(dir, {recursive: true, force: true});
}
