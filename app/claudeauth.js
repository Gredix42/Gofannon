// Conexión de la cuenta de Claude desde la web.
//
// Cada instalación usa la cuenta de quien la monta: no viene ninguna incluida.
// Hay tres formas de conectar, por orden de prioridad:
//   1. Desde la web (pestaña Claude → «Conectar mi cuenta»): se lanza `claude setup-token`
//      dentro del contenedor, el usuario inicia sesión en claude.ai, pega el código que le dan
//      y el token resultante se guarda en DATA_DIR/claude-config/.oauth-token (permisos 600).
//   2. Pegando en la web un token generado en otro equipo con `claude setup-token`.
//   3. La variable CLAUDE_CODE_OAUTH_TOKEN del archivo .env (o un inicio de sesión
//      interactivo con `docker exec -it gofannon claude`).
// El token nunca se devuelve al navegador.

import { spawn } from 'node:child_process';
import { promises as fs } from 'node:fs';
import fsSync from 'node:fs';
import path from 'node:path';

const TOKEN_RE = /sk-ant-oat\d+-[A-Za-z0-9_-]{20,}/;
const LOGIN_TTL_MS = 10 * 60 * 1000;
const strip = (s) => s.replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, ' ').replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '').replace(/\r/g, '');

export function mountClaudeAuth(app, { configDir, claudeBin = 'claude', run }) {
  const tokenFile = path.join(configDir, '.oauth-token');
  fsSync.mkdirSync(configDir, { recursive: true });

  const savedToken = () => { try { const t = fsSync.readFileSync(tokenFile, 'utf8').trim(); return TOKEN_RE.test(t) ? t : null; } catch { return null; } };
  const envToken = () => (process.env.CLAUDE_CODE_OAUTH_TOKEN || '').trim() || null;
  const hasLogin = () => fsSync.existsSync(path.join(configDir, '.credentials.json'));
  const source = () => (savedToken() ? 'web' : envToken() ? 'env' : hasLogin() ? 'login' : null);
  // entorno con el que se lanza Claude Code (chat, prueba)
  const claudeEnv = () => {
    const t = savedToken();
    return t ? { CLAUDE_CODE_OAUTH_TOKEN: t } : {};
  };
  const saveToken = async (t) => {
    await fs.writeFile(tokenFile, `${t}\n`, { mode: 0o600 });
    await fs.chmod(tokenFile, 0o600).catch(() => {});
  };

  let lastCheck = null;   // { ok, at, error }
  let login = null;       // proceso de `claude setup-token` en curso

  function killLogin() {
    if (!login) return;
    clearTimeout(login.timer);
    // se mata todo el grupo (script + claude), si no claude queda huérfano
    try { process.kill(-login.child.pid, 'SIGKILL'); } catch { try { login.child.kill('SIGKILL'); } catch { /* ya terminado */ } }
    login = null;
  }

  app.get('/api/claude/status', async (_req, res) => {
    const v = await run(claudeBin, ['--version'], { timeout: 10000 });
    res.json({
      installed: v.code === 0, version: v.code === 0 ? v.stdout.trim() : null,
      connected: !!source(), source: source(),
      envAlso: !!(savedToken() && envToken()),
      loginPending: !!login?.url, lastCheck,
    });
  });

  // prueba real: una pregunta mínima
  app.post('/api/claude/test', async (_req, res) => {
    if (!source()) return res.json({ ok: false, error: 'No hay ninguna cuenta conectada' });
    const r = await run(claudeBin, ['-p', 'Responde solo con la palabra OK', '--output-format', 'json', '--max-turns', '1'],
      { cwd: configDir, timeout: 90000, env: claudeEnv() });
    let ok = false, error = null;
    try {
      const d = JSON.parse(r.stdout);
      ok = !d.is_error;
      if (!ok) error = String(d.result || 'Error de Claude Code').slice(0, 400);
    } catch {
      error = r.killed ? 'Claude tardó demasiado en responder' : (r.stderr || r.stdout || 'Sin respuesta').trim().slice(0, 400);
    }
    lastCheck = { ok, error, at: new Date().toISOString() };
    res.json(lastCheck);
  });

  // 1) empieza el inicio de sesión: devuelve la URL de claude.ai
  app.post('/api/claude/login/start', async (_req, res) => {
    killLogin();
    // `setup-token` es interactivo: se lanza en una pseudoterminal (script) muy ancha para que
    // ni la URL ni el token se partan en varias líneas.
    const child = spawn('script', ['-qfec', `stty cols 2000 rows 60; exec ${claudeBin} setup-token`, '/dev/null'], {
      env: { ...process.env, CLAUDE_CODE_OAUTH_TOKEN: '', BROWSER: 'true', TERM: 'xterm-256color', COLUMNS: '2000' },
      cwd: configDir,
      detached: true,
    });
    const l = login = { child, raw: '', url: null, token: null, done: false, exitCode: null, waiters: [] };
    const wake = () => { for (const w of l.waiters.splice(0)) w(); };
    const onData = (d) => {
      l.raw += d.toString();
      if (l.raw.length > 200000) l.raw = l.raw.slice(-100000);
      if (!l.url) { const m = l.raw.match(/https:\/\/[^\s\x07\x1b"'<>]*oauth\/authorize\?[^\s\x07\x1b"'<>]+/); if (m) l.url = m[0]; }
      if (!l.token) { const m = strip(l.raw).match(TOKEN_RE); if (m) l.token = m[0]; }
      wake();
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('error', (e) => { l.raw += `\n${e.message}`; l.done = true; wake(); });
    child.on('close', (code) => { l.done = true; l.exitCode = code; wake(); });
    l.timer = setTimeout(() => { if (login === l) killLogin(); }, LOGIN_TTL_MS);
    const until = (cond, ms) => new Promise((resolve) => {
      const t0 = Date.now();
      const check = () => (cond() || l.done || Date.now() - t0 > ms ? resolve() : l.waiters.push(check));
      check();
      setTimeout(() => wake(), ms + 50);
    });
    await until(() => l.url, 30000);
    if (!l.url) {
      const out = strip(l.raw).trim().slice(-600);
      killLogin();
      return res.status(502).json({ error: `No se pudo iniciar la sesión de Claude Code. ${out || 'Sin salida'}` });
    }
    res.json({ url: l.url });
  });

  // 2) el usuario pega el código que le muestra claude.ai
  app.post('/api/claude/login/code', async (req, res) => {
    const code = String(req.body?.code || '').trim();
    if (!login?.url) return res.status(400).json({ error: 'No hay ningún inicio de sesión en curso: vuelve a pulsar «Conectar mi cuenta»' });
    if (!code || code.length > 2000 || /\s/.test(code)) return res.status(400).json({ error: 'Pega el código tal cual te lo da claude.ai (sin espacios)' });
    const l = login;
    const from = l.raw.length;
    l.child.stdin.write(code);
    await new Promise((r) => setTimeout(r, 300));
    l.child.stdin.write('\r');
    await new Promise((resolve) => {
      const t0 = Date.now();
      const failed = () => /error|invalid|expired|retry/i.test(strip(l.raw.slice(from)));
      const check = () => (l.token || l.done || failed() || Date.now() - t0 > 60000 ? resolve() : l.waiters.push(check));
      check();
      setTimeout(() => { for (const w of l.waiters.splice(0)) w(); }, 60050);
    });
    if (l.token) {
      await saveToken(l.token);
      killLogin();
      lastCheck = null;
      return res.json({ ok: true });
    }
    const out = strip(l.raw.slice(from)).replace(/[─-╿✶✻✘✢·*]+/g, ' ').replace(/\s+/g, ' ').trim();
    const why = (out.match(/(?:OAuth error|Error)[:\s].*?(?=Press\s*Enter|$)/i)?.[0] || out.slice(-300)).trim().replace(/\.+$/, '');
    killLogin();   // tras un fallo, setup-token se queda esperando: mejor empezar de cero
    res.status(400).json({ error: `Claude no aceptó el código${why ? `: ${why}` : ''}. Pulsa «Volver a empezar» y repite los pasos.`, restart: true });
  });

  app.post('/api/claude/login/cancel', (_req, res) => { killLogin(); res.json({ ok: true }); });

  // token generado en otro equipo con `claude setup-token`
  app.post('/api/claude/token', async (req, res) => {
    const t = String(req.body?.token || '').trim();
    const m = t.match(TOKEN_RE);
    if (!m || m[0] !== t) return res.status(400).json({ error: 'Eso no parece un token de Claude Code (empieza por «sk-ant-oat01-»)' });
    await saveToken(t);
    lastCheck = null;
    res.json({ ok: true });
  });

  // desconectar: borra el token guardado desde la web
  app.delete('/api/claude/token', async (_req, res) => {
    await fs.rm(tokenFile, { force: true });
    lastCheck = null;
    res.json({ ok: true, source: source() });
  });

  return { claudeEnv, connected: () => !!source() };
}
