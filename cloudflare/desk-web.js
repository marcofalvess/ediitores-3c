// Versão web publicada no Cloudflare: faz o papel do programa instalado (window.desk).
// - Catálogo original e fotos originais: arquivos do próprio site (data/...), em pacotes.
// - Catálogo salvo e fotos novas: guardados no servidor da 3C (api/...). Salvar pede a senha da empresa.
// - PDF e imagens: baixados pelo navegador.
//
// Proteções (para nunca perder nem corromper o catálogo):
// - Antes de salvar, o catálogo é conferido (estrutura, fotos, símbolos). Com defeito, não sai do navegador.
// - Todo arquivo vai com tamanho e SHA-256; o servidor recusa o que chegar diferente, e ao abrir o navegador
//   confere de novo o que leu.
// - Cada salvamento diz de qual versão partiu. Se outra pessoa salvou no meio, ninguém grava por cima sem saber.
// - Toda versão salva fica no histórico (botão Versões) e pode ser restaurada; nada é apagado pelo navegador.
// - Enquanto há alterações não salvas, uma cópia fica guardada neste computador (rascunho) e é oferecida
//   de volta se a página fechar ou o computador desligar.
(function () {
  const APP = location.pathname.split('/').filter(Boolean)[0] || 'catalogo';
  const API = '/api/' + APP;
  const WEB = { dirty: false };
  const S = { rev: 0, base: 0, cur: null, files: {} };   // estado do servidor; base = versão aberta no editor
  const packIndex = fetch('data/packs.json').then(r => { if (!r.ok) throw new Error('índice de fotos'); return r.json(); });
  const packs = new Map();
  function pack(n) {
    if (!packs.has(n)) {
      const p = packIndex.then(ix => fetchRetry(ix.packs[n] || `data/pack${n}.zip`)).then(r => r.arrayBuffer());
      p.catch(() => packs.delete(n));   // se falhar, a próxima leitura tenta de novo
      packs.set(n, p);
    }
    return packs.get(n);
  }
  const SK = 'senha3c', NK = 'nome3c';
  let senha = localStorage.getItem(SK) || '';
  let nome = localStorage.getItem(NK) || '';

  // ------------------------------------------------------------------ rede
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  // repete quando a internet oscila ou o servidor está ocupado; 404 também (arquivo recém-gravado em outro lugar)
  async function fetchRetry(url, opt, { tries = 4, retry404 = false } = {}) {
    let last;
    for (let i = 0; i < tries; i++) {
      if (i) await sleep(600 * 2 ** (i - 1));
      try {
        const r = await fetch(url, opt);
        if (r.ok || r.status === 204) return r;
        if (r.status >= 500 || r.status === 429 || (retry404 && r.status === 404)) { last = new Error('o servidor respondeu ' + r.status); continue; }
        return r;
      } catch (e) { last = new Error('sem conexão com o servidor'); }
    }
    throw last;
  }
  async function errOf(r) { try { const j = await r.json(); return j; } catch (e) { return { erro: 'resposta ' + r.status }; } }

  // ------------------------------------------------------------------ caixas de diálogo (mesmo estilo do editor)
  function dialog(msg, buttons, extra) {
    return new Promise(res => {
      const bg = document.createElement('div'); bg.className = 'mbg';
      const box = document.createElement('div'); box.className = 'mbox';
      const p = document.createElement('div'); p.className = 'msg'; p.textContent = msg; box.append(p);
      if (extra) box.append(extra);
      const row = document.createElement('div'); row.className = 'acts';
      const done = v => { bg.remove(); document.removeEventListener('keydown', key, true); res(v); };
      let def = null, esc = null;
      for (const b of buttons) {
        const el = document.createElement('button'); el.textContent = b.t; if (b.primary) { el.className = 'primary'; def = el; }
        el.onclick = () => done(b.v); row.append(el); if (b.cancel) esc = b;
      }
      const key = ev => { if (ev.key === 'Escape' && esc) { ev.preventDefault(); ev.stopPropagation(); done(esc.v); } else if (ev.key === 'Enter' && def && ev.target.tagName !== 'BUTTON') { ev.preventDefault(); ev.stopPropagation(); def.click(); } };
      document.addEventListener('keydown', key, true);
      box.append(row); bg.append(box); document.body.append(bg);
      setTimeout(() => { const i = box.querySelector('input'); (i || def || row.lastChild).focus(); }, 0);
    });
  }
  const fmtWhen = t => t ? new Date(t).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
  const fmtHour = t => t ? new Date(t).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).replace(',', ' às') : '';

  // ------------------------------------------------------------------ senha
  function askPass(msg) {
    const wrap = document.createElement('div');
    const mk = (label, type, val, ac) => { const l = document.createElement('div'); l.textContent = label; l.style.cssText = 'font-size:12px;opacity:.7;margin-bottom:4px'; const i = document.createElement('input'); i.type = type; i.value = val; i.autocomplete = ac; wrap.append(l, i); return i; };
    const iNome = mk('Seu nome (aparece no histórico de versões)', 'text', nome, 'name');
    const iPass = mk('Senha da 3C', 'password', '', 'current-password');
    setTimeout(() => (nome ? iPass : iNome).focus(), 10);
    return dialog(msg, [{ t: 'Cancelar', v: null, cancel: true }, { t: 'Entrar', v: 1, primary: true }], wrap).then(v => {
      if (v === null) return null;
      nome = iNome.value.trim().slice(0, 60); localStorage.setItem(NK, nome);
      return iPass.value;
    });
  }
  let asking = null;
  async function ensurePass(again) {
    if (senha && !again) return;
    if (asking) return asking;
    asking = (async () => {
      let msg = again ? 'Senha incorreta. Digite a senha da 3C para salvar:' : 'Para salvar alterações, digite a senha da 3C:';
      for (;;) {
        const v = await askPass(msg);
        if (v === null) throw new Error('é preciso a senha da 3C para salvar');
        const r = await fetchRetry(API + '/login', { method: 'POST', headers: { 'x-senha': v } });
        if (r.ok) { senha = v; localStorage.setItem(SK, v); return; }
        msg = r.status === 429 ? 'Muitas tentativas. Espere um minuto e tente de novo:' : 'Senha incorreta. Tente de novo:';
      }
    })().finally(() => { asking = null; });
    return asking;
  }
  // chamadas que gravam: pedem a senha, repetem se ela estiver errada e quando a conexão oscila
  async function send(url, opt) {
    await ensurePass();
    for (let i = 0; i < 3; i++) {
      const r = await fetchRetry(url, { ...opt, headers: { ...(opt.headers || {}), 'x-senha': senha } });
      if (r.status === 401) { senha = ''; localStorage.removeItem(SK); await ensurePass(true); continue; }
      return r;
    }
    throw new Error('senha não aceita');
  }
  const postJson = (path, body) => send(API + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

  // ------------------------------------------------------------------ bytes
  const hex = b => Array.from(new Uint8Array(b), x => x.toString(16).padStart(2, '0')).join('');
  const sha256 = async bytes => hex(await crypto.subtle.digest('SHA-256', bytes));
  async function pipe(bytes, stream) { return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer()); }
  const gzip = b => pipe(b, new CompressionStream('gzip'));
  const gunzip = b => pipe(b, new DecompressionStream('gzip'));
  const key = rel => rel.replace(/[^A-Za-z0-9._-]+/g, '__');
  const typeOf = rel => /\.png$/i.test(rel) ? 'image/png' : /\.jpe?g$/i.test(rel) ? 'image/jpeg' : /\.webp$/i.test(rel) ? 'image/webp' : /\.json$/i.test(rel) ? 'application/json' : 'application/octet-stream';
  const sameBytes = (a, b) => { if (a.length !== b.length) return false; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true; };

  // lê um arquivo salvo e confere tamanho e SHA-256 com o que foi registrado ao gravar
  async function blobBytes(rec, what) {
    for (let i = 0; i < 2; i++) {
      const r = await fetchRetry(API + '/blob/' + rec.id, i ? { cache: 'reload' } : undefined, { retry404: true });
      if (!r.ok) throw new Error(`não consegui ler ${what} do servidor (${r.status})`);
      const b = new Uint8Array(await r.arrayBuffer());
      if ((rec.size && b.length !== rec.size) || (rec.sha && (await sha256(b)) !== rec.sha)) continue;
      return b;
    }
    throw new Error(`${what} veio diferente do que foi gravado. Tente de novo em um minuto; se continuar, use Versões para abrir a versão anterior.`);
  }
  async function upload(bytes, type) {
    const sha = await sha256(bytes);
    const r = await send(API + '/blob', { method: 'POST', headers: { 'content-type': type, 'x-sha256': sha, 'x-size': String(bytes.length) }, body: bytes });
    if (!r.ok) throw new Error('o servidor não aceitou o arquivo: ' + (await errOf(r)).erro);
    const j = await r.json();
    return { id: j.id, size: bytes.length, sha };
  }

  // ------------------------------------------------------------------ estado no servidor
  async function loadState() {
    const r = await fetchRetry(API + '/estado', { cache: 'no-store' });
    if (!r.ok) throw new Error('não consegui falar com o servidor (' + r.status + ')');
    const s = await r.json();
    S.rev = s.rev; S.cur = s.cur; S.files = s.files || {};
  }
  async function stored(rel) { return rel === 'catalog.json' ? S.cur : S.files[key(rel)] || null; }

  // ------------------------------------------------------------------ conferência do catálogo antes de salvar
  async function validate(cat) {
    const ix = (await packIndex).files;
    const has = p => !!(ix[p] || S.files[key(p)]);
    const err = [];
    const add = m => { if (err.length < 8) err.push(m); };
    if (!cat || typeof cat !== 'object' || !Array.isArray(cat.sections) || !cat.sections.length) return { err: ['o catálogo ficou sem nenhuma linha'] };
    const images = cat.images || {}, objs = cat.objs || {}, syms = cat.symbols || {};
    let itens = 0;
    const usedImg = new Set();
    const photo = (ph, where) => { if (!ph || !images[ph.img]) add(`foto que não existe mais (${where})`); else usedImg.add(ph.img); };
    cat.sections.forEach((s, si) => {
      const nm = `linha ${si + 1}${s && s.title ? ' – ' + String(s.title).split('\n')[0] : ''}`;
      if (!s || !Array.isArray(s.cells)) { add(`${nm} está sem itens (estrutura com defeito)`); return; }
      const h = s.header || {};
      (h.photos || []).forEach(ph => photo(ph, nm + ', logo'));
      if (h.bg && h.bg.file && !has(h.bg.file)) add(`${nm}: fundo da página não encontrado`);
      s.cells.forEach((c, ci) => {
        const w = `${nm}, posição ${ci + 1}${c && c.code ? ' (' + c.code + ')' : ''}`;
        if (!c || typeof c.t !== 'string') { add(`${w}: retângulo com defeito`); return; }
        if (c.t === 'item') itens++;
        (c.photos || []).forEach(ph => photo(ph, w));
        (c.badges || []).forEach(b => { if (b && b.sym && !syms[b.sym]) add(`${w}: selo que não existe mais`); });
        if (c.sym && !syms[c.sym]) add(`${w}: desenho do título não existe mais`);
      });
    });
    const refs = new Set();
    for (const [k, im] of Object.entries(images)) {
      if (!im || typeof im !== 'object') { add('foto com defeito: ' + k); continue; }
      const nm = im.name || k;
      if (im.file) { if (!has(im.file)) add(`a foto ${nm} não chegou ao servidor`); else if (!ix[im.file]) refs.add(im.file); }
      if (im.preview && !has(im.preview)) add(`a miniatura da foto ${nm} não foi encontrada`);
      if (im.obj && !objs[im.obj]) add(`a foto ${nm} perdeu o arquivo original`);
    }
    for (const [k, o] of Object.entries(objs)) if (o && o.raw && !has(o.raw)) add('arquivo original não encontrado: ' + k);
    const ed = window.__cat;   // nº de páginas: o editor já calculou (o catálogo salvo é o que está na tela)
    const pages = ed && ed.cat && ed.pages && ed.cat.sections.length === cat.sections.length ? ed.pages.length : 0;
    return { err, refs: [...refs], resumo: { itens, linhas: cat.sections.length, paginas: pages } };
  }

  // ------------------------------------------------------------------ salvar o catálogo (nova versão)
  async function saveCatalog(bytes, nota) {
    let cat;
    try { cat = JSON.parse(new TextDecoder().decode(bytes)); } catch (e) { throw new Error('o catálogo ficou com defeito e não foi salvo (nada foi alterado no servidor)'); }
    const v = await validate(cat);
    if (v.err.length) throw new Error('Não salvei porque encontrei problemas (nada foi alterado no servidor):\n• ' + v.err.join('\n• '));
    const prev = S.cur && S.cur.resumo;
    if (prev && (v.resumo.itens < prev.itens * 0.9 || v.resumo.linhas < prev.linhas)) {
      const ok = await dialog(`Atenção: esta versão tem ${v.resumo.itens} itens em ${v.resumo.linhas} linhas. A versão salva tem ${prev.itens} itens em ${prev.linhas} linhas.\n\nSalvar assim mesmo? (A versão anterior continua guardada em Versões.)`,
        [{ t: 'Não salvar', v: false, cancel: true }, { t: 'Salvar assim', v: true, primary: true }]);
      if (!ok) throw new Error('não salvo');
    }
    const gz = await gzip(bytes);
    if (!sameBytes(await gunzip(gz), bytes)) throw new Error('falha ao compactar o catálogo; nada foi alterado');
    const up = await upload(gz, 'application/gzip');
    const commit = hex(crypto.getRandomValues(new Uint8Array(12)));
    let base = S.base;
    for (;;) {
      const r = await postJson('/salvar', { base, commit, id: up.id, size: up.size, sha: up.sha, enc: 'gzip', refs: v.refs, resumo: v.resumo, by: nome, nota: nota || '' });
      if (r.ok) { const j = await r.json(); S.rev = S.base = j.rev; S.cur = j.cur; return; }
      const e = await errOf(r);
      if (r.status === 409) {
        const quem = e.by ? e.by : 'Outra pessoa';
        const go = await dialog(`${quem} salvou uma versão nova ${fmtHour(e.at)}, depois que você abriu o catálogo.\n\nSe você gravar a sua, a versão de ${e.by || 'outra pessoa'} não se perde: fica guardada em Versões e pode ser restaurada.`,
          [{ t: 'Não salvar agora', v: false, cancel: true }, { t: 'Gravar a minha versão', v: true, primary: true }]);
        if (!go) throw new Error('não salvo. Suas alterações continuam aqui na tela.');
        base = e.rev; continue;
      }
      if (r.status === 422 && e.falta) throw new Error('Não salvei: estas fotos não chegaram ao servidor. Coloque-as de novo e salve:\n• ' + e.falta.slice(0, 8).join('\n• '));
      throw new Error('o servidor não aceitou: ' + e.erro);
    }
  }

  // ------------------------------------------------------------------ rascunho neste computador
  const IDB = new Promise(res => {
    try { const q = indexedDB.open('editores3c', 1); q.onupgradeneeded = () => q.result.createObjectStore('rascunhos'); q.onsuccess = () => res(q.result); q.onerror = () => res(null); }
    catch (e) { res(null); }
  });
  async function idb(mode, fn) {
    const db = await IDB; if (!db) return null;
    return new Promise(res => { try { const t = db.transaction('rascunhos', mode); const q = fn(t.objectStore('rascunhos')); t.oncomplete = () => res(q && q.result); t.onerror = t.onabort = () => res(null); } catch (e) { res(null); } });
  }
  const draftGet = () => idb('readonly', s => s.get(APP));
  const draftDel = () => idb('readwrite', s => s.delete(APP));
  let lastSnap = -1, snapping = false;
  async function snapshot() {
    const c = window.__cat;
    if (!WEB.dirty || !c || !c.cat || snapping || c.changes === lastSnap) return;
    snapping = true;
    try { const n = c.changes; await idb('readwrite', s => s.put({ at: Date.now(), base: S.base, json: JSON.stringify(c.cat) }, APP)); lastSnap = n; }
    finally { snapping = false; }
  }
  setInterval(snapshot, 10000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') snapshot(); });

  // ------------------------------------------------------------------ aviso quando outra pessoa salva
  let bar = null;
  function banner(text, action) {
    if (!bar) { bar = document.createElement('div'); bar.style.cssText = 'position:fixed;top:64px;left:50%;transform:translateX(-50%);z-index:80;background:#1b1b1f;border:1px solid #3a3a40;border-left:3px solid #ff6a13;color:#eee;padding:10px 14px;border-radius:3px;box-shadow:0 20px 50px rgba(0,0,0,.6);display:flex;gap:12px;align-items:center;font-size:13px'; document.body.append(bar); }
    bar.textContent = '';
    const t = document.createElement('span'); t.textContent = text; bar.append(t);
    if (action) { const b = document.createElement('button'); b.textContent = action.t; b.className = 'primary'; b.onclick = action.fn; bar.append(b); }
    const x = document.createElement('button'); x.textContent = '✕'; x.title = 'Fechar'; x.onclick = () => { bar.remove(); bar = null; }; bar.append(x);
  }
  async function watch() {
    if (document.visibilityState !== 'visible' || !window.__cat || !window.__cat.cat) return;
    try {
      const r = await fetch(API + '/rev', { cache: 'no-store' }); if (!r.ok) return;
      const s = await r.json();
      if (s.rev === S.base || s.rev === WEB.warned) return;
      WEB.warned = s.rev;
      const quem = s.by || 'Outra pessoa', q = fmtHour(s.at);
      if (WEB.dirty) banner(`${quem} salvou uma versão nova ${q}. Ao salvar, você vai escolher o que fazer; nada se perde.`);
      else banner(`${quem} salvou uma versão nova ${q}.`, { t: 'Abrir a versão nova', fn: async () => { bar && bar.remove(); bar = null; await window.__cat.reload(); } });
    } catch (e) { /* sem internet agora; tenta depois */ }
  }
  setInterval(watch, 45000);

  // ------------------------------------------------------------------ Versões (histórico com restaurar)
  async function showVersions() {
    const r = await fetchRetry(API + '/versoes', { cache: 'no-store' });
    if (!r.ok) { await dialog('Não consegui ler o histórico agora. Tente de novo em instantes.', [{ t: 'OK', v: 1, primary: true, cancel: true }]); return; }
    const { versoes } = await r.json();
    const list = document.createElement('div');
    list.style.cssText = 'max-height:52vh;overflow:auto;margin:-4px 0 14px;border-top:1px solid #333';
    if (!versoes.length) { list.textContent = 'Ainda não há versões salvas: o editor está no catálogo original.'; list.style.padding = '10px 0'; }
    let choice = null;
    const finish = v => { choice = v; list.closest('.mbox').querySelector('.acts button').click(); };
    for (const v of versoes) {
      const row = document.createElement('div'); row.style.cssText = 'display:flex;gap:10px;align-items:center;padding:8px 2px;border-bottom:1px solid #333;font-size:13px';
      const info = document.createElement('div'); info.style.flex = '1';
      const t1 = document.createElement('div'); t1.style.fontWeight = '600'; t1.textContent = `${fmtWhen(v.at)}${v.by ? ' · ' + v.by : ''}${v.rev === S.rev ? '  (atual)' : ''}`;
      const t2 = document.createElement('div'); t2.style.opacity = '.65';
      t2.textContent = [v.resumo ? `${v.resumo.itens} itens · ${v.resumo.linhas} linhas${v.resumo.paginas ? ' · ' + v.resumo.paginas + ' páginas' : ''}` : '', v.nota].filter(Boolean).join(' · ') || `versão ${v.rev}`;
      info.append(t1, t2); row.append(info);
      const bDl = document.createElement('button'); bDl.textContent = 'Baixar'; bDl.title = 'Baixa uma cópia desta versão (arquivo catalog.json)'; bDl.onclick = () => finish({ dl: v.rev }); row.append(bDl);
      if (v.rev !== S.rev) { const b = document.createElement('button'); b.textContent = 'Restaurar'; b.onclick = () => finish({ rest: v }); row.append(b); }
      list.append(row);
    }
    await dialog('Versões salvas (as mais recentes primeiro). Restaurar cria uma versão nova igual à escolhida; nenhuma versão é apagada.', [{ t: 'Fechar', v: null, cancel: true }], list);
    if (!choice) return;
    try {
      if (choice.dl) {
        const vr = await fetchRetry(API + '/versao/' + choice.dl, { cache: 'no-store' }); const rec = await vr.json();
        let b = await blobBytes(rec, 'a versão'); if (rec.enc === 'gzip') b = await gunzip(b);
        download(`${APP}_versao_${choice.dl}.json`, new Blob([b], { type: 'application/json' }));
        return;
      }
      const v = choice.rest;
      const msg = (WEB.dirty ? 'Você tem alterações não salvas, que serão descartadas.\n\n' : '') + `Restaurar a versão de ${fmtWhen(v.at)}${v.by ? ' (' + v.by + ')' : ''}? Ela vira a versão atual para todos; a atual continua guardada no histórico.`;
      if (!(await dialog(msg, [{ t: 'Cancelar', v: false, cancel: true }, { t: 'Restaurar', v: true, primary: true }]))) return;
      const rr = await postJson('/restaurar', { rev: v.rev, by: nome, commit: hex(crypto.getRandomValues(new Uint8Array(12))) });
      if (!rr.ok) throw new Error((await errOf(rr)).erro);
      await draftDel(); WEB.dirty = false;
      await window.__cat.reload();
    } catch (e) { await dialog('Não consegui: ' + e.message, [{ t: 'OK', v: 1, primary: true, cancel: true }]); }
  }
  function addButton() {
    const save = document.getElementById('bSave'); if (!save || document.getElementById('bVers')) return;
    const b = document.createElement('button'); b.id = 'bVers'; b.title = 'Versões salvas: ver, baixar ou restaurar';
    b.innerHTML = '<svg class="ico" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg><span>Versões</span>';
    b.addEventListener('click', showVersions);
    save.parentNode.insertBefore(b, save.nextSibling);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', addButton); else addButton();

  function download(filename, blob) {
    const u = URL.createObjectURL(blob); const a = document.createElement('a');
    a.href = u; a.download = filename; document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(u), 60000);
  }

  window.desk = {
    web: true,
    async dir() {
      await loadState();
      S.base = S.rev; WEB.draft = null; WEB.warned = 0;
      const d = await draftGet();
      if (d && d.json) {
        const ok = await dialog(`Encontrei alterações que não foram salvas neste computador (${fmtWhen(d.at)}).\n\nRecuperar essas alterações?`,
          [{ t: 'Descartar', v: false }, { t: 'Recuperar', v: true, primary: true }]);
        if (ok) { WEB.draft = new TextEncoder().encode(d.json); S.base = d.base || 0; }
        else await draftDel();
      }
      return 'nuvem';
    },
    // chamado pelo editor depois de abrir o catálogo; true = abriu um rascunho (fica como "não salvo")
    afterLoad() { const r = !!WEB.draft; WEB.draft = null; return r; },
    async read(rel) {
      if (rel === 'catalog.json' && WEB.draft) return WEB.draft;
      const st = await stored(rel);
      if (st && st.id) {
        const b = await blobBytes(st, rel === 'catalog.json' ? 'o catálogo salvo' : 'a foto ' + rel.split('/').pop());
        return st.enc === 'gzip' ? gunzip(b) : b;
      }
      if (rel === 'catalog.json') { const r = await fetchRetry('data/catalog.json'); return new Uint8Array(await r.arrayBuffer()); }
      const ix = (await packIndex).files[rel];
      if (!ix) throw new Error('arquivo não encontrado: ' + rel);
      return new Uint8Array((await pack(ix[0])).slice(ix[1], ix[1] + ix[2]));
    },
    async write(rel, data, nota) {
      if (/^backups\//.test(rel)) return true;   // na web o histórico fica no próprio servidor
      const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
      if (rel === 'catalog.json') { await saveCatalog(bytes, nota); await draftDel(); lastSnap = -1; return true; }
      // fotos: o nome já é o "DNA" do conteúdo; se já está no servidor, não envia de novo
      const k = key(rel), have = S.files[k];
      if (have && have.size === bytes.length) return true;
      const up = await upload(bytes, typeOf(rel));
      const rec = { id: up.id, path: rel, at: Date.now(), size: up.size, sha: up.sha };
      const r = await postJson('/arquivos', { files: { [k]: rec } });
      if (!r.ok) throw new Error('não consegui registrar a foto: ' + (await errOf(r)).erro);
      S.files[k] = rec;
      return true;
    },
    async mtime() { return 0; },   // a conferência de "outra pessoa salvou" é feita pelo servidor, na hora de gravar
    async savePdf(name, data) { download(name, new Blob([data], { type: 'application/pdf' })); return 'Downloads'; },
    async saveImages(files) {
      let n = 0;
      for (const f of files) {
        const base = String(f.name).replace(/[\\/:*?"<>|]+/g, '-').trim() || 'retangulo';
        download(base + '.png', new Blob([f.data], { type: 'image/png' })); n++;
        await new Promise(r => setTimeout(r, 250));   // o navegador bloqueia muitos downloads de uma vez
      }
      return n ? { count: n, dir: 'Downloads' } : null;
    },
    dirty(v) { WEB.dirty = !!v; if (!v) lastSnap = -1; },
    // recorte de fundo com IA, rodando no navegador
    async removeBg(rgba, w, h) {
      const ai = (await packIndex).ai;
      if (!ai) throw new Error('a IA não está disponível neste link');
      if (!WEB.worker) {
        WEB.worker = new Worker('bgworker-web.js', { type: 'module' }); WEB.wait = new Map(); WEB.seq = 0;
        WEB.worker.onmessage = e => {
          const m = e.data;
          if (m.progress) { const t = document.getElementById('progTxt'); if (t) t.textContent = m.progress; return; }
          const p = WEB.wait.get(m.id); if (!p) return; WEB.wait.delete(m.id);
          m.error ? p.rej(new Error(m.error)) : p.res(m.rgba);
        };
        WEB.worker.onerror = e => { for (const p of WEB.wait.values()) p.rej(new Error('a IA parou (' + (e.message || 'erro') + ')')); WEB.wait.clear(); WEB.worker = null; };
      }
      const id = ++WEB.seq;
      return new Promise((res, rej) => { WEB.wait.set(id, { res, rej }); WEB.worker.postMessage({ id, rgba, w, h, ai }); });
    },
    // traz para o link o catálogo de uma pasta do computador (catalog.json + fotos enviadas)
    async importFolder(fileList, onStep) {
      const files = Array.from(fileList);
      const rel = f => (f.webkitRelativePath || f.name).replace(/\\/g, '/');
      const cj = files.filter(f => /(^|\/)catalog\.json$/.test(rel(f))).sort((a, b) => rel(a).length - rel(b).length)[0];
      if (!cj) throw new Error('não achei o arquivo catalog.json nessa pasta');
      const root = rel(cj).slice(0, -'catalog.json'.length);
      let cat;
      try { cat = JSON.parse(await cj.text()); } catch (e) { throw new Error('o catalog.json dessa pasta está com defeito'); }
      const need = new Set(Object.values(cat.images || {}).filter(im => im.file).map(im => im.file));
      const byPath = new Map(files.map(f => [rel(f).slice(root.length), f]));
      const list = [...need].filter(p => byPath.has(p));
      await loadState();
      let i = 0;
      for (const p of list) { onStep && onStep(++i, list.length + 1); await this.write(p, new Uint8Array(await byPath.get(p).arrayBuffer())); }
      onStep && onStep(list.length + 1, list.length + 1);
      S.base = S.rev;   // trocar o catálogo é uma decisão explícita: parte da versão atual
      await this.write('catalog.json', new Uint8Array(await cj.arrayBuffer()), 'trazido do computador');
      return { fotos: list.length, faltando: need.size - list.length };
    },
  };
  window.addEventListener('beforeunload', ev => { if (WEB.dirty) { snapshot(); ev.preventDefault(); ev.returnValue = ''; } });
})();
