<h1 align="center">Meliora Accessibility Check</h1>

<p align="center">
  Accessibility checks for every push, as a GitHub Action or a command.<br>
  axe in light and dark color schemes · keyboard reachability · reflow at 200% text and 320px · a readable report.
</p>

<p align="center">
  <a href="#quick-start">Quick start</a> ·
  <a href="#what-it-checks">What it checks</a> ·
  <a href="#inputs">Inputs</a> ·
  <a href="#run-it-on-your-computer">Run it on your computer</a> ·
  <a href="#license">License</a>
</p>

---

## Quick start

Add a workflow such as `.github/workflows/accessibility.yml`:

```yaml
name: Accessibility
on: [push, pull_request]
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

When the site runs from your repository, start it in the job instead (see [examples/accessibility.yml](examples/accessibility.yml)):

```yaml
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
      - run: npm ci
      - uses: melioradev/meliora-a11y-action@v0
        with:
          start: npm run dev
          base-url: http://127.0.0.1:8080
          urls: / /about/ /he/
```

The step fails when a check fails, and the job summary shows what failed and where:

```
✗ http://127.0.0.1:8080/ (chromium, en)
  ✓ axe, light color scheme: passed
  ✗ axe, dark color scheme: 1 problem
      color-contrast (serious): Elements must meet minimum color contrast ratio thresholds
        .note
          <p class="note">
          Element has insufficient color contrast of 1.64 (foreground color: #3a3a3a, background color: #121212 …). Expected contrast ratio of 4.5:1
  ✗ Keyboard: 2 problems
      not-focusable: Looks operable but cannot be reached with the keyboard
        #clickable-card  “A card you can only click”
          shows a pointer cursor but is not focusable
      focus-not-visible: No visible change when focused with Tab
        #no-ring  “No focus ring”
  ✓ Reflow, 1280px wide, 200% text: passed
  ✗ Reflow, 320px wide: 1 problem
      horizontal-scroll: The page is 296px wider than the 320px viewport and scrolls sideways
        body > main > div.fixed-box
          600px wide, from 16px to 616px.
```

## What it checks

Every page, in a fresh browser each time:

| Check | What it does | WCAG 2.1 |
|---|---|---|
| **axe, light color scheme** | [axe-core](https://github.com/dequelabs/axe-core) with the tags `wcag2a`, `wcag2aa`, `wcag21a` and `wcag21aa`. | Most A and AA criteria that can be tested automatically |
| **axe, dark color scheme** | The same scan with `prefers-color-scheme: dark`, where contrast problems often hide. | |
| **Keyboard** | Presses Tab through the whole page and reports: elements that look operable but can't get focus (an interactive `role`, an `onclick` attribute or a pointer cursor, with nothing focusable around or inside them); focusable elements Tab never reaches; focus that gets stuck or cycles; and elements that look the same with and without focus. The Tab order is in the report. | 2.1.1, 2.1.2, 2.4.7 |
| **Reflow** | By default at 1280px wide with text at 200%, and at 320px wide. Fails when the page scrolls sideways (naming the elements that stick out) or when text runs past the edge of the screen, even inside a section with `overflow: hidden`. | 1.4.4, 1.4.10 |

**Settled pages.** Each page is checked only once it has settled: the network is quiet, fonts are loaded, your own ready condition is met (`wait-for` or `wait-until`), and no CSS transition or animation is still running. Scanned in the middle of a fade, axe measures contrast against an in-between color and fails at random; this is the fix that made the Meliora site's own tests reliable.

**Hebrew and other right-to-left pages** are checked the same way. Reflow measures both edges, so text that runs off to the left on an RTL page is caught too, and the report shows each page's language and direction.

**Strict Content-Security-Policy.** Nothing is added to the page as an inline script or `<style>`, so the checks work on sites with a strict CSP and don't change how it behaves.

Automated checks find only part of what people testing the site would. Use this to keep known problems from coming back, alongside testing with a keyboard and a screen reader.

## Inputs

| Input | Default | |
|---|---|---|
| `urls` | `/` | Pages to check, one per line or separated by spaces. Full URLs, or paths resolved against `base-url`. |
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
| `timeout` | `30` | Seconds allowed for each page load or wait. |
| `report-dir` | `a11y-report` | Where `report.md` and `report.json` are written. |
| `fail` | `true` | `false` reports problems without failing the step. |

Outputs: `failures` (number of failed checks), `report` (path of `report.md`) and `json` (path of `report.json`).

The action needs Node.js 20 or later on the runner (`ubuntu-latest` has it; `actions/setup-node` works too) and a Linux runner. It installs Playwright and the browsers it needs, and caches the browsers between runs. To keep the report, upload `a11y-report/` with `actions/upload-artifact`.

**Pin the version.** `@v0` follows the latest 0.x release. For a fixed version, use `@v0.1.0` or a commit SHA.

### Text at 200%

Browsers in CI have no text-only zoom, so the check sets every element's font size to its computed size times two (or the size in the `reflow` case), which is what text-only zoom in a browser does. Text inside SVG images is left as it is.

### Keyboard check details

- Radio buttons with the same name count as one Tab stop, as browsers treat them.
- Hidden elements, closed `<details>`, `inert` and `aria-hidden` parts of the page are not expected to be reachable.
- Focus moving into an iframe counts as one stop; what's inside a cross-origin iframe can't be checked.
- A focus indicator is anything that changes on focus: outline, border, shadow, background, text color, underline, size or position, on the element, its `::before`/`::after`, or its two closest ancestors.

## The report

- **The log:** every page and check, with each problem's selector, text and how to fix it.
- **The job summary:** a table of pages and checks, the problems, and each page's Tab order.
- **Annotations** on the workflow run for each failed check.
- **`a11y-report/report.md` and `report.json`:** the same, for artifacts or other tools.

## Run it on your computer

```sh
npx playwright@1.64.0 install chromium
npx github:melioradev/meliora-a11y-action --base-url http://127.0.0.1:8080 / /about/ /he/
```

Or from a checkout:

```sh
npm ci
npx playwright install chromium
node src/cli.mjs --start "npm run dev" --base-url http://127.0.0.1:8080 / /about/
node src/cli.mjs --help
```

Every input is also a flag (`--wait-until`, `--exclude`, `--browsers firefox`…), and `--no-fail` reports without a failing exit code. When the site already answers at the address, `--start` doesn't start a second copy.

## Development

```sh
npm ci
npx playwright install chromium firefox webkit
npm run check                                    # syntax check
npm test                                         # Chromium
MELIORA_TEST_BROWSERS=chromium,firefox,webkit npm test
node tests/fixtures/server.mjs 8799              # the test pages, at http://127.0.0.1:8799/good.html
```

The tests run the command-line tool against pages in [tests/fixtures](tests/fixtures), served with a strict Content-Security-Policy: pages that pass (English, and Hebrew right to left) and pages with one kind of problem each. The [Test workflow](.github/workflows/test.yml) also runs the action itself, as another repository would.

## License

**MIT with visible attribution:** see [LICENSE](LICENSE).

- You may use, copy, modify and redistribute it, including in commercial products, for free.
- Reports it produces, or a modified version produces, must show **"Made by Meliora Novotech Ltd"** with working links to <https://melioranovotech.com> and to this repository. The unmodified tool already ends every report with this line.
- Checking your website with it doesn't require any credit on the website.
- Passing these checks doesn't by itself make a site accessible or compliant with IS 5568, the WCAG or any law. This is not legal advice.

---

<p align="center">Made by <a href="https://melioranovotech.com">Meliora Novotech Ltd</a></p>
