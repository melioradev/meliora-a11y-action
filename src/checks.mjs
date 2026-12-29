// The checks. Each one gets a fresh browser context, opens the page, waits until it is settled, and returns findings.
// Everything that runs inside the page is passed to page.evaluate(), which works under a strict Content-Security-Policy
// (no inline scripts or <style> elements are added to the page).
import AxeBuilder from '@axe-core/playwright';
import {hideFieldValue} from './redact.mjs';

/* ---------- opening and settling a page ---------- */

export async function openPage(context, url, opts) {
  const page = await context.newPage();
  page.setDefaultTimeout(opts.timeout);
  page.setDefaultNavigationTimeout(opts.timeout);
  const response = await page.goto(url, {waitUntil: 'load'});
  if (response && response.status() >= 400) throw new Error(`The page answered HTTP ${response.status()}.`);
  await settle(page, opts);
  const badSelector = await page.evaluate(installHelpers, opts.exclude);
  if (badSelector) throw new Error(`"${badSelector}" (exclude) is not a valid CSS selector.`);
  const meta = await page.evaluate(() => ({lang: document.documentElement.lang || '', dir: document.dir || getComputedStyle(document.documentElement).direction, title: document.title}));
  // A page behind a sign-in often answers with the sign-in page: say which page was really checked.
  if (place(page.url()) !== place(url)) meta.redirectedTo = page.url();
  return {page, meta};
}

const place = url => { const u = new URL(url); return u.origin + u.pathname.replace(/\/+$/, ''); };

// Scan a settled page: network quiet, fonts loaded, the page's own "ready" condition met (wait-for / wait-until),
// then no transition or finite animation still running. Mid-fade, axe measures contrast against an in-between
// color and fails at random.
export async function settle(page, opts) {
  await page.waitForLoadState('networkidle', {timeout: 5000}).catch(() => {});
  if (opts.waitFor) {
    await page.locator(opts.waitFor).first().waitFor({state: 'visible', timeout: opts.timeout})
      .catch(() => { throw new Error(`Timed out waiting for ${opts.waitFor} (wait-for) to be visible.`); });
  }
  if (opts.waitUntil) await poll(page, opts.waitUntil, opts.timeout);
  await page.evaluate(waitForAnimations, 5000);
}

// Our own polling instead of page.waitForFunction(string): that one compiles the string inside the page, which a
// strict CSP without 'unsafe-eval' blocks. page.evaluate(string) goes through the browser protocol instead.
async function poll(page, expression, timeout) {
  const end = Date.now() + timeout;
  let last;
  for (;;) {
    try { if (await page.evaluate(expression)) return; last = undefined; } catch (error) { last = error; }
    if (Date.now() > end) throw new Error(`Timed out waiting for ${expression} (wait-until) to be true${last ? `: ${last.message.split('\n')[0]}` : ''}.`);
    await page.waitForTimeout(100);
  }
}

async function waitForAnimations(limit) {
  const end = performance.now() + limit;
  const timeUp = () => new Promise(r => setTimeout(r, Math.max(0, end - performance.now())));
  await Promise.race([document.fonts?.ready, timeUp()]);   // a font that never arrives must not hold up the check
  const frame = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  for (;;) {
    await frame();
    // CSS transitions and animations, and element.animate(). Endless ones and scroll-driven ones have no finite end.
    const running = document.getAnimations().filter(a => a.playState === 'running' && Number.isFinite(a.effect?.getComputedTiming().endTime));
    if (!running.length || performance.now() > end) return running.length;
    await Promise.race([Promise.all(running.map(a => a.finished.catch(() => {}))), timeUp()]);
  }
}

/* ---------- helpers installed in the page ---------- */

function installHelpers(exclude) {
  for (const selector of exclude) try { document.querySelector(selector); } catch { return selector; }
  if (window.__melioraA11y) return null;
  const parentOf = el => el.parentElement || (el.getRootNode() instanceof ShadowRoot ? el.getRootNode().host : null);
  const lineage = el => { const out = []; for (let e = el; e; e = parentOf(e)) out.push(e); return out; };
  const deepAll = () => { const out = []; const walk = root => { for (const el of root.querySelectorAll('*')) { out.push(el); if (el.shadowRoot) walk(el.shadowRoot); } }; walk(document); return out; };
  const matches = (el, sel) => { try { return el.matches(sel); } catch { return false; } };
  const excluded = el => lineage(el).some(e => exclude.some(sel => matches(e, sel)));
  // While a modal dialog is open, the rest of the page is out of reach on purpose.
  const openModal = () => {
    const open = deepAll().filter(el => matches(el, 'dialog:modal') || (el.getAttribute('aria-modal') === 'true' && visible(el)));
    const focus = lineage(active() || document.body);
    return open.filter(el => focus.includes(el)).at(-1) || open.filter(el => matches(el, 'dialog:modal')).at(-1) || null;
  };
  const hidden = el => {
    const line = lineage(el);
    const {modal} = window.__melioraA11y;
    return line.some(e => e.getAttribute('aria-hidden') === 'true' || e.hasAttribute('inert')) || Boolean(modal && !line.includes(modal));
  };
  const active = () => { let el = document.activeElement; while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement; return el; };
  const visible = el => (el.checkVisibility ? el.checkVisibility({visibilityProperty: true}) : el.getClientRects().length > 0);
  const ident = /^-?[A-Za-z_][\w-]*$/;
  const cssPath = el => {
    const parts = [];
    for (let e = el; e && e.nodeType === 1 && parts.length < 5; e = parentOf(e)) {
      if (e.id && ident.test(e.id)) { parts.unshift('#' + e.id); break; }
      let part = e.localName;
      const classes = [...e.classList].filter(c => ident.test(c)).slice(0, 2);
      if (classes.length) part += '.' + classes.join('.');
      const siblings = e.parentElement ? [...e.parentElement.children] : [...(e.getRootNode().children || [])];
      const same = siblings.filter(s => s.localName === e.localName);
      if (same.length > 1 && e.localName !== 'body' && e.localName !== 'html') part += `:nth-of-type(${same.indexOf(e) + 1})`;
      parts.unshift(part);
      if (e.localName === 'body') break;
    }
    return parts.join(' > ');
  };
  const clean = s => (s || '').replace(/\s+/g, ' ').trim();
  const short = s => (s.length > 60 ? s.slice(0, 59) + '…' : s);
  const label = el => {
    const by = el.getAttribute('aria-labelledby');
    const text = clean(el.getAttribute('aria-label'))
      || (by && clean(by.split(/\s+/).map(id => document.getElementById(id)?.textContent).join(' ')))
      || (el.labels && el.labels[0] && clean(el.labels[0].textContent))
      || (el.localName !== 'textarea' && clean(el.innerText || el.textContent)) || clean(el.getAttribute('alt')) || clean(el.getAttribute('title'))
      || clean(el.getAttribute('placeholder')) || (matches(el, 'input:is([type=submit], [type=button], [type=reset])') && clean(el.value))
      || clean(el.querySelector?.('img[alt]')?.getAttribute('alt'));
    return short(text);
  };
  const outer = el => { const h = el.outerHTML; const open = h.slice(0, h.indexOf('>') + 1); return open.length > 160 ? open.slice(0, 159) + '…' : open; };
  // What can change when an element gets focus. Any difference counts as a focus indicator.
  // The outline counts only when it is drawn: an outline-offset left over from a :focus rule draws nothing.
  const OWN = ['box-shadow', 'background-color', 'background-image',
    'border-top-color', 'border-right-color', 'border-bottom-color', 'border-left-color', 'border-top-width', 'border-bottom-width',
    'border-top-style', 'border-bottom-style', 'color', 'text-decoration-line', 'text-decoration-thickness', 'text-decoration-color',
    'text-shadow', 'font-weight', 'transform', 'opacity', 'filter', 'top', 'left', 'right', 'bottom', 'clip', 'clip-path', 'width', 'height'];
  const PSEUDO = ['content', 'display', 'background-color', 'border-top-color', 'border-bottom-color', 'box-shadow', 'outline-style', 'opacity', 'transform', 'width', 'height'];
  const PARENT = ['box-shadow', 'background-color', 'border-top-color', 'border-right-color', 'border-bottom-color', 'border-left-color'];
  const pick = (cs, props) => props.map(p => cs.getPropertyValue(p)).join('|');
  const outline = cs => (cs.outlineStyle === 'none' || cs.outlineStyle === 'hidden' || parseFloat(cs.outlineWidth) === 0 || /^(transparent|rgba\(.*,\s*0\))$/.test(cs.outlineColor)
    ? 'none' : `${cs.outlineStyle} ${cs.outlineWidth} ${cs.outlineColor} ${cs.outlineOffset}`);
  const look = el => [outline(getComputedStyle(el)) + '|' + pick(getComputedStyle(el), OWN), pick(getComputedStyle(el, '::before'), PSEUDO), pick(getComputedStyle(el, '::after'), PSEUDO)];
  const within = (el, limit) => [...el.querySelectorAll('*')].slice(0, limit);
  // Custom checkboxes and switches hide the real field and draw the focus ring on its label or on the element after it.
  const beside = el => {
    if (!matches(el, 'input, select, textarea')) return [];
    const near = [...(el.labels || [])];
    for (let next = el.nextElementSibling, i = 0; next && i < 3; next = next.nextElementSibling, i++) near.push(next);
    return [...new Set(near.flatMap(n => [n, ...within(n, 5)]))];
  };
  const style = el => {
    const out = [el, ...within(el, 8), ...beside(el)].flatMap(look);
    let p = parentOf(el);
    for (let i = 0; i < 2 && p; i++, p = parentOf(p)) out.push(outline(getComputedStyle(p)) + '|' + pick(getComputedStyle(p), PARENT));
    return out.join('§');
  };
  // tabIndex alone says too much: it is 0 for <a> without href and for the fields of a disabled <fieldset>, which Tab
  // rightly skips (and 0 for <dialog> in Firefox), and -1 for an editable element, where Tab does stop.
  const noHref = el => matches(el, 'a, area') && !el.hasAttribute('href') && !el.hasAttribute('xlink:href');
  const editable = el => el.isContentEditable && !el.parentElement?.isContentEditable;
  const focusable = el => el.hasAttribute('tabindex') || el.isContentEditable || (el.tabIndex >= 0 && !noHref(el));
  const tabbable = el => {
    if (matches(el, ':disabled, input[type=hidden]')) return false;
    if (!el.hasAttribute('tabindex')) { if (noHref(el) || el.localName === 'dialog') return false; if (editable(el)) return true; }
    return el.tabIndex >= 0;
  };
  // <iframe> and the like: Tab goes through what is inside, and skips them when there is nothing to stop at.
  const frame = el => matches(el, 'iframe, frame, object, embed');
  // One element with several Tab stops of its own: the parts of a date, the buttons of a player.
  const severalStops = el => matches(el, 'audio, video, input:is([type=date], [type=time], [type=datetime-local], [type=month], [type=week])');
  // The text cursor shows where focus is (W3C, Understanding 2.4.7), and the parts of a date or a player are highlighted
  // by the browser where a script can't see it.
  const ownIndicator = el => severalStops(el) || (getComputedStyle(el).caretColor !== 'rgba(0, 0, 0, 0)' && !el.readOnly
    && (el.isContentEditable || matches(el, 'textarea, input:not([type]), input:is([type=text], [type=search], [type=url], [type=tel], [type=email], [type=password], [type=number])')));
  // Whether focus shows on the element that has it now; null when that can't be told.
  const indicator = el => (frame(el) || !window.__melioraA11y.before.has(el) ? null : ownIndicator(el) || window.__melioraA11y.before.get(el) !== style(el));
  window.__melioraA11y = {parentOf, lineage, deepAll, matches, excluded, hidden, visible, openModal, active, cssPath, label, outer, style, focusable, tabbable, frame, severalStops, indicator,
    modal: null, ids: new WeakMap(), next: 1, before: new WeakMap(), reached: new WeakSet(), passed: new WeakSet(), dropped: new WeakSet(), groups: new WeakMap()};
  return null;
}

/* ---------- axe ---------- */

export async function axeCheck(page, opts, browser) {
  // Where a page sets no background, axe takes it for white. With "color-scheme: dark" the browser draws it dark: say so.
  await page.evaluate(() => {
    const html = document.documentElement;
    const bare = el => { const {backgroundColor, backgroundImage} = getComputedStyle(el); return backgroundColor === 'rgba(0, 0, 0, 0)' && backgroundImage === 'none'; };
    if (![html, document.body].every(el => !el || bare(el))) return;
    html.style.setProperty('transition', 'none', 'important');
    html.style.setProperty('background-color', 'Canvas', 'important');
  });
  let builder = new AxeBuilder({page}).withTags(opts.tags);
  for (const selector of opts.exclude) builder = builder.exclude(selector);
  if (opts.disableRules.length) builder = builder.disableRules(opts.disableRules);
  const result = await builder.analyze();
  // With no rule to run, axe finds nothing: that is not a pass.
  if (![result.passes, result.violations, result.incomplete, result.inapplicable].some(list => list.length)) throw new Error(`No axe rule ran: check tags (${opts.tags.join(' ')}) and disable-rules.`);
  const target = t => (Array.isArray(t) ? t.map(target).join(' >>> ') : String(t));
  const warnings = [];
  if (browser === 'webkit') {
    const unknown = [];
    for (const v of result.violations.filter(v => v.id.startsWith('color-contrast'))) {
      const measured = [];
      for (const n of v.nodes) (await onNativeButton(page, n.target) ? unknown : measured).push(n);
      v.nodes = measured;
    }
    result.violations = result.violations.filter(v => v.nodes.length);
    const names = [...new Set(unknown.map(n => hideFieldValue(n.target.map(target).join(' >> '), n.html)))];
    if (names.length) warnings.push(`WebKit draws the background of these buttons itself, in a color that can't be read, so the contrast of their text was not measured: ${names.join(', ')}.`);
  }
  return {
    warnings,
    findings: result.violations.map(v => ({
      id: v.id, impact: v.impact, title: v.help, helpUrl: v.helpUrl,
      items: v.nodes.map(n => ({target: hideFieldValue(n.target.map(target).join(' >> '), n.html), html: n.html.length > 200 ? n.html.slice(0, 199) + '…' : n.html,
        detail: (n.failureSummary || '').split('\n').map(s => s.trim()).filter(s => s && !/^Fix (any|all) of the following:$/.test(s)).join(' ')})),
    })),
    meta: {axe: result.testEngine?.version, passes: result.passes.length, incomplete: result.incomplete.length},
  };
}

// A button without a background or border of its own is drawn by the browser. WebKit then gives scripts a color it doesn't
// draw: on Linux always #c0c0c0, also in the dark color scheme, where it draws dark grey under white text. Its own colors
// for the same button with a border or background set by the page are real, and are measured as usual.
export async function onNativeButton(page, target) {
  const steps = target.map(step => [step].flat());   // frames, then the element; a step through shadow roots is a list
  const root = steps.slice(0, -1).reduce((at, step) => at.locator(step.join(' >> ')).contentFrame(), page).locator(':root');
  return root.evaluate((html, path) => {
    let el = null;
    for (const selector of path) el = (el ? el.shadowRoot : html.ownerDocument).querySelector(selector);
    const button = el.closest('button, input:is([type=button], [type=submit], [type=reset])');
    if (!button || getComputedStyle(button).appearance === 'none') return false;
    for (let e = el; e !== button; e = e.parentElement) {
      const {backgroundColor, backgroundImage} = getComputedStyle(e);
      if (backgroundColor !== 'rgba(0, 0, 0, 0)' || backgroundImage !== 'none') return false;
    }
    const sides = ['top', 'right', 'bottom', 'left'].flatMap(side => ['color', 'style', 'width'].map(what => `border-${side}-${what}`));
    const corners = ['top-left', 'top-right', 'bottom-left', 'bottom-right'].map(corner => `border-${corner}-radius`);
    const look = () => ['background-color', 'background-image', ...sides, ...corners].map(p => getComputedStyle(button).getPropertyValue(p)).join('|');
    button.style.setProperty('transition', 'none', 'important');
    const own = look(), inline = button.style.cssText;
    for (const p of ['background', 'border', 'border-radius']) button.style.setProperty(p, 'revert', 'important');
    const native = look() === own;
    button.style.cssText = inline;
    return native;
  }, steps.at(-1), {timeout: 2000}).catch(() => false);   // can't tell: keep the problem
}

/* ---------- keyboard ---------- */

const ROLES = {
  widget: ['button', 'link', 'checkbox', 'radio', 'switch', 'tab', 'slider', 'spinbutton', 'textbox', 'searchbox', 'combobox'],
  // Items whose container handles the arrow keys and moves focus for them, and those containers.
  managed: ['option', 'treeitem', 'gridcell', 'row', 'menuitem', 'menuitemcheckbox', 'menuitemradio'],
  container: ['listbox', 'menu', 'menubar', 'tree', 'treegrid', 'grid', 'tablist', 'radiogroup', 'application'],
};

export async function keyboardCheck(page) {
  // Start at the top. With autofocus, a #part in the address or an open dialog, the first Tab would continue from there.
  // Otherwise leave focus alone: from <body>, Firefox skips elements with a positive tabindex.
  const opened = await page.evaluate(() => {
    const M = window.__melioraA11y;
    const first = M.active();
    M.modal = M.openModal();
    const initial = first && first !== document.body && first !== document.documentElement && first !== M.modal ? M.cssPath(first) : null;
    if (M.modal || initial || location.hash) {
      const top = M.modal || document.body;
      const added = !top.hasAttribute('tabindex');
      if (added) top.setAttribute('tabindex', '-1');
      top.focus({preventScroll: true});
      if (added) top.removeAttribute('tabindex');
    }
    // Some elements get focus only to pass it on (a toolbar to its current button) or drop it. Both leave no other trace.
    document.addEventListener('focus', e => { M.got = e.composedPath()[0]; M.passed.add(M.got); }, true);
    return {initial, modal: M.modal && M.cssPath(M.modal)};
  });
  await page.evaluate(waitForAnimations, 1000);
  const start = await page.evaluate(({widget, managed, container}) => {
    const M = window.__melioraA11y;
    const all = M.deepAll().filter(el => !M.excluded(el) && !M.hidden(el));
    // Elements Tab should reach. Radios in a group are one stop, so they are grouped by name.
    M.candidates = all.filter(el => M.tabbable(el) && M.visible(el));
    for (const el of M.candidates) {
      M.before.set(el, M.style(el));
      if (el.localName === 'input' && el.type === 'radio' && el.name) M.groups.set(el, `${el.form ? M.cssPath(el.form) : ''}:${el.name}`);
    }
    // Elements that look operable but are not focusable at all: an interactive role, an onclick attribute, or the outermost
    // element of a cursor: pointer area, unless it is part of a control or has something focusable inside it.
    const roleOf = el => (el.getAttribute('role') || '').trim().split(/\s+/)[0];
    const pointer = el => getComputedStyle(el).cursor === 'pointer';
    const known = [...widget, ...managed, ...container];
    // Only a control counts, not any ancestor with a tabindex: <main tabindex="-1"> is just the target of a skip link.
    const control = el => M.matches(el, 'a[href], button, input, select, textarea, summary, label, option') || el.isContentEditable
      || (el.hasAttribute('tabindex') && (known.includes(roleOf(el)) || (el.tabIndex >= 0 && (el.hasAttribute('onclick') || pointer(el)))));
    const notFocusable = [];
    const focusableSelector = 'a[href],button,input:not([type=hidden]),select,textarea,summary,iframe,[tabindex],[contenteditable]';
    for (const el of all) {
      if (M.focusable(el) || !M.visible(el)) continue;
      const role = roleOf(el);
      let reason = null;
      if (widget.includes(role)) reason = `role="${role}" but not focusable`;
      else if (el.hasAttribute('onclick')) reason = 'has an onclick handler but is not focusable';
      else if (pointer(el) && !(M.parentOf(el) && pointer(M.parentOf(el)))) reason = 'shows a pointer cursor but is not focusable';
      if (!reason || managed.includes(role)) continue;
      if (el.localName === 'label' || el.localName === 'option') continue;
      if (M.lineage(el).some(a => a.getAttribute('aria-disabled') === 'true')) continue;
      if (M.lineage(el).slice(1).some(control)) continue;
      if (el.querySelector(focusableSelector) || (el.shadowRoot && el.shadowRoot.querySelector(focusableSelector))) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 4 || r.height < 4) continue;
      notFocusable.push({target: M.cssPath(el), text: M.label(el), html: M.outer(el), detail: reason});
    }
    return {candidates: M.candidates.length, notFocusable};
  }, ROLES);

  const stops = [];
  const findings = [];
  const seen = new Set();
  let previous = null, repeats = 0, empty = 0, passedEnd = false, wrapped = false, trap = null;
  const max = Math.min(start.candidates * 2 + 25, 2000);
  for (let i = 0; i < max; i++) {
    await page.keyboard.press('Tab');
    const now = await page.evaluate(() => {
      const M = window.__melioraA11y;
      const el = M.active();
      const got = M.got;
      M.got = null;
      if (!el || el === document.body || el === document.documentElement) { if (got) M.dropped.add(got); return {body: true}; }
      if (!M.ids.has(el)) M.ids.set(el, M.next++);
      // Reaching a control inside a component reaches the component too (delegatesFocus).
      for (let e = el; e; e = e.getRootNode().host) M.reached.add(e);
      return {id: M.ids.get(el), target: M.cssPath(el), text: M.label(el), tag: el.localName, frame: M.frame(el), severalStops: M.severalStops(el), excluded: M.excluded(el), indicator: M.indicator(el)};
    });
    if (now.body) {
      // Past the last element, or an element dropped focus as soon as it got it. The next presses tell which.
      passedEnd = true;
      previous = null;
      if (++empty === 3) { wrapped = true; break; }
      continue;
    }
    empty = 0;
    if (now.id === previous) {
      if (now.frame) i--;   // stops inside a frame don't use up the presses meant for the page
      if (++repeats < (now.frame ? 200 : now.severalStops ? 15 : 2)) continue;
      // Firefox doesn't wrap: past the last element, focus just stays there. That is the end, not a trap.
      if (await page.evaluate(isLastInTabOrder) && !(stops.length > 1 && !now.frame && !now.severalStops && await stuckBackwards(page))) wrapped = true;
      else trap = now;
      break;
    }
    repeats = 0;
    previous = now.id;
    if (seen.has(now.id)) {
      if (passedEnd || now.id === stops[0].id) wrapped = true;
      else trap = {...now, loop: true};
      break;
    }
    if (now.indicator === false) {
      // An indicator that fades in looks the same at first.
      await page.evaluate(waitForAnimations, 1000);
      now.indicator = await page.evaluate(() => window.__melioraA11y.indicator(window.__melioraA11y.active()));
    }
    seen.add(now.id);
    stops.push(now);
  }

  const warnings = [];
  if (trap?.excluded) {
    warnings.push(`Focus stayed in an excluded part of the page (${trap.target}), so what comes after it was not checked.`);
  } else if (trap) {
    findings.push({id: 'keyboard-trap', title: trap.loop ? 'Tab keeps cycling through part of the page and never reaches the rest' : 'Focus is stuck: Tab does not move it on',
      items: [{target: trap.target, text: trap.text, detail: trap.loop ? 'Focus returned here before reaching the end of the page.' : 'Pressing Tab several times left focus on this element.'}]});
  }
  if (start.notFocusable.length) {
    findings.push({id: 'not-focusable', title: 'Looks operable but cannot be reached with the keyboard', items: start.notFocusable});
  }
  const unreachable = await page.evaluate(() => {
    const M = window.__melioraA11y;
    const reachedGroups = new Set(M.candidates.filter(el => M.reached.has(el) && M.groups.has(el)).map(el => M.groups.get(el)));
    const out = [], groups = new Set();
    for (const el of M.candidates) {
      if (M.reached.has(el) || !el.isConnected || !M.tabbable(el) || !M.visible(el) || M.hidden(el) || M.frame(el)) continue;
      const dropped = M.dropped.has(el);
      if (M.passed.has(el) && !dropped) continue;
      const group = M.groups.get(el);
      if (group) { if (reachedGroups.has(group) || groups.has(group)) continue; groups.add(group); }
      out.push({target: M.cssPath(el), text: M.label(el), html: M.outer(el), ...(dropped && {detail: 'It loses focus again as soon as it gets it.'})});
    }
    return out;
  });
  if (unreachable.length && (wrapped || (trap && !trap.excluded))) {
    findings.push({id: 'unreachable', title: 'Focusable, but Tab never reaches it', items: unreachable});
  }
  const noIndicator = stops.filter(s => s.indicator === false);
  if (noIndicator.length) {
    findings.push({id: 'focus-not-visible', title: 'No visible change when focused with Tab', helpUrl: 'https://www.w3.org/WAI/WCAG21/Understanding/focus-visible.html',
      items: noIndicator.map(s => ({target: s.target, text: s.text, detail: 'Its outline, border, shadow, background, color and size look the same with and without focus.'}))});
  }
  if (!wrapped && !trap) warnings.push(`Stopped after ${max} Tab presses without reaching the end of the page; some elements may not have been checked.`);
  if (opened.modal) warnings.push(`A modal dialog was open (${opened.modal}), so only the dialog was checked, not the page behind it.`);
  else if (opened.initial) warnings.push(`Focus started on ${opened.initial} (autofocus).`);
  return {findings, warnings, meta: {stops: stops.map(({target, text, tag}) => ({target, text, tag})), candidates: start.candidates}};
}

function isLastInTabOrder() {
  const M = window.__melioraA11y;
  const el = M.active();
  const all = M.deepAll().filter(e => M.tabbable(e) && M.visible(e) && !M.hidden(e) && !(M.frame(e) && e !== el));
  const rest = all.filter(e => e.tabIndex <= 0);
  const order = [...all.filter(e => e.tabIndex > 0).sort((a, b) => a.tabIndex - b.tabIndex), ...rest];
  const after = order.includes(el) ? order.slice(order.indexOf(el) + 1) : rest.filter(e => el.compareDocumentPosition(e) & Node.DOCUMENT_POSITION_FOLLOWING);
  return after.every(e => M.groups.has(e) && M.groups.get(e) === M.groups.get(el));
}

// On the last element, only going back tells a trap from the end of the page.
async function stuckBackwards(page) {
  const focus = () => page.evaluate(() => { const M = window.__melioraA11y; return M.ids.get(M.active()) ?? null; });
  const before = await focus();
  await page.keyboard.press('Shift+Tab');
  return await focus() === before;
}

/* ---------- reflow ---------- */

// Text resized to `scale`: every element gets its own computed font size times scale, like a browser's text-only zoom.
export async function scaleText(page, scale) {
  if (scale === 1) return;
  await page.evaluate(s => {
    const M = window.__melioraA11y;
    const all = [document.documentElement, ...M.deepAll()].filter(el => !(el instanceof SVGElement) || el.localName === 'svg');
    const sizes = all.map(el => parseFloat(getComputedStyle(el).fontSize));
    all.forEach((el, i) => { if (sizes[i] > 0) el.style.setProperty('font-size', `${sizes[i] * s}px`, 'important'); });
  }, scale);
  await page.evaluate(waitForAnimations, 5000);   // with "transition: all" the new size arrives gradually
}

export async function reflowCheck(page) {
  const result = await page.evaluate(() => {
    const M = window.__melioraA11y;
    const doc = document.documentElement;
    const cw = doc.clientWidth;
    const overflowX = el => (el ? getComputedStyle(el).overflowX : 'visible');
    // overflow-x: hidden on <html>, or on <body> when <html> has none, keeps the whole page from scrolling sideways.
    // Decoration may then stick out harmlessly, but text and form controls that do are lost.
    const clips = value => value === 'hidden' || value === 'clip';
    const locked = clips(overflowX(doc) === 'visible' ? overflowX(document.body) : overflowX(doc));
    const overflow = locked ? 0 : Math.max(doc.scrollWidth, document.body && !clips(overflowX(document.body)) ? document.body.scrollWidth : 0) - cw;
    const scrolls = overflow > 1;   // widths are rounded to whole pixels
    const offenders = [];
    // Text that runs past the left or right edge of the viewport. Content clipped by a section with overflow: hidden
    // doesn't make the page scroll, so text is measured line by line too. Skipped: content inside its own horizontal
    // scroller (data tables may scroll, a WCAG 1.4.10 exception), visually hidden text, and text wholly outside the
    // viewport (off-canvas menus, carousel slides).
    const scroller = el => M.lineage(el).slice(1).some(a => a !== document.body && a !== doc && /auto|scroll/.test(getComputedStyle(a).overflowX) && a.scrollWidth > a.clientWidth);
    const visuallyHidden = el => M.lineage(el).some(a => {
      const cs = getComputedStyle(a);
      if (cs.clip !== 'auto' && cs.clip !== '' && cs.position === 'absolute') return true;
      if (cs.clipPath !== 'none' && /inset\(50%|inset\(100%/.test(cs.clipPath)) return true;
      if (cs.overflow !== 'visible') { const r = a.getBoundingClientRect(); if (r.width <= 2 || r.height <= 2) return true; }
      return false;
    });
    // Shortened with an ellipsis on purpose, inside a box that fits.
    const ellipsis = el => M.lineage(el).some(a => {
      const cs = getComputedStyle(a);
      if (cs.textOverflow === 'clip' || cs.overflowX === 'visible') return false;
      const r = a.getBoundingClientRect();
      return r.left >= -1 && r.right <= cw + 1;
    });
    const fixed = el => M.lineage(el).some(a => getComputedStyle(a).position === 'fixed');
    const cut = r => (r.right > cw + 1 && r.left < cw) || (r.left < -1 && r.right > 0);
    const where = r => (r.right > cw + 1 ? `ends ${Math.round(r.right - cw)}px past the right edge` : `starts ${Math.round(-r.left)}px past the left edge`);
    const skip = el => M.excluded(el) || M.hidden(el) || !M.visible(el) || scroller(el) || visuallyHidden(el);
    const seen = new Set();
    const walk = root => {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const el = node.parentElement;
        if (!el || seen.has(el) || !node.data.trim() || /^(script|style|noscript|template|title)$/.test(el.localName)) continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        const rects = [...range.getClientRects()].filter(r => r.width > 1 && r.height > 1);
        const bad = rects.find(cut);
        if (!bad || skip(el) || ellipsis(el)) continue;
        seen.add(el);
        offenders.push({target: M.cssPath(el), text: node.data.replace(/\s+/g, ' ').trim().slice(0, 50), detail: `Text ${where(bad)}.`});
      }
      for (const el of root.querySelectorAll('*')) if (el.shadowRoot) walk(el.shadowRoot);
    };
    if (document.body) walk(document.body);
    if (locked) {
      for (const el of M.deepAll()) {
        if (!M.matches(el, 'input:not([type=hidden]), select, textarea, button')) continue;
        const r = el.getBoundingClientRect();
        if (cut(r) && r.width > 2 && r.height > 2 && !skip(el) && ![...seen].some(s => el.contains(s))) offenders.push({target: M.cssPath(el), text: M.label(el), detail: `This control ${where(r)}.`});
      }
    }
    // When the page scrolls sideways, name the widest elements that cause it.
    // Overflow caused only by excluded elements doesn't count.
    const wide = [];
    let excludedOnly = false;
    if (scrolls) {
      for (const el of M.deepAll()) {
        const r = el.getBoundingClientRect();
        if ((r.right > cw + 1 || r.left < -1) && r.width > 0 && !M.hidden(el) && M.visible(el) && !scroller(el) && !visuallyHidden(el) && !fixed(el)) {
          if (M.excluded(el)) { excludedOnly = true; continue; }
          const parent = M.parentOf(el);
          const pr = parent && parent.getBoundingClientRect();
          if (!pr || !(pr.right > cw + 1 || pr.left < -1)) wide.push({target: M.cssPath(el), html: M.outer(el), detail: `${Math.round(r.width)}px wide, from ${Math.round(r.left)}px to ${Math.round(r.right)}px.`});
        }
        if (wide.length >= 10) break;
      }
    }
    return {cw, overflow: !scrolls || (excludedOnly && !wide.length) ? 0 : overflow, offenders, wide};
  });
  const findings = [];
  if (result.overflow > 0) {
    findings.push({id: 'horizontal-scroll', title: `The page is ${result.overflow}px wider than the ${result.cw}px viewport and scrolls sideways`,
      helpUrl: 'https://www.w3.org/WAI/WCAG21/Understanding/reflow.html', items: result.wide});
  }
  if (result.offenders.length) {
    findings.push({id: 'text-cut-off', title: 'Text runs past the edge of the viewport', helpUrl: 'https://www.w3.org/WAI/WCAG21/Understanding/reflow.html', items: result.offenders});
  }
  return {findings, meta: {viewport: result.cw}};
}
