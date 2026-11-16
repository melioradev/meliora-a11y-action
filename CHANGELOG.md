# Changelog

## 0.1.0 — 2026-11-16

First version: the accessibility tests of the Meliora landing site (`tests/a11y.spec.cjs` in melioradev/meliora-landing), made reusable for any site.

- **GitHub Action** (`action.yml`, composite): takes a list of URLs, or a command that starts the site plus its address; installs Playwright 1.64.0 and the chosen browsers, caching the browsers between runs.
- **Command-line tool** (`src/cli.mjs`, `meliora-a11y`): the same checks and options, for running on a computer.
- **axe** (axe-core 4.14.0) with `wcag2a`, `wcag2aa`, `wcag21a` and `wcag21aa`, in the light and the dark color scheme.
- **Keyboard:** Tab through the whole page; reports elements that look operable but can't get focus, focusable elements Tab never reaches, focus that gets stuck or cycles, and elements with no visible change on focus. Works in Firefox, which doesn't wrap at the end of the page. The Tab order goes in the report.
- **Reflow:** 1280px with text at 200% and 320px by default; sideways scroll (with the elements that cause it) and text running past either edge of the screen, including text clipped by `overflow: hidden`.
- **Settled pages:** checks wait for a quiet network, loaded fonts, the page's own ready condition (`wait-for`, `wait-until`) and the end of CSS transitions and animations, the fix for the landing site's flaky contrast test.
- `exclude`, `disable-rules`, `block`, custom `reflow` cases, `fail: false`.
- **Report:** log, GitHub job summary, annotations, `report.md` and `report.json`. Outputs `failures`, `report` and `json`.
- Works under a strict Content-Security-Policy: nothing inline is added to the page.
- Tests: the tool against test pages served with a strict CSP (passing pages in English and Hebrew, one page per kind of problem), and a workflow that runs the action itself. Checked against the Meliora landing pages and the Meliora Consent demo.
