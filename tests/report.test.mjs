// The report on its own, without a browser: what page text may do to it, its size limit, and the credit.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {text, markdown, stepSummary, annotations, shortUrl} from '../src/report.mjs';
import {hideSecrets} from '../src/redact.mjs';

const opts = {baseUrl: 'http://127.0.0.1:80', browsers: ['chromium'], checks: ['keyboard'], tags: ['wcag2a']};
const result = (over = {}) => ({url: 'http://127.0.0.1/a_page', browser: 'chromium', check: 'keyboard', title: 'Keyboard', status: 'fail', warnings: [], meta: {stops: [{target: '#a', text: 'A'}]},
  findings: [{id: 'unreachable', title: 'Focusable, but Tab never reaches it', items: [{target: '#x', text: 'X'}]}], ...over});
const finding = item => [{id: 'image-alt', impact: 'critical', title: 'Images must have alternative text', items: [item]}];

test('page text stays text in Markdown', () => {
  const md = markdown([result({findings: finding({target: 'a``b|c', html: '<img title="``` | ``">', text: '[x](http://y) <b> $1$', detail: 'a\nb'})})], opts);
  assert.match(md, /^ {2}- ``` a``b\|c ``` ```` <img title="``` \| ``"> ```` “\\\[x\\\]\(http:\/\/y\) \\<b\\> \\\$1\\\$”: a b$/m);
  assert.match(md, /<summary>\/a_page · chromium: 1 stop<\/summary>/);   // no Markdown escapes inside HTML
});

test('page text stays on its line in the log, without control characters', () => {
  const log = text([result({findings: finding({target: '#x', html: '<img title="\n::error::no\x1b[2J">'})})], opts);
  assert.doesNotMatch(log, /^\s*::/m);
  assert.doesNotMatch(log, /\x1b/);
});

test('an address on another port is not shortened', () => {
  assert.equal(shortUrl('http://127.0.0.1:8080/x', opts.baseUrl), 'http://127.0.0.1:8080/x');
  assert.equal(shortUrl('http://127.0.0.1/x?y#z', opts.baseUrl), '/x?y#z');
});

test('a job summary over the size limit loses the Tab order first, then the last problems, never the credit', () => {
  const credit = /<sub>Made by \[Meliora\]\(https:\/\/melioranovotech\.com\)<\/sub>\n$/;
  const many = Array.from({length: 50}, () => result());
  const whole = markdown(many, opts);
  assert.equal(stepSummary(many, opts), whole);
  const short = stepSummary(many, opts, whole.length - 100);
  assert.doesNotMatch(short, /### Tab order/);
  const cut = stepSummary(many, opts, 2000);
  assert.ok(Buffer.byteLength(cut) <= 2000);
  assert.match(cut, /The rest is left out/);
  for (const md of [whole, short, cut]) assert.match(md, credit);
});

test('annotations escape what would end them', () => {
  const [line] = annotations([result({status: 'error', findings: [], error: '100%\nnext'})], opts);
  assert.equal(line, '::error title=Accessibility%3A Keyboard on /a_page (chromium)::could not run: 100%25%0Anext');
});

test('keys, logins and field values are hidden; what helps to find a problem is kept', () => {
  for (const [before, after] of [
    ['https://user:pass@example.com/?a=1', 'https://***@example.com/?a=1'],
    ['/x?page=2&apiKey=abc&amp;session_id=def#top', '/x?page=2&apiKey=***&amp;session_id=***#top'],
    ['<input id="q" value="Dana" class="wide">', '<input id="q" value="***" class="wide">'],
    ['<input type="submit" value="Send">', '<input type="submit" value="Send">'],
    ['<div data-api-key="abc" data-author="Dana">', '<div data-api-key="***" data-author="Dana">'],
    ['<textarea rows="2">Dear', '<textarea rows="2">***'],
  ]) assert.equal(hideSecrets(before), after);
});
