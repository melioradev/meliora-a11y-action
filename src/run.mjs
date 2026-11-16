// Runs every check on every page in every browser, a few at a time, each in a fresh browser context.
import * as playwright from 'playwright';
import {openPage, axeCheck, keyboardCheck, scaleText, reflowCheck} from './checks.mjs';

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

async function runTask(browser, task, opts) {
  const reflow = task.check.match(/^reflow:(\d+)@(\d+)$/);
  const context = await browser.newContext({
    viewport: reflow ? {width: Number(reflow[1]), height: 800} : {width: 1280, height: 900},
    colorScheme: task.check === 'axe-dark' ? 'dark' : 'light',
    ignoreHTTPSErrors: opts.ignoreHttpsErrors,
  });
  const started = Date.now();
  try {
    for (const pattern of opts.block) await context.route(pattern, route => route.abort('blockedbyclient'));
    const {page, meta} = await openPage(context, task.url, opts);
    let out;
    if (task.check.startsWith('axe')) out = await axeCheck(page, opts);
    else if (task.check === 'keyboard') out = await keyboardCheck(page, opts);
    else { await scaleText(page, Number(reflow[2]) / 100); out = await reflowCheck(page, opts); }
    return {...task, title: checkTitle(task.check), status: out.findings.length ? 'fail' : 'pass', findings: out.findings, warnings: out.warnings || [], meta: {...meta, ...out.meta}, ms: Date.now() - started};
  } catch (error) {
    return {...task, title: checkTitle(task.check), status: 'error', findings: [], warnings: [], error: error.message.split('\n=====')[0].trim(), meta: {}, ms: Date.now() - started};
  } finally {
    await context.close().catch(() => {});
  }
}

export async function run(opts, onResult = () => {}) {
  const tasks = plan(opts);
  const browsers = {};
  const results = new Array(tasks.length);
  try {
    for (const name of opts.browsers) browsers[name] = await playwright[name].launch();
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
    for (const b of Object.values(browsers)) await b.close().catch(() => {});
  }
  return results;
}
