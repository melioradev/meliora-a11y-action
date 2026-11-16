// The report: plain text for the log, Markdown for the GitHub job summary, JSON for other tools, and annotations.
export const CREDIT = 'Made by Meliora Novotech Ltd';
export const LINKS = ['https://melioranovotech.com', 'https://github.com/melioradev/meliora-a11y-action'];

const MAX_ITEMS = 25;

export function summarize(results) {
  const failed = results.filter(r => r.status !== 'pass');
  return {checks: results.length, passed: results.length - failed.length, failed: failed.length, errors: results.filter(r => r.status === 'error').length};
}

export function shortUrl(url, base) {
  if (base && url.startsWith(new URL(base).origin)) return url.slice(new URL(base).origin.length) || '/';
  return url;
}

const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const statusLine = r => (r.status === 'pass' ? 'passed' : r.status === 'error' ? 'could not run' : count(r.findings.reduce((n, f) => n + Math.max(1, f.items.length), 0), 'problem'));

/* ---------- text ---------- */

export function text(results, opts, {color = false} = {}) {
  const c = (code, s) => (color ? `\x1b[${code}m${s}\x1b[0m` : s);
  const red = s => c('31', s), green = s => c('32', s), dim = s => c('2', s), bold = s => c('1', s);
  const lines = [];
  for (const group of byPage(results)) {
    const bad = group.results.filter(r => r.status !== 'pass');
    const lang = group.results.find(r => r.meta.lang || r.meta.dir)?.meta;
    lines.push('', `${bad.length ? red('✗') : green('✓')} ${bold(group.url)} ${dim(`(${group.browser}${lang?.lang ? `, ${lang.lang}` : ''}${lang?.dir === 'rtl' ? ', rtl' : ''})`)}`);
    for (const r of group.results) {
      lines.push(`  ${r.status === 'pass' ? green('✓') : red('✗')} ${r.title}: ${statusLine(r)}`);
      if (r.error) lines.push(`      ${red(r.error)}`);
      for (const f of r.findings) {
        lines.push(`      ${bold(f.id)}${f.impact ? ` (${f.impact})` : ''}: ${f.title}`);
        for (const item of f.items.slice(0, MAX_ITEMS)) {
          lines.push(`        ${item.target}${item.text ? `  “${item.text}”` : ''}`);
          if (item.html && f.impact) lines.push(`          ${dim(item.html)}`);
          if (item.detail) lines.push(`          ${dim(item.detail)}`);
        }
        if (f.items.length > MAX_ITEMS) lines.push(`        …and ${f.items.length - MAX_ITEMS} more (see the JSON report)`);
        if (f.helpUrl) lines.push(`        ${dim(f.helpUrl)}`);
      }
      for (const w of r.warnings) lines.push(`      ${dim('note: ' + w)}`);
    }
  }
  const s = summarize(results);
  lines.push('', s.failed ? red(bold(`${s.failed} of ${s.checks} checks failed.`)) : green(bold(`All ${s.checks} checks passed.`)));
  lines.push(dim(`${CREDIT} · ${LINKS.join(' · ')}`));
  return lines.join('\n');
}

function byPage(results) {
  const groups = new Map();
  for (const r of results) {
    const key = `${r.url}\n${r.browser}`;
    if (!groups.has(key)) groups.set(key, {url: r.url, browser: r.browser, results: []});
    groups.get(key).results.push(r);
  }
  return [...groups.values()];
}

/* ---------- Markdown ---------- */

const esc = s => String(s ?? '').replace(/[\\`*_[\]<>|#]/g, ch => `\\${ch}`).replace(/\s+/g, ' ');
const code = s => { s = String(s ?? '').replace(/\s+/g, ' '); const ticks = s.includes('`') ? '``' : '`'; return `${ticks}${ticks === '``' ? ' ' : ''}${s.replace(/\|/g, '\\|')}${ticks === '``' ? ' ' : ''}${ticks}`; };

export function markdown(results, opts) {
  const s = summarize(results);
  const out = [`## ${s.failed ? '❌' : '✅'} Accessibility check: ${s.failed ? `${s.failed} of ${s.checks} checks failed` : `all ${s.checks} checks passed`}`, ''];
  const columns = [...new Set(results.map(r => r.check))];
  const titles = Object.fromEntries(results.map(r => [r.check, r.title]));
  const multi = opts.browsers.length > 1;
  out.push(`| Page | ${columns.map(c => esc(titles[c])).join(' | ')} |`, `|---|${columns.map(() => ':-:').join('|')}|`);
  for (const group of byPage(results)) {
    const cells = columns.map(c => { const r = group.results.find(x => x.check === c); return !r ? '' : r.status === 'pass' ? '✅' : r.status === 'error' ? '⚠️ error' : `❌ ${statusLine(r).split(' ')[0]}`; });
    out.push(`| ${code(shortUrl(group.url, opts.baseUrl))}${multi ? ` · ${group.browser}` : ''} | ${cells.join(' | ')} |`);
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
    for (const w of r.warnings) out.push(`- _Note: ${esc(w)}_`);
  }
  const keyboard = results.filter(r => r.check === 'keyboard' && r.meta.stops);
  if (keyboard.length) {
    out.push('', '### Tab order', '');
    for (const r of keyboard) {
      out.push(`<details><summary>${esc(shortUrl(r.url, opts.baseUrl))} · ${r.browser}: ${count(r.meta.stops.length, 'stop')}</summary>`, '');
      r.meta.stops.slice(0, 200).forEach((stop, i) => out.push(`${i + 1}. ${code(stop.target)}${stop.text ? ` “${esc(stop.text)}”` : ''}`));
      out.push('', '</details>', '');
    }
  }
  const axe = results.find(r => r.meta.axe)?.meta.axe;
  const how = [axe && `axe-core ${axe} (${opts.tags.join(', ')})`, opts.checks.includes('keyboard') && 'keyboard Tab order', opts.checks.includes('reflow') && 'reflow'].filter(Boolean);
  out.push('', `<sub>Checks: ${how.join(', ')}. Automated checks find only part of the problems a person testing the site would; they are not a full audit.</sub>`);
  out.push('', `<sub>${CREDIT} · [melioranovotech.com](${LINKS[0]}) · [meliora-a11y-action](${LINKS[1]})</sub>`, '');
  return out.join('\n');
}

/* ---------- GitHub annotations ---------- */

const escData = s => String(s).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
const escProp = s => escData(s).replace(/:/g, '%3A').replace(/,/g, '%2C');

export function annotations(results, opts) {
  return results.filter(r => r.status !== 'pass').map(r => {
    const what = r.error ? `could not run: ${r.error}` : r.findings.map(f => `${f.id}: ${f.title} (${f.items.length || 1})`).join('\n');
    return `::error title=${escProp(`Accessibility: ${r.title} on ${shortUrl(r.url, opts.baseUrl)} (${r.browser})`)}::${escData(what)}`;
  });
}
