// Servidor dos editores 3C: entrega as páginas (assets) e guarda o que a equipe salva (KV).
// Leitura é livre; gravar exige a senha da empresa (secret EDITORES_SENHA).
const APPS = new Set(['catalogo', 'lancamentos']);
const enc = new TextEncoder();

async function senhaOk(req, env) {
  const want = env.EDITORES_SENHA;
  if (!want) return false;
  const got = req.headers.get('x-senha') || '';
  const a = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(got)));
  const b = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(want)));
  return crypto.subtle.timingSafeEqual(a, b);
}
const json = (v, s = 200) => new Response(JSON.stringify(v), { status: s, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const rnd = () => [...crypto.getRandomValues(new Uint8Array(16))].map(x => x.toString(16).padStart(2, '0')).join('');

async function api(req, env, url) {
  const m = url.pathname.match(/^\/api\/([a-z]+)\/(login|doc|blob)(?:\/(.+))?$/);
  if (!m || !APPS.has(m[1])) return json({ erro: 'não encontrado' }, 404);
  const [, app, kind, rest] = m;
  const write = req.method !== 'GET' && req.method !== 'HEAD';
  if (write && !(await senhaOk(req, env))) return json({ erro: 'senha' }, 401);
  if (kind === 'login') return req.method === 'POST' ? json({ ok: true }) : json({ erro: 'método' }, 405);

  if (kind === 'doc') {
    if (!rest || !/^[A-Za-z0-9._\/-]+$/.test(rest)) return json({ erro: 'caminho' }, 400);
    const k = `${app}:doc:${rest}`;
    if (req.method === 'GET') { const v = await env.DATA.get(k); return v === null ? new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } }) : new Response(v, { headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } }); }
    if (req.method === 'PUT') { const t = await req.text(); JSON.parse(t); await env.DATA.put(k, t); return json({ ok: true }); }
    if (req.method === 'DELETE') { await env.DATA.delete(k); return json({ ok: true }); }
    return json({ erro: 'método' }, 405);
  }
  // blob: arquivos (catálogo salvo, fotos novas). Nunca mudam depois de gravados.
  if (req.method === 'POST' && !rest) {
    const body = await req.arrayBuffer();
    if (body.byteLength > 24 * 1024 * 1024) return json({ erro: 'arquivo grande demais (máx. 24 MB)' }, 413);
    const id = rnd();
    await env.DATA.put(`${app}:blob:${id}`, body, { metadata: { type: req.headers.get('content-type') || 'application/octet-stream', at: Date.now() } });
    return json({ id, url: `/api/${app}/blob/${id}` });
  }
  if (!rest || !/^[a-f0-9]{32}$/.test(rest)) return json({ erro: 'id' }, 400);
  const k = `${app}:blob:${rest}`;
  if (req.method === 'GET') {
    const { value, metadata } = await env.DATA.getWithMetadata(k, { type: 'arrayBuffer', cacheTtl: 86400 });
    if (value === null) return json({ erro: 'não existe' }, 404);
    return new Response(value, { headers: { 'content-type': (metadata && metadata.type) || 'application/octet-stream', 'cache-control': 'public, max-age=31536000, immutable' } });
  }
  if (req.method === 'DELETE') { await env.DATA.delete(k); return json({ ok: true }); }
  return json({ erro: 'método' }, 405);
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname.startsWith('/api/')) {
      try { return await api(req, env, url); } catch (e) { return json({ erro: String(e && e.message || e) }, 500); }
    }
    return env.ASSETS.fetch(req);
  },
};
