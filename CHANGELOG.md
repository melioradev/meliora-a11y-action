# Changelog

## 0.1.0 — 2026-12-29

First public version.

- **GitHub Action:** takes a list of pages, or a command that starts the site plus its address. It installs Playwright 1.64.0 and the chosen browsers, and keeps the browsers in the cache.
- **Command:** `npx meliora-a11y-action`, with the same checks and options.
- **axe** (axe-core 4.14.0) with `wcag2a`, `wcag2aa`, `wcag21a` and `wcag21aa`, in the light and the dark color scheme.
- **Keyboard:** presses Tab through the whole page. Reports elements that look operable but can't get focus, elements Tab never reaches, focus that gets stuck, and elements that look the same with and without focus. The Tab order goes in the report.
- **Reflow:** 1280px wide with text at 200%, and 320px wide. Reports sideways scrolling, with the elements that cause it, and text that runs past either edge of the screen.
- **Settled pages:** the checks wait for a quiet network, loaded fonts, the page's own ready condition (`wait-for`, `wait-until`) and the end of transitions and animations.
- **Options** to leave out parts of a page (`exclude`), axe rules (`disable-rules`) or requests (`block`), to choose the sizes (`reflow`), and to report without failing (`fail: false`).
- **Report:** log, job summary, annotations, `report.md` and `report.json`. What form fields contain, logins and keys in addresses, and the start command are left out of it.
- Works under a strict Content-Security-Policy, and on right-to-left pages.
