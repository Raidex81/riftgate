// Weekly security upkeep (runs on GitHub, see .github/workflows/security-upkeep.yml).
// 1. Moves Electron, electron-builder and electron-updater to their newest versions
//    (if the newest Electron breaks the app, the newest of the current major instead).
// 2. Fixes known vulnerabilities in what the app ships (npm audit fix, never --force).
// 3. Runs the app's own checks and opens the real packed app (smoke test).
// Writes upkeep-result.json: { changed, failed, summary[] }. Nothing is committed here.
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const cfg = JSON.parse(fs.readFileSync('.github/upkeep.json', 'utf8'));
const log = [];
const say = (m) => { console.log(m); log.push(m); };
const sh = (c, opt = {}) => execSync(c, { stdio: 'pipe', encoding: 'utf8', shell: true, maxBuffer: 64 << 20, ...opt }).trim();
const shOk = (c, opt) => { try { const out = sh(c, opt); return { ok: true, out }; } catch (e) { return { ok: false, out: String((e.stdout || '') + (e.stderr || '') || e.message).slice(-4000) }; } };
const hasLock = fs.existsSync('package-lock.json');
const readPkg = () => JSON.parse(fs.readFileSync('package.json', 'utf8'));
const installed = (n) => { try { return JSON.parse(fs.readFileSync(path.join('node_modules', n, 'package.json'), 'utf8')).version; } catch { return null; } };
const snapshot = () => ({ pkg: fs.readFileSync('package.json', 'utf8'), lock: hasLock ? fs.readFileSync('package-lock.json', 'utf8') : null });
const restore = (s) => { fs.writeFileSync('package.json', s.pkg); if (s.lock !== null) fs.writeFileSync('package-lock.json', s.lock); sh(hasLock ? 'npm ci --no-audit --no-fund' : 'npm install --no-audit --no-fund'); };
const where = (n) => (readPkg().dependencies || {})[n] ? 'dep' : 'dev';

function audit() {
  const r = shOk('npm audit --omit=dev --json');
  try { const j = JSON.parse(r.out); return j.metadata.vulnerabilities; } catch { return null; }
}

function checks() {
  for (const c of cfg.checks || []) {
    const r = shOk(c); if (!r.ok) return { ok: false, why: `check failed: ${c}\n${r.out}` };
  }
  const b = shOk('npx electron-builder --win dir --publish never', { env: { ...process.env, CSC_IDENTITY_AUTO_DISCOVERY: 'false' } });
  if (!b.ok) return { ok: false, why: `build failed\n${b.out}` };
  const dir = path.join('dist', 'win-unpacked');
  const exe = fs.readdirSync(dir).find(f => f.endsWith('.exe') && !/uninstall/i.test(f));
  if (!cfg.smokeEnv) return { ok: true };
  const s = shOk(`"${path.join(dir, exe)}"`, { env: { ...process.env, [cfg.smokeEnv]: '1' }, timeout: 180000 });
  if (!s.ok || !/SMOKE OK/.test(s.out)) return { ok: false, why: `the packed app did not open correctly\n${s.out}` };
  say(`smoke: ${s.out.split('\n').find(l => /SMOKE OK/.test(l))}`);
  return { ok: true };
}

function upgrade(electronSpec) {
  const core = [['electron', electronSpec], ['electron-builder', 'latest'], ['electron-updater', 'latest']].filter(([n]) => where(n) && (readPkg().dependencies?.[n] || readPkg().devDependencies?.[n]));
  for (const [n, v] of core) sh(`npm install ${where(n) === 'dev' ? '--save-dev' : '--save'} --save-exact --no-audit --no-fund ${n}@${v}`);
  shOk('npm audit fix --no-fund'); // (not --omit=dev: that would also uninstall the build tools)
}

const before = snapshot();
sh(hasLock ? 'npm ci --no-audit --no-fund' : 'npm install --no-audit --no-fund');
const was = { electron: installed('electron'), builder: installed('electron-builder'), updater: installed('electron-updater') };
const auditBefore = audit();
say(`before: Electron ${was.electron}, electron-builder ${was.builder}, electron-updater ${was.updater}; vulnerabilities in what ships: ${JSON.stringify(auditBefore)}`);
const latest = sh('npm view electron version');
const major = String(was.electron || '0').split('.')[0];
const majorLatest = sh(`npm view electron@^${major} version --json`).replace(/[\[\]"\s]/g, '').split(',').pop();

let result = { changed: false, failed: false };
const attempts = latest.split('.')[0] !== major ? [latest, majorLatest] : [latest];
let done = false;
for (const target of attempts) {
  upgrade(target);
  const now = { electron: installed('electron'), builder: installed('electron-builder'), updater: installed('electron-updater') };
  const r = checks();
  if (r.ok) { say(`after: Electron ${now.electron}, electron-builder ${now.builder}, electron-updater ${now.updater}`); done = true; break; }
  say(`Electron ${target} did not pass: ${r.why.split('\n')[0]}`); console.log(r.why);
  restore(before);
}
if (!done) {
  const r = checks();
  result.failed = true;
  say(r.ok ? 'kept the current versions: the newer ones did not pass the checks' : `the CURRENT version fails its checks too: ${r.why.split('\n')[0]}`);
}
const auditAfter = audit();
say(`vulnerabilities in what ships now: ${JSON.stringify(auditAfter)}`);
if (auditAfter && (auditAfter.high || auditAfter.critical)) { result.failed = true; say('high or critical vulnerabilities remain: needs a look'); }
const after = snapshot();
result.changed = after.pkg !== before.pkg || after.lock !== before.lock;
result.summary = log;
fs.writeFileSync('upkeep-result.json', JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));
