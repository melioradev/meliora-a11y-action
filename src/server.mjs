// Starts the site with a shell command and waits until it answers. The command runs in its own process group,
// so stopping it also stops whatever it started (npm run dev → node → …).
import {spawn} from 'node:child_process';

export async function reachable(url) {
  try {
    const response = await fetch(url, {redirect: 'manual', signal: AbortSignal.timeout(2000)});
    await response.body?.cancel();
    return response.status < 500;
  } catch {
    return false;
  }
}

export async function startServer(command, url, {timeout, cwd, log = console.log}) {
  if (await reachable(url)) {
    log(`${url} already answers; not running "${command}".`);
    return {stop: async () => {}};
  }
  log(`Starting the site: ${command}`);
  const child = spawn(command, {shell: true, cwd, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'], env: {...process.env, FORCE_COLOR: '0'}});
  const output = [];
  const keep = chunk => { for (const line of String(chunk).split('\n')) if (line.trim()) { output.push(line); if (output.length > 40) output.shift(); } };
  child.stdout.on('data', keep);
  child.stderr.on('data', keep);
  let exited = null;
  child.on('exit', code => { exited = code ?? 'signal'; });
  const stop = async () => {
    if (exited !== null) return;
    try { process.kill(process.platform === 'win32' ? child.pid : -child.pid, 'SIGTERM'); } catch {}
    await new Promise(resolve => { const t = setTimeout(resolve, 3000); child.once('exit', () => { clearTimeout(t); resolve(); }); });
    if (exited === null) try { process.kill(-child.pid, 'SIGKILL'); } catch {}
  };
  const end = Date.now() + timeout;
  for (;;) {
    if (await reachable(url)) { log(`The site answers at ${url}.`); return {stop}; }
    if (exited !== null) throw new Error(`"${command}" exited (${exited}) before ${url} answered.\n${output.join('\n')}`);
    if (Date.now() > end) { await stop(); throw new Error(`${url} did not answer within ${timeout / 1000}s of running "${command}".\n${output.join('\n')}`); }
    await new Promise(r => setTimeout(r, 250));
  }
}
