// Teste de ponta a ponta nos editores (navegador de verdade): node test/e2e.test.cjs <url> <senha>
// ATENÇÃO: grava versões no servidor indicado. Use só com o servidor local (wrangler dev).
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const [BASE = 'http://127.0.0.1:8787', SENHA = 'teste123', SO] = process.argv.slice(2);
let ok = 0; const t = async (n, f) => { if (SO && !n.includes(SO)) return; const t0 = Date.now(); await f(); ok++; console.log(`ok - ${n} (${((Date.now() - t0) / 1000).toFixed(1)} s)`); };
const rev = async app => (await (await fetch(`${BASE}/api/${app}/rev`)).json()).rev;

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  async function open(app, ctx, { auth } = {}) {
    ctx = ctx || await browser.newContext({ viewport: { width: 1400, height: 900 } });
    if (auth) await ctx.addInitScript(s => { localStorage.setItem('senha3c', s); localStorage.setItem('nome3c', 'Teste Automático'); }, SENHA);
    const p = await ctx.newPage();
    p.on('pageerror', e => errors.push(app + ': ' + e.message));
    await p.goto(`${BASE}/${app}/`);
    await p.waitForFunction(() => window.__cat && window.__cat.cat && /Tudo salvo|recuperadas/.test(document.querySelector('#status').textContent), null, { timeout: 120000 });
    return p;
  }
  const status = p => p.$eval('#status', e => e.textContent);
  const edit = (p, code) => p.evaluate(c => window.__cat.insertCell(0, 1, { t: 'item', code: c, aplic: 'TESTE', info: '', ref: '', photos: [], badges: [], txt: {} }), code);
  async function save(p, { pass = true } = {}) {
    await p.click('#bSave');
    if (pass) {
      await p.waitForSelector('.mbox input[type=password]', { timeout: 10000 });
      const ins = await p.$$('.mbox input'); await ins[0].fill('Teste Automático'); await ins[1].fill(SENHA);
      await p.click('.mbox button.primary');
    }
  }
  const savedOk = p => p.waitForFunction(() => /^Salvo às/.test(document.querySelector('#status').textContent), null, { timeout: 60000 });
  const dialogText = async p => { await p.waitForSelector('.mbox', { timeout: 30000 }); return p.$eval('.mbox .msg', e => e.textContent); };

  await t('Lançamentos: abre a versão que o Marco salvou, edita e salva (conferência aprova o catálogo real)', async () => {
    const r0 = await rev('lancamentos');
    const p = await open('lancamentos');
    await edit(p, 'LANC-1'); await save(p); await savedOk(p);
    assert.equal(await rev('lancamentos'), r0 + 1);
    await p.reload(); await p.waitForFunction(() => window.__cat && window.__cat.cat && /Tudo salvo/.test(document.querySelector('#status').textContent), null, { timeout: 60000 });
    assert.ok(await p.evaluate(() => window.__cat.cat.sections.some(s => s.cells.some(c => c.code === 'LANC-1'))));
    await p.context().close();
  });

  await t('Catálogo: abre o original (7 MB), edita, salva e reabre igual', async () => {
    const p = await open('catalogo');
    await edit(p, 'CAT-1'); await save(p); await savedOk(p);
    const saved = await p.evaluate(() => JSON.stringify(window.__cat.cat));
    const p2 = await open('catalogo');
    const [c, again] = await p2.evaluate(() => [window.__cat.cat.sections[0].cells[1].code, JSON.stringify(window.__cat.cat)]);
    assert.equal(c, 'CAT-1'); assert.ok(saved === again, 'o catálogo reaberto é idêntico ao salvo');
    await p.context().close(); await p2.context().close();
  });

  await t('Duas pessoas editando: a segunda é avisada e decide; nada se perde', async () => {
    const a = await open('catalogo'), b = await open('catalogo');
    await edit(a, 'PESSOA-A'); await edit(b, 'PESSOA-B');
    await save(a); await savedOk(a);
    const r1 = await rev('catalogo');
    await save(b);
    assert.match(await dialogText(b), /Teste Automático salvou uma versão nova/);
    await b.click('.mbox button:not(.primary)');   // "Não salvar agora"
    await b.waitForFunction(() => /NÃO SALVO/.test(document.querySelector('#status').textContent));
    assert.equal(await rev('catalogo'), r1);
    await b.click('#bSave');
    await dialogText(b); await b.click('.mbox button.primary');   // "Gravar a minha versão"
    await savedOk(b);
    assert.equal(await rev('catalogo'), r1 + 1);
    const vs = (await (await fetch(`${BASE}/api/catalogo/versoes`)).json()).versoes;
    assert.equal(vs[1].rev, r1);   // a versão da pessoa A continua no histórico
    await a.context().close(); await b.context().close();
  });

  await t('Rascunho: página fechada sem salvar recupera as alterações', async () => {
    const p = await open('catalogo');
    await edit(p, 'RASCUNHO-1');
    await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await p.evaluate(() => Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true }));
    await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await p.waitForTimeout(1500);
    const ctx = p.context(); await p.close({ runBeforeUnload: false });
    const p2 = await ctx.newPage(); await p2.goto(`${BASE}/catalogo/`);
    assert.match(await dialogText(p2), /alterações que não foram salvas/);
    await p2.click('.mbox button.primary');
    await p2.waitForFunction(() => /recuperadas/.test(document.querySelector('#status').textContent), null, { timeout: 60000 });
    assert.equal(await p2.evaluate(() => window.__cat.cat.sections[0].cells[1].code), 'RASCUNHO-1');
    await save(p2); await savedOk(p2);
    await p2.reload(); await p2.waitForFunction(() => window.__cat && window.__cat.cat && /Tudo salvo/.test(document.querySelector('#status').textContent), null, { timeout: 60000 });   // sem perguntar de rascunho de novo
    await ctx.close();
  });

  await t('Foto nova: vai ao servidor, é conferida e reaparece ao reabrir', async () => {
    const p = await open('catalogo', null, { auth: true });
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAEElEQVR4nGP4z8AARwzEcQCukw/x0F8jngAAAABJRU5ErkJggg==', 'base64');
    const key = await p.evaluate(async b64 => { const b = Uint8Array.from(atob(b64), c => c.charCodeAt(0)); return window.__cat.importPhoto(new File([b], 'teste.png', { type: 'image/png' })); }, png.toString('base64'));
    await p.evaluate(k => { window.__cat.insertCell(0, 1, { t: 'item', code: 'FOTO-1', aplic: '', info: '', ref: '', photos: [{ img: k, m: [50, 0, 0, 50, 10, 10] }], badges: [], txt: {} }); }, key);
    await save(p, { pass: false }); await savedOk(p);
    const p2 = await open('catalogo', await browser.newContext());
    const ok2 = await p2.evaluate(async k => { const im = window.__cat.cat.images[k]; const b = await window.desk.read(im.file); return b.length; }, key);
    assert.equal(ok2, png.length);
    await p.context().close(); await p2.context().close();
  });

  await t('Catálogo com defeito não é salvo (foto que sumiu)', async () => {
    const p = await open('catalogo', null, { auth: true });
    const r0 = await rev('catalogo');
    await p.evaluate(() => { window.__cat.insertCell(0, 1, { t: 'item', code: 'X', aplic: '', info: '', ref: '', photos: [{ img: 'naoexiste', m: [1, 0, 0, 1, 0, 0] }], badges: [], txt: {} }); });
    await save(p, { pass: false });
    assert.match(await dialogText(p), /Não consegui salvar[\s\S]*foto que não existe mais/);
    assert.equal(await rev('catalogo'), r0);
    await p.context().close();
  });

  await t('Apagar muita coisa pede confirmação', async () => {
    const p = await open('catalogo', null, { auth: true });
    const r0 = await rev('catalogo');
    await p.evaluate(() => { const c = window.__cat.cat; for (let i = 0; i < 6; i++) window.__cat.deleteCell({ s: 0, i: 0 }); c.sections.splice(1, 5); window.__cat.insertCell(0, 0, { t: 'blank' }); });
    await save(p, { pass: false });
    assert.match(await dialogText(p), /Atenção: esta versão tem/);
    await p.click('.mbox button:not(.primary)');
    await p.waitForFunction(() => /NÃO SALVO/.test(document.querySelector('#status').textContent));
    assert.equal(await rev('catalogo'), r0);
    await p.context().close();
  });

  await t('Versões: lista, restaura e o editor abre a versão restaurada', async () => {
    const p = await open('catalogo', null, { auth: true });
    const r0 = await rev('catalogo');
    await p.click('#bVers');
    await p.waitForSelector('.mbox button:has-text("Restaurar")');
    const n = await p.$$eval('.mbox button', bs => bs.filter(b => b.textContent === 'Restaurar').length);
    assert.ok(n >= 3);
    await p.click('.mbox >> nth=0 >> button:has-text("Restaurar") >> nth=2');
    assert.match(await dialogText(p), /Restaurar a versão/);
    await p.click('.mbox button.primary');
    for (let i = 0; i < 50 && (await rev('catalogo')) === r0; i++) await p.waitForTimeout(200);
    assert.equal(await rev('catalogo'), r0 + 1);
    await p.waitForFunction(() => window.__cat && /Tudo salvo/.test(document.querySelector('#status').textContent), null, { timeout: 60000 });
    await p.context().close();
  });

  await t('Sem internet na hora de salvar: avisa, nada é perdido, e salva quando a conexão volta', async () => {
    const p = await open('lancamentos', null, { auth: true });
    await edit(p, 'OFFLINE-1');
    await p.context().setOffline(true);
    await p.click('#bSave');
    assert.match(await dialogText(p), /Não consegui salvar[\s\S]*conexão/);
    await p.click('.mbox button.primary');
    await p.context().setOffline(false);
    await p.click('#bSave'); await savedOk(p);
    await p.context().close();
  });

  await browser.close();
  assert.deepEqual(errors, []);
  console.log(`\n${ok} testes passaram`);
})().catch(e => { console.error(e); process.exit(1); });
