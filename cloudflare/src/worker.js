// Servidor dos editores 3C: entrega as páginas (assets) e guarda o que a equipe salva.
//
// Onde fica cada coisa:
//  - Arquivos (catálogo salvo, fotos novas): blobs no KV "DATA". Cada blob é gravado uma vez e nunca muda;
//    o tamanho e o SHA-256 ficam junto, para o navegador conferir que leu exatamente o que foi gravado.
//  - Estado (qual é a versão atual, histórico de versões, índice das fotos): um Durable Object por editor.
//    Ele é a única fonte da verdade: leitura sempre atualizada e gravação atômica, sem "último que salva ganha":
//    cada salvamento diz de qual versão partiu e é recusado (409) se outra pessoa salvou no meio.
//
// Leitura é livre; gravar exige a senha da empresa (secret EDITORES_SENHA).
import { DurableObject } from 'cloudflare:workers';

const APPS = new Set(['catalogo', 'lancamentos', 'teste']);   // "teste": só para a verificação automática
const KEEP = 200;                 // versões guardadas no histórico de cada editor
const MAX_BLOB = 24 * 1024 * 1024;
const enc = new TextEncoder();

async function senhaOk(req, env) {
  const want = env.EDITORES_SENHA;
  if (!want) return false;
  const got = req.headers.get('x-senha') || '';
  const a = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(got)));
  const b = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(want)));
  return crypto.subtle.timingSafeEqual(a, b);
}
const NOSTORE = { 'cache-control': 'no-store' };
const json = (v, s = 200) => new Response(JSON.stringify(v), { status: s, headers: { 'content-type': 'application/json', ...NOSTORE } });
const rnd = () => [...crypto.getRandomValues(new Uint8Array(16))].map(x => x.toString(16).padStart(2, '0')).join('');
const isId = s => typeof s === 'string' && /^[a-f0-9]{32}$/.test(s);
const isSha = s => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s);
const fileKey = rel => String(rel).replace(/[^A-Za-z0-9._-]+/g, '__');
const pad = n => String(n).padStart(9, '0');
const clip = (s, n) => String(s || '').slice(0, n);

// o Durable Object devolve recusas como { http, body } (exceções não atravessam a chamada com os detalhes)
const fail = (http, body) => ({ http, body });

// ------------------------------------------------------------------ estado (Durable Object)
export class Estado extends DurableObject {
  // meta: { app, rev, cur: {id,size,sha,enc,at,by,resumo,nota,commit,rev} | null }
  async meta(app) {
    const m = await this.ctx.storage.get('meta');
    if (m) return m;
    // pedidos simultâneos na primeira vez esperam a mesma migração
    if (!this.migrating) this.migrating = this.migrate(app).finally(() => { this.migrating = null; });
    return this.migrating;
  }
  // primeira vez: traz o que a versão anterior do site deixou no KV (catálogo salvo, fotos, histórico)
  async migrate(app) {
    const get = async p => { try { return await this.env.DATA.get(`${app}:doc:${p}`, { type: 'json' }); } catch (e) { return null; } };
    const [c, f, h] = await Promise.all([get('estado/catalogo'), get('estado/arquivos'), get('estado/historico')]);
    const puts = {};
    let rev = 0, cur = null;
    const old = (h && Array.isArray(h.versoes)) ? h.versoes.filter(v => v && isId(v.id)) : [];
    for (const v of old) {
      rev++;
      puts['v:' + pad(rev)] = { rev, id: v.id, size: v.size || 0, at: v.at || 0, by: '', nota: 'versão anterior', resumo: null };
    }
    if (c && isId(c.id)) {
      rev++;
      cur = { rev, id: c.id, size: c.size || 0, at: c.at || Date.now(), by: '', nota: '', resumo: null, commit: 'migr' };
      puts['v:' + pad(rev)] = cur;
    }
    if (f && f.map) for (const [k, r] of Object.entries(f.map)) if (r && isId(r.id)) puts['f:' + k] = { id: r.id, path: r.path, at: r.at || 0, size: r.size || 0 };
    const m = { app, rev, cur, migrated: Date.now() };
    puts.meta = m;
    await this.putMany(puts);
    return m;
  }
  async putMany(obj) {
    const e = Object.entries(obj);
    for (let i = 0; i < e.length; i += 128) await this.ctx.storage.put(Object.fromEntries(e.slice(i, i + 128)));
  }
  async files() {
    const out = {};
    for (const [k, v] of await this.ctx.storage.list({ prefix: 'f:' })) out[k.slice(2)] = v;
    return out;
  }
  async estado(app) {
    const m = await this.meta(app);
    return { rev: m.rev, cur: m.cur, files: await this.files() };
  }
  async atual(app) {
    const m = await this.meta(app);
    return { rev: m.rev, at: m.cur && m.cur.at, by: m.cur && m.cur.by };
  }
  async addFiles(app, recs) {
    await this.meta(app);
    const puts = {};
    for (const [k, r] of Object.entries(recs || {})) {
      if (!/^[A-Za-z0-9._-]{1,200}$/.test(k) || !r || !isId(r.id)) return fail(400, { erro: 'foto inválida' });
      puts['f:' + k] = { id: r.id, path: clip(r.path, 300), at: +r.at || Date.now(), size: +r.size || 0, ...(isSha(r.sha) ? { sha: r.sha } : {}) };
    }
    await this.putMany(puts);
    return { ok: true, n: Object.keys(puts).length };
  }
  // grava uma nova versão. base = versão de onde a pessoa partiu (null = gravar por cima, só versões antigas do site)
  async salvar(app, p) {
    const m = await this.meta(app);
    if (p.commit && m.cur && m.cur.commit === p.commit) return { ok: true, rev: m.rev, cur: m.cur, repetido: true };
    if (p.base !== null && p.base !== undefined && p.base !== m.rev) {
      return fail(409, { erro: 'conflito', rev: m.rev, at: m.cur && m.cur.at, by: m.cur && m.cur.by });
    }
    if (Array.isArray(p.refs) && p.refs.length) {
      const have = await this.ctx.storage.get(p.refs.map(k => 'f:' + fileKey(k)));
      const falta = p.refs.filter(k => !have.has('f:' + fileKey(k)));
      if (falta.length) return fail(422, { erro: 'fotos que não chegaram ao servidor', falta });
    }
    const rev = m.rev + 1;
    const cur = { rev, id: p.id, size: p.size, sha: p.sha || undefined, enc: p.enc || undefined, at: Date.now(), by: clip(p.by, 60), resumo: p.resumo || null, nota: clip(p.nota, 120), commit: clip(p.commit, 64) };
    const nm = { ...m, rev, cur };
    await this.ctx.storage.put({ meta: nm, ['v:' + pad(rev)]: cur });   // uma gravação só: as duas mudam juntas
    const apagar = await this.podar(nm);
    return { ok: true, rev, cur, apagar };
  }
  // mantém as KEEP últimas versões; devolve os arquivos que nenhuma versão guardada usa mais
  async podar(m) {
    const all = await this.ctx.storage.list({ prefix: 'v:' });
    if (all.size <= KEEP) return [];
    const keys = [...all.keys()];
    const drop = keys.slice(0, keys.length - KEEP);
    const keepIds = new Set(keys.slice(keys.length - KEEP).map(k => all.get(k).id));
    if (m.cur) keepIds.add(m.cur.id);
    await this.ctx.storage.delete(drop);
    return [...new Set(drop.map(k => all.get(k).id))].filter(id => !keepIds.has(id));
  }
  async versoes(app) {
    await this.meta(app);
    const out = [];
    for (const [, v] of await this.ctx.storage.list({ prefix: 'v:', reverse: true, limit: KEEP })) out.push({ rev: v.rev, at: v.at, by: v.by, resumo: v.resumo, nota: v.nota, size: v.size });
    return out;
  }
  async versao(app, rev) {
    await this.meta(app);
    return (await this.ctx.storage.get('v:' + pad(rev))) || null;
  }
  async restaurar(app, rev, by, commit) {
    const m = await this.meta(app);
    if (commit && m.cur && m.cur.commit === commit) return { ok: true, rev: m.rev, cur: m.cur, repetido: true };
    const v = await this.ctx.storage.get('v:' + pad(rev));
    if (!v) return fail(404, { erro: 'versão não encontrada' });
    const quando = new Date(v.at).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
    return this.salvar(app, { base: null, id: v.id, size: v.size, sha: v.sha, enc: v.enc, by, resumo: v.resumo, nota: `restaurou a versão ${v.rev} (${quando})`, commit });
  }
}

// ------------------------------------------------------------------ API
async function blobMeta(env, app, id) {
  // confirma que o arquivo existe e devolve o que foi registrado ao gravá-lo (sem ler o conteúdo todo)
  const r = await env.DATA.getWithMetadata(`${app}:blob:${id}`, { type: 'stream' });
  if (r.value === null) return null;
  r.value.cancel().catch(() => {});
  return r.metadata || {};
}

class Refused extends Error { constructor(http, body) { super(body.erro); this.http = http; this.body = body; } }
async function readJson(req, max = 256 * 1024) {
  const t = await req.text();
  if (t.length > max) throw new Refused(413, { erro: 'pedido grande demais' });
  try { return JSON.parse(t); } catch (e) { throw new Refused(400, { erro: 'JSON inválido' }); }
}

async function api(req, env, url, ctx) {
  const m = url.pathname.match(/^\/api\/([a-z]+)\/([a-z]+)(?:\/(.+))?$/);
  if (!m || !APPS.has(m[1])) return json({ erro: 'não encontrado' }, 404);
  const [, app, kind, rest] = m;
  const write = req.method !== 'GET' && req.method !== 'HEAD';
  if (write && !(await senhaOk(req, env))) return json({ erro: 'senha' }, 401);
  const st = env.ESTADO.get(env.ESTADO.idFromName(app));

  switch (kind) {
    case 'login': return req.method === 'POST' ? json({ ok: true }) : json({ erro: 'método' }, 405);

    case 'estado': return json(await st.estado(app));

    case 'rev': return json(await st.atual(app));   // consulta leve: só "qual é a versão atual"

    case 'versoes': return json({ versoes: await st.versoes(app) });

    case 'versao': {   // dados de uma versão antiga (para baixar/conferir)
      const v = await st.versao(app, +rest || 0);
      return v ? json(v) : json({ erro: 'versão não encontrada' }, 404);
    }

    case 'arquivos': {
      if (req.method !== 'POST') return json({ erro: 'método' }, 405);
      const body = await readJson(req);
      for (const r of Object.values(body.files || {})) {
        const meta = r && isId(r.id) ? await blobMeta(env, app, r.id) : null;
        if (!meta) return json({ erro: 'a foto não chegou ao servidor' }, 422);
      }
      const r = await st.addFiles(app, body.files);
      return r.http ? json(r.body, r.http) : json(r);
    }

    case 'salvar': case 'restaurar': {
      if (req.method !== 'POST') return json({ erro: 'método' }, 405);
      const p = await readJson(req);
      let r;
      if (kind === 'salvar') {
        if (!isId(p.id) || !(p.size > 0)) return json({ erro: 'arquivo inválido' }, 400);
        const meta = await blobMeta(env, app, p.id);
        if (!meta) return json({ erro: 'o arquivo do catálogo não chegou ao servidor' }, 422);
        if (meta.size !== undefined && meta.size !== p.size) return json({ erro: 'o arquivo chegou incompleto' }, 422);
        if (meta.sha && p.sha && meta.sha !== p.sha) return json({ erro: 'o arquivo chegou diferente do enviado' }, 422);
        const resumo = p.resumo && typeof p.resumo === 'object' ? { itens: +p.resumo.itens || 0, paginas: +p.resumo.paginas || 0, linhas: +p.resumo.linhas || 0 } : null;
        r = await st.salvar(app, { base: Number.isInteger(p.base) ? p.base : -1, id: p.id, size: p.size, sha: isSha(p.sha) ? p.sha : undefined, enc: p.enc === 'gzip' ? 'gzip' : undefined, refs: Array.isArray(p.refs) ? p.refs.slice(0, 5000).map(String) : [], resumo, by: p.by, nota: p.nota, commit: p.commit });
      } else {
        r = await st.restaurar(app, +p.rev || 0, p.by, p.commit);
      }
      if (r.http) return json(r.body, r.http);
      if (r.apagar && r.apagar.length) ctx.waitUntil(Promise.all(r.apagar.map(id => env.DATA.delete(`${app}:blob:${id}`).catch(() => {}))));
      return json({ ok: true, rev: r.rev, cur: r.cur });
    }

    case 'blob': {
      if (req.method === 'POST' && !rest) {
        const body = await req.arrayBuffer();
        if (!body.byteLength) return json({ erro: 'arquivo vazio' }, 400);
        if (body.byteLength > MAX_BLOB) return json({ erro: 'arquivo grande demais (máx. 24 MB)' }, 413);
        const want = req.headers.get('x-size');
        if (want !== null && +want !== body.byteLength) return json({ erro: 'o arquivo chegou incompleto' }, 422);
        const sha = req.headers.get('x-sha256');
        const id = rnd();
        await env.DATA.put(`${app}:blob:${id}`, body, { metadata: { type: clip(req.headers.get('content-type') || 'application/octet-stream', 100), at: Date.now(), size: body.byteLength, ...(isSha(sha) ? { sha } : {}) } });
        return json({ id, url: `/api/${app}/blob/${id}`, size: body.byteLength });
      }
      if (!isId(rest)) return json({ erro: 'id' }, 400);
      if (req.method === 'GET') {
        const { value, metadata } = await env.DATA.getWithMetadata(`${app}:blob:${rest}`, { type: 'arrayBuffer', cacheTtl: 86400 });
        if (value === null) return json({ erro: 'não existe' }, 404);
        return new Response(value, { headers: { 'content-type': (metadata && metadata.type) || 'application/octet-stream', 'cache-control': 'public, max-age=31536000, immutable' } });
      }
      // arquivos gravados nunca são apagados pelo navegador: só o servidor limpa versões muito antigas
      if (req.method === 'DELETE') return json({ ok: true });
      return json({ erro: 'método' }, 405);
    }

    case 'doc': return legacyDoc(req, env, app, rest, st);
  }
  return json({ erro: 'não encontrado' }, 404);
}

// Compatibilidade com abas abertas antes da atualização (desk-web antigo): tudo passa pelo estado novo.
async function legacyDoc(req, env, app, rest, st) {
  if (req.method === 'GET') {
    const s = await st.estado(app);
    if (rest === 'estado/catalogo') return s.cur && !s.cur.enc ? json({ id: s.cur.id, path: 'catalog.json', at: s.cur.at, size: s.cur.size }) : (s.cur ? json({ erro: 'recarregue a página' }, 409) : new Response(null, { status: 204, headers: NOSTORE }));
    if (rest === 'estado/arquivos') return json({ map: s.files });
    if (rest === 'estado/historico') return json({ versoes: [] });
    return new Response(null, { status: 204, headers: NOSTORE });
  }
  if (req.method === 'PUT') {
    const b = await readJson(req, 4 * 1024 * 1024);
    if (rest === 'estado/catalogo' && isId(b.id)) {
      const meta = await blobMeta(env, app, b.id);
      if (!meta) return json({ erro: 'o arquivo do catálogo não chegou ao servidor' }, 422);
      const r = await st.salvar(app, { base: null, id: b.id, size: b.size || meta.size || 0, by: '', nota: 'salvo por uma aba antiga' });
      return r.http ? json(r.body, r.http) : json({ ok: true });
    }
    if (rest === 'estado/arquivos' && b.map) { const r = await st.addFiles(app, b.map); return r.http ? json(r.body, r.http) : json({ ok: true }); }
    return json({ ok: true });   // histórico: agora é o servidor que cuida
  }
  if (req.method === 'DELETE') return json({ ok: true });
  return json({ erro: 'método' }, 405);
}

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    if (url.pathname.startsWith('/api/')) {
      try { return await api(req, env, url, ctx); }
      catch (e) {
        if (e instanceof Refused) return json(e.body, e.http);
        return json({ erro: String(e && e.message || e) }, 500);
      }
    }
    return env.ASSETS.fetch(req);
  },
};
