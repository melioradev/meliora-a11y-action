// Starts the site with a shell command and waits until it answers. The command runs in its own process group, so
// stopping it also stops whatever it started (npm run dev → node → …), even when the shell itself has already ended
// ("npm run dev &") or a process ignores the first, polite signal.
import {spawn, spawnSync} from 'node:child_process';
import http from 'node:http';
import https from 'node:https';
import {hideSecrets} from './redact.mjs';

const windows = process.platform === 'win32';
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// node:http instead of fetch(): it takes a user name and password in the address, and a self-signed certificate when asked to.
export function reachable(url, {ignoreHttpsErrors = false} = {}) {
  return new Promise(resolve => {
    const options = {agent: false, signal: AbortSignal.timeout(2000)};
    if (url.startsWith('https:')) options.rejectUnauthorized = !ignoreHttpsErrors;
    const request = (url.startsWith('https:') ? https : http).get(url, options, response => {
      resolve(response.statusCode < 500);
      response.destroy();
    });
    request.on('error', () => resolve(false));
  });
}

// Returns at once, so the caller can stop the site while it is still starting: `ready` settles when it answers.
export function startServer(command, url, {timeout, cwd, ignoreHttpsErrors = false, log = console.log}) {
  const output = [];
  const shown = hideSecrets(url);
  let child = null, exited = null, stopping = null;

  // Signal 0 sends nothing; it only tells whether any process of the group is left.
  const signal = name => { try { process.kill(-child.pid, name); return true; } catch (error) { return error.code === 'EPERM'; } };
  const running = () => Boolean(child?.pid) && (windows ? exited === null : signal(0));

  const stop = () => (stopping ||= (async () => {
    if (!running()) return;
    if (windows) { spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], {stdio: 'ignore'}); return; }
    signal('SIGTERM');
    for (let i = 0; i < 30 && running(); i++) await sleep(100);
    if (!running()) return;
    signal('SIGKILL');
    for (let i = 0; i < 10 && running(); i++) await sleep(100);
  })());

  const ready = (async () => {
    if (await reachable(url, {ignoreHttpsErrors})) { log(`${shown} already answers; not running "${command}".`); return; }
    if (stopping) return new Promise(() => {});   // the caller is on its way out
    log(`Starting the site: ${command}`);
    child = spawn(command, {shell: true, cwd, detached: !windows, stdio: ['ignore', 'pipe', 'pipe'], env: {...process.env, FORCE_COLOR: '0'}});
    const keep = chunk => { for (const line of String(chunk).split('\n')) if (line.trim()) { output.push(line); if (output.length > 40) output.shift(); } };
    child.stdout.on('data', keep);
    child.stderr.on('data', keep);
    child.on('error', error => { exited = error.message; });
    child.on('exit', code => { exited = code ?? 'signal'; });
    const end = Date.now() + timeout;
    for (;;) {
      if (await reachable(url, {ignoreHttpsErrors})) { log(`The site answers at ${shown}.`); return; }
      if (stopping) return new Promise(() => {});   // the caller is on its way out
      if (exited !== null && !running()) throw new Error(`"${command}" exited (${exited}) before ${shown} answered.\n${output.join('\n')}`);
      if (Date.now() > end) { await stop(); throw new Error(`${shown} did not answer within ${timeout / 1000}s of running "${command}".\n${output.join('\n')}`); }
      await sleep(250);
    }
  })();

  // The last lines the site printed, when it was started here and has ended by itself; otherwise null.
  const died = () => (child && !stopping && exited !== null && !running() ? output.join('\n') : null);
  return {ready, stop, died};
}
