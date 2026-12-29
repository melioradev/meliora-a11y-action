// The report: plain text for the log, Markdown for the GitHub job summary, JSON for other tools, and annotations.
// The credit that LICENSE condition 2 asks for. In Markdown the word is the link; a log can't hide one behind a word.
const HOME = 'https://melioranovotech.com';
export const CREDIT = `Made by Meliora (${HOME})`;

const MAX_ITEMS = 25;

export function summarize(results) {
  const failed = results.filter(r => r.status !== 'pass');
  return {checks: results.length, passed: results.length - failed.length, failed: failed.length, errors: results.filter(r => r.status === 'error').length};
}

export function shortUrl(url, base) {
  const {origin, pathname, search, hash} = new URL(url);
  return base && origin === new URL(base).origin ? pathname + search + hash : url;
}

const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const statusLine = r => (r.status === 'pass' ? 'passed' : r.status === 'error' ? 'could not run' : count(r.findings.reduce((n, f) => n + Math.max(1, f.items.length), 0), 'problem'));

// Page text on one line, without control characters.
const flat = s => String(s ?? '').replace(/[\s\x00-\x1f\x7f-\x9f\u2028\u2029]+/g, ' ').trim();

/* ---------- text ---------- */

export function text(results, opts, {color = false} = {}) {
  const c = (code, s) => (color ? `\x1b[${code}m${s}\x1b[0m` : s);
  const red = s => c('31', s), green = s => c('32', s), dim = s => c('2', s), bold = s => c('1', s);
  const lines = [];
  for (const group of byPage(results)) {
    const bad = group.results.filter(r => r.status !== 'pass');
    const lang = group.results.find(r => r.meta.lang || r.meta.dir)?.meta;
    lines.push('', `${bad.length ? red('✗') : green('✓')} ${bold(group.url)}${group.redirectedTo ? ` → ${group.redirectedTo}` : ''} ${dim(`(${group.browser}${lang?.lang ? `, ${lang.lang}` : ''}${lang?.dir === 'rtl' ? ', rtl' : ''})`)}`);
    for (const r of group.results) {
      lines.push(`  ${r.status === 'pass' ? green('✓') : red('✗')} ${r.title}: ${statusLine(r)}`);
      if (r.error) lines.push(`      ${red(flat(r.error))}`);
      for (const f of r.findings) {
        lines.push(`      ${bold(f.id)}${f.impact ? ` (${f.impact})` : ''}: ${flat(f.title)}`);
        for (const item of f.items.slice(0, MAX_ITEMS)) {
          lines.push(`        ${flat(item.target)}${item.text ? `  “${flat(item.text)}”` : ''}`);
          if (item.html && f.impact) lines.push(`          ${dim(flat(item.html))}`);
          if (item.detail) lines.push(`          ${dim(flat(item.detail))}`);
        }
        if (f.items.length > MAX_ITEMS) lines.push(`        …and ${f.items.length - MAX_ITEMS} more (see the JSON report)`);
        if (f.helpUrl) lines.push(`        ${dim(f.helpUrl)}`);
      }
      for (const w of r.warnings) lines.push(`      ${dim('note: ' + flat(w))}`);
    }
  }
  const s = summarize(results);
  lines.push('', s.failed ? red(bold(`${s.failed} of ${s.checks} checks failed.`)) : green(bold(s.checks === 1 ? 'The check passed.' : `All ${s.checks} checks passed.`)));
  lines.push(dim(CREDIT));
  return lines.join('\n');
}

function byPage(results) {
  const groups = new Map();
  for (const r of results) {
    const key = `${r.url}\n${r.browser}`;
    if (!groups.has(key)) groups.set(key, {url: r.url, browser: r.browser, redirectedTo: null, results: []});
    groups.get(key).results.push(r);
    groups.get(key).redirectedTo ||= r.meta.redirectedTo;
  }
  return [...groups.values()];
}

/* ---------- Markdown ---------- */

const esc = s => flat(s).replace(/[\\`*_[\]<>|#~$&]/g, ch => `\\${ch}`);
const html = s => flat(s).replace(/[&<>"]/g, ch => `&#${ch.charCodeAt(0)};`);   // inside <summary>, Markdown isn't read
// A code span is fenced by more backticks than the text has in a row. In a table, a | would end the cell.
const code = (s, {cell = false} = {}) => {
  s = flat(s);
  const longest = Math.max(0, ...(s.match(/`+/g) || []).map(run => run.length));
  const fence = '`'.repeat(longest + 1), pad = longest ? ' ' : '';
  return `${fence}${pad}${cell ? s.replace(/\|/g, '\\|') : s}${pad}${fence}`;
};

export function markdown(results, opts, {tabOrder = true} = {}) {
  const s = summarize(results);
  const out = [`## ${s.failed ? '❌' : '✅'} Accessibility check: ${s.failed ? `${s.failed} of ${s.checks} checks failed` : s.checks === 1 ? 'the check passed' : `all ${s.checks} checks passed`}`, ''];
  const columns = [...new Set(results.map(r => r.check))];
  const titles = Object.fromEntries(results.map(r => [r.check, r.title]));
  const multi = opts.browsers.length > 1;
  out.push(`| Page | ${columns.map(c => esc(titles[c])).join(' | ')} |`, `|---|${columns.map(() => ':-:').join('|')}|`);
  for (const group of byPage(results)) {
    const cells = columns.map(c => { const r = group.results.find(x => x.check === c); return !r ? '' : r.status === 'pass' ? '✅' : r.status === 'error' ? '⚠️ error' : `❌ ${statusLine(r).split(' ')[0]}`; });
    out.push(`| ${code(shortUrl(group.url, opts.baseUrl), {cell: true})}${group.redirectedTo ? ` → ${code(shortUrl(group.redirectedTo, opts.baseUrl), {cell: true})}` : ''}${multi ? ` · ${group.browser}` : ''} | ${cells.join(' | ')} |`);
  }
  const failed = results.filter(r => r.status !== 'pass');
  if (failed.length) out.push('', '### Problems');
  for (const r of failed) {
    out.push('', `#### ${esc(shortUrl(r.url, opts.baseUrl))} · ${r.browser} · ${esc(r.title)}`, '');
    if (r.error) out.push(`⚠️ The check could not run: ${esc(r.error)}`);
    for (const f of r.findings) {
      out.push(`- **${esc(f.id)}**${f.impact ? ` (${f.impact})` : ''}: ${esc(f.title)}${f.helpUrl ? ` · [how to fix](${f.helpUrl})` : ''}`);
      for (const item of f.items.slice(0, MAX_ITEMS)) out.push(`  - ${code(item.target)}${item.html && f.impact ? ` ${code(item.html)}` : ''}${item.text ? ` “${esc(item.text)}”` : ''}${item.detail ? `: ${esc(item.detail)}` : ''}`);
      if (f.items.length > MAX_ITEMS) out.push(`  - …and ${f.items.length - MAX_ITEMS} more (see report.json)`);
    }
  }
  const noted = results.filter(r => r.warnings.length);
  if (noted.length) out.push('', '### Notes', '');
  for (const r of noted) for (const w of r.warnings) out.push(`- ${code(shortUrl(r.url, opts.baseUrl))} · ${r.browser} · ${esc(r.title)}: ${esc(w)}`);
  const keyboard = results.filter(r => r.check === 'keyboard' && r.meta.stops);
  if (tabOrder && keyboard.length) {
    out.push('', '### Tab order', '');
    for (const r of keyboard) {
      out.push(`<details><summary>${html(shortUrl(r.url, opts.baseUrl))} · ${r.browser}: ${count(r.meta.stops.length, 'stop')}</summary>`, '');
      r.meta.stops.slice(0, 200).forEach((stop, i) => out.push(`${i + 1}. ${code(stop.target)}${stop.text ? ` “${esc(stop.text)}”` : ''}`));
      out.push('', '</details>', '');
    }
  }
  const axe = results.find(r => r.meta.axe)?.meta.axe;
  const how = [axe && `axe-core ${axe} (${opts.tags.join(', ')})`, opts.checks.includes('keyboard') && 'keyboard Tab order', opts.checks.includes('reflow') && 'reflow'].filter(Boolean);
  out.push('', `<sub>Checks: ${how.join(', ')}. Automated checks find only part of the problems a person testing the site would; they are not a full audit.</sub>`);
  out.push('', MARKDOWN_CREDIT, '');
  return out.join('\n');
}

const MARKDOWN_CREDIT = `<sub>Made by [Meliora](${HOME})</sub>`;

// GitHub drops a job summary of more than 1 MiB, so a long one goes without the Tab order, and then without the last problems.
export function stepSummary(results, opts, limit = 1000 * 1024) {
  const fits = s => Buffer.byteLength(s) <= limit;
  const whole = markdown(results, opts);
  if (fits(whole)) return whole;
  const short = markdown(results, opts, {tabOrder: false});
  if (fits(short)) return short;
  const end = `\n\n**The rest is left out: a job summary has a size limit. See report.md for all of it.**\n\n${MARKDOWN_CREDIT}\n`;
  const lines = [];
  let size = Buffer.byteLength(end);
  for (const line of short.split('\n')) {
    size += Buffer.byteLength(line) + 1;
    if (size > limit) break;
    lines.push(line);
  }
  return lines.join('\n') + end;
}

/* ---------- GitHub annotations ---------- */

const escData = s => String(s).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
const escProp = s => escData(s).replace(/:/g, '%3A').replace(/,/g, '%2C');

export function command(name, properties, message) {
  return `::${name} ${Object.entries(properties).map(([k, v]) => `${k}=${escProp(v)}`).join(',')}::${escData(message)}`;
}

export function annotations(results, opts) {
  return results.filter(r => r.status !== 'pass').map(r => {
    const what = r.error ? `could not run: ${r.error}` : r.findings.map(f => `${f.id}: ${f.title} (${f.items.length || 1})`).join('\n');
    return command('error', {title: `Accessibility: ${r.title} on ${shortUrl(r.url, opts.baseUrl)} (${r.browser})`}, what);
  });
}
