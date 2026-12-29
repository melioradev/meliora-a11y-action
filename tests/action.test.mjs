// action.yml, README and package.json have to agree, and no input may reach a shell as code.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const read = name => readFile(new URL(`../${name}`, import.meta.url), 'utf8');
const action = await read('action.yml'), readme = await read('README.md'), example = await read('examples/accessibility.yml');
const pkg = JSON.parse(await read('package.json')), lock = JSON.parse(await read('package-lock.json'));
const section = (from, to) => action.slice(action.indexOf(`\n${from}:\n`), action.indexOf(`\n${to}:\n`));
const inputs = [...section('inputs', 'outputs').matchAll(/^ {2}([a-z-]+):$/gm)].map(m => m[1]);

test('every input is passed on, and is in the README with the same default', () => {
  assert.ok(inputs.length > 15);
  for (const name of inputs) {
    if (name === 'working-directory') assert.match(action, /working-directory: \$\{\{ inputs\.working-directory \}\}/);
    else assert.match(action, new RegExp(`MELIORA_A11Y_${name.toUpperCase().replace(/-/g, '_')}: \\$\\{\\{ inputs\\.${name} \\}\\}`), name);
    const fallback = section('inputs', 'outputs').match(new RegExp(`^ {2}${name}:\\n(?: {4}.*\\n)*? {4}default: (.*)$`, 'm'))[1].replace(/^'(.*)'$/, '$1');
    const row = readme.match(new RegExp(`^\\| \`${name}\` \\|(.*?)\\|`, 'm'));
    assert.ok(row, `${name} is in the README`);
    if (fallback) assert.equal(row[1].trim(), `\`${fallback}\``, name);
  }
  for (const [, name] of example.matchAll(/^ {10}([a-z-]+):/gm)) if (!/^(persist-credentials|node-version|cache|name|path|retention-days)$/.test(name)) assert.ok(inputs.includes(name), `${name} in the example`);
});

test('no expression is pasted into a script, and other actions are pinned to a commit', () => {
  for (const [script] of action.matchAll(/^ {6}run: (?:\|\n(?: {8}.*\n|\n)*|.*$)/gm)) assert.doesNotMatch(script, /\$\{\{/);
  const uses = [...action.matchAll(/uses: (\S+)/g)].map(m => m[1]);
  assert.ok(uses.length);
  for (const name of uses) assert.match(name, /^actions\/[\w/-]+@[0-9a-f]{40}$/);
});

test('ready for the Marketplace: a description of at most 125 characters', () => {
  assert.ok(action.match(/^description: (.*)$/m)[1].length <= 125);
});

test('the README names the Playwright version that is used, and one copy of it is installed', () => {
  const named = [...readme.matchAll(/playwright@([\d.]+)/g)].map(m => m[1]);
  assert.ok(named.length);
  for (const version of named) assert.equal(version, pkg.dependencies.playwright);
  assert.deepEqual(Object.keys(lock.packages).filter(p => p.endsWith('/playwright-core')), ['node_modules/playwright-core']);
  assert.equal(lock.packages['node_modules/playwright-core'].version, pkg.dependencies.playwright);
});
