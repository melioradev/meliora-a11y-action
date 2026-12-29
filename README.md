<p align="center">
  <img src="docs/favicon.png" width="72" height="72" alt="">
</p>

<h1 align="center">Meliora Accessibility Check</h1>

<p align="center">
  Checks the accessibility of your pages on every push. A GitHub Action, and a command.<br>
  axe in light and dark mode · the whole page with the Tab key · 200% text and 320px · a report you can read.
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/meliora-a11y-action"><img src="https://img.shields.io/npm/v/meliora-a11y-action?color=2557b4&label=npm" alt="npm version"></a>
  <a href="https://github.com/melioradev/meliora-a11y-action/actions/workflows/test.yml"><img src="https://github.com/melioradev/meliora-a11y-action/actions/workflows/test.yml/badge.svg" alt="Tests"></a>
</p>

<p align="center">
  <code>uses: melioradev/meliora-a11y-action@v0</code>
</p>

<p align="center">
  <a href="#quick-start"><strong>Quick start</strong></a> ·
  <a href="#what-it-checks">What it checks</a> ·
  <a href="#inputs">Inputs</a> ·
  <a href="#run-it-on-your-computer">Run it on your computer</a> ·
  <a href="#license">License</a>
</p>

<p align="center">
  <img src="docs/screenshots/job-summary.png" width="840" alt="The report of a run: a table with five pages and five checks, where two pages pass everything and three have problems. Below it, each problem with the element it was found on.">
</p>

---

## Quick start

To check a site that is already online, add this as `.github/workflows/accessibility.yml`:

```yaml
name: Accessibility
on: [push, pull_request]
permissions:
  contents: read
jobs:
  a11y:
    runs-on: ubuntu-latest
    steps:
      - uses: melioradev/meliora-a11y-action@v0
        with:
          base-url: https://staging.example.com
          urls: |
            /
            /contact/
```

When the site runs from your repository, start it in the job instead:

```yaml
    steps:
      - uses: actions/checkout@v7
      - uses: actions/setup-node@v7
        with:
          node-version: 24
      - run: npm ci
      - uses: melioradev/meliora-a11y-action@v0
        with:
          start: npm run dev
          base-url: http://127.0.0.1:8080
          urls: / /about/ /he/
```

[examples/accessibility.yml](examples/accessibility.yml) is a whole workflow to copy, which also keeps the report. To try it first without GitHub, [run it on your computer](#run-it-on-your-computer).

The step fails when a check fails. The job summary and the log show what failed, and where:

<p align="center">
  <img src="docs/screenshots/terminal.png" width="840" alt="The same report in a terminal: each page with its checks, and under a failed check the selector of the element, its text and what is wrong.">
</p>

## What it checks

Every page, in a fresh browser window for each check:

| Check | What it does | WCAG 2.1 |
|---|---|---|
| **axe, light color scheme** | Runs [axe-core](https://github.com/dequelabs/axe-core) with the tags `wcag2a`, `wcag2aa`, `wcag21a` and `wcag21aa`. | The A and AA criteria that axe can test |
| **axe, dark color scheme** | The same with `prefers-color-scheme: dark`, where contrast problems often hide. | The same |
| **Keyboard** | Presses Tab through the whole page. It reports elements that look operable but can't get focus, elements Tab never reaches, focus that gets stuck, and elements that look the same with and without focus. The Tab order is in the report. | 2.1.1, 2.1.2, 2.4.7 |
| **Reflow** | Opens the page 1280px wide with text at 200%, and 320px wide. It reports a page that scrolls sideways, with the elements that stick out, and text that runs past the edge of the screen. | 1.4.4, 1.4.10 |

- **Settled pages:** a page is checked once the network is quiet, fonts are loaded and no transition or animation is still running (it waits up to five seconds for the network, and five more for the rest). In the middle of a fade, axe measures contrast against an in-between color and fails at random. If your page needs more time, say when it is ready with `wait-for` or `wait-until`.
- **Hebrew and other right-to-left pages** are checked the same way. Reflow looks at both edges, so text that runs off to the left is caught too. The report shows each page's language and direction.
- **WebKit** draws a button without a background or border of its own in a color that can't be read from the page. If axe reports the contrast of its text there, the report has a note instead of a problem. Check the page in `chromium` as well to have it measured.
- **Strict Content-Security-Policy:** nothing is added to the page as an inline script or `<style>`, so the checks work on sites that forbid them.

Automated checks find only part of the problems that people testing the site would. Use this to keep known problems from coming back, and test with a keyboard and a screen reader as well.

## Inputs

| Input | Default | |
|---|---|---|
| `urls` | | Pages to check, one per line or separated by spaces. Full URLs, or paths under `base-url`. Without it, `base-url` itself is checked. |
| `base-url` | | Where the site runs, such as `http://127.0.0.1:8080` or `https://staging.example.com`. |
| `start` | | Shell command that starts the site. The action waits until the first URL answers, and stops the command at the end. |
| `start-timeout` | `60` | Seconds to wait for the site to answer. |
| `working-directory` | `.` | Where `start` runs and the report is written. |
| `browsers` | `chromium` | Any of `chromium`, `firefox`, `webkit`. |
| `checks` | `axe-light axe-dark keyboard reflow` | Leave some out to skip them. `axe` means both axe checks. |
| `tags` | `wcag2a wcag2aa wcag21a wcag21aa` | [axe tags](https://github.com/dequelabs/axe-core/blob/develop/doc/API.md#axe-core-tags). Add `wcag22aa` or `best-practice` for more. |
| `disable-rules` | | axe rule ids to skip, such as `color-contrast`. |
| `exclude` | | CSS selectors to leave out of every check, one per line. For third-party widgets you don't control. |
| `wait-for` | | CSS selector of an element that must be visible before a page is checked. |
| `wait-until` | | JavaScript expression that must be true in the page before it is checked, such as `window.appReady === true`. |
| `block` | | URL patterns whose requests are aborted, one per line, such as `**/analytics.js` or `https://www.googletagmanager.com/**`. |
| `reflow` | `1280@200 320@100` | Reflow cases as width in px `@` text size in %. `375@200` adds a phone with large text. |
| `timeout` | `30` | Seconds allowed for each page load or wait. A whole check gets ten times as long. |
| `report-dir` | `a11y-report` | Where `report.md` and `report.json` are written, inside `working-directory`. |
| `fail` | `true` | `false` reports problems without failing the step. |

**Outputs:** `failures` (number of failed checks), `report` (path of `report.md`) and `json` (path of `report.json`).

**The runner:** Linux with Node.js 20 or later, such as `ubuntu-latest`. The action installs Playwright and the browsers it needs, and keeps the browsers in the cache for the next run.

**The version:** `@v0` follows the latest 0.x release. For a fixed version, use `@v0.1.0` or a commit SHA.

## The report

- **The log:** every page and check, with each problem's selector, its text and what is wrong.
- **The job summary:** a table of pages and checks, the problems, notes, and each page's Tab order.
- **Annotations** on the workflow run for failed checks (GitHub shows the first ten of a step).
- **Files:** `report.md` and `report.json` in `a11y-report/`, for `actions/upload-artifact` or other tools.

**What is left out of it:** what form fields contain, user names and passwords in addresses, the `start` command, and URL parameters and attributes whose names say they are a key (`token`, `api_key`, `session`…). The rest of the HTML of an element with a problem is quoted. So for pages that show private data, treat the report as you would a screenshot of them.

## Run it on your computer

It needs Node.js 20 or later. (On Node.js 20, npm warns that axe's own package asks for 22.12. The checks run on both.) The first line downloads the browser, once:

```sh
npx playwright@1.64.0 install chromium
npx meliora-a11y-action --base-url http://127.0.0.1:8080 / /about/ /he/
```

It can start the site too:

```sh
npx meliora-a11y-action --start "npm run dev" --base-url http://127.0.0.1:8080 / /about/
npx meliora-a11y-action --help
```

In a project, `npm install --save-dev meliora-a11y-action` adds the command `meliora-a11y` for your npm scripts. To run the latest code instead of the npm package, use `npx github:melioradev/meliora-a11y-action` with the same options.

Every input except `working-directory` is also an option (`--wait-until`, `--exclude`, `--browsers firefox`…), and `--help` lists a few more. `--no-fail` reports without a failing exit code. When the site already answers at the address, `--start` doesn't start a second copy. The exit code is 0 when every check passes, 1 when one fails, and 2 when the checks could not start.

## Details

### Text at 200%

Browsers in CI have no text-only zoom, so the check sets every element's font size to its computed size times two (or the size in the `reflow` case), as text-only zoom in a browser does. Text inside SVG images is left as it is.

Two things are not reported: decoration that sticks out of a page that can't scroll sideways (`overflow-x: hidden`), and text that the site shortens with an ellipsis on purpose.

### Keyboard

- **Looks operable** means an interactive `role`, an `onclick` attribute or a pointer cursor, on an element that isn't part of a control and has nothing focusable inside it. A click handler added by a script leaves no trace, so without a pointer cursor it isn't found.
- **A focus indicator** is anything that changes on focus: outline, border, shadow, background, text color, underline, size or position. It may be on the element, inside it, on its `::before` or `::after`, on its two closest ancestors, or, for a form field, on its label or the elements after it. The text cursor in a text field counts too.
- **Radio buttons** with the same name count as one Tab stop, as browsers treat them.
- **Hidden parts** of the page, closed `<details>`, and `inert` or `aria-hidden` parts are not expected to be reachable. While a modal dialog is open, neither is the page behind it, and the report says so.
- **An iframe** counts as one stop. Tab goes through it, but what's inside isn't reported.

### When the start command doesn't stop

The command and everything it starts run as one group, also when it ends with `&`. At the end the group is asked to stop, and after three seconds it is made to.

## Development

```sh
npm ci
npx playwright install chromium firefox webkit
npm run check                                    # syntax check
npm test                                         # Chromium
MELIORA_TEST_BROWSERS=chromium,firefox,webkit npm test
npm run serve                                    # the test pages, at http://127.0.0.1:8799/good.html
npm run screenshots                              # the pictures in docs/screenshots/, from a real run
```

The tests run the command against the pages in [tests/fixtures](tests/fixtures), served with a strict Content-Security-Policy: pages that pass, in English and in Hebrew, and pages with problems. The [Test workflow](.github/workflows/test.yml) also runs the action itself, as another repository would.

Something reported that isn't a problem, or a problem that was missed? Please open an [issue](https://github.com/melioradev/meliora-a11y-action/issues) with the smallest page that shows it.

## License

**MIT with visible attribution:** see [LICENSE](LICENSE).

- You may use, copy, modify and redistribute it, including in commercial products, for free.
- Reports it produces, or a modified version produces, must show **"Made by [Meliora](https://melioranovotech.com)"** (or a translation).
- The unmodified tool already ends every report with this line, and checking your website with it doesn't require any credit on the website.
- Passing these checks doesn't by itself make a site accessible or compliant with IS 5568, the WCAG or any law. This is not legal advice.

---

<p align="center">Made by <a href="https://melioranovotech.com">Meliora</a></p>
