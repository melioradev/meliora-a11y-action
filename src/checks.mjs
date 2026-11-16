// The checks. Each one gets a fresh browser context, opens the page, waits until it is settled, and returns findings.
// Everything that runs inside the page is passed to page.evaluate(), which works under a strict Content-Security-Policy
// (no inline scripts or <style> elements are added to the page).
import AxeBuilder from '@axe-core/playwright';

/* ---------- opening and settling a page ---------- */

export async function openPage(context, url, opts) {
  const page = await context.newPage();
  page.setDefaultTimeout(opts.timeout);
  page.setDefaultNavigationTimeout(opts.timeout);
  const response = await page.goto(url, {waitUntil: 'load'});
  if (response && response.status() >= 400) throw new Error(`The page answered HTTP ${response.status()}.`);
  await settle(page, opts);
  await page.evaluate(installHelpers, opts.exclude);
  const meta = await page.evaluate(() => ({lang: document.documentElement.lang || '', dir: document.dir || getComputedStyle(document.documentElement).direction, title: document.title}));
  return {page, meta};
}

// Scan a settled page: network quiet, fonts loaded, the page's own "ready" condition met (wait-for / wait-until),
// then no CSS transition or finite CSS animation still running. Mid-fade, axe measures contrast against an
// in-between color: this is what made the Meliora landing page's contrast test flaky until it waited like this.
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
  await document.fonts?.ready;
  const end = performance.now() + limit;
  const frame = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  for (;;) {
    await frame();
    const running = document.getAnimations().filter(a => (a instanceof CSSTransition || a instanceof CSSAnimation)
      && a.playState === 'running' && Number.isFinite(a.effect?.getComputedTiming().endTime));
    if (!running.length || performance.now() > end) return running.length;
    await Promise.race([Promise.all(running.map(a => a.finished.catch(() => {}))), new Promise(r => setTimeout(r, Math.max(0, end - performance.now())))]);
  }
}

/* ---------- helpers installed in the page ---------- */

function installHelpers(exclude) {
  if (window.__melioraA11y) return;
  const parentOf = el => el.parentElement || (el.getRootNode() instanceof ShadowRoot ? el.getRootNode().host : null);
  const lineage = el => { const out = []; for (let e = el; e; e = parentOf(e)) out.push(e); return out; };
  const deepAll = () => { const out = []; const walk = root => { for (const el of root.querySelectorAll('*')) { out.push(el); if (el.shadowRoot) walk(el.shadowRoot); } }; walk(document); return out; };
  const matches = (el, sel) => { try { return el.matches(sel); } catch { return false; } };
  const excluded = el => lineage(el).some(e => exclude.some(sel => matches(e, sel)));
  const hidden = el => lineage(el).some(e => e.getAttribute('aria-hidden') === 'true' || e.hasAttribute('inert'));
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
      || clean(el.innerText || el.textContent) || clean(el.getAttribute('alt')) || clean(el.getAttribute('title'))
      || clean(el.getAttribute('placeholder')) || clean(el.value) || clean(el.querySelector?.('img[alt]')?.getAttribute('alt'));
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
  const style = el => {
    const out = [outline(getComputedStyle(el)) + '|' + pick(getComputedStyle(el), OWN), pick(getComputedStyle(el, '::before'), PSEUDO), pick(getComputedStyle(el, '::after'), PSEUDO)];
    let p = parentOf(el);
    for (let i = 0; i < 2 && p; i++, p = parentOf(p)) out.push(outline(getComputedStyle(p)) + '|' + pick(getComputedStyle(p), PARENT));
    return out.join('§');
  };
  const focusable = el => el.tabIndex >= 0 || el.hasAttribute('tabindex') || el.isContentEditable;
  const tabbable = el => el.tabIndex >= 0 && !el.disabled && !(el.localName === 'input' && el.type === 'hidden');
  window.__melioraA11y = {parentOf, lineage, deepAll, excluded, hidden, visible, cssPath, label, outer, style, focusable, tabbable, ids: new WeakMap(), next: 1, before: new WeakMap()};
}

/* ---------- axe ---------- */

export async function axeCheck(page, opts) {
  let builder = new AxeBuilder({page}).withTags(opts.tags);
  for (const selector of opts.exclude) builder = builder.exclude(selector);
  if (opts.disableRules.length) builder = builder.disableRules(opts.disableRules);
  const result = await builder.analyze();
  const target = t => (Array.isArray(t) ? t.map(target).join(' >>> ') : String(t));
  return {
    findings: result.violations.map(v => ({
      id: v.id, impact: v.impact, title: v.help, helpUrl: v.helpUrl,
      items: v.nodes.map(n => ({target: n.target.map(target).join(' >> '), html: n.html.length > 200 ? n.html.slice(0, 199) + '…' : n.html,
        detail: (n.failureSummary || '').split('\n').map(s => s.trim()).filter(s => s && !/^Fix (any|all) of the following:$/.test(s)).join(' ')})),
    })),
    meta: {axe: result.testEngine?.version, passes: result.passes.length, incomplete: result.incomplete.length},
  };
}

/* ---------- keyboard ---------- */

const MANAGED_ROLES = new Set(['option', 'treeitem', 'gridcell', 'row', 'menuitem', 'menuitemcheckbox', 'menuitemradio']);

export async function keyboardCheck(page) {
  const start = await page.evaluate(managed => {
    const M = window.__melioraA11y;
    const roles = new Set(['button', 'link', 'checkbox', 'radio', 'switch', 'tab', 'slider', 'spinbutton', 'textbox', 'searchbox', 'combobox']);
    const all = M.deepAll().filter(el => !M.excluded(el) && !M.hidden(el));
    // Elements Tab should reach. Radios in a group are one stop, so they are grouped by name.
    const candidates = [];
    for (const el of all) {
      if (!M.tabbable(el) || !M.visible(el)) continue;
      M.before.set(el, M.style(el));
      const group = el.localName === 'input' && el.type === 'radio' && el.name ? `radio:${el.form ? M.cssPath(el.form) : ''}:${el.name}` : null;
      candidates.push(el);
      el.__melioraGroup = group;
    }
    M.candidates = candidates;
    // Elements that look operable but are not focusable at all: an interactive role, an onclick attribute, or the outermost
    // element of a cursor: pointer area, with nothing focusable around or inside it.
    const notFocusable = [];
    const focusableSelector = 'a[href],button,input:not([type=hidden]),select,textarea,summary,iframe,[tabindex],[contenteditable]';
    for (const el of all) {
      if (M.focusable(el) || !M.visible(el)) continue;
      const role = el.getAttribute('role');
      let reason = null;
      if (role && roles.has(role.trim().split(/\s+/)[0])) reason = `role="${role}" but not focusable`;
      else if (el.hasAttribute('onclick')) reason = 'has an onclick handler but is not focusable';
      else if (getComputedStyle(el).cursor === 'pointer' && !(M.parentOf(el) && getComputedStyle(M.parentOf(el)).cursor === 'pointer')) reason = 'shows a pointer cursor but is not focusable';
      if (!reason || (role && managed.includes(role))) continue;
      if (el.localName === 'label' || el.localName === 'option' || el.closest('label')) continue;
      if (M.lineage(el).slice(1).some(a => M.focusable(a))) continue;
      if (el.querySelector(focusableSelector) || (el.shadowRoot && el.shadowRoot.querySelector(focusableSelector))) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 4 || r.height < 4) continue;
      notFocusable.push({target: M.cssPath(el), text: M.label(el), html: M.outer(el), detail: reason});
    }
    let first = document.activeElement;
    while (first && first.shadowRoot && first.shadowRoot.activeElement) first = first.shadowRoot.activeElement;
    if (first && first !== document.body && first !== document.documentElement) { M.ids.set(first, M.next++); first.__melioraReached = true; }
    return {candidates: candidates.length, notFocusable, initial: first && first !== document.body ? M.cssPath(first) : null};
  }, [...MANAGED_ROLES]);

  const stops = [];
  const findings = [];
  const seen = new Set();
  let previous = null, repeats = 0, wrapped = false, trap = null;
  const max = Math.min(start.candidates * 2 + 25, 800);
  for (let i = 0; i < max; i++) {
    await page.keyboard.press('Tab');
    const now = await page.evaluate(() => {
      const M = window.__melioraA11y;
      let el = document.activeElement;
      while (el && el.shadowRoot && el.shadowRoot.activeElement) el = el.shadowRoot.activeElement;
      if (!el || el === document.body || el === document.documentElement) return {body: true};
      if (!M.ids.has(el)) M.ids.set(el, M.next++);
      el.__melioraReached = true;
      const before = M.before.get(el);
      const iframe = el.localName === 'iframe' || el.localName === 'frame';
      return {id: M.ids.get(el), target: M.cssPath(el), text: M.label(el), tag: el.localName, iframe,
        indicator: before === undefined || iframe ? null : before !== M.style(el)};
    });
    if (now.body) { if (stops.length || i >= 2) { wrapped = true; break; } continue; }
    if (now.id === previous) {
      repeats++;
      if (repeats >= (now.iframe ? 60 : 2)) {
        // Firefox doesn't wrap: past the last element, focus just stays there. That is the end, not a trap.
        if (await page.evaluate(isLastInTabOrder)) { wrapped = true; break; }
        trap = now;
        break;
      }
      continue;
    }
    repeats = 0;
    previous = now.id;
    if (stops.length && now.id === stops[0].id) { wrapped = true; break; }
    if (seen.has(now.id)) { trap = {...now, loop: true}; break; }
    seen.add(now.id);
    stops.push(now);
  }

  if (trap) {
    findings.push({id: 'keyboard-trap', title: trap.loop ? 'Tab keeps cycling through part of the page and never reaches the rest' : 'Focus is stuck: Tab does not move it on',
      items: [{target: trap.target, text: trap.text, detail: trap.loop ? 'Focus returned here before reaching the end of the page.' : 'Pressing Tab several times left focus on this element.'}]});
  }
  if (start.notFocusable.length) {
    findings.push({id: 'not-focusable', title: 'Looks operable but cannot be reached with the keyboard', items: start.notFocusable});
  }
  const unreachable = await page.evaluate(() => {
    const M = window.__melioraA11y;
    const reachedGroups = new Set(M.candidates.filter(el => el.__melioraReached && el.__melioraGroup).map(el => el.__melioraGroup));
    const out = [], groups = new Set();
    for (const el of M.candidates) {
      if (el.__melioraReached || !el.isConnected || !M.tabbable(el) || !M.visible(el)) continue;
      if (el.__melioraGroup) { if (reachedGroups.has(el.__melioraGroup) || groups.has(el.__melioraGroup)) continue; groups.add(el.__melioraGroup); }
      out.push({target: M.cssPath(el), text: M.label(el), html: M.outer(el)});
    }
    return out;
  });
  if (unreachable.length && (wrapped || trap)) {
    findings.push({id: 'unreachable', title: 'Focusable, but Tab never reaches it', items: unreachable});
  }
  const noIndicator = stops.filter(s => s.indicator === false);
  if (noIndicator.length) {
    findings.push({id: 'focus-not-visible', title: 'No visible change when focused with Tab', helpUrl: 'https://www.w3.org/WAI/WCAG21/Understanding/focus-visible.html',
      items: noIndicator.map(s => ({target: s.target, text: s.text, detail: 'Its outline, border, shadow, background, color and size look the same with and without focus.'}))});
  }
  const warnings = [];
  if (!wrapped && !trap) warnings.push(`Stopped after ${max} Tab presses without reaching the end of the page; some elements may not have been checked.`);
  if (start.initial) warnings.push(`Focus started on ${start.initial} (autofocus).`);
  return {findings, warnings, meta: {stops: stops.map(({target, text, tag}) => ({target, text, tag})), candidates: start.candidates}};
}

function isLastInTabOrder() {
  const M = window.__melioraA11y;
  let el = document.activeElement;
  while (el && el.shadowRoot && el.shadowRoot.activeElement) el = el.shadowRoot.activeElement;
  const order = M.deepAll().filter(e => M.tabbable(e) && M.visible(e) && !M.hidden(e));
  const zero = order.filter(e => e.tabIndex === 0);
  const last = zero.length ? zero.at(-1) : order.sort((a, b) => a.tabIndex - b.tabIndex).at(-1);
  return last === el || (last && el && el.localName === 'iframe' && el.contains(last));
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
  await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
}

export async function reflowCheck(page) {
  const result = await page.evaluate(() => {
    const M = window.__melioraA11y;
    const doc = document.documentElement;
    const cw = doc.clientWidth;
    const overflow = Math.max(doc.scrollWidth, document.body ? document.body.scrollWidth : 0) - cw;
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
    const seen = new Set();
    const walk = root => {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const el = node.parentElement;
        if (!el || seen.has(el) || !node.data.trim() || /^(script|style|noscript|template|title)$/.test(el.localName)) continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        const rects = [...range.getClientRects()].filter(r => r.width > 1 && r.height > 1);
        const bad = rects.find(r => (r.right > cw + 1 && r.left < cw) || (r.left < -1 && r.right > 0));
        if (!bad) continue;
        if (M.excluded(el) || M.hidden(el) || !M.visible(el) || scroller(el) || visuallyHidden(el)) continue;
        seen.add(el);
        const by = bad.right > cw + 1 ? `ends ${Math.round(bad.right - cw)}px past the right edge` : `starts ${Math.round(-bad.left)}px past the left edge`;
        offenders.push({target: M.cssPath(el), text: node.data.replace(/\s+/g, ' ').trim().slice(0, 50), detail: `Text ${by}.`});
      }
      for (const el of root.querySelectorAll('*')) if (el.shadowRoot) walk(el.shadowRoot);
    };
    if (document.body) walk(document.body);
    // When the page scrolls sideways, name the widest elements that cause it.
    // Overflow caused only by excluded elements doesn't count.
    const wide = [];
    let excludedOnly = false;
    if (overflow > 0) {
      for (const el of M.deepAll()) {
        const r = el.getBoundingClientRect();
        if ((r.right > cw + 1 || r.left < -1) && r.width > 0 && !M.hidden(el) && M.visible(el) && !scroller(el) && !visuallyHidden(el)) {
          if (M.excluded(el)) { excludedOnly = true; continue; }
          const parent = M.parentOf(el);
          const pr = parent && parent.getBoundingClientRect();
          if (!pr || !(pr.right > cw + 1 || pr.left < -1)) wide.push({target: M.cssPath(el), html: M.outer(el), detail: `${Math.round(r.width)}px wide, from ${Math.round(r.left)}px to ${Math.round(r.right)}px.`});
        }
        if (wide.length >= 10) break;
      }
    }
    return {cw, overflow: excludedOnly && !wide.length ? 0 : overflow, offenders, wide};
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
