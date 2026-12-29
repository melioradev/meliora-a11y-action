#!/usr/bin/env node
// meliora-a11y: accessibility checks for CI. Options come from flags or, in the GitHub Action, from MELIORA_A11Y_* variables.
import {appendFile, mkdir, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {randomUUID} from 'node:crypto';
import axe from 'axe-core';
import {run, CHECKS} from './run.mjs';
import {startServer} from './server.mjs';
import {hideSecrets} from './redact.mjs';
import {text, markdown, stepSummary, annotations, command, summarize, CREDIT} from './report.mjs';

const VERSION = JSON.parse(readFileSync(new URL('../package.json', import.meta.url))).version;
const PLAYWRIGHT = createRequire(import.meta.url)('playwright/package.json').version;
const BROWSERS = ['chromium', 'firefox', 'webkit'];

const HELP = `meliora-a11y ${VERSION}: accessibility checks for CI

Usage: meliora-a11y [options] [url ...]

  --urls <list>           Pages to check: full URLs, or paths resolved against --base-url
  --base-url <url>        Where the site runs, e.g. http://127.0.0.1:8080
  --start <command>       Command that starts the site; it is stopped at the end
  --start-timeout <s>     Seconds to wait for the site to answer (default 60)
  --browsers <list>       chromium, firefox, webkit (default chromium)
  --checks <list>         axe-light, axe-dark, keyboard, reflow; "axe" means both axe checks (default all)
  --tags <list>           axe tags (default wcag2a wcag2aa wcag21a wcag21aa)
  --disable-rules <list>  axe rule ids to skip
  --exclude <selector>    Leave this part of the page out of every check (repeatable; one per line in the Action)
  --wait-for <selector>   Before checking, wait until this element is visible
  --wait-until <js>       Before checking, wait until this expression is true in the page
  --block <glob>          Abort requests to matching URLs, e.g. "**/analytics.js" (repeatable)
  --reflow <list>         Reflow cases as width@text%, (default 1280@200 320@100)
  --report-dir <dir>      Where report.md and report.json go (default a11y-report)
  --timeout <s>           Seconds per page load or wait (default 30)
  --concurrency <n>       Checks run at the same time (default 4)
  --ignore-https-errors   Accept self-signed certificates
  --no-fail               Report problems but exit 0
  -h, --help, -v, --version
`;

const LIST_OPTIONS = new Set(['urls', 'browsers', 'checks', 'tags', 'disable-rules', 'reflow']);
const LINE_OPTIONS = new Set(['exclude', 'block']);
const FLAGS = new Set(['ignore-https-errors', 'no-fail', 'fail', 'help', 'version']);
const VALUE_OPTIONS = new Set([...LIST_OPTIONS, ...LINE_OPTIONS, 'base-url', 'start', 'start-timeout', 'wait-for', 'wait-until', 'report-dir', 'timeout', 'concurrency']);

class UsageError extends Error {}

function parse(argv, env) {
  const raw = {};
  const add = (name, value) => { (raw[name] ||= []).push(value); };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '-h') { add('help', 'true'); continue; }
    if (arg === '-v') { add('version', 'true'); continue; }
    if (!arg.startsWith('--')) { add('urls', arg); continue; }
    let [name, value] = arg.slice(2).split(/=(.*)/s);
    if (FLAGS.has(name)) { add(name, value ?? 'true'); continue; }
    if (!VALUE_OPTIONS.has(name)) throw new UsageError(`Unknown option --${name}. Try --help.`);
    if (value === undefined) { value = argv[++i]; if (value === undefined) throw new UsageError(`--${name} needs a value.`); }
    add(name, value);
  }
  // Action inputs arrive as MELIORA_A11Y_<NAME>; flags win.
  for (const name of [...VALUE_OPTIONS, 'fail', 'ignore-https-errors']) {
    const value = env[`MELIORA_A11Y_${name.toUpperCase().replace(/-/g, '_')}`];
    if (raw[name] === undefined && value !== undefined && value.trim() !== '') add(name, value);
  }
  const one = name => raw[name]?.at(-1)?.trim();
  const list = name => (raw[name] || []).flatMap(v => (LINE_OPTIONS.has(name) ? v.split('\n') : v.split(/[\s,]+/))).map(s => s.trim()).filter(Boolean);
  const bool = (name, fallback) => { const v = one(name); return v === undefined ? fallback : !/^(false|0|no|off)$/i.test(v); };
  const number = (name, fallback, min = 1) => {
    const v = one(name);
    if (v === undefined) return fallback;
    const n = Number(v);
    if (!Number.isFinite(n) || n < min) throw new UsageError(`--${name} must be a number of at least ${min}; got "${v}".`);
    return n;
  };

  const opts = {help: bool('help', false), version: bool('version', false)};
  if (opts.help || opts.version) return opts;
  opts.baseUrl = one('base-url');
  if (opts.baseUrl && !(/^https?:\/\//i.test(opts.baseUrl) && URL.canParse(opts.baseUrl))) throw new UsageError(`--base-url must be an address that starts with http:// or https://; got "${opts.baseUrl}".`);
  // A comma may be part of an address (/list?ids=1,2), so it separates pages only where the next one clearly starts.
  let urls = (raw.urls || []).flatMap(v => v.split(/\s+|,(?=\s|$|\/|https?:)/i)).filter(Boolean);
  if (!urls.length && opts.baseUrl) urls = ['/'];
  if (!urls.length) throw new UsageError('Give at least one page: --urls, or --base-url to check its home page.');
  opts.urls = [...new Set(urls.map(u => {
    const full = /^https?:\/\//i.test(u);
    if (!full && !opts.baseUrl) throw new UsageError(`"${u}" is a path; give --base-url too.`);
    // Paths go under the base address, also when it has a path of its own (https://name.github.io/project).
    const [base, path] = full ? [undefined, u] : [opts.baseUrl.replace(/\/*$/, '/'), './' + u.replace(/^\/+/, '')];
    if (!URL.canParse(path, base)) throw new UsageError(`"${u}" is not an address that can be opened.`);
    return new URL(path, base).href;
  }))];
  opts.browsers = list('browsers').map(b => b.toLowerCase());
  if (!opts.browsers.length) opts.browsers = ['chromium'];
  for (const b of opts.browsers) if (!BROWSERS.includes(b)) throw new UsageError(`Unknown browser "${b}"; use ${BROWSERS.join(', ')}.`);
  opts.browsers = [...new Set(opts.browsers)];
  let checks = list('checks').map(c => c.toLowerCase()).flatMap(c => (c === 'axe' ? ['axe-light', 'axe-dark'] : c === 'all' ? CHECKS : [c]));
  if (!checks.length) checks = CHECKS;
  for (const c of checks) if (!CHECKS.includes(c)) throw new UsageError(`Unknown check "${c}"; use ${CHECKS.join(', ')} or axe.`);
  opts.checks = CHECKS.filter(c => checks.includes(c));
  opts.tags = list('tags');
  if (!opts.tags.length) opts.tags = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];
  // axe ignores a tag it doesn't know: with a typo in every tag it would check nothing and find no problems.
  opts.unknownTags = opts.tags.filter(tag => !axe.getRules([tag]).length);
  if (opts.unknownTags.length === opts.tags.length && opts.checks.some(c => c.startsWith('axe'))) throw new UsageError(`axe has no rules with the tag${opts.tags.length === 1 ? '' : 's'} ${opts.tags.join(', ')}.`);
  opts.disableRules = list('disable-rules');
  const rules = new Set(axe.getRules().map(r => r.ruleId));
  for (const rule of opts.disableRules) if (!rules.has(rule)) throw new UsageError(`axe has no rule "${rule}" (disable-rules).`);
  opts.exclude = list('exclude');
  opts.block = list('block');
  opts.waitFor = one('wait-for');
  opts.waitUntil = one('wait-until');
  const reflow = list('reflow');
  const cases = (reflow.length ? reflow : ['1280@200', '320@100']).map(r => {
    const m = r.match(/^(\d+)(?:px)?(?:@(\d+)%?)?$/);
    if (!m || Number(m[1]) < 200 || (m[2] && (Number(m[2]) < 50 || Number(m[2]) > 400))) throw new UsageError(`Reflow case "${r}" should look like 320@100 or 1280@200 (width in px @ text size in %).`);
    return {width: Number(m[1]), scale: Number(m[2] || 100)};
  });
  opts.reflow = cases.filter((c, i) => cases.findIndex(d => d.width === c.width && d.scale === c.scale) === i);
  opts.start = one('start');
  opts.startTimeout = number('start-timeout', 60) * 1000;
  opts.timeout = number('timeout', 30) * 1000;
  opts.concurrency = Math.floor(number('concurrency', 4));
  opts.reportDir = one('report-dir') || 'a11y-report';
  opts.ignoreHttpsErrors = bool('ignore-https-errors', false);
  opts.fail = bool('no-fail', false) ? false : bool('fail', true);
  return opts;
}

async function main() {
  let opts;
  try { opts = parse(process.argv.slice(2), process.env); } catch (error) {
    if (error instanceof UsageError) { console.error(`meliora-a11y: ${error.message}`); return 2; }
    throw error;
  }
  if (opts.help) { console.log(HELP); return 0; }
  if (opts.version) { console.log(VERSION); return 0; }

  const actions = Boolean(process.env.GITHUB_ACTIONS);
  const color = !process.env.NO_COLOR && Boolean(process.stdout.isTTY || actions || process.env.FORCE_COLOR);
  const total = opts.urls.length * opts.browsers.length * opts.checks.reduce((n, c) => n + (c === 'reflow' ? opts.reflow.length : 1), 0);
  console.log(`meliora-a11y ${VERSION}: ${opts.urls.length} page${opts.urls.length === 1 ? '' : 's'}, ${opts.browsers.join(', ')}, ${total} check${total === 1 ? '' : 's'}`);
  for (const tag of opts.unknownTags) {
    const note = `axe has no rules with the tag "${tag}".`;
    console.log(actions ? command('warning', {title: 'Accessibility check'}, note) : `note: ${note}`);
  }

  const server = opts.start && startServer(opts.start, opts.urls[0], {timeout: opts.startTimeout, cwd: process.cwd(), ignoreHttpsErrors: opts.ignoreHttpsErrors});
  // The site runs in its own process group, so Ctrl+C in the terminal doesn't reach it: stop it here, also while it starts.
  for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143], ['SIGHUP', 129]]) {
    process.once(signal, async () => { await server?.stop(); process.exit(code); });
  }
  // Pages and the site's own output can contain anything, also lines that GitHub would take for its own commands (::error::…).
  const quoted = print => {
    const token = randomUUID();
    if (actions) console.log(`::stop-commands::${token}`);
    print();
    if (actions) console.log(`::${token}::`);
  };
  if (server) {
    try { await server.ready; } catch (error) {
      quoted(() => console.log(`meliora-a11y: ${error.message}`));
      if (actions) console.log(command('error', {title: 'Accessibility check'}, error.message.split('\n')[0]));
      return 2;
    }
  }

  let results, siteOutput = null;
  if (actions) console.log('::group::Progress');
  try {
    results = await run(opts, r => console.log(`${r.status === 'pass' ? '✓' : '✗'} ${r.url} · ${r.browser} · ${r.title} (${(r.ms / 1000).toFixed(1)}s)`));
  } catch (error) {
    if (!/browserType\.launch/.test(error.message)) throw error;
    const missing = /Executable doesn't exist/.test(error.message);
    console.error(missing
      ? `meliora-a11y: the browser is not installed. Run: npx playwright@${PLAYWRIGHT} install ${opts.browsers.join(' ')}`
      : `meliora-a11y: the browser did not start. On Linux, this installs the system libraries it needs: npx playwright@${PLAYWRIGHT} install-deps ${opts.browsers.join(' ')}\n${error.message}`);
    if (actions) console.log(command('error', {title: 'Accessibility check'}, missing ? 'The browser is not installed.' : 'The browser did not start.'));
    return 2;
  } finally {
    if (actions) console.log('::endgroup::');
    siteOutput = server?.died() ?? null;
    await server?.stop();
  }

  quoted(() => {
    if (siteOutput !== null && results.some(r => r.status === 'error')) console.log(`\nThe site stopped by itself during the checks. Its last output:\n${siteOutput}`);
    console.log(text(results, opts, {color}));
  });
  const md = markdown(results, opts);
  const summary = summarize(results);
  const dir = path.resolve(opts.reportDir);
  await mkdir(dir, {recursive: true});
  // The start command stays out of the report: it is a usual place for keys (API_KEY=… npm start).
  const {help, version, start, startTimeout, ...options} = opts;
  const json = {tool: 'meliora-a11y', version: VERSION, credit: CREDIT, date: new Date().toISOString(), options: hideSecrets(options), summary, results};
  await writeFile(path.join(dir, 'report.json'), JSON.stringify(json, null, 2) + '\n');
  await writeFile(path.join(dir, 'report.md'), md);
  console.log(`Report: ${path.relative(process.cwd(), path.join(dir, 'report.md')) || 'report.md'}, report.json`);
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, stepSummary(results, opts) + '\n');
  if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, `failures=${summary.failed}\nreport=${path.join(dir, 'report.md')}\njson=${path.join(dir, 'report.json')}\n`);
  if (actions) for (const line of annotations(results, opts)) console.log(line);
  return summary.failed && opts.fail ? 1 : 0;
}

main().then(code => process.exit(code), error => { console.error(error); process.exit(2); });
