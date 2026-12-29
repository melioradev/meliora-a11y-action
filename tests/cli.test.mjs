// Runs the command-line tool against the test pages (served with a strict CSP) and checks what it reports.
// Browsers: MELIORA_TEST_BROWSERS (default chromium), e.g. MELIORA_TEST_BROWSERS=chromium,firefox,webkit npm test
import {test, before, after} from 'node:test';
import assert from 'node:assert/strict';
import {execFile, execFileSync, spawn} from 'node:child_process';
import {createServer} from 'node:https';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import * as playwright from 'playwright';
import {serve} from './fixtures/server.mjs';
import {reachable} from '../src/server.mjs';
import {onNativeButton} from '../src/checks.mjs';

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
// What a failed test prints: enough to understand a browser that isn't at hand.
const details = r => `${r.browser}: ${JSON.stringify({error: r.error, stops: r.meta.stops?.map(s => s.target), findings: r.findings.map(f => [f.id, f.items.map(i => `${i.target} ${i.detail || ''}`)]), notes: r.warnings}, null, 1)}`;

test('good pages pass every check, in English and in Hebrew (RTL)', async () => {
  const {code, report, stdout} = await check(['good.html', 'he.html']);
  assert.equal(code, 0, stdout);
  assert.equal(report.summary.failed, 0);
  for (const r of report.results) assert.equal(r.status, 'pass', `${r.url} ${r.browser} ${r.check}`);
  const he = report.results.find(r => r.url.endsWith('he.html'));
  assert.deepEqual([he.meta.lang, he.meta.dir], ['he', 'rtl']);
  assert.match(stdout, /^Made by Meliora \(https:\/\/melioranovotech\.com\)$/m);
});

test('settled page: the button fading in over 1.5s is scanned after the fade', async () => {
  const {report} = await check(['good.html', '--checks', 'axe-light']);
  for (const r of report.results) assert.deepEqual(ids(r), []);
});

test('settled page: a fade made with element.animate() is waited for too', async () => {
  const {code, stdout} = await check(['fade.html', '--checks', 'axe']);
  assert.equal(code, 0, stdout);
});

test('settled page: a font that never arrives does not hold up the check', async () => {
  const {code, stdout} = await check(['font.html', '--checks', 'axe-light', '--timeout', '20']);
  assert.equal(code, 0, stdout);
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

test('keyboard: patterns that work are not reported', async () => {
  const {code, report, stdout} = await check(['patterns.html', '--checks', 'keyboard']);
  assert.equal(code, 0, stdout);
  for (const r of results(report, 'keyboard')) {
    assert.equal(r.meta.stops.at(-1).target, '#end', r.browser);   // it got past the date, the player and the long frame
    assert.deepEqual(r.warnings, []);
  }
});

test('keyboard: starts at the top with autofocus and with a #part in the address', async () => {
  const {code, report, stdout} = await check(['autofocus.html', 'autofocus.html#results', '--checks', 'keyboard']);
  assert.equal(code, 0, stdout);
  for (const r of results(report, 'keyboard')) assert.deepEqual(r.meta.stops.map(s => s.text), ['Before the field', 'Search', 'After the field'], `${r.url} ${r.browser}`);
});

test('keyboard: with a modal dialog open, only the dialog is checked, and the report says so', async () => {
  const {code, report, md, stdout} = await check(['modal.html', '--checks', 'keyboard']);
  assert.equal(code, 0, stdout);
  // In WebKit, Tab also stops on an open <dialog> itself (HTMLDialogElement::supportsFocus). That is no problem of the page.
  for (const r of results(report, 'keyboard')) assert.deepEqual(r.meta.stops.map(s => s.text), ['Accept', 'Reject', ...(r.browser === 'webkit' ? ['Cookies'] : [])], details(r));
  assert.match(md, /### Notes\n\n- `\/modal\.html` · \w+ · Keyboard: A modal dialog was open/);
});

test('keyboard: click-only elements inside <main tabindex="-1">, and dropped focus', async () => {
  const {report} = await check(['missed.html', '--checks', 'keyboard']);
  for (const r of results(report, 'keyboard')) {
    const find = id => r.findings.find(f => f.id === id)?.items.map(i => i.target);
    assert.deepEqual(find('not-focusable'), ['#card-in-main', '#no-href'], details(r));
    // After blur(), WebKit's next Tab starts at the top of the page again, so there nobody gets past the element that drops focus.
    assert.deepEqual(find('unreachable'), ['#drops-focus', ...(r.browser === 'webkit' ? ['#last'] : [])], details(r));
    assert.equal(find('keyboard-trap'), undefined, details(r));
  }
});

test('keyboard: a trap at the end of the page is not taken for the end', async () => {
  const {report} = await check(['trap-at-end.html', '--checks', 'keyboard']);
  for (const r of results(report, 'keyboard')) assert.deepEqual(r.findings.map(f => [f.id, f.items[0].target]), [['keyboard-trap', '#editor']], details(r));
});

// The page has no background of its own either: its heading must not be measured against white in the dark color scheme.
test('axe: the text of a button that WebKit draws itself is a note, not a problem', async () => {
  const {report} = await check(['native.html', '--checks', 'axe-dark']);
  for (const r of results(report, 'axe-dark')) {
    const webkit = r.browser === 'webkit';
    assert.deepEqual(r.findings.map(f => f.id), ['color-contrast'], details(r));
    // Without its border, WebKit really draws the light grey under the white text.
    assert.deepEqual(r.findings[0].items.map(i => i.target).sort(), [...(webkit ? ['#flat'] : []), '#part'], details(r));
    assert.equal(r.warnings.length, webkit ? 1 : 0, details(r));
    if (webkit) assert.match(r.warnings[0], /WebKit draws .*: #plain, #inside\.$/);
  }
  // The reason for that note, on the screen itself. If this fails in WebKit, its colors can be read now and the note can go.
  for (const name of browsers.split(',')) {
    const browser = await playwright[name].launch();
    try {
      const page = await browser.newPage({colorScheme: 'dark'});
      await page.goto(base + '/native.html');
      const native = await Promise.all(['#plain', '#inside', '#flat', '#part'].map(selector => onNativeButton(page, [selector])));
      assert.deepEqual(native, [true, true, false, false], name);
      // The same button inside a component, and in a frame.
      await page.evaluate(() => new Promise(resolve => {
        document.body.append(document.createElement('x-host'));
        document.querySelector('x-host').attachShadow({mode: 'open'}).append(document.createElement('button'));
        document.body.append(Object.assign(document.createElement('iframe'), {src: 'native.html', onload: resolve}));
      }));
      assert.deepEqual([await onNativeButton(page, [['x-host', 'button']]), await onNativeButton(page, ['iframe', '#plain']), await onNativeButton(page, ['iframe', '#flat'])], [true, true, false], name);
      const colors = {};
      for (const id of ['plain', 'flat']) {
        const png = (await page.locator('#' + id).screenshot()).toString('base64');
        colors[id] = await page.evaluate(async ([data, selector]) => {
          const image = new Image();
          image.src = 'data:image/png;base64,' + data;
          await image.decode();
          const canvas = Object.assign(document.createElement('canvas'), {width: image.width, height: image.height}).getContext('2d');
          canvas.drawImage(image, 0, 0);
          const drawn = [...canvas.getImageData(8, Math.round(image.height / 2), 1, 1).data].slice(0, 3);
          return {drawn: `rgb(${drawn.join(', ')})`, told: getComputedStyle(document.querySelector(selector)).backgroundColor};
        }, [png, '#' + id]);
      }
      const same = ({drawn, told}) => drawn === told;
      assert.deepEqual([same(colors.plain), same(colors.flat)], [name !== 'webkit', true], `${name}: ${JSON.stringify(colors)}`);
    } finally { await browser.close(); }
  }
});

test('keyboard: a trap in an excluded part is a note, not a problem', async () => {
  const {code, report, stdout} = await check(['keyboard.html', '--checks', 'keyboard', '--exclude', '#trap\n#clickable-card\n#fake-button\n#no-ring']);
  assert.equal(code, 0, stdout);
  for (const r of results(report, 'keyboard')) assert.match(r.warnings[0], /Focus stayed in an excluded part of the page \(#trap\)/);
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

test('reflow: decoration that sticks out and shortened titles are fine; a field that is cut off is not', async () => {
  const {report} = await check(['reflow-ok.html', 'reflow-field.html', '--checks', 'reflow', '--reflow', '320']);
  for (const r of report.results) {
    if (r.url.endsWith('reflow-ok.html')) assert.equal(r.status, 'pass', r.browser);
    else assert.deepEqual(r.findings.map(f => [f.id, f.items.map(i => i.target)]), [['text-cut-off', ['#wide']]], r.browser);
  }
});

test('reflow: names the box that is too wide, not a fixed menu off the screen; ignores a rounding error', async () => {
  const {report} = await check(['reflow-wide.html', 'reflow-round.html', '--checks', 'reflow', '--reflow', '320']);
  for (const r of report.results) {
    if (r.url.endsWith('reflow-round.html')) assert.equal(r.status, 'pass', r.browser);
    else assert.deepEqual(r.findings[0].items.map(i => i.target), ['body > main > div.fixed-box:nth-of-type(2)'], r.browser);
  }
});

test('reflow: text that grows with a transition is measured at its final size', async () => {
  const {report} = await check(['grow.html', '--checks', 'reflow', '--reflow', '1280@200']);
  for (const r of report.results) assert.deepEqual(ids(r), ['text-cut-off'], r.browser);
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
  const custom = await check(['good.html', '--checks', 'reflow', '--reflow', '375@200,320,320@100']);
  assert.equal(custom.report.results.length, 2 * browsers.split(',').length);   // 320 and 320@100 are the same case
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
  assert.match(md, /Made by \[Meliora\]\(https:\/\/melioranovotech\.com\)/);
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

test('a page that hangs does not hold up the job', async () => {
  const {code, report} = await check(['hang.html', '--checks', 'keyboard', '--timeout', '1', '--browsers', 'chromium']);
  assert.equal(code, 1);
  assert.match(report.results[0].error, /did not finish within 10 seconds/);
});

test('a redirect is shown, so a sign-in page is not taken for the page behind it', async () => {
  const {md, stdout} = await check(['account.html', '--checks', 'axe-light']);
  assert.match(stdout, /account\.html → http:\S+\/he\.html/);
  assert.match(md, /`\/account\.html` → `\/he\.html`/);
});

test('private details stay out of the report, and page text cannot give GitHub commands', async () => {
  const address = new URL(base);
  Object.assign(address, {username: 'made-up-user', password: 'made-up-login'});
  const {stdout, md, report} = await check(['private.html?token=made-up-query', '--base-url', address.href, '--start', 'KEY=made-up-key true', '--checks', 'axe-light keyboard'], {GITHUB_ACTIONS: 'true'});
  for (const r of results(report, 'axe-light')) assert.deepEqual(ids(r), ['image-alt', 'label']);
  for (const [name, content] of Object.entries({md, json: JSON.stringify(report)})) assert.doesNotMatch(content, /made-up/, name);
  assert.doesNotMatch(stdout.replace(/not running ".*"/, ''), /made-up/);
  assert.doesNotMatch(stdout, /^\s*::error title=from the page/m);
  const [, token] = stdout.match(/^::stop-commands::([\w-]{36})$/m);
  assert.ok(stdout.indexOf('image-alt') > stdout.indexOf(token) && stdout.indexOf(`::${token}::`) > stdout.indexOf('image-alt'));
});

test('--start runs the site, waits for it and stops it afterwards', async () => {
  const port = server.address().port + 1;
  const fixtures = fileURLToPath(new URL('./fixtures/server.mjs', import.meta.url));
  const {code, stdout} = await check(['--base-url', `http://127.0.0.1:${port}`, '--start', `"${process.execPath}" "${fixtures}" ${port}`, '/good.html', '--checks', 'axe-light']);
  assert.equal(code, 0, stdout);
  assert.match(stdout, /The site answers at/);
  await assert.rejects(fetch(`http://127.0.0.1:${port}/good.html`));
});

const running = async port => { try { await fetch(`http://127.0.0.1:${port}/good.html`); return true; } catch { return false; } };
const fixture = name => fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url));

test('--start in the background, and a server that ignores the first signal, are stopped too', async () => {
  const port = server.address().port + 2;
  const {code, stdout, stderr} = await check(['--base-url', `http://127.0.0.1:${port}`, '--start', `(sleep 1; exec "${process.execPath}" "${fixture('stubborn.mjs')}" ${port}) &`, '/good.html', '--checks', 'axe-light']);
  assert.equal(code, 0, stdout + stderr);
  assert.equal(await running(port), false);
});

test('Ctrl+C while the site is still starting stops it', async () => {
  const port = server.address().port + 3;
  const child = spawn(process.execPath, [cli, '--base-url', `http://127.0.0.1:${port}/slow/`, '--start', `sleep 2; "${process.execPath}" "${fixture('server.mjs')}" ${port}`], {stdio: ['ignore', 'pipe', 'inherit']});
  await new Promise(resolve => child.stdout.on('data', data => { if (/Starting the site/.test(data)) resolve(); }));
  child.kill('SIGINT');
  assert.equal(await new Promise(resolve => child.on('exit', resolve)), 130);
  await new Promise(resolve => setTimeout(resolve, 3000));
  assert.equal(await running(port), false);
});

test('a site that stops by itself: its last output is shown', async () => {
  const port = server.address().port + 4;
  const start = `"${process.execPath}" "${fixture('server.mjs')}" ${port} & sleep 2; echo "out of memory"; kill $!`;
  const {code, stdout} = await check(['--base-url', `http://127.0.0.1:${port}`, '--start', start, '/good.html', '/he.html', '--concurrency', '1', '--browsers', 'chromium']);
  assert.equal(code, 1);
  assert.match(stdout, /The site stopped by itself during the checks\. Its last output:\n(.*\n)*out of memory/);
});

test('--ignore-https-errors also counts while waiting for the site', async t => {
  const key = path.join(dir, 'key.pem'), cert = path.join(dir, 'cert.pem');
  try { execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-days', '1', '-subj', '/CN=127.0.0.1'], {stdio: 'ignore'}); } catch { t.skip('needs openssl'); return; }
  const secure = createServer({key: await readFile(key), cert: await readFile(cert)}, (request, response) => response.end('ok'));
  await new Promise(resolve => secure.listen(0, '127.0.0.1', resolve));
  const url = `https://127.0.0.1:${secure.address().port}/`;
  try {
    assert.equal(await reachable(url), false);
    assert.equal(await reachable(url, {ignoreHttpsErrors: true}), true);
  } finally { secure.close(); }
});

test('addresses: commas inside them, a base address with a path, duplicates', async () => {
  const nowhere = 'http://127.0.0.1:9';   // nothing answers there, which is fast
  const pages = async (...args) => {
    const {report} = await check(['--base-url', `${nowhere}/project`, '--checks', 'axe-light', ...args]);
    return report.results.filter(r => r.browser === report.results[0].browser).map(r => r.url.replace(nowhere, ''));
  };
  assert.deepEqual(await pages(), ['/project/']);
  assert.deepEqual(await pages('--urls', '/list?ids=1,2, /a,/b\n/a c.html'), ['/project/list?ids=1,2', '/project/a', '/project/b', '/project/c.html']);
});

test('without the browser, the exit code is 2 and the message names the right version', async () => {
  const {code, stderr} = await check(['good.html'], {PLAYWRIGHT_BROWSERS_PATH: path.join(dir, 'none')});
  assert.equal(code, 2);
  assert.match(stderr, /npx playwright@\d+\.\d+\.\d+ install /);
});

test('usage errors exit with 2 and say what is wrong', async () => {
  for (const [args, message] of [[['--browsers', 'edge'], /Unknown browser "edge"/], [['--checks', 'colors'], /Unknown check "colors"/], [['--reflow', '320@900'], /Reflow case/], [['--frobnicate'], /Unknown option/],
    [['--tags', 'wcag2aaaa'], /no rules with the tag wcag2aaaa/], [['--disable-rules', 'colour'], /no rule "colour"/], [['--base-url', 'http://'], /--base-url must be/]]) {
    const {code, stderr} = await check(['good.html', ...args]);
    assert.equal(code, 2);
    assert.match(stderr, message);
  }
});

test('a selector that is not valid, in exclude, is an error in every check', async () => {
  const {report} = await check(['good.html', '--exclude', '..widget', '--checks', 'axe-light keyboard']);
  for (const r of report.results) assert.match(r.error, /"\.\.widget" \(exclude\) is not a valid CSS selector/);
});
