// Runs the command-line tool against the test pages (served with a strict CSP) and checks what it reports.
// Browsers: MELIORA_TEST_BROWSERS (default chromium), e.g. MELIORA_TEST_BROWSERS=chromium,firefox,webkit npm test
import {test, before, after} from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {serve} from './fixtures/server.mjs';

const cli = fileURLToPath(new URL('../src/cli.mjs', import.meta.url));
const browsers = process.env.MELIORA_TEST_BROWSERS || 'chromium';
let server, base, dir;

before(async () => {
  server = await serve(0);
  base = `http://127.0.0.1:${server.address().port}`;
  dir = await mkdtemp(path.join(tmpdir(), 'meliora-a11y-'));
});
after(async () => {
  server.close();
  await rm(dir, {recursive: true, force: true});
});

let runs = 0;
function check(args, env = {}) {
  const reportDir = path.join(dir, String(++runs));
  return new Promise(resolve => {
    execFile(process.execPath, [cli, '--base-url', base, '--browsers', browsers, '--report-dir', reportDir, ...args],
      {env: {...process.env, GITHUB_ACTIONS: '', GITHUB_STEP_SUMMARY: '', GITHUB_OUTPUT: '', NO_COLOR: '1', ...env}, timeout: 240000},
      async (error, stdout, stderr) => {
        let report = null;
        try { report = JSON.parse(await readFile(path.join(reportDir, 'report.json'), 'utf8')); } catch {}
        let md = null;
        try { md = await readFile(path.join(reportDir, 'report.md'), 'utf8'); } catch {}
        resolve({code: error ? error.code : 0, stdout, stderr, report, md});
      });
  });
}
const results = (report, check) => report.results.filter(r => r.check === check);
const ids = r => r.findings.map(f => f.id).sort();

test('good pages pass every check, in English and in Hebrew (RTL)', async () => {
  const {code, report, stdout} = await check(['good.html', 'he.html']);
  assert.equal(code, 0, stdout);
  assert.equal(report.summary.failed, 0);
  for (const r of report.results) assert.equal(r.status, 'pass', `${r.url} ${r.browser} ${r.check}`);
  const he = report.results.find(r => r.url.endsWith('he.html'));
  assert.deepEqual([he.meta.lang, he.meta.dir], ['he', 'rtl']);
  assert.match(stdout, /Made by Meliora Novotech Ltd/);
});

test('settled page: the button fading in over 1.5s is scanned after the fade', async () => {
  const {report} = await check(['good.html', '--checks', 'axe-light']);
  for (const r of report.results) assert.deepEqual(ids(r), []);
});

test('keyboard: Tab order, radio groups as one stop, closed <details> skipped', async () => {
  const {report} = await check(['good.html', '--checks', 'keyboard']);
  for (const r of results(report, 'keyboard')) {
    const stops = r.meta.stops.map(s => s.text);
    assert.equal(stops[0], 'Skip to main content');
    assert.equal(stops.filter(s => /Small|Medium|Large/.test(s)).length, 1, stops.join(' | '));
    assert.ok(stops.includes('More') && !stops.includes('Hidden until opened'), stops.join(' | '));
    assert.equal(stops.at(-1), 'Back to top');
    assert.deepEqual(r.warnings, []);
  }
});

test('axe in the dark color scheme finds what light mode hides', async () => {
  const {code, report} = await check(['dark.html', '--checks', 'axe']);
  assert.equal(code, 1);
  for (const r of results(report, 'axe-light')) assert.equal(r.status, 'pass');
  for (const r of results(report, 'axe-dark')) {
    assert.deepEqual(ids(r), ['color-contrast']);
    assert.equal(r.findings[0].impact, 'serious');
    assert.match(r.findings[0].items[0].detail, /contrast/);
  }
});

test('keyboard: trap, unreachable link, click-only elements, missing focus ring', async () => {
  const {code, report} = await check(['keyboard.html', '--checks', 'keyboard']);
  assert.equal(code, 1);
  for (const r of results(report, 'keyboard')) {
    assert.deepEqual(ids(r), ['focus-not-visible', 'keyboard-trap', 'not-focusable', 'unreachable'], r.browser);
    const find = id => r.findings.find(f => f.id === id).items.map(i => i.target);
    assert.deepEqual(find('keyboard-trap'), ['#trap']);
    assert.deepEqual(find('unreachable'), ['#after-trap']);
    assert.deepEqual(find('not-focusable'), ['#clickable-card', '#fake-button']);
    assert.deepEqual(find('focus-not-visible'), ['#no-ring']);
  }
});

test('reflow: sideways scroll at 320px and text cut off at 200% text, LTR and RTL', async () => {
  const {report} = await check(['reflow.html', 'reflow-he.html', '--checks', 'reflow']);
  const at = (page, check) => report.results.filter(r => r.url.endsWith('/' + page) && r.check === check);
  for (const r of at('reflow.html', 'reflow:320@100')) {
    assert.deepEqual(ids(r), ['horizontal-scroll', 'text-cut-off']);
    assert.equal(r.findings[0].items[0].target, 'body > main > div.fixed-box');
  }
  for (const r of at('reflow.html', 'reflow:1280@200')) assert.deepEqual(ids(r), ['text-cut-off']);
  for (const r of at('reflow-he.html', 'reflow:320@100')) {
    assert.deepEqual(ids(r), ['horizontal-scroll']);
    assert.match(r.findings[0].items[0].detail, /from -\d+px/);
  }
  for (const r of at('reflow-he.html', 'reflow:1280@200')) assert.equal(r.status, 'pass');
});

test('wait-until: a page that becomes ready later is checked once it is ready', async () => {
  const early = await check(['settle.html', '--checks', 'axe-light']);
  for (const r of early.report.results) assert.deepEqual(ids(r), ['color-contrast']);
  const ready = await check(['settle.html', '--checks', 'axe-light', '--wait-until', "document.documentElement.dataset.ready === 'true'"]);
  assert.equal(ready.code, 0);
  const selector = await check(['settle.html', '--checks', 'axe-light', '--wait-for', '[data-ready] .later']);
  assert.equal(selector.code, 0);
});

test('exclude, disable-rules and custom reflow cases', async () => {
  const excluded = await check(['dark.html', 'reflow.html', '--checks', 'axe-dark reflow', '--exclude', '.note\n.fixed-box\n.clipped', '--reflow', '320@100']);
  assert.equal(excluded.code, 0, excluded.stdout);
  const disabled = await check(['dark.html', '--checks', 'axe-dark', '--disable-rules', 'color-contrast']);
  assert.equal(disabled.code, 0);
  const custom = await check(['good.html', '--checks', 'reflow', '--reflow', '375@200,320']);
  assert.deepEqual([...new Set(custom.report.results.map(r => r.check))], ['reflow:375@200', 'reflow:320@100']);
});

test('the report: Markdown table and problems, JSON, exit code 0 with --no-fail', async () => {
  const {code, md, report} = await check(['keyboard.html', 'he.html', '--checks', 'keyboard', '--no-fail']);
  assert.equal(code, 0);
  assert.ok(report.summary.failed >= 1);
  assert.match(md, /^## ❌ Accessibility check: \d+ of \d+ checks failed/);
  assert.match(md, /\| `\/keyboard\.html`( · \w+)? \| ❌ 5 \|/);
  assert.match(md, /\| `\/he\.html`( · \w+)? \| ✅ \|/);
  assert.match(md, /\*\*keyboard-trap\*\*/);
  assert.match(md, /<summary>\/he\.html · \w+: \d+ stops<\/summary>/);
  assert.match(md, /Made by Meliora Novotech Ltd · \[melioranovotech\.com\]\(https:\/\/melioranovotech\.com\)/);
});

test('GitHub: step summary, outputs and annotations', async () => {
  const summary = path.join(dir, 'summary.md'), output = path.join(dir, 'output.txt');
  const {stdout} = await check(['dark.html', '--checks', 'axe-dark'], {GITHUB_ACTIONS: 'true', GITHUB_STEP_SUMMARY: summary, GITHUB_OUTPUT: output});
  assert.match(await readFile(summary, 'utf8'), /Accessibility check/);
  assert.match(await readFile(output, 'utf8'), /^failures=\d+$/m);
  assert.match(stdout, /^::error title=Accessibility%3A axe%2C dark color scheme on \/dark\.html \(\w+\)::color-contrast/m);
});

test('a page that does not load is a failure, not a pass', async () => {
  const {code, report} = await check(['missing.html', '--checks', 'axe-light']);
  assert.equal(code, 1);
  assert.equal(report.results[0].status, 'error');
  assert.match(report.results[0].error, /HTTP 404/);
});

test('--start runs the site, waits for it and stops it afterwards', async () => {
  const port = server.address().port + 1;
  const fixtures = fileURLToPath(new URL('./fixtures/server.mjs', import.meta.url));
  const {code, stdout} = await check(['--base-url', `http://127.0.0.1:${port}`, '--start', `"${process.execPath}" "${fixtures}" ${port}`, '/good.html', '--checks', 'axe-light']);
  assert.equal(code, 0, stdout);
  assert.match(stdout, /The site answers at/);
  await assert.rejects(fetch(`http://127.0.0.1:${port}/good.html`));
});

test('usage errors exit with 2 and say what is wrong', async () => {
  for (const [args, message] of [[['--browsers', 'edge'], /Unknown browser "edge"/], [['--checks', 'colors'], /Unknown check "colors"/], [['--reflow', '320@900'], /Reflow case/], [['--frobnicate'], /Unknown option/]]) {
    const {code, stderr} = await check(['good.html', ...args]);
    assert.equal(code, 2);
    assert.match(stderr, message);
  }
});
