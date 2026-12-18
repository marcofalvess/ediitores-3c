// Testes do servidor: node test/api.test.mjs <url> <senha>   (ex.: http://127.0.0.1:8787 teste123)
// Usa o editor "teste", que não aparece no site.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
const [BASE = 'http://127.0.0.1:8787', SENHA = 'teste123', FULL] = process.argv.slice(2);
const A = BASE + '/api/teste';
const sha = b => createHash('sha256').update(b).digest('hex');
const H = { 'x-senha': SENHA };
const j = async (r) => ({ s: r.status, b: await r.json().catch(() => null) });
const post = (p, body) => fetch(A + p, { method: 'POST', headers: { ...H, 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(j);
async function up(bytes, extra = {}) {
  const r = await fetch(A + '/blob', { method: 'POST', headers: { ...H, 'content-type': 'application/octet-stream', 'x-sha256': sha(bytes), 'x-size': String(bytes.length), ...extra }, body: bytes });
  return j(r);
}
let ok = 0; const t = async (n, f) => { await f(); ok++; console.log('ok -', n); };
const rnd = () => Math.random().toString(36).slice(2);

const st0 = (await j(await fetch(A + '/estado'))).b;
let rev = st0.rev;

await t('gravar sem senha é recusado', async () => {
  assert.equal((await fetch(A + '/blob', { method: 'POST', body: 'x' })).status, 401);
  assert.equal((await fetch(A + '/salvar', { method: 'POST', headers: { 'x-senha': 'errada' }, body: '{}' })).status, 401);
});
await t('arquivo incompleto é recusado', async () => {
  const b = Buffer.from('abc'); const r = await up(b, { 'x-size': '10' }); assert.equal(r.s, 422);
});
const cat = Buffer.from(JSON.stringify({ sections: [{ cells: [] }], v: rnd() }));
const u1 = (await up(cat)).b;
await t('salvar a partir da versão atual funciona', async () => {
  const r = await post('/salvar', { base: rev, commit: 'c-' + rnd(), id: u1.id, size: cat.length, sha: sha(cat), resumo: { itens: 1, linhas: 1, paginas: 1 }, by: 'Teste' });
  assert.equal(r.s, 200, JSON.stringify(r.b)); assert.equal(r.b.rev, rev + 1); rev = r.b.rev;
});
await t('salvar a partir de versão velha dá conflito (ninguém grava por cima sem saber)', async () => {
  const r = await post('/salvar', { base: rev - 1, commit: 'c-' + rnd(), id: u1.id, size: cat.length, sha: sha(cat) });
  assert.equal(r.s, 409); assert.equal(r.b.rev, rev); assert.equal(r.b.by, 'Teste');
});
await t('salvar sem dizer a versão de partida é recusado', async () => {
  const r = await post('/salvar', { commit: 'c-' + rnd(), id: u1.id, size: cat.length }); assert.equal(r.s, 409);
});
await t('tamanho ou SHA diferentes do arquivo gravado são recusados', async () => {
  assert.equal((await post('/salvar', { base: rev, id: u1.id, size: cat.length + 1, sha: sha(cat) })).s, 422);
  assert.equal((await post('/salvar', { base: rev, id: u1.id, size: cat.length, sha: '0'.repeat(64) })).s, 422);
  assert.equal((await post('/salvar', { base: rev, id: 'f'.repeat(32), size: 3 })).s, 422);
});
await t('repetir o mesmo salvamento (internet caiu na resposta) não duplica nem dá conflito', async () => {
  const c = 'c-' + rnd();
  const a = await post('/salvar', { base: rev, commit: c, id: u1.id, size: cat.length, sha: sha(cat) });
  const b = await post('/salvar', { base: rev, commit: c, id: u1.id, size: cat.length, sha: sha(cat) });
  assert.equal(a.s, 200); assert.equal(b.s, 200); assert.equal(a.b.rev, b.b.rev); rev = a.b.rev;
});
await t('10 pessoas salvando ao mesmo tempo: só uma grava, as outras recebem conflito', async () => {
  const rs = await Promise.all(Array.from({ length: 10 }, () => post('/salvar', { base: rev, commit: 'c-' + rnd(), id: u1.id, size: cat.length, sha: sha(cat) })));
  assert.equal(rs.filter(r => r.s === 200).length, 1); assert.equal(rs.filter(r => r.s === 409).length, 9); rev++;
});
await t('catálogo que usa foto não registrada é recusado', async () => {
  const r = await post('/salvar', { base: rev, id: u1.id, size: cat.length, refs: ['fotos/naoexiste.png'] });
  assert.equal(r.s, 422); assert.deepEqual(r.b.falta, ['fotos/naoexiste.png']);
});
await t('fotos enviadas ao mesmo tempo entram todas no índice', async () => {
  const fs = await Promise.all(Array.from({ length: 12 }, async (_, i) => { const b = Buffer.from('foto' + i + rnd()); const u = (await up(b)).b; const k = `fotos__t${i}.png`; const r = await post('/arquivos', { files: { [k]: { id: u.id, path: `fotos/t${i}.png`, size: b.length, sha: sha(b) } } }); assert.equal(r.s, 200); return k; }));
  const s = (await j(await fetch(A + '/estado'))).b;
  for (const k of fs) assert.ok(s.files[k], k);
  const r = await post('/salvar', { base: rev, commit: 'c-' + rnd(), id: u1.id, size: cat.length, refs: ['fotos/t0.png', 'fotos/t11.png'] });
  assert.equal(r.s, 200); rev = r.b.rev;
});
await t('registrar foto que não chegou ao servidor é recusado', async () => {
  assert.equal((await post('/arquivos', { files: { 'fotos__x.png': { id: 'a'.repeat(32), path: 'fotos/x.png' } } })).s, 422);
});
await t('ler o arquivo devolve exatamente os bytes gravados', async () => {
  const b = Buffer.from(await (await fetch(A + '/blob/' + u1.id)).arrayBuffer()); assert.equal(sha(b), sha(cat));
});
await t('restaurar uma versão cria versão nova igual a ela, sem apagar nada', async () => {
  const cat2 = Buffer.from(JSON.stringify({ sections: [{ cells: [] }], outro: rnd() })); const u2 = (await up(cat2)).b;
  const r = await post('/salvar', { base: rev, commit: 'c-' + rnd(), id: u2.id, size: cat2.length, sha: sha(cat2) }); rev = r.b.rev;
  const rr = await post('/restaurar', { rev: rev - 1, by: 'Teste', commit: 'r-' + rnd() });
  assert.equal(rr.s, 200); assert.equal(rr.b.rev, rev + 1); assert.equal(rr.b.cur.id, u1.id); rev = rr.b.rev;
  const vs = (await j(await fetch(A + '/versoes'))).b.versoes;
  assert.equal(vs[0].rev, rev); assert.match(vs[0].nota, /restaurou/); assert.ok(vs.find(v => v.rev === rev - 1));
  const v = (await j(await fetch(A + '/versao/' + (rev - 1)))).b; assert.equal(v.id, u2.id);
});
await t('apagar arquivo pelo navegador não apaga nada', async () => {
  const r = await fetch(A + '/blob/' + u1.id, { method: 'DELETE', headers: H }); assert.equal(r.status, 200);
  assert.equal((await fetch(A + '/blob/' + u1.id)).status, 200);
});
await t('aba antiga (versão anterior do site) continua funcionando e passa pelo controle novo', async () => {
  const s = (await j(await fetch(A + '/doc/estado/arquivos'))).b; assert.ok(s.map['fotos__t0.png']);
  const r = await fetch(A + '/doc/estado/catalogo', { method: 'PUT', headers: H, body: JSON.stringify({ id: u1.id, path: 'catalog.json', at: Date.now(), size: cat.length }) });
  assert.equal(r.status, 200); rev++;
  const e = (await j(await fetch(A + '/rev'))).b; assert.equal(e.rev, rev);
  assert.equal((await fetch(A + '/doc/estado/historico', { method: 'PUT', headers: H, body: '{"versoes":[]}' })).status, 200);
  assert.ok((await j(await fetch(A + '/versoes'))).b.versoes.length > 3);
});
if (FULL) await t('histórico guarda as 200 últimas e só apaga arquivos que nenhuma versão usa', async () => {
  for (let i = 0; i < 205; i++) { const r = await post('/salvar', { base: rev, commit: 'c-' + rnd(), id: u1.id, size: cat.length }); assert.equal(r.s, 200); rev = r.b.rev; }
  const vs = (await j(await fetch(A + '/versoes'))).b.versoes; assert.equal(vs.length, 200);
  assert.equal((await fetch(A + '/blob/' + u1.id)).status, 200);
});
console.log(`\n${ok} testes passaram`);
