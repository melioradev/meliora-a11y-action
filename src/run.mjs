// Runs every check on every page in every browser, a few at a time, each in a fresh browser context.
import * as playwright from 'playwright';
import {openPage, axeCheck, keyboardCheck, scaleText, reflowCheck} from './checks.mjs';
import {hideSecrets} from './redact.mjs';

export const CHECKS = ['axe-light', 'axe-dark', 'keyboard', 'reflow'];

export function checkTitle(check) {
  if (check === 'axe-light') return 'axe, light color scheme';
  if (check === 'axe-dark') return 'axe, dark color scheme';
  if (check === 'keyboard') return 'Keyboard';
  const [, width, scale] = check.match(/^reflow:(\d+)@(\d+)$/);
  return `Reflow, ${width}px wide${scale === '100' ? '' : `, ${scale}% text`}`;
}

export function plan(opts) {
  const tasks = [];
  for (const url of opts.urls) {
    for (const browser of opts.browsers) {
      for (const check of opts.checks) {
        if (check === 'reflow') for (const r of opts.reflow) tasks.push({url, browser, check: `reflow:${r.width}@${r.scale}`});
        else tasks.push({url, browser, check});
      }
    }
  }
  return tasks;
}

// Playwright has no time limit for scripts in the page, so a page that hangs would hold up the whole job.
function withDeadline(promise, ms, message) {
  let timer;
  const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(message)), ms); });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

function reason(error) {
  if (/__melioraA11y|Execution context was destroyed|Cannot find context/.test(error.message)) return 'The page reloaded or went to another page while it was being checked.';
  return error.message.replace(/\x1b\[[0-9;]*m/g, '').split(/\n=====|\nCall log:/)[0].trim();
}

async function runTask(browser, task, opts) {
  const reflow = task.check.match(/^reflow:(\d+)@(\d+)$/);
  const context = await browser.newContext({
    viewport: reflow ? {width: Number(reflow[1]), height: 800} : {width: 1280, height: 900},
    colorScheme: task.check === 'axe-dark' ? 'dark' : 'light',
    ignoreHTTPSErrors: opts.ignoreHttpsErrors,
  });
  const started = Date.now();
  const check = async () => {
    for (const pattern of opts.block) await context.route(pattern, route => route.abort('blockedbyclient'));
    const {page, meta} = await openPage(context, task.url, opts);
    let out;
    if (task.check.startsWith('axe')) out = await axeCheck(page, opts, task.browser);
    else if (task.check === 'keyboard') out = await keyboardCheck(page, opts);
    else { await scaleText(page, Number(reflow[2]) / 100); out = await reflowCheck(page, opts); }
    return {status: out.findings.length ? 'fail' : 'pass', findings: out.findings, warnings: out.warnings || [], meta: {...meta, ...out.meta}};
  };
  const limit = 10 * opts.timeout;
  let result;
  try {
    result = await withDeadline(check(), limit, `The check did not finish within ${limit / 1000} seconds.`);
  } catch (error) {
    result = {status: 'error', findings: [], warnings: [], error: reason(error), meta: {}};
  }
  await withDeadline(context.close(), 5000, 'The browser did not close the page.').catch(() => {});
  return hideSecrets({...task, title: checkTitle(task.check), ...result, ms: Date.now() - started});
}

export async function run(opts, onResult = () => {}) {
  const tasks = plan(opts);
  const browsers = {};
  const results = new Array(tasks.length);
  try {
    for (const name of opts.browsers) browsers[name] = await playwright[name].launch({handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false});   // cli.mjs stops the site first, then exits
    let next = 0;
    const worker = async () => {
      while (next < tasks.length) {
        const i = next++;
        results[i] = await runTask(browsers[tasks[i].browser], tasks[i], opts);
        onResult(results[i]);
      }
    };
    await Promise.all(Array.from({length: Math.min(opts.concurrency, tasks.length)}, worker));
  } finally {
    for (const b of Object.values(browsers)) await withDeadline(b.close(), 5000, 'The browser did not close.').catch(() => {});
  }
  return results;
}
