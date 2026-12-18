// Versão web publicada no Cloudflare: faz o papel do programa instalado (window.desk).
// - Catálogo original e fotos originais: arquivos do próprio site (data/...), em pacotes.
// - Catálogo salvo e fotos novas: guardados no servidor da 3C (api/...). Salvar pede a senha da empresa.
// - PDF e imagens: baixados pelo navegador.
(function () {
  const APP = location.pathname.split('/').filter(Boolean)[0] || 'catalogo';
  const API = '/api/' + APP;
  const WEB = {};
  const packIndex = fetch('data/packs.json').then(r => r.json());
  const packs = new Map();
  function pack(n) {
    if (!packs.has(n)) packs.set(n, packIndex.then(ix => fetch(ix.packs[n] || `data/pack${n}.zip`)).then(r => { if (!r.ok) throw new Error('pacote ' + n); return r.arrayBuffer(); }));
    return packs.get(n);
  }
  const SK = 'senha3c';
  let senha = localStorage.getItem(SK) || '';

  // janela de senha no mesmo estilo das outras caixas do editor
  function askPass(msg) {
    return new Promise(res => {
      const bg = document.createElement('div'); bg.className = 'mbg';
      const box = document.createElement('div'); box.className = 'mbox';
      const p = document.createElement('div'); p.className = 'msg'; p.textContent = msg; box.append(p);
      const inp = document.createElement('input'); inp.type = 'password'; inp.autocomplete = 'current-password'; box.append(inp);
      const row = document.createElement('div'); row.className = 'acts';
      const done = v => { bg.remove(); res(v); };
      const b1 = document.createElement('button'); b1.textContent = 'Cancelar'; b1.onclick = () => done(null);
      const b2 = document.createElement('button'); b2.textContent = 'Entrar'; b2.className = 'primary'; b2.onclick = () => done(inp.value);
      inp.addEventListener('keydown', ev => { if (ev.key === 'Enter') { ev.preventDefault(); b2.click(); } else if (ev.key === 'Escape') { ev.preventDefault(); b1.click(); } });
      row.append(b1, b2); box.append(row); bg.append(box); document.body.append(bg);
      setTimeout(() => inp.focus(), 0);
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
        const r = await fetch(API + '/login', { method: 'POST', headers: { 'x-senha': v } });
        if (r.ok) { senha = v; localStorage.setItem(SK, v); return; }
        msg = r.status === 429 ? 'Muitas tentativas. Espere um minuto e tente de novo:' : 'Senha incorreta. Tente de novo:';
      }
    })().finally(() => { asking = null; });
    return asking;
  }
  // chamadas que gravam: pedem a senha e repetem se ela estiver errada
  async function send(url, opt) {
    await ensurePass();
    for (let i = 0; i < 3; i++) {
      const r = await fetch(url, { ...opt, headers: { ...(opt.headers || {}), 'x-senha': senha } });
      if (r.status === 401) { senha = ''; localStorage.removeItem(SK); await ensurePass(true); continue; }
      if (!r.ok) throw new Error('o servidor não aceitou (' + r.status + ')');
      return r;
    }
    throw new Error('senha não aceita');
  }
  const db = {
    doc: p => ({
      get: async () => { const r = await fetch(API + '/doc/' + p, { cache: 'no-store' }); if (r.status === 204) return { exists: false, data: () => null }; if (!r.ok) throw new Error('não consegui ler do servidor (' + r.status + ')'); const d = await r.json(); return { exists: true, data: () => d }; },
      set: async v => { await send(API + '/doc/' + p, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(v) }); },
      delete: async () => { await send(API + '/doc/' + p, { method: 'DELETE' }); },
    }),
  };
  const assets = {
    upload: async b => { const r = await send(API + '/blob', { method: 'POST', headers: { 'content-type': b.type || 'application/octet-stream' }, body: b }); return r.json(); },
    delete: async id => { await send(API + '/blob/' + id, { method: 'DELETE' }); },
  };
  function download(filename, blob) {
    const u = URL.createObjectURL(blob); const a = document.createElement('a');
    a.href = u; a.download = filename; document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(u), 60000);
  }
  const key = rel => rel.replace(/[^A-Za-z0-9._-]+/g, '__');
  async function blobBytes(id) {
    const r = await fetch(API + '/blob/' + id); if (!r.ok) throw new Error('não consegui ler o arquivo salvo'); return new Uint8Array(await r.arrayBuffer());
  }
  // fotos novas salvas: um único índice (estado/arquivos) lido uma vez, em vez de uma consulta por foto
  let filesIx = null;
  function loadFiles(force) {
    if (!filesIx || force) filesIx = db.doc('estado/arquivos').get().then(s => (s.exists && s.data().map) || {});
    return filesIx;
  }
  async function stored(rel) {
    if (rel === 'catalog.json') { const s = await db.doc('estado/catalogo').get(); return s.exists ? s.data() : null; }
    return (await loadFiles())[key(rel)] || null;
  }
  const typeOf = rel => /\.png$/i.test(rel) ? 'image/png' : /\.jpe?g$/i.test(rel) ? 'image/jpeg' : /\.webp$/i.test(rel) ? 'image/webp' : /\.json$/i.test(rel) ? 'application/json' : 'application/octet-stream';

  window.desk = {
    web: true,
    async dir() { loadFiles(true); return 'nuvem'; },
    async read(rel) {
      const st = await stored(rel);
      if (st && st.id) return blobBytes(st.id);
      if (rel === 'catalog.json') { const r = await fetch('data/catalog.json'); return new Uint8Array(await r.arrayBuffer()); }
      const ix = (await packIndex).files[rel];
      if (!ix) throw new Error('arquivo não encontrado: ' + rel);
      return new Uint8Array((await pack(ix[0])).slice(ix[1], ix[1] + ix[2]));
    },
    async write(rel, data) {
      if (/^backups\//.test(rel)) return true;   // na web o histórico fica no próprio servidor
      const up = await assets.upload(new Blob([data], { type: typeOf(rel) }));
      const prev = rel === 'catalog.json' ? await stored(rel) : null;
      const rec = { id: up.id, path: rel, at: Date.now(), size: data.byteLength || data.length || 0 };
      if (rel === 'catalog.json') await db.doc('estado/catalogo').set(rec);
      else { const map = { ...(await loadFiles(true)), [key(rel)]: rec }; await db.doc('estado/arquivos').set({ map }); filesIx = Promise.resolve(map); }
      // cópias de segurança: guarda as 20 últimas versões do catálogo e apaga só as mais antigas
      if (prev && prev.id && prev.id !== up.id) {
        try {
          const hs = await db.doc('estado/historico').get();
          const list = (hs.exists && Array.isArray(hs.data().versoes) ? hs.data().versoes.slice() : []);
          list.push({ id: prev.id, at: prev.at || 0, size: prev.size || 0 });
          while (list.length > 20) { const old = list.shift(); try { await assets.delete(old.id); } catch (e) {} }
          await db.doc('estado/historico').set({ versoes: list });
        } catch (e) { console.warn('histórico', e); }
      }
      return true;
    },
    async mtime(rel) { const st = await stored(rel); return st ? st.at || 0 : 0; },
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
    dirty(v) { WEB.dirty = !!v; },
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
      const cat = JSON.parse(await cj.text());
      const need = new Set(Object.values(cat.images || {}).filter(im => im.file).map(im => im.file));
      const byPath = new Map(files.map(f => [rel(f).slice(root.length), f]));
      const list = [...need].filter(p => byPath.has(p));
      let i = 0;
      for (const p of list) { onStep && onStep(++i, list.length + 1); await this.write(p, new Uint8Array(await byPath.get(p).arrayBuffer())); }
      onStep && onStep(list.length + 1, list.length + 1);
      await this.write('catalog.json', new Uint8Array(await cj.arrayBuffer()));
      return { fotos: list.length, faltando: need.size - list.length };
    },
  };
  window.addEventListener('beforeunload', ev => { if (WEB.dirty) { ev.preventDefault(); ev.returnValue = ''; } });
})();
