/* Editor de Catálogo 3C — interface */
(function () {
  'use strict';
  const E = window.CatEngine;
  const NS = 'http://www.w3.org/2000/svg';
  const $ = s => document.querySelector(s);
  const el = (tag, attrs, ...kids) => {
    const e = document.createElement(tag);
    for (const k in attrs || {}) {
      if (k === 'on') for (const ev in attrs.on) e.addEventListener(ev, attrs.on[ev]);
      else if (k === 'html') e.innerHTML = attrs[k];
      else if (attrs[k] !== undefined && attrs[k] !== null && attrs[k] !== false) e.setAttribute(k, attrs[k]);
    }
    kids.flat().forEach(k => k != null && e.append(k.nodeType ? k : document.createTextNode(k)));
    return e;
  };
  const svgEl = (tag, attrs) => { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); return e; };

  // ------------------------------------------------------------------ estado
  let dir = null;          // pasta do catálogo (FileSystemDirectoryHandle)
  let cat = null;          // catálogo carregado
  let pages = [];          // paginação atual
  let measure = null;      // largura de texto (mesma do PDF)
  let fontBytes = null;
  let dirty = false;
  let sel = null;          // {s, i} célula selecionada
  let multi = [];          // seleção múltipla: chaves "s.i"
  let draft = null;        // item novo em preparação
  let inserting = false;   // aguardando clique para posicionar o rascunho
  let undoStack = [], redoStack = [];
  let zoom = 1;
  let photoSel = 0;        // foto ativa no painel
  const urlCache = new Map();
  const LANC = () => !!(cat && cat.template === 'lanc');
  const PHOTO_BOX_STD = { x0: 5, y0: 5, x1: 109, y1: 80 };   // área de foto dentro do retângulo (pt)
  const PHOTO_BOX_LANC = { x0: 8, y0: 18, x1: 104, y1: 91 };
  const BADGE_POS = [[4.93, 67.19], [19.35, 67.19], [33.77, 67.19]];

  function toast(msg, ms) {
    const t = $('#toast'); t.textContent = msg; t.style.display = 'block';
    clearTimeout(toast._t); toast._t = setTimeout(() => (t.style.display = 'none'), ms || 2600);
  }
  // caixas de diálogo dentro da página (prompt/confirm/alert nativos travam ou somem no programa instalado)
  function modal(msg, { input = null, ok = 'OK', cancel = 'Cancelar' } = {}) {
    return new Promise(res => {
      const bg = document.createElement('div');
      bg.className = 'mbg';
      const box = document.createElement('div'); box.className = 'mbox';
      const p = document.createElement('div'); p.className = 'msg'; p.textContent = msg; box.append(p);
      let inp = null;
      if (input !== null) { inp = document.createElement('input'); inp.type = 'text'; inp.value = input; box.append(inp); }
      const row = document.createElement('div'); row.className = 'acts';
      const done = v => { bg.remove(); document.removeEventListener('keydown', key, true); res(v); };
      const mk = (t, v, primary) => { const b = document.createElement('button'); b.textContent = t; if (primary) b.className = 'primary'; b.onclick = () => done(v()); row.append(b); return b; };
      if (cancel) mk(cancel, () => (input !== null ? null : false));
      const bOk = mk(ok, () => (input !== null ? inp.value : true), true);
      const key = ev => { if (ev.key === 'Escape' && cancel) { ev.preventDefault(); done(input !== null ? null : false); } else if (ev.key === 'Enter') { ev.preventDefault(); bOk.click(); } };
      document.addEventListener('keydown', key, true);
      box.append(row); bg.append(box); document.body.append(bg);
      setTimeout(() => (inp ? (inp.focus(), inp.select()) : bOk.focus()), 0);
    });
  }
  const askText = (msg, def) => modal(msg, { input: def || '' });
  const askYes = (msg, ok) => modal(msg, { ok: ok || 'Sim' });
  const tell = msg => modal(msg, { cancel: null });
  function setStatus(s) { $('#status').textContent = s || ''; }
  function countsStr() { return cat ? cat.sections.reduce((a, s) => a + s.cells.filter(c => c.t === 'item').length, 0) + ' itens  ·  ' + pages.length + ' páginas  ·  ' + cat.sections.length + ' linhas' : ''; }
  function setDirtyUi(v) { document.body.classList.toggle('dirty', !!v); }
  function todayStr() { const d = new Date(); return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`; }
  let changes = 0;   // conta as alterações: o salvamento sabe se algo mudou enquanto gravava
  function markDirty() {
    changes++;
    if (cat && cat.updated !== undefined && cat.updated !== todayStr()) { cat.updated = todayStr(); setTimeout(() => { refresh(true); }, 0); } if (window.desk) window.desk.dirty(true); dirty = true; $('#bSave').disabled = false; setDirtyUi(true); setStatus('Alterações não salvas  ·  ' + countsStr()); }

  // ------------------------------------------------------------------ arquivos
  async function fileHandle(path, create) {
    const parts = path.split('/');
    let d = dir;
    for (let i = 0; i < parts.length - 1; i++) d = await d.getDirectoryHandle(parts[i], { create: !!create });
    return d.getFileHandle(parts[parts.length - 1], { create: !!create });
  }
  const DEV = /[?&]dev\b/.test(location.search);
  const PROG = !!window.desk;   // programa instalado (Electron)
  const memFiles = new Map();
  async function readBytes(path) {
    if (PROG) return new Uint8Array(await window.desk.read(path));
    if (DEV) { if (memFiles.has(path)) return memFiles.get(path); const r = await fetch('data/' + path); if (!r.ok) throw new Error('404 ' + path); return new Uint8Array(await r.arrayBuffer()); } const f = await (await fileHandle(path)).getFile(); return new Uint8Array(await f.arrayBuffer()); }
  async function writeFile(path, data) {
    if (PROG) { await window.desk.write(path, typeof data === 'string' ? new TextEncoder().encode(data) : data); return; }
    if (DEV) { memFiles.set(path, typeof data === 'string' ? new TextEncoder().encode(data) : data); return; }
    const h = await fileHandle(path, true);
    const w = await h.createWritable(); await w.write(data); await w.close();
  }
  async function urlFor(path) {
    if (!path) return '';
    if (urlCache.has(path)) return urlCache.get(path);
    if (PROG) { const p = readBytes(path).then(b => URL.createObjectURL(new Blob([b]))).catch(() => ''); urlCache.set(path, p); return p; }
    if (DEV && !memFiles.has(path)) { const u = Promise.resolve('data/' + path); urlCache.set(path, u); return u; }
    if (DEV) { const u = Promise.resolve(URL.createObjectURL(new Blob([memFiles.get(path)]))); urlCache.set(path, u); return u; }
    const p = (async () => { try { const f = await (await fileHandle(path)).getFile(); return URL.createObjectURL(f); } catch (e) { return ''; } })();
    urlCache.set(path, p);
    return p;
  }

  // ------------------------------------------------------------------ abrir
  let loadedMtime = 0;
  async function openFolder(force) {
    if (PROG) {
      try { return await openProg(force); }
      catch (e) {
        console.error(e); setStatus('Não abriu');
        if (await askYes('Não consegui abrir o catálogo: ' + e.message + '\n\nVerifique a internet e tente de novo.', 'Tentar de novo')) return openFolder(force);
        return;
      }
    }
    return openLocal();
  }
  async function openProg(force) {
    {
      const d = await window.desk.dir(force === true);
      if (!d) { setStatus('Nenhuma pasta escolhida'); return; }
      if (dirty && !(await askYes('Há alterações não salvas. Trocar de pasta mesmo assim?'))) return;
      dir = d; urlCache.clear(); loadedMtime = await window.desk.mtime('catalog.json');
      await loadCatalog(); return;
    }
  }
  async function openLocal() {
    if (DEV) { dir = {}; return loadCatalog(); }
    if (!window.showDirectoryPicker) { alert('Este navegador não permite abrir pastas. Use o Google Chrome ou o Microsoft Edge no computador.'); return; }
    try { dir = await window.showDirectoryPicker({ id: 'catalogo3c', mode: 'readwrite' }); }
    catch (e) { return; }
    try { await dir.getFileHandle('catalog.json'); }
    catch (e) {
      // talvez tenham escolhido a pasta de cima
      try { dir = await dir.getDirectoryHandle('Catalogo_3C'); await dir.getFileHandle('catalog.json'); }
      catch (e2) { alert('Não encontrei o arquivo catalog.json nessa pasta. Escolha a pasta Catalogo_3C.'); dir = null; return; }
    }
    return loadCatalog();
  }
  async function loadCatalog() {
    setStatus('Carregando…');
    const txt = new TextDecoder().decode(await readBytes('catalog.json'));
    cat = JSON.parse(txt);
    cat.images = cat.images || {}; cat.symbols = cat.symbols || {}; cat.objs = cat.objs || {};
    await initFonts();
    buildSymbolDefs();
    $('#welcome').style.display = 'none';
    $('#brandName').textContent = LANC() ? 'Lançamentos 2026' : 'Catálogo de Produtos';
    ['#bPdf', '#search'].forEach(s => ($(s).disabled = false));
    dirty = false; $('#bSave').disabled = true; undoStack = []; redoStack = []; updUndo();
    refresh(true);
    showPanel();
    setDirtyUi(false); setStatus('Tudo salvo  ·  ' + countsStr());
    // versão web: se abriu um rascunho recuperado, ele fica como "não salvo" até a pessoa salvar
    if (PROG && window.desk.afterLoad && window.desk.afterLoad()) { markDirty(); setStatus('Alterações recuperadas, ainda não salvas  ·  ' + countsStr()); }
  }

  async function initFonts() {
    if (measure) return;
    const b64 = window.KANIT3C_B64;
    fontBytes = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
    const ff = new FontFace('Kanit3C', fontBytes.buffer.slice(0));
    await ff.load(); document.fonts.add(ff);
    const doc = await PDFLib.PDFDocument.create();
    doc.registerFontkit(window.fontkit);
    const f = await doc.embedFont(fontBytes, { subset: true });
    const cache = new Map();
    measure = (font, z, s) => {
      let w = cache.get(s);
      if (w === undefined) { w = f.widthOfTextAtSize(s, 1000); cache.set(s, w); }
      return w * z / 1000;
    };
  }

  function buildSymbolDefs() {
    const defs = $('#symdefs'); defs.innerHTML = '';
    for (const id in cat.symbols) defs.append(symbolG(id, 'sym-' + id));
  }
  function symbolG(id, domId) {
    const g = svgEl('g', domId ? { id: domId } : {});
    for (const p of cat.symbols[id].paths) g.append(svgEl('path', { d: p.d, fill: p.fill || '#000' }));
    return g;
  }

  // ------------------------------------------------------------------ renderização das páginas
  let observer = null;
  function refresh(full) {
    pages = E.paginate(cat);
    renderNav();
    const host = $('#pages');
    const W = cat.page.w * zoom * 1.3333, H = cat.page.h * zoom * 1.3333;
    if (!observer) observer = new IntersectionObserver(ents => ents.forEach(en => { if (en.isIntersecting) drawPage(en.target); }), { root: $('#view'), rootMargin: '900px 0px' });
    // ajusta quantidade de páginas
    while (host.children.length > pages.length) { observer.unobserve(host.lastChild); host.lastChild.remove(); }
    while (host.children.length < pages.length) {
      const d = el('div', { class: 'page' });
      d.append(el('div', { class: 'plabel' }));
      host.append(d); observer.observe(d);
    }
    [...host.children].forEach((d, i) => {
      d.style.width = W + 'px'; d.style.height = H + 'px';
      d.dataset.page = i;
      d.querySelector('.plabel').textContent = String(i + 1).padStart(2, '0');
      const sig = pageSignature(pages[i]);
      if (full || d.dataset.sig !== sig) { d.dataset.sig = sig; d.dataset.drawn = ''; if (isNearView(d)) drawPage(d); }
    });
  }
  function isNearView(d) {
    const v = $('#view').getBoundingClientRect(), r = d.getBoundingClientRect();
    return r.bottom > v.top - 900 && r.top < v.bottom + 900;
  }
  // assinatura: muda se qualquer célula da página muda (objetos são imutáveis)
  const objIds = new WeakMap(); let objSeq = 0;
  const oid = o => { if (!objIds.has(o)) objIds.set(o, ++objSeq); return objIds.get(o); };
  function pageSignature(p) {
    const sec = cat.sections[p.section];
    return [p.number, oid(sec.header || {}), sec.title, p.slots.map(s => oid(s.cell) + ':' + s.index).join(','), selKey(), (sel && sel.found) || ''].join('|');
  }
  const selKey = () => (sel ? sel.s + '.' + sel.i : '') + '|' + multi.join(',');
  const keyOf = p => p.s + '.' + p.i;
  const isSel = (s, i) => (sel && sel.s === s && sel.i === i) || multi.includes(s + '.' + i);

  async function drawPage(div) {
    if (div.dataset.drawn === '1') return;
    div.dataset.drawn = '1';
    const pi = +div.dataset.page, page = pages[pi];
    if (!page) return;
    const svg = svgEl('svg', { viewBox: `0 0 ${cat.page.w} ${cat.page.h}` });
    const ops = E.layoutPage(cat, page, measure);
    const jobs = [];
    for (const op of ops) {
      if (op.k === 'bg') {
        const node = svgEl('image', { x: 0, y: 0, width: cat.page.w, height: cat.page.h, preserveAspectRatio: 'none' });
        svg.append(node);
        jobs.push(urlFor(op.preview).then(u => node.setAttribute('href', u)));
      } else if (op.k === 'sym') {
        if (!cat.symbols[op.id]) continue;
        svg.append(svgEl('use', { href: '#sym-' + op.id, x: op.x, y: op.y }));
      } else if (op.k === 'img') {
        const im = cat.images[op.id]; if (!im) continue;
        const node = svgEl('image', { x: 0, y: 0, width: 1, height: 1, preserveAspectRatio: 'none', transform: `matrix(${op.m.join(' ')})` });
        svg.append(node);
        jobs.push(urlFor(im.preview || im.file).then(u => node.setAttribute('href', u)));
      } else if (op.k === 'text') svg.append(textNode(op));
    }
    // camadas clicáveis
    const g = cat.grid, per = g.cols * g.rows;
    const lastIdx = page.slots.length ? page.slots[page.slots.length - 1].index : -1;
    const isCover = !!cat.sections[page.section].cover;
    for (let pos = 0; pos < (isCover ? 0 : per); pos++) {
      const o = E.slotOrigin(cat, pos);
      const sl = page.slots[pos];
      const r = svgEl('rect', { x: o.x + 0.5, y: o.y + 0.5, width: g.dx - 1, height: g.dy - 1.2, rx: 9, class: 'slot' + (sl ? '' : ' empty') });
      r.dataset.s = page.section;
      r.dataset.i = sl ? sl.index : lastIdx + 1;
      r.dataset.has = sl ? '1' : '';
      if (sl && isSel(page.section, sl.index)) r.classList.add('sel');
      if (sl && sel && sel.found && sel.s === page.section && sel.i === sl.index) r.classList.add('found');
      svg.append(r);
    }
    if (sel && multi.length <= 1) addFreeHandles(svg, page);
    div.querySelector('svg') ? div.querySelector('svg').replaceWith(svg) : div.append(svg);
    await Promise.all(jobs);
  }

  // ---- fotos e selos livres dentro do retângulo selecionado
  function cellOrigin(page, sl) { const o = E.slotOrigin(cat, sl.pos); if (sl.cell.dy) o.y += sl.cell.dy; return o; }
  function addFreeHandles(svg, page) {
    const sl = page.slots.find(x => page.section === sel.s && x.index === sel.i);
    if (!sl || sl.cell.t !== 'item') return;
    const o = cellOrigin(page, sl), c = sl.cell, handles = [];
    (c.photos || []).forEach((p, k) => {
      const M = [p.m[0], p.m[1], p.m[2], p.m[3], p.m[4] + o.x, p.m[5] + o.y];
      const h = svgEl('rect', { x: 0, y: 0, width: 1, height: 1, transform: `matrix(${M.join(' ')})`, class: 'phit' });
      h.dataset.kind = 'photo'; h.dataset.k = k; svg.append(h);
      const cx = M[0] + M[2] + M[4], cy = M[1] + M[3] + M[5];
      const hd = svgEl('rect', { x: cx - 3, y: cy - 3, width: 6, height: 6, class: 'phandle' });
      hd.dataset.kind = 'scale'; hd.dataset.k = k; handles.push(hd);
      // alça de girar: acima do meio da borda de cima
      const tx = M[0] / 2 + M[4], ty = M[1] / 2 + M[5], L = Math.hypot(M[2], M[3]) || 1;
      const rx = tx - M[2] / L * 11, ry = ty - M[3] / L * 11;
      handles.push(svgEl('line', { x1: tx, y1: ty, x2: rx, y2: ry, class: 'prot-line' }));
      const hr = svgEl('circle', { cx: rx, cy: ry, r: 3.4, class: 'phandle prot' });
      hr.dataset.kind = 'rotate'; hr.dataset.k = k; handles.push(hr);
    });
    (c.badges || []).forEach((b, k) => {
      const s = cat.symbols[b.sym]; if (!s) return;
      const h = svgEl('rect', { x: o.x + b.x + s.bbox[0], y: o.y + b.y + s.bbox[1], width: s.bbox[2] - s.bbox[0], height: s.bbox[3] - s.bbox[1], class: 'phit' });
      h.dataset.kind = 'badge'; h.dataset.k = k; svg.append(h);
    });
    handles.forEach(h => svg.append(h));
  }
  function svgPoint(svg, ev) { const pt = svg.createSVGPoint(); pt.x = ev.clientX; pt.y = ev.clientY; return pt.matrixTransform(svg.getScreenCTM().inverse()); }
  let free = null;
  function startFree(ev, h) {
    const svg = h.ownerSVGElement, c = cellAt(sel); if (!c) return;
    const k = +h.dataset.k, kind = h.dataset.kind;
    const p0 = svgPoint(svg, ev);
    free = { svg, kind, k, p0, c, h };
    if (kind === 'badge') { const b = c.badges[k]; free.node = [...svg.querySelectorAll('use')].find(u => u.getAttribute('href') === '#sym-' + b.sym && Math.abs(+u.getAttribute('x') - (+h.getAttribute('x') - cat.symbols[b.sym].bbox[0])) < 0.01 && Math.abs(+u.getAttribute('y') - (+h.getAttribute('y') - cat.symbols[b.sym].bbox[1])) < 0.01); }
    else {
      const tr = svg.querySelector(`rect.phit[data-kind=photo][data-k="${k}"]`).getAttribute('transform');
      free.node = [...svg.querySelectorAll('image')].find(im => im.getAttribute('transform') === tr);
      free.hit = svg.querySelector(`rect.phit[data-kind=photo][data-k="${k}"]`);
      free.m = c.photos[k].m.slice();
    }
    ev.preventDefault(); ev.stopPropagation();
  }
  function rotatedAbout(m, deg) {
    const t = deg * Math.PI / 180, cs = Math.cos(t), sn = Math.sin(t);
    const cx = m[4] + (m[0] + m[2]) / 2, cy = m[5] + (m[1] + m[3]) / 2;
    const n = [cs * m[0] - sn * m[1], sn * m[0] + cs * m[1], cs * m[2] - sn * m[3], sn * m[2] + cs * m[3], 0, 0];
    n[4] = cx - (n[0] + n[2]) / 2; n[5] = cy - (n[1] + n[3]) / 2;
    return n.map(v => +v.toFixed(4));
  }
  function scaledAbout(m, s) {
    const cx = m[4] + (m[0] + m[2]) / 2, cy = m[5] + (m[1] + m[3]) / 2;
    const n = [m[0] * s, m[1] * s, m[2] * s, m[3] * s, 0, 0];
    n[4] = cx - (n[0] + n[2]) / 2; n[5] = cy - (n[1] + n[3]) / 2;
    return n.map(v => +v.toFixed(3));
  }
  function freeMove(ev) {
    const p = svgPoint(free.svg, ev), dx = p.x - free.p0.x, dy = p.y - free.p0.y;
    free.moved = Math.hypot(dx, dy) > 0.3;
    if (free.kind === 'badge') {
      const b = free.c.badges[free.k];
      free.res = { x: +(b.x + dx).toFixed(2), y: +(b.y + dy).toFixed(2) };
      if (free.node) { free.node.setAttribute('transform', `translate(${dx} ${dy})`); }
      free.h.setAttribute('transform', `translate(${dx} ${dy})`);
      return;
    }
    let m = free.m;
    if (free.kind === 'photo') m = [m[0], m[1], m[2], m[3], +(m[4] + dx).toFixed(3), +(m[5] + dy).toFixed(3)];
    else if (free.kind === 'rotate') {
      const o = free.hit.transform.baseVal.consolidate().matrix;
      const cx = free.cx0 !== undefined ? free.cx0 : (free.cx0 = o.e + (o.a + o.c) / 2);
      const cy = free.cy0 !== undefined ? free.cy0 : (free.cy0 = o.f + (o.b + o.d) / 2);
      let deg = (Math.atan2(p.y - cy, p.x - cx) - Math.atan2(free.p0.y - cy, free.p0.x - cx)) * 180 / Math.PI;
      if (ev.shiftKey) deg = Math.round(deg / 15) * 15;   // Shift: de 15 em 15 graus
      m = rotatedAbout(m, deg);
      setStatus('Girando ' + Math.round(deg) + '°');
    } else {
      const o = free.hit.transform.baseVal.consolidate().matrix;
      const cx = o.e + (o.a + o.c) / 2, cy = o.f + (o.b + o.d) / 2;
      const s = Math.max(0.1, Math.hypot(p.x - cx, p.y - cy) / Math.max(0.5, Math.hypot(free.p0.x - cx, free.p0.y - cy)));
      m = scaledAbout(m, s);
    }
    free.res = m;
    const off = [m[0], m[1], m[2], m[3], m[4] + (free.ox || 0), m[5]];
    const t0 = free.hit.getAttribute('data-t0') || free.hit.getAttribute('transform'); free.hit.setAttribute('data-t0', t0);
    const base = free.hit.transform.baseVal.consolidate().matrix;
    // origem da célula = transform original - m original
    const ox = (free.ox0 !== undefined) ? free.ox0 : (free.ox0 = base.e - free.m[4]);
    const oy = (free.oy0 !== undefined) ? free.oy0 : (free.oy0 = base.f - free.m[5]);
    const tr = `matrix(${m[0]} ${m[1]} ${m[2]} ${m[3]} ${m[4] + ox} ${m[5] + oy})`;
    if (free.node) free.node.setAttribute('transform', tr);
    free.hit.setAttribute('transform', tr);
  }
  function freeEnd() {
    const f = free; free = null;
    if (!f.moved || !f.res) return;
    editOpen = null;
    if (f.kind === 'badge') { const bs = f.c.badges.slice(); bs[f.k] = { ...bs[f.k], ...f.res }; updateCell(sel, { badges: bs }, { field: 'freebadge' }); }
    else { const ps = f.c.photos.slice(); ps[f.k] = { img: ps[f.k].img, m: f.res, ...(ps[f.k].logo ? { logo: true } : {}) }; updateCell(sel, { photos: ps }, { field: 'freephoto' }); photoSel = f.k; }
    editOpen = null; showPanel();
  }
  $('#pages').addEventListener('wheel', ev => {
    const h = ev.target.closest && ev.target.closest('rect.phit[data-kind=photo]'); if (!h) return;
    ev.preventDefault();
    const c = cellAt(sel), k = +h.dataset.k, ps = c.photos.slice();
    ps[k] = { img: ps[k].img, ...(ps[k].logo ? { logo: true } : {}), m: ev.shiftKey ? rotatedAbout(ps[k].m, ev.deltaY < 0 ? -5 : 5) : scaledAbout(ps[k].m, ev.deltaY < 0 ? 1.05 : 1 / 1.05) };
    updateCell(sel, { photos: ps }, { field: 'wheel' + k });
  }, { passive: false });

  function textNode(op) {
    const sx = op.sx || 1, sk = op.sk || 0, z = op.z;
    const t = svgEl('text', {
      transform: `matrix(${sx} 0 ${-sk} 1 ${op.x} ${op.y})`, 'font-family': 'Kanit3C', 'font-size': z, fill: op.c || '#000',
      'letter-spacing': (op.tc || 0) * z, style: 'white-space:pre;font-kerning:none',
    });
    if (op.tj) {
      let dx = 0;
      for (const it of op.tj) {
        if (typeof it === 'number') { dx += -it / 1000 * z; continue; }
        const ts = svgEl('tspan', dx ? { dx } : {}); ts.textContent = it; t.append(ts); dx = 0;
      }
    } else t.textContent = op.g || op.s;
    return t;
  }

  let navFirst = {};
  function renderNav() {
    const box = $('#secs'); box.innerHTML = '';
    const first = {};
    pages.forEach(p => { if (first[p.section] === undefined) first[p.section] = p.number; });
    navFirst = first;
    cat.sections.forEach((s, i) => {
      const n = s.cells.filter(c => c.t === 'item').length;
      box.append(el('div', { class: 'sec', 'data-i': i, title: n + ' itens', on: { click: () => scrollToPage(first[i] - 1) } },
        el('span', { class: 'pos' }, String(i + 1).padStart(2, '0')),
        el('span', { class: 'nm' }, s.title.replace(/^LINHA\s+/i, '')), el('small', {}, 'P' + String(first[i]).padStart(2, '0'))));
    });
    const add = el('div', { class: 'addsec' }, el('button', { on: { click: newSection } }, '+ Nova linha'));
    box.append(add);
    markNav();
  }
  // destaca na torre a linha que está na tela (ou a do retângulo selecionado)
  function markNav() {
    if (!cat) return;
    let cur = sel ? sel.s : -1;
    if (cur < 0) {
      const v = $('#view'); const kids = $('#pages').children; const mid = v.scrollTop + v.clientHeight * 0.35;
      let pi = 0; for (let k = 0; k < kids.length; k++) { if (kids[k].offsetTop <= mid) pi = k; else break; }
      cur = pages[pi] ? pages[pi].section : 0;
    }
    $('#secs').querySelectorAll('.sec').forEach(d => {
      const on = +d.dataset.i === cur; d.classList.toggle('cur', on);
      if (on && !markNav._lock) { const b = $('#nav'); if (d.offsetTop < b.scrollTop + 40 || d.offsetTop > b.scrollTop + b.clientHeight - 60) d.scrollIntoView({ block: 'nearest' }); }
    });
  }
  function scrollToPage(pi, cellPos) {
    const d = $('#pages').children[pi]; if (!d) return;
    const v = $('#view');
    let top = d.offsetTop - 12;
    if (cellPos !== undefined) {
      const o = E.slotOrigin(cat, cellPos);
      top = d.offsetTop + o.y * zoom * 1.3333 - 120;
    }
    v.scrollTo({ top, behavior: 'smooth' });
  }

  // ------------------------------------------------------------------ desfazer
  function snapshot() { return cat.sections.map(s => ({ ...s, cells: s.cells.slice() })); }
  function pushUndo() { undoStack.push(snapshot()); if (undoStack.length > 80) undoStack.shift(); redoStack = []; updUndo(); }
  function updUndo() { $('#bUndo').disabled = !undoStack.length; $('#bRedo').disabled = !redoStack.length; }
  function undo() { if (!undoStack.length) return; redoStack.push(snapshot()); cat.sections = undoStack.pop(); after(); }
  function redo() { if (!redoStack.length) return; undoStack.push(snapshot()); cat.sections = redoStack.pop(); after(); }
  function after() { updUndo(); markDirty(); if (sel && !cellAt(sel)) sel = null; refresh(); showPanel(); }
  const cellAt = p => p && cat.sections[p.s] && cat.sections[p.s].cells[p.i];

  // a partir de uma mudança de estrutura, as células passam a seguir a grade padrão
  function realign(s, from) {
    const cells = cat.sections[s].cells;
    for (let j = Math.max(0, from); j < cells.length; j++) if (cells[j].dy) { const c = { ...cells[j] }; delete c.dy; cells[j] = c; }
  }
  // mudar a estrutura de uma linha faz ela fluir continuamente (os espaços que sobravam no fim
  // das páginas do PDF original deixam de valer; quebras colocadas pelo usuário continuam)
  function setSectionCells(s, cells) { cat.sections[s] = { ...cat.sections[s], cells, flow: true }; }

  // ------------------------------------------------------------------ operações
  function insertCell(s, i, cell) {
    pushUndo();
    const cells = cat.sections[s].cells.slice();
    cells.splice(i, 0, cell);
    setSectionCells(s, cells); realign(s, i);
    sel = { s, i }; markDirty(); refresh(); showPanel();
  }
  function moveCell(from, to) {
    // to = {s, i}: o item arrastado fica exatamente na posição do retângulo de destino
    if (from.s === to.s && (to.i === from.i)) return;
    pushUndo();
    const src = cat.sections[from.s].cells.slice();
    const [cell] = src.splice(from.i, 1);
    setSectionCells(from.s, src);
    const dst = cat.sections[to.s].cells.slice();
    let i = to.i;
    if (from.s === to.s && from.i < to.i && !to.empty) i = to.i;      // destino já recuou uma casa com a remoção
    else if (from.s === to.s && from.i < to.i && to.empty) i = to.i - 1;
    dst.splice(i, 0, cell);
    setSectionCells(to.s, dst);
    realign(from.s, Math.min(from.i, from.s === to.s ? i : from.i)); if (to.s !== from.s) realign(to.s, i);
    sel = { s: to.s, i }; markDirty(); refresh(); showPanel();
  }
  function selList() { return multi.map(k => k.split('.').map(Number)).map(([s, i]) => ({ s, i })); }
  function deleteMany() {
    const list = selList(); if (!list.length) return;
    pushUndo();
    const bySec = {};
    list.forEach(p => (bySec[p.s] = bySec[p.s] || []).push(p.i));
    for (const s in bySec) {
      const kill = new Set(bySec[s]);
      setSectionCells(+s, cat.sections[s].cells.filter((_, i) => !kill.has(i)));
      realign(+s, Math.min(...bySec[s]));
    }
    sel = null; multi = []; markDirty(); refresh(); showPanel();
    toast(list.length + ' retângulos excluídos. Os seguintes subiram.');
  }
  function moveMany(to) {
    const list = selList().sort((a, b) => a.i - b.i);
    if (list.some(p => p.s !== list[0].s)) { toast('Para mover vários juntos, eles precisam estar na mesma linha (marca).'); return; }
    const s = list[0].s, idx = new Set(list.map(p => p.i));
    if (to.s === s && idx.has(to.i)) return;
    pushUndo();
    const src = cat.sections[s].cells;
    const moving = list.map(p => src[p.i]);
    const rest = src.filter((_, i) => !idx.has(i));
    setSectionCells(s, rest);
    let i = to.i;
    if (to.s === s) { const before = list.filter(p => p.i < to.i).length; i = to.i - before + (to.empty ? 0 : (before ? 1 : 0)); }
    const dst = cat.sections[to.s].cells.slice(); dst.splice(i, 0, ...moving); setSectionCells(to.s, dst);
    realign(s, Math.min(list[0].i, to.s === s ? i : list[0].i)); if (to.s !== s) realign(to.s, i);
    multi = moving.map((_, k) => to.s + '.' + (i + k)); sel = { s: to.s, i };
    markDirty(); refresh(); showPanel();
  }
  function insertMany(s, i, cells, msg) {
    pushUndo();
    const arr = cat.sections[s].cells.slice(); arr.splice(i, 0, ...cells);
    setSectionCells(s, arr); realign(s, i);
    sel = null; multi = []; markDirty(); refresh(); showPanel(); if (msg) toast(msg);
  }
  function selectRow(p) {
    const pg = pages.find(x => x.section === p.s && x.slots.some(sl => sl.index === p.i)); if (!pg) return;
    const pos = pg.slots.find(sl => sl.index === p.i).pos, row = Math.floor(pos / cat.grid.cols);
    multi = pg.slots.filter(sl => Math.floor(sl.pos / cat.grid.cols) === row).map(sl => p.s + '.' + sl.index);
    if (multi.length < 2) multi = [];
    refresh(); showPanel();
  }
  function compactSection(si) {
    const n = cat.sections[si].cells.filter(c => c.t === 'pagebreak' && !c.manual).length;
    if (!n) { toast('Esta linha já não tem espaços sobrando no fim das páginas.'); return; }
    pushUndo();
    setSectionCells(si, cat.sections[si].cells.filter(c => !(c.t === 'pagebreak' && !c.manual)));
    realign(si, 0); sel = null; multi = []; markDirty(); refresh(); showPanel();
    toast('Espaços no fim das páginas removidos: os itens subiram.');
  }
  function deleteCell(p) {
    pushUndo();
    const cells = cat.sections[p.s].cells.slice(); cells.splice(p.i, 1);
    setSectionCells(p.s, cells); realign(p.s, p.i);
    sel = null; markDirty(); refresh(); showPanel();
  }
  let editOpen = null; // coalesce undo while typing in the same cell
  function updateCell(p, patch, opts) {
    const key = p.s + '.' + p.i + '.' + (opts && opts.field);
    if (editOpen !== key) { pushUndo(); editOpen = key; }
    const c = { ...cellAt(p), ...patch };
    if (opts && opts.dropTxt) { c.txt = { ...(c.txt || {}) }; opts.dropTxt.forEach(k => delete c.txt[k]); }
    cat.sections[p.s].cells[p.i] = c;
    markDirty(); refresh();
  }

  // ------------------------------------------------------------------ mouse: clique, segurar e arrastar
  let press = null;
  $('#pages').addEventListener('pointerdown', ev => {
    if (ev.button !== 0) return;
    const fh = ev.target.closest && ev.target.closest('.phit, .phandle');
    if (fh && sel && !inserting) { startFree(ev, fh); return; }
    const r = ev.target.closest('.slot'); if (!r) return;
    const p = { s: +r.dataset.s, i: +r.dataset.i, has: !!r.dataset.has };
    press = { p, x: ev.clientX, y: ev.clientY, rect: r, drag: false, ctrl: ev.ctrlKey || ev.metaKey, shift: ev.shiftKey };
    if (p.has && !inserting) press.timer = setTimeout(() => startDrag(ev), 260);
  });
  window.addEventListener('pointermove', ev => {
    if (free) { freeMove(ev); return; }
    if (!press) return;
    if (!press.drag && press.p.has && !inserting && Math.hypot(ev.clientX - press.x, ev.clientY - press.y) > 7) startDrag(ev);
    if (press.drag) moveGhost(ev);
  });
  window.addEventListener('pointerup', ev => {
    if (free) { lastDragEnd = Date.now(); freeEnd(); return; }
    if (!press) return;
    clearTimeout(press.timer);
    const pr = press; press = null;
    if (pr.drag) { lastDragEnd = Date.now(); endDrag(ev, pr); return; }
    const r = ev.target.closest && ev.target.closest('.slot');
    if (!r || r !== pr.rect) return;
    if (inserting && draft) { placeDraft(pr.p); return; }
    if (pr.p.has && pr.ctrl) {
      const k = keyOf(pr.p);
      if (!multi.length && sel) multi = [keyOf(sel)];
      multi = multi.includes(k) ? multi.filter(x => x !== k) : multi.concat([k]);
      if (!multi.length) sel = null; else { const [s, i] = multi[multi.length - 1].split('.').map(Number); sel = { s, i }; }
      if (multi.length === 1) multi = [];
    } else if (pr.p.has && pr.shift && sel && sel.s === pr.p.s) {
      const a = Math.min(sel.i, pr.p.i), b = Math.max(sel.i, pr.p.i);
      multi = []; for (let j = a; j <= b; j++) if (cat.sections[sel.s].cells[j].t !== 'pagebreak') multi.push(sel.s + '.' + j);
    } else if (pr.p.has) { sel = { s: pr.p.s, i: pr.p.i }; multi = []; }
    else { sel = null; multi = []; }
    editOpen = null; photoSel = 0; refresh(); showPanel();
  });
  async function startDrag(ev) {
    if (!press || press.drag) return;
    press.drag = true;
    document.body.classList.add('dragging');
    press.rect.classList.add('dragsrc');
    const c = cellAt(press.p);
    const gh = $('#ghost'); gh.innerHTML = '';
    if (c.t === 'item' && c.photos && c.photos[0]) { const im = cat.images[c.photos[0].img]; const img = el('img'); urlFor(im.preview || im.file).then(u => (img.src = u)); gh.append(img); }
    gh.append(el('div', { style: 'font-weight:600' }, c.t === 'item' ? c.code : c.t === 'title' ? (c.text || '').split('\n').join(' ') : '(vazio)'));
    if (c.aplic) gh.append(el('div', {}, c.aplic.split('\n')[0]));
    gh.style.display = 'block';
    moveGhost(ev);
  }
  let dropRect = null;
  function moveGhost(ev) {
    const gh = $('#ghost'); gh.style.left = ev.clientX + 14 + 'px'; gh.style.top = ev.clientY + 10 + 'px';
    const t = document.elementFromPoint(ev.clientX, ev.clientY);
    const r = t && t.closest && t.closest('.slot');
    if (dropRect && dropRect !== r) dropRect.classList.remove('drop');
    dropRect = r; if (r) r.classList.add('drop');
    // rolagem automática perto das bordas
    const v = $('#view').getBoundingClientRect();
    if (ev.clientY < v.top + 50) $('#view').scrollBy(0, -24); else if (ev.clientY > v.bottom - 50) $('#view').scrollBy(0, 24);
  }
  function endDrag(ev, pr) {
    document.body.classList.remove('dragging');
    $('#ghost').style.display = 'none';
    pr.rect.classList.remove('dragsrc');
    if (dropRect) dropRect.classList.remove('drop');
    const r = dropRect; dropRect = null;
    if (!r) return;
    const to = { s: +r.dataset.s, i: +r.dataset.i, empty: !r.dataset.has };
    if (multi.length > 1 && multi.includes(keyOf(pr.p))) moveMany(to); else moveCell(pr.p, to);
  }

  // clique no vazio (fundo cinza, margens, cabeçalho/rodapé da página) tira a seleção
  let lastDragEnd = 0;
  $('#view').addEventListener('click', ev => {
    if (!cat || inserting || Date.now() - lastDragEnd < 300) return;
    if (ev.target.closest('.slot, .phit, .phandle')) return;
    if (!sel && !multi.length && !draft) return;
    sel = null; multi = []; draft = null; editOpen = null; refresh(); showPanel();
  });

  // ------------------------------------------------------------------ teclado
  window.addEventListener('keydown', ev => {
    const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName);
    if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 's') { ev.preventDefault(); save(); return; }
    if (typing) return;
    if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'z') { ev.preventDefault(); ev.shiftKey ? redo() : undo(); }
    else if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'y') { ev.preventDefault(); redo(); }
    else if (ev.key === 'Escape') { if (inserting) cancelInsert(); else if (sel || multi.length) { sel = null; multi = []; refresh(); showPanel(); } }
    else if (ev.key === 'Delete' && multi.length > 1) deleteMany();
    else if (ev.key === 'Delete' && sel) deleteCell(sel);
  });
  window.addEventListener('beforeunload', ev => { if (dirty && !PROG) { ev.preventDefault(); ev.returnValue = ''; } });

  // ------------------------------------------------------------------ painel direito
  function blankItem() { return { t: 'item', code: '', aplic: '', info: '', ref: '', photos: [], badges: [], txt: {} }; }

  function showPanel() {
    const P = $('#panel'); P.innerHTML = '';
    if (!cat) return;
    if (inserting && draft) {
      P.append(el('div', { class: 'banner' }, el('b', {}, 'Clique no retângulo onde o item novo deve entrar.'), el('br'),
        'Ele fica naquele lugar e o que estava lá anda uma casa. ', el('span', { class: 'kbd' }, 'Esc'), ' cancela.'));
      P.append(el('button', { on: { click: cancelInsert } }, 'Cancelar'));
      return;
    }
    if (draft) { (draft.t === 'title' ? titleForm : itemForm)(P, draft, true); return; }
    if (multi.length > 1) { multiPanel(P); return; }
    const c = cellAt(sel);
    if (!c) {
      P.append(el('h3', {}, 'Criar'));
      P.append(el('div', { class: 'row', style: 'margin-bottom:12px' },
        el('button', { class: 'primary', on: { click: () => { draft = blankItem(); showPanel(); } } }, '+ Criar novo item'),
        el('button', { class: 'dark', on: { click: () => { draft = { t: 'title', text: 'KIT\nNOVA\nCATEGORIA', txt: {} }; showPanel(); } } }, '+ Título de categoria')));
      P.append(el('div', { class: 'hint', html:
        '<b>Clique</b> num retângulo para editar.<br><b>Segure e arraste</b> para mudar de lugar: o item cai exatamente onde você soltar e os outros se ajustam.<br>' +
        '<span class="kbd">Del</span> exclui · <span class="kbd">Ctrl+Z</span> desfaz · <span class="kbd">Ctrl+S</span> salva' }));
      sectionBox(P, currentSectionIndex());
      return;
    }
    P.append(el('div', { class: 'row', style: 'margin-bottom:12px' },
      el('button', { class: 'primary', on: { click: () => { sel = null; editOpen = null; draft = blankItem(); refresh(); showPanel(); } } }, '+ Criar novo item'),
      el('button', { on: { click: () => { sel = null; editOpen = null; refresh(); showPanel(); } } }, '✕ Fechar')));
    if (c.t === 'item') itemForm(P, c, false);
    else if (c.t === 'title') titleForm(P, c, false);
    else {
      P.append(el('h3', {}, c.t === 'blank' ? 'Espaço vazio' : 'Quebra de página'));
      P.append(el('p', { class: 'hint' }, 'Este espaço fica em branco no catálogo. Exclua para os próximos itens subirem.'));
      P.append(cellActions(c));
    }
  }

  function multiPanel(P) {
    const list = selList().sort((a, b) => a.s - b.s || a.i - b.i);
    const first = list[0];
    P.append(el('h3', {}, list.length + ' retângulos selecionados'));
    P.append(el('div', { class: 'hint', html: 'Arraste qualquer um deles para mover o grupo inteiro.<br><span class="kbd">Ctrl</span>+clique adiciona ou tira, <span class="kbd">Shift</span>+clique seleciona um intervalo, <span class="kbd">Esc</span> limpa.' }));
    P.append(el('button', { class: 'primary', style: 'width:100%;margin:8px 0', title: 'Uma imagem PNG em alta para cada retângulo', on: { click: () => exportImages(list) }, html: `<svg class="ico" viewBox="0 0 24 24"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg><span>Salvar imagens (${list.length} arquivos, um por retângulo)</span>` }));
    P.append(el('div', { class: 'row' },
      el('button', { class: 'danger', on: { click: deleteMany } }, 'Excluir todos'),
      el('button', { on: { click: () => insertMany(first.s, first.i, Array.from({ length: cat.grid.cols }, () => ({ t: 'blank', manual: true })), 'Linha vazia inserida: tudo desceu uma linha.') } }, 'Pular uma linha antes'),
      el('button', { on: { click: () => insertMany(first.s, first.i, [{ t: 'pagebreak', manual: true }], 'Página nova começa aqui.') } }, 'Começar página nova antes'),
      el('button', { on: { click: () => { sel = null; multi = []; refresh(); showPanel(); } } }, 'Limpar seleção')));
  }

  function currentSectionIndex() {
    if (sel) return sel.s;
    const v = $('#view'); const kids = $('#pages').children;
    for (let i = 0; i < kids.length; i++) if (kids[i].offsetTop + kids[i].offsetHeight > v.scrollTop + 60) return pages[i] ? pages[i].section : 0;
    return 0;
  }

  function sectionBox(P, si) {
    const s = cat.sections[si]; if (!s) return;
    const box = el('div', { class: 'box' });
    box.append(el('h3', {}, 'Linha atual'));
    const inp = el('input', { type: 'text', value: s.title });
    inp.addEventListener('input', () => {
      if (editOpen !== 'sec' + si) { pushUndo(); editOpen = 'sec' + si; }
      cat.sections[si] = { ...cat.sections[si], title: inp.value }; markDirty(); refresh(); renderNav();
    });
    box.append(el('div', { class: 'field' }, el('label', {}, 'Título do cabeçalho'), inp));
    box.append(el('div', { class: 'hint' }, s.cells.filter(c => c.t === 'item').length + ' itens nesta linha.'));
    const hasLogo = !!(s.header && s.header.photos && s.header.photos.length);
    const fi = el('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', style: 'display:none' });
    fi.addEventListener('change', async () => {
      const f = fi.files[0]; if (!f) return;
      const key = await importPhoto(f), im = cat.images[key];
      const W = 64, H = 36, cx = 63, cy = 42, k = Math.min(W / im.w, H / im.h);
      const w = +(im.w * k).toFixed(3), h = +(im.h * k).toFixed(3);
      pushUndo();
      const hd = { ...(s.header || {}), photos: [{ img: key, m: [w, 0, 0, h, +(cx - w / 2).toFixed(2), +(cy - h / 2).toFixed(2)] }] };
      if (hd.sym === 'd5f5e6508214') { const o = cat.sections.find(x => x.header && x.header.photos && x.header.photos.length); if (o) hd.sym = o.header.sym; }
      cat.sections[si] = { ...cat.sections[si], header: hd }; markDirty(); refresh(); showPanel();
    });
    const move = d => {
      const j = si + d; if (j < 0 || j >= cat.sections.length) return;
      pushUndo(); const ss = cat.sections; [ss[si], ss[j]] = [ss[j], ss[si]];
      markDirty(); refresh(); renderNav(); showPanel();
      setTimeout(() => { const pg = pages.findIndex(p => p.section === j); if (pg >= 0) scrollToPage(pg); }, 50);
    };
    const del = async () => {
      const n = s.cells.filter(c => c.t === 'item').length;
      if (!(await askYes(`Excluir a linha "${s.title}"${n ? ` e os ${n} itens dela` : ''}? Dá para desfazer com Ctrl+Z.`, 'Excluir linha'))) return;
      pushUndo(); cat.sections.splice(si, 1); sel = null; markDirty(); refresh(); renderNav(); showPanel();
    };
    box.append(fi, el('div', { class: 'row', style: 'margin-top:8px;flex-wrap:wrap' },
      el('button', { on: { click: () => fi.click() } }, hasLogo ? 'Trocar logo' : '+ Colocar logo'),
      hasLogo ? el('button', { on: { click: () => { pushUndo(); cat.sections[si] = { ...s, header: { ...s.header, photos: [] } }; markDirty(); refresh(); showPanel(); } } }, 'Tirar logo') : null,
      el('button', { title: 'Mover a linha para antes', disabled: si === 0, on: { click: () => move(-1) } }, '↑ Subir'),
      el('button', { title: 'Mover a linha para depois', disabled: si === cat.sections.length - 1, on: { click: () => move(1) } }, '↓ Descer'),
      cat.sections.length > 1 ? el('button', { on: { click: del } }, 'Excluir linha') : null));

    P.append(box);
  }

  function field(label, value, onInput, opts) {
    opts = opts || {};
    const inp = opts.multi ? el('textarea', { rows: opts.rows || 2 }) : el('input', { type: 'text' });
    inp.value = value || '';
    inp.addEventListener('input', () => onInput(inp.value));
    return el('div', { class: 'field' }, el('label', {}, label, opts.hint ? el('span', {}, ' ' + opts.hint) : null), inp);
  }

  // tamanho da letra digitado (pt); vazio = automático
  function sizeSelect(c, key, apply, drop) {
    const cur = (c.fs && c.fs[key]) || '';
    const tl = c.txt && (c.txt[key] || (key === 'ref' && c.txt.ref));
    const now = tl && tl.length ? tl[tl.length - 1].z : null;
    const inp = el('input', { type: 'number', min: 2, max: 60, step: 0.25, style: 'width:70px', placeholder: now ? String(+now.toFixed(2)) : 'auto' });
    inp.value = cur;
    let t = 0;
    const go = () => { const v = parseFloat(String(inp.value).replace(',', '.')); apply({ fs: { ...(c.fs || {}), [key]: v > 0 ? v : undefined } }, drop || [key]); };
    inp.addEventListener('input', () => { clearTimeout(t); t = setTimeout(go, 250); });
    return el('div', { class: 'row', style: 'align-items:center;gap:6px;margin-top:6px;font-size:12px;color:var(--t3)' },
      el('span', {}, 'Tamanho da letra'), inp, el('span', {}, 'pt'),
      el('button', { style: 'padding:2px 8px', title: 'Voltar ao tamanho automático', on: { click: () => { inp.value = ''; go(); } } }, 'Auto'));
  }

  function itemForm(P, c, isDraft) {
    const p = sel;
    const apply = (patch, dropTxt) => {
      if (isDraft) { Object.assign(draft, patch); if (dropTxt) dropTxt.forEach(k => delete draft.txt[k]); renderDraftPreview(); return; }
      updateCell(p, patch, { dropTxt, field: Object.keys(patch).join() });
      c = cellAt(p);
    };
    P.append(el('h3', {}, isDraft ? 'Novo item' : 'Item ', isDraft ? null : el('small', {}, posLabel(p))));
    if (isDraft) P.append(el('div', { id: 'draftPrev', style: 'width:150px;margin:0 auto 10px' }));
    P.append(photoBox(c, apply, isDraft));
    if (LANC()) { const ct = field('Categoria (faixa de cima)', c.cat, v => apply({ cat: v }, ['cat']), { hint: '(ex.: COXIM INFERIOR DO CÂMBIO)' }); ct.append(sizeSelect(c, 'cat', apply)); P.append(ct); }
    const cd = field('Código', c.code, v => apply({ code: v }, ['code']), { multi: true, rows: 1, hint: '(ex.: 3C1936 / 3C1937; Enter = 2ª linha)' });
    cd.append(sizeSelect(c, 'code', apply)); P.append(cd);
    const rf = field('Cod/Ref Original', c.ref, v => apply({ ref: v }, ['ref', 'reflabel']), { multi: true, hint: '(um por linha; os colchetes entram sozinhos)' });
    rf.append(sizeSelect(c, 'ref', apply, ['ref', 'reflabel'])); P.append(rf);
    const ap = field('Aplicação', c.aplic, v => apply({ aplic: v }, ['aplic']), { multi: true, hint: '(Enter = quebra de linha)' });
    ap.append(sizeSelect(c, 'aplic', apply)); P.append(ap);
    const inf = field('Informações complementares', c.info, v => apply({ info: v }, ['info']), { multi: true, rows: 3 });
    inf.append(sizeSelect(c, 'info', apply)); P.append(inf);
    P.append(badgeBox(c, apply));
    if (isDraft) {
      P.append(el('div', { class: 'row' },
        el('button', { class: 'primary', on: { click: () => { inserting = true; document.body.classList.add('inserting'); showPanel(); } } }, 'Posicionar no catálogo →'),
        el('button', { on: { click: () => { draft = null; showPanel(); } } }, 'Descartar')));
      renderDraftPreview();
    } else P.append(cellActions(c));
  }

  function titleForm(P, c, isDraft) {
    const p = sel;
    P.append(el('h3', {}, 'Título de categoria'));
    if (isDraft) P.append(el('div', { id: 'draftPrev', style: 'width:150px;margin:0 auto 10px' }));
    P.append(field('Texto', c.text, v => {
      if (isDraft) { draft.text = v; draft.txt = {}; renderDraftPreview(); }
      else updateCell(p, { text: v }, { dropTxt: ['title'], field: 'text' });
    }, { multi: true, rows: 5, hint: '(uma palavra por linha, como no original)' }));
    P.append(sizeSelect(c, 'title', (patch, drop) => {
      if (isDraft) { Object.assign(draft, patch); draft.txt = {}; renderDraftPreview(); }
      else updateCell(p, patch, { dropTxt: drop, field: 'fs' });
    }, ['title']));
    if (isDraft) {
      P.append(el('div', { class: 'row' },
        el('button', { class: 'primary', on: { click: () => { inserting = true; document.body.classList.add('inserting'); showPanel(); } } }, 'Posicionar no catálogo →'),
        el('button', { on: { click: () => { draft = null; showPanel(); } } }, 'Descartar')));
      renderDraftPreview();
    } else P.append(cellActions(c));
  }

  function posLabel(p) {
    for (const pg of pages) { const sl = pg.slots.find(s => pg.section === p.s && s.index === p.i); if (sl) return `página ${pg.number}, posição ${sl.pos + 1}`; }
    return '';
  }

  // ---- imagem em alta de cada retângulo (para WhatsApp): um arquivo PNG por retângulo
  async function exportImages(list) {
    const items = list.map(p => cellAt(p)).filter(c => c && (c.t === 'item' || c.t === 'title'));
    if (!items.length) { toast('Selecione retângulos com item ou título.'); return; }
    const pr = $('#progress'); pr.style.display = 'flex';
    $('#progTxt').textContent = 'Preparando imagens…'; $('#progBar').style.width = '0';
    try {
      const bytes = await E.buildPdf(cat, { PDFLib: window.PDFLib, fontkit: window.fontkit, fontBytes, loadFile: p => readBytes(p), prepareUpload, cells: items });
      const lib = window.pdfjsLib;
      lib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
      const doc = await lib.getDocument({ data: bytes }).promise;
      const files = [], used = {};
      const scale = 1400 / cat.grid.dx;   // ~1400 px de largura
      for (let k = 0; k < items.length; k++) {
        $('#progTxt').textContent = `Imagem ${k + 1} de ${items.length}…`; $('#progBar').style.width = (100 * k / items.length) + '%';
        const page = await doc.getPage(k + 1);
        const vp = page.getViewport({ scale });
        const cv = document.createElement('canvas'); cv.width = Math.round(vp.width); cv.height = Math.round(vp.height);
        const cx = cv.getContext('2d'); cx.fillStyle = '#fff'; cx.fillRect(0, 0, cv.width, cv.height);
        await page.render({ canvasContext: cx, viewport: vp, background: 'white' }).promise;
        const blob = await new Promise(r => cv.toBlob(r, 'image/png'));
        const c = items[k];
        let name = (c.t === 'item' ? (c.code || '').split('\n')[0] : (c.text || '').replace(/\n/g, ' ')).trim() || 'retangulo';
        if (used[name]) name += ' (' + (++used[name]) + ')'; else used[name] = 1;
        files.push({ name, data: new Uint8Array(await blob.arrayBuffer()) });
      }
      pr.style.display = 'none';
      if (window.desk && window.desk.saveImages) {
        const r = await window.desk.saveImages(files);
        if (r) toast(`${r.count} ${r.count > 1 ? 'imagens salvas' : 'imagem salva'} em ${r.dir}`, 7000);
      } else files.forEach(f => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([f.data], { type: 'image/png' })); a.download = f.name + '.png'; a.click(); });
      return files;
    } catch (e) { pr.style.display = 'none'; console.error(e); tell('Não consegui gerar a imagem: ' + e.message); }
  }

  function cellActions(c) {
    const p = sel;
    const box = el('div', { class: 'box', style: 'margin-top:14px' });
    box.append(el('button', { class: 'primary', style: 'width:100%;margin-bottom:8px', title: 'Salva uma imagem em alta deste retângulo (PNG), boa para WhatsApp', on: { click: () => exportImages([p]) }, html: '<svg class="ico" viewBox="0 0 24 24"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg><span>Salvar imagem deste retângulo</span>' }));
    box.append(el('div', { class: 'row' },
      el('button', { on: { click: () => { const d = JSON.parse(JSON.stringify(c)); delete d.dy; insertCell(p.s, p.i + 1, d); } } }, 'Duplicar'),
      el('button', { on: { click: () => insertCell(p.s, p.i, { t: 'blank', manual: true }) } }, 'Espaço vazio antes'),
      el('button', { on: { click: () => insertCell(p.s, p.i, { t: 'pagebreak', manual: true }) } }, 'Começar página nova aqui'),
      el('button', { on: { click: () => selectRow(p) } }, 'Selecionar a linha toda'),
      el('button', { on: { click: () => insertMany(p.s, p.i, Array.from({ length: cat.grid.cols }, () => ({ t: 'blank', manual: true })), 'Linha vazia inserida: tudo desceu uma linha.') } }, 'Pular uma linha antes'),
      el('button', { class: 'danger', on: { click: () => deleteCell(p) } }, 'Excluir')));
    return box;
  }

  async function renderDraftPreview() {
    const box = $('#draftPrev'); if (!box || !draft) return;
    const g = cat.grid;
    const svg = svgEl('svg', { viewBox: `-2 -2 ${g.dx + 4} ${g.dy + 4}`, style: 'width:100%;display:block' });
    for (const op of E.layoutCell(draft, measure, cat)) {
      if (op.k === 'sym') { if (cat.symbols[op.id]) svg.append(svgEl('use', { href: '#sym-' + op.id, x: op.x, y: op.y })); }
      else if (op.k === 'img') {
        const im = cat.images[op.id]; if (!im) continue;
        const n = svgEl('image', { x: 0, y: 0, width: 1, height: 1, preserveAspectRatio: 'none', transform: `matrix(${op.m.join(' ')})` });
        urlFor(im.preview || im.file).then(u => n.setAttribute('href', u)); svg.append(n);
      } else if (op.k === 'text') svg.append(textNode(op));
    }
    box.innerHTML = ''; box.append(svg);
  }

  function placeDraft(p) {
    inserting = false; document.body.classList.remove('inserting');
    const c = draft; draft = null;
    insertCell(p.s, p.i, c);
    toast('Item inserido. Os seguintes andaram uma casa.');
  }
  function cancelInsert() { inserting = false; document.body.classList.remove('inserting'); showPanel(); }

  // ---------------- selos
  let badgeTypes = null;
  function getBadgeTypes() {
    if (badgeTypes) return badgeTypes;
    // um representante por tipo visual (cores na ordem dos desenhos)
    const groups = {};
    for (const id in cat.symbols) {
      const s = cat.symbols[id]; if (s.kind !== 'badge') continue;
      const key = s.paths.length + ':' + s.paths.slice(0, 4).map(p => p.fill).join(',');
      if (!groups[key] || groups[key].uses < s.uses) groups[key] = { id, uses: s.uses };
    }
    badgeTypes = Object.values(groups).sort((a, b) => b.uses - a.uses).map(g => g.id);
    return badgeTypes;
  }
  function badgeBox(c, apply) {
    const box = el('div', { class: 'field' }, el('label', {}, LANC() ? 'Logo da marca ' : 'Selos ', el('span', {}, '(clique para ligar/desligar)')));
    const row = el('div', { class: 'badges' });
    const has = id => (c.badges || []).some(b => sameBadge(b.sym, id));
    getBadgeTypes().forEach(id => {
      const s = cat.symbols[id];
      const sv = svgEl('svg', { viewBox: `${s.bbox[0] - .5} ${s.bbox[1] - .5} ${s.bbox[2] - s.bbox[0] + 1} ${s.bbox[3] - s.bbox[1] + 1}` });
      sv.append(svgEl('use', { href: '#sym-' + id }));
      const b = el('div', { class: 'badge' + (has(id) ? ' on' : '') }); b.append(sv);
      b.addEventListener('click', () => {
        let list = (c.badges || []).filter(x => !sameBadge(x.sym, id));
        if (!has(id)) list = list.concat([{ sym: id }]);
        if (LANC()) {   // logo da marca: canto de cima à direita, um embaixo do outro
          let y = 20;
          list = list.map(x => { const s = cat.symbols[x.sym], w = s.bbox[2] - s.bbox[0], h = s.bbox[3] - s.bbox[1]; const o = { sym: x.sym, x: +(126 - w).toFixed(2), y }; y += h + 3; return o; });
        } else list = list.map((x, i) => ({ sym: x.sym, x: BADGE_POS[Math.min(i, 2)][0], y: BADGE_POS[Math.min(i, 2)][1] }));
        apply({ badges: list });
        c = { ...c, badges: list };
        b.classList.toggle('on');
      });
      row.append(b);
    });
    // logos em imagem enviados pelo usuário (ficam guardados no catálogo para reusar)
    const hasLogo = key => (c.photos || []).some(p => p.logo && p.img === key);
    (cat.logos || []).forEach(key => {
      const im = cat.images[key]; if (!im) return;
      const img = el('img', { style: 'max-width:100%;max-height:100%' }); urlFor(im.preview || im.file).then(u => (img.src = u));
      const b = el('div', { class: 'badge' + (hasLogo(key) ? ' on' : ''), title: 'Logo enviado' }, img);
      b.addEventListener('click', () => {
        let ps = (c.photos || []).slice();
        if (hasLogo(key)) ps = ps.filter(p => !(p.logo && p.img === key));
        else ps.push({ img: key, logo: true, m: logoMatrix(c, key) });
        apply({ photos: ps }); c = { ...c, photos: ps };
        b.classList.toggle('on');
      });
      row.append(b);
    });
    const fi = el('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', style: 'display:none' });
    fi.addEventListener('change', async () => {
      const f = fi.files[0]; if (!f) return;
      const key = await importPhoto(f);
      cat.logos = (cat.logos || []).concat([key]); markDirty();
      const ps = (c.photos || []).concat([{ img: key, logo: true, m: logoMatrix(c, key) }]);
      apply({ photos: ps }); c = { ...c, photos: ps };
      photoSel = ps.length - 1;
      toast('Logo adicionado e guardado para os próximos itens. Se ele tiver fundo, use "Remover fundo" nas fotos.', 6000);
      refreshPanelSoon();
    });
    row.append(el('div', { class: 'badge', title: 'Enviar um logo (PNG, JPG)', style: 'display:flex;align-items:center;justify-content:center;font-weight:600;font-size:12px', on: { click: () => fi.click() } }, '+ Logo'), fi);
    box.append(row);
    return box;
  }
  // posição inicial de um logo em imagem: onde ficam os selos/logos do modelo
  function logoMatrix(c, key) {
    const im = cat.images[key] || { w: 1, h: 1 }, ar = (im.w || 1) / (im.h || 1);
    const nb = (c.badges || []).length + (c.photos || []).filter(p => p.logo).length;
    if (LANC()) {
      let h = 18, w = h * ar; if (w > 30) { w = 30; h = w / ar; }
      return [+w.toFixed(3), 0, 0, +h.toFixed(3), +(126 - w).toFixed(2), +(20 + nb * 21).toFixed(2)];
    }
    let h = 13.5, w = h * ar; if (w > 26) { w = 26; h = w / ar; }
    const x = nb === 0 ? 4.93 : 4.93 + nb * 15;
    return [+w.toFixed(3), 0, 0, +h.toFixed(3), +x.toFixed(2), +(67.19 + (13.5 - h) / 2).toFixed(2)];
  }
  function sameBadge(a, b) {
    if (a === b) return true;
    const A = cat.symbols[a], B = cat.symbols[b]; if (!A || !B) return false;
    return A.paths.length === B.paths.length && A.paths.slice(0, 4).map(p => p.fill).join() === B.paths.slice(0, 4).map(p => p.fill).join();
  }

  // ---------------- fotos
  function photoBox(c, apply, isDraft) {
    const box = el('div', { class: 'field' });
    box.append(el('label', {}, 'Fotos ', el('span', {}, '(PNG sem fundo ou JPG)')));
    const grid = el('div', { class: 'photos' });
    (c.photos || []).forEach((ph, k) => {
      const im = cat.images[ph.img] || {};
      const img = el('img'); urlFor(im.preview || im.file).then(u => (img.src = u));
      const d = el('div', { class: 'photo' + (k === photoSel ? ' on' : ''), title: ph.logo ? 'Logo' : '' }, img, ph.logo ? el('span', { style: 'position:absolute;left:4px;bottom:4px;font-size:9.5px;background:var(--o);color:#fff;padding:0 5px;border-radius:2px;font-family:var(--head);font-style:italic;text-transform:uppercase;letter-spacing:.06em' }, 'logo') : null,
        el('button', { class: 'x', title: 'Remover', on: { click: e => { e.stopPropagation(); const ps = c.photos.slice(); ps.splice(k, 1); photoSel = 0; apply({ photos: ps }); refreshPanelSoon(); } } }, '×'));
      d.addEventListener('click', () => { photoSel = k; refreshPanelSoon(); });
      grid.append(d);
    });
    const fi = el('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', multiple: true, style: 'display:none' });
    fi.addEventListener('change', async () => {
      const added = [];
      for (const f of fi.files) added.push(await importPhoto(f));
      const ps = (c.photos || []).concat(added.map(id => ({ img: id, m: [1, 0, 0, 1, 0, 0] })));
      apply({ photos: autoArrange(ps) });
      photoSel = ps.length - 1; refreshPanelSoon();
    });
    grid.append(el('div', { class: 'photo', style: 'display:flex;align-items:center;justify-content:center;min-height:76px;font-weight:600', on: { click: () => fi.click() } }, '+ Foto'));
    box.append(grid, fi);
    const ph = (c.photos || [])[photoSel];
    if (ph) {
      const adj = { s: 100, dx: 0, dy: 0, r: 0, ...(ph.adj || {}) };
      const setAdj = (k, v) => {
        const a = { ...adj, [k]: v };
        const ps = c.photos.slice();
        const base = ph.m0 || ph.m;
        ps[photoSel] = { ...ph, m0: base, adj: a, m: adjusted(base, a) };
        apply({ photos: ps });
        c = { ...c, photos: ps };
      };
      const tolSel = el('select', { style: 'width:auto', title: 'Como tirar o fundo' },
        AI_BG ? el('option', { value: 'ia', selected: 'selected' }, 'Inteligente (IA)') : null,
        el('option', { value: 28 }, AI_BG ? 'Fundo liso: suave' : 'Suave'), el('option', { value: 48, ...(AI_BG ? {} : { selected: 'selected' }) }, AI_BG ? 'Fundo liso: normal' : 'Normal'), el('option', { value: 75 }, AI_BG ? 'Fundo liso: forte' : 'Forte'));
      const turnPhoto = deg => {
        if (deg === null) deg = -Math.atan2(ph.m[1], ph.m[0]) * 180 / Math.PI;
        const ps = c.photos.slice();
        ps[photoSel] = { img: ph.img, m: rotatedAbout(ph.m, deg), ...(ph.logo ? { logo: true } : {}) };
        apply({ photos: ps }); refreshPanelSoon();
      };
      const sl = (label, k, min, max) => {
        const r = el('input', { type: 'range', min, max, step: k === 'dx' || k === 'dy' ? 0.5 : 1, value: adj[k] });
        const out = el('span', {}, String(adj[k]));
        r.addEventListener('input', () => { out.textContent = r.value; adj[k] = +r.value; setAdj(k, +r.value); });
        return el('div', { class: 'slider' }, el('span', {}, label), r, out);
      };
      box.append(el('div', { class: 'box', style: 'margin-top:6px' },
        el('div', { class: 'hint', style: 'margin:0 0 4px' }, 'Na página: arraste a foto para mover, puxe o quadradinho laranja ou use a rodinha do mouse para mudar o tamanho, e puxe a bolinha laranja (ou Shift + rodinha) para girar. Selos também podem ser arrastados. Ou ajuste aqui:'),
        sl('Tamanho %', 's', 20, 250), sl('Horizontal', 'dx', -60, 60), sl('Vertical', 'dy', -50, 50), sl('Girar °', 'r', -180, 180),
        el('div', { class: 'row', style: 'margin-top:4px;align-items:center' },
          el('button', { class: 'primary', title: AI_BG ? 'Recorta o produto com inteligência artificial (funciona com sombra, degradê, furos e fundo de qualquer cor)' : 'Tira o fundo liso (branco, cinza ou de uma cor só) em volta do produto', on: { click: async ev => {
            const b = ev.currentTarget; b.disabled = true; b.textContent = 'Removendo…';
            const ai = tolSel.value === 'ia', pr = $('#progress');
            if (ai) { pr.style.display = 'flex'; $('#progTxt').textContent = 'Recortando o produto com IA…'; $('#progBar').style.width = '100%'; pr.classList.add('busy'); }
            try {
              const key = await removeBackground(ph.img, ai ? 'ia' : +tolSel.value);
              const cr = cat.images[key].crop, m = ph.m, sw = cr.x1 - cr.x0, sh = cr.y1 - cr.y0;
              const nm = [m[0] * sw, m[1] * sw, m[2] * sh, m[3] * sh, m[4] + m[0] * cr.x0 + m[2] * cr.y0, m[5] + m[1] * cr.x0 + m[3] * cr.y0].map(v => +v.toFixed(4));
              const ps = c.photos.slice(); ps[photoSel] = { img: key, m: nm, ...(ph.logo ? { logo: true } : {}) }; apply({ photos: ps });
              if (ph.logo) { cat.logos = (cat.logos || []).map(x => (x === ph.img ? key : x)); }
              toast(ai ? 'Fundo removido com IA. Se não gostou, desfaça com Ctrl+Z.' : 'Fundo removido. Se cortou parte do produto, desfaça (Ctrl+Z) e tente com "Suave".', 6000);
            } catch (e) { tell('Não consegui remover o fundo: ' + e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')); }
            pr.style.display = 'none'; pr.classList.remove('busy');
            refreshPanelSoon();
          } } }, 'Remover fundo'), tolSel),
        el('div', { class: 'row', style: 'margin-top:4px' },
          el('button', { title: 'Girar 90° para a esquerda', on: { click: () => turnPhoto(-90) } }, '↺ 90°'),
          el('button', { title: 'Girar 90° para a direita', on: { click: () => turnPhoto(90) } }, '↻ 90°'),
          el('button', { title: 'Voltar a foto para reta', on: { click: () => turnPhoto(null) } }, 'Endireitar')),
        el('div', { class: 'row', style: 'margin-top:4px' },
          el('button', { on: { click: () => { const ps = autoArrange(c.photos.map(p => ({ img: p.img, m: p.m, ...(p.logo ? { logo: true } : {}) }))); apply({ photos: ps }); refreshPanelSoon(); } } }, 'Organizar fotos automaticamente'))));
    }
    return box;
  }
  let _rp = 0;
  function refreshPanelSoon() { clearTimeout(_rp); _rp = setTimeout(showPanel, 10); }

  function adjusted(m, a) {
    const s = a.s / 100;
    // escala em torno do centro da foto e desloca
    const cx = m[4] + (m[0] + m[2]) / 2, cy = m[5] + (m[1] + m[3]) / 2;
    const n = [m[0] * s, m[1] * s, m[2] * s, m[3] * s, 0, 0];
    n[4] = cx - (n[0] + n[2]) / 2 + a.dx; n[5] = cy - (n[1] + n[3]) / 2 + a.dy;
    return a.r ? rotatedAbout(n, a.r) : n.map(v => +v.toFixed(3));
  }

  // distribui as fotos na área de foto do retângulo, mantendo a proporção
  function autoArrange(all) {
    const ps = all.filter(p => !p.logo), logos = all.filter(p => p.logo);
    return arrangePhotos(ps).concat(logos);
  }
  function arrangePhotos(ps) {
    const n = ps.length; if (!n) return ps;
    const B = LANC() ? PHOTO_BOX_LANC : PHOTO_BOX_STD, W = B.x1 - B.x0, H = B.y1 - B.y0;
    const cols = n === 1 ? 1 : n <= 4 ? 2 : 3, rows = Math.ceil(n / cols);
    const cw = W / cols, ch = H / rows, pad = 2;
    return ps.map((p, k) => {
      const im = cat.images[p.img] || { w: 1, h: 1 };
      const ar = (im.w || 1) / (im.h || 1);
      let w = cw - pad * 2, h = w / ar;
      if (h > ch - pad * 2) { h = ch - pad * 2; w = h * ar; }
      const col = k % cols, row = Math.floor(k / cols);
      const x = B.x0 + col * cw + (cw - w) / 2, y = B.y0 + row * ch + (ch - h) / 2;
      return { img: p.img, m: [+w.toFixed(3), 0, 0, +h.toFixed(3), +x.toFixed(3), +y.toFixed(3)] };
    });
  }

  // Remove o fundo liso: parte das bordas e apaga a cor do fundo enquanto ela continuar parecida
  const AI_BG = !!(window.desk && window.desk.removeBg);
  async function removeBackground(key, mode) {
    const im = cat.images[key];
    if (!im) throw new Error('foto não encontrada');
    let bytes;
    if (im.file) bytes = await readBytes(im.file);
    else {  // foto que veio do PDF original: usa a imagem completa decodificada pelo navegador via prévia não serve; monta do objeto
      throw new Error('esta foto veio do catálogo original; envie a foto de novo para remover o fundo');
    }
    const bmp = await createImageBitmap(new Blob([bytes]));
    let W = bmp.width, H = bmp.height;
    if (mode === 'ia') { const k = Math.min(1, 2400 / Math.max(W, H)); W = Math.max(1, Math.round(W * k)); H = Math.max(1, Math.round(H * k)); }
    const cv = new OffscreenCanvas(W, H), cx = cv.getContext('2d');
    cx.imageSmoothingQuality = 'high';
    cx.drawImage(bmp, 0, 0, W, H); bmp.close && bmp.close();
    const id = cx.getImageData(0, 0, W, H), d = id.data, N = W * H;
    const out = mode === 'ia' ? new Uint8ClampedArray(await window.desk.removeBg(d, W, H)) : floodCut(d, W, H, +mode);
    // corta a sobra transparente em volta
    let x0 = W, y0 = H, x1 = -1, y1 = -1;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (out[(y * W + x) * 4 + 3] > 8) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    if (x1 < 0) throw new Error(mode === 'ia' ? 'não encontrei nenhum produto na foto' : 'o fundo e o produto têm a mesma cor; tente "Suave"');
    cx.putImageData(new ImageData(out, W, H), 0, 0);
    const cw = x1 - x0 + 1, ch = y1 - y0 + 1;
    const cv2 = new OffscreenCanvas(cw, ch); cv2.getContext('2d').drawImage(cv, x0, y0, cw, ch, 0, 0, cw, ch);
    const blob = await cv2.convertToBlob({ type: 'image/png' });
    const nk = await importPhoto(new File([blob], (im.name || 'foto').replace(/\.[^.]+$/, '') + '_sem_fundo.png', { type: 'image/png' }));
    cat.images[nk].crop = { x0: x0 / W, y0: y0 / H, x1: (x1 + 1) / W, y1: (y1 + 1) / H };
    if (im.name) cat.images[nk].name = im.name.replace(/\.[^.]+$/, '') + '_sem_fundo.png';
    return nk;
  }

  // método antigo: tira fundo liso de uma cor só, a partir das bordas da foto
  function floodCut(d, W, H, tol) {
    const N = W * H;
    // cor do fundo: mediana das bordas (só pixels opacos)
    const rs = [], gs = [], bs = [];
    const take = i => { if (d[i * 4 + 3] > 200) { rs.push(d[i * 4]); gs.push(d[i * 4 + 1]); bs.push(d[i * 4 + 2]); } };
    for (let x = 0; x < W; x++) { take(x); take((H - 1) * W + x); }
    for (let y = 0; y < H; y++) { take(y * W); take(y * W + W - 1); }
    if (!rs.length) throw new Error('a foto já não tem fundo');
    const med = v => v.sort((p, q) => p - q)[v.length >> 1];
    const R = med(rs), G = med(gs), B = med(bs);
    const dist = i => { const r = d[i * 4] - R, g = d[i * 4 + 1] - G, b = d[i * 4 + 2] - B; return Math.sqrt(r * r + g * g + b * b); };
    const bg = new Uint8Array(N), q = new Int32Array(N); let qh = 0, qt = 0;
    const push = i => { if (!bg[i] && (d[i * 4 + 3] < 20 || dist(i) <= tol)) { bg[i] = 1; q[qt++] = i; } };
    for (let x = 0; x < W; x++) { push(x); push((H - 1) * W + x); }
    for (let y = 0; y < H; y++) { push(y * W); push(y * W + W - 1); }
    while (qh < qt) {
      const i = q[qh++], x = i % W, y = (i / W) | 0;
      if (x > 0) push(i - 1); if (x < W - 1) push(i + 1); if (y > 0) push(i - W); if (y < H - 1) push(i + W);
    }
    // borda suave: pixels do produto encostados no fundo ficam meio transparentes conforme a semelhança com o fundo
    const out = new Uint8ClampedArray(d);
    for (let i = 0; i < N; i++) {
      if (bg[i]) { out[i * 4 + 3] = 0; continue; }
      const x = i % W, y = (i / W) | 0;
      const nearBg = (x > 0 && bg[i - 1]) || (x < W - 1 && bg[i + 1]) || (y > 0 && bg[i - W]) || (y < H - 1 && bg[i + W]);
      if (nearBg) { const t = Math.min(1, Math.max(0, (dist(i) - tol) / (tol * 1.5))); out[i * 4 + 3] = Math.round(d[i * 4 + 3] * (0.35 + 0.65 * t)); }
    }
    return out;
  }

  async function importPhoto(file) {
    try { return await importPhoto0(file); }
    catch (e) { console.error(e); tell('Não consegui colocar a foto ' + (file.name || '') + ': ' + e.message); throw e; }
  }
  async function importPhoto0(file) {
    const buf = new Uint8Array(await file.arrayBuffer());
    const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-1', buf))).slice(0, 10).map(b => b.toString(16).padStart(2, '0')).join('');
    const ext = (file.name.split('.').pop() || 'png').toLowerCase().replace('jpeg', 'jpg');
    const path = `fotos/${hash}.${ext}`;
    await writeFile(path, buf);
    const bmp = await createImageBitmap(file);
    const key = 'u' + hash;
    cat.images[key] = { upload: true, file: path, w: bmp.width, h: bmp.height, name: file.name };
    bmp.close && bmp.close();
    return key;
  }

  // prepara foto nova para o PDF: 300 dpi no tamanho em que aparece, JPEG + máscara de transparência
  async function prepareUpload(im, maxWpt, maxHpt) {
    const bytes = await readBytes(im.file);
    const blob = new Blob([bytes]);
    const bmp = await createImageBitmap(blob);
    const scale = Math.min(1, Math.max((maxWpt / 72 * 300) / bmp.width, (maxHpt / 72 * 300) / bmp.height));
    const w = Math.max(1, Math.round(bmp.width * scale)), h = Math.max(1, Math.round(bmp.height * scale));
    const cv = new OffscreenCanvas(w, h), cx = cv.getContext('2d');
    cx.imageSmoothingQuality = 'high';
    cx.drawImage(bmp, 0, 0, w, h);
    const data = cx.getImageData(0, 0, w, h).data;
    let hasAlpha = false; const alpha = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) { alpha[i] = data[i * 4 + 3]; if (alpha[i] < 255) hasAlpha = true; }
    const cv2 = new OffscreenCanvas(w, h), c2 = cv2.getContext('2d');
    c2.fillStyle = '#fff'; c2.fillRect(0, 0, w, h); c2.drawImage(bmp, 0, 0, w, h);
    const jpg = new Uint8Array(await (await cv2.convertToBlob({ type: 'image/jpeg', quality: 0.9 })).arrayBuffer());
    return { jpg, alpha: hasAlpha ? alpha : null, w, h };
  }

  // ------------------------------------------------------------------ linhas (seções)
  async function newSection() {
    const base = cat.sections[currentSectionIndex()] || cat.sections[0];
    let name = await askText('Nome da nova linha (aparece no cabeçalho):', 'LINHA NOVA');
    name = (name || '').trim();
    if (!name) return;
    pushUndo();
    const si = cat.sections.indexOf(base) + 1;
    // cabeçalho sem logo: usa o fundo das linhas que têm logo em foto (o da FIAT tem o logo desenhado no fundo)
    const cnt = {}; cat.sections.forEach(s => { if (s.header && s.header.photos && s.header.photos.length) cnt[s.header.sym] = (cnt[s.header.sym] || 0) + 1; });
    const sym = Object.keys(cnt).sort((x, y) => cnt[y] - cnt[x])[0] || (base.header && base.header.sym);
    const header = { ...(base.header || {}), sym, photos: [] };
    cat.sections.splice(si, 0, { id: 's' + Date.now(), title: name, header, footer: base.footer, pnum: base.pnum, cells: [] });
    markDirty(); refresh(); showPanel();
    setTimeout(() => { const pg = pages.findIndex(p => p.section === si); scrollToPage(pg); }, 50);
    toast('Linha criada. Coloque o logo em "+ Colocar logo" no painel e depois crie os itens.', 6000);
  }

  // ------------------------------------------------------------------ busca
  let lastFind = -1;
  $('#search').addEventListener('keydown', ev => {
    if (ev.key !== 'Enter') return;
    const q = ev.target.value.trim().toLowerCase(); if (!q) return;
    const hits = [];
    pages.forEach((pg, pi) => pg.slots.forEach(sl => {
      const c = sl.cell;
      const hay = [c.code, c.aplic, c.info, c.ref, c.text].filter(Boolean).join(' ').toLowerCase();
      if (hay.includes(q)) hits.push({ pi, s: pg.section, i: sl.index, pos: sl.pos });
    }));
    if (!hits.length) { toast('Nada encontrado para "' + q + '"'); return; }
    lastFind = (lastFind + 1) % hits.length;
    const h = hits[lastFind];
    sel = { s: h.s, i: h.i, found: true };
    refresh(); showPanel(); scrollToPage(h.pi, h.pos);
    setStatus(`Resultado ${lastFind + 1} de ${hits.length}`);
  });
  $('#search').addEventListener('input', () => (lastFind = -1));

  // ------------------------------------------------------------------ salvar e PDF
  let backedUp = false, saving = false;
  async function save() {
    if (!cat || !dir || saving) return;
    if (!dirty) { toast('Tudo já está salvo.'); return; }
    saving = true; $('#bSave').disabled = true;
    try { await doSave(); }
    catch (e) {
      console.error(e);
      setStatus('NÃO SALVO  ·  ' + countsStr()); $('#bSave').disabled = false;
      if (!/^não salvo/.test(e.message)) tell('Não consegui salvar. Suas alterações continuam aqui na tela.\n\n' + e.message);
      else toast('Não salvo: suas alterações continuam aqui na tela.', 5000);
    } finally { saving = false; }
  }
  async function doSave() {
    setStatus('Salvando…');
    const n0 = changes;
    if (!backedUp && !(PROG && window.desk.web)) {
      try { const old = await readBytes('catalog.json'); const ts = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-'); await writeFile(`backups/catalog-${ts}.json`, old); backedUp = true; } catch (e) { /* primeira vez */ }
    }
    if (PROG) {
      const mt = await window.desk.mtime('catalog.json');
      if (loadedMtime && mt && Math.abs(mt - loadedMtime) > 1000 && !(await askYes('Outra pessoa (ou outro computador) salvou este catálogo depois que você o abriu. Gravar por cima mesmo assim?', 'Gravar por cima'))) { setStatus('Não salvo'); return; }
    }
    await writeFile('catalog.json', JSON.stringify(cat));
    if (PROG) loadedMtime = await window.desk.mtime('catalog.json');
    if (changes !== n0) { setStatus('Salvo; há alterações feitas durante o salvamento ainda não salvas  ·  ' + countsStr()); $('#bSave').disabled = false; return; }
    if (PROG) window.desk.dirty(false);
    dirty = false; $('#bSave').disabled = true; setDirtyUi(false);
    setStatus('Salvo às ' + new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) + '  ·  ' + countsStr());
  }

  async function makePdf() {
    if (!cat) return;
    const pr = $('#progress'); pr.style.display = 'flex';
    $('#progTxt').textContent = 'Gerando PDF…'; $('#progBar').style.width = '0';
    try {
      const t0 = Date.now();
      const bytes = await E.buildPdf(cat, {
        PDFLib: window.PDFLib, fontkit: window.fontkit, fontBytes,
        loadFile: p => readBytes(p), prepareUpload, yieldEvery: 2,
        onProgress: (d, n) => { $('#progBar').style.width = (100 * d / n) + '%'; $('#progTxt').textContent = `Montando página ${d} de ${n}…`; },
      });
      $('#progTxt').textContent = 'Gravando arquivo…';
      const d = new Date(); const name = `${cat.template === 'lanc' ? 'Lancamentos_3C' : 'Catalogo_3C'}_${String(d.getDate()).padStart(2, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}-${d.getFullYear()}_${String(d.getHours()).padStart(2, '0')}h${String(d.getMinutes()).padStart(2, '0')}.pdf`;
      if (PROG) {
        pr.style.display = 'none';
        const where = await window.desk.savePdf(name, bytes);
        if (where) toast(`PDF salvo em ${where} (${(bytes.length / 1048576).toFixed(1)} MB)`, 7000);
        return;
      }
      await writeFile('PDF/' + name, bytes);
      pr.style.display = 'none';
      toast(`PDF salvo na pasta PDF: ${name} (${(bytes.length / 1048576).toFixed(1)} MB, ${((Date.now() - t0) / 1000).toFixed(0)} s)`, 7000);
    } catch (e) {
      console.error(e); pr.style.display = 'none';
      tell('Não consegui gerar o PDF: ' + e.message);
    }
  }

  // ------------------------------------------------------------------ botões
  $('#bOpen').addEventListener('click', () => openFolder(PROG ? true : undefined));
  if (PROG) {
    $('#bOpen').querySelector('span').textContent = 'Local do catálogo…'; $('#bOpen').classList.remove('primary');
    if (window.desk.web) {
      // na web: em vez de escolher pasta, dá para trazer o catálogo que está no computador
      const bo = $('#bOpen'); bo.querySelector('span').textContent = 'Trazer do computador';
      bo.title = 'Envia para este link o catálogo de uma pasta do computador (a pasta que tem o catalog.json)';
      const fi = el('input', { type: 'file', style: 'display:none' }); fi.webkitdirectory = true; document.body.append(fi);
      bo.replaceWith(bo.cloneNode(true)); $('#bOpen').addEventListener('click', () => fi.click());
      fi.addEventListener('change', async () => {
        const fl = fi.files; if (!fl || !fl.length) return;
        if (!(await askYes('Isso troca o catálogo deste link pelo da pasta escolhida (com as fotos que você enviou). Continuar?', 'Trocar'))) { fi.value = ''; return; }
        const pr = $('#progress'); pr.style.display = 'flex'; $('#progTxt').textContent = 'Enviando o catálogo…';
        try {
          const r = await window.desk.importFolder(fl, (d, n) => { $('#progBar').style.width = (100 * d / n) + '%'; $('#progTxt').textContent = `Enviando ${d} de ${n}…`; });
          pr.style.display = 'none'; dirty = false;
          await openFolder();
          toast('Catálogo trazido do computador' + (r.faltando ? ` (${r.faltando} fotos não estavam na pasta)` : '') + '.', 7000);
        } catch (e) { pr.style.display = 'none'; tell('Não consegui trazer o catálogo: ' + e.message); }
        fi.value = '';
      });
    }
    $('#welcome').innerHTML = '<h1>Abrindo o <span>catálogo</span>…</h1><p class="hint">Na primeira vez, escolha onde guardar o catálogo.</p>';
    openFolder();
  }
  $('#bSave').addEventListener('click', save);
  $('#bUndo').addEventListener('click', undo);
  $('#bRedo').addEventListener('click', redo);
  $('#bPdf').addEventListener('click', makePdf);
  $('#zoom').addEventListener('change', ev => { zoom = +ev.target.value; if (cat) refresh(true); });
  $('#view').addEventListener('scroll', () => { cancelAnimationFrame(markNav._r); markNav._r = requestAnimationFrame(markNav); });
  $('#view').addEventListener('scroll', () => { if (!sel && !draft && cat) { clearTimeout(_sc); _sc = setTimeout(() => { if (!sel && !draft) showPanel(); }, 300); } });
  let _sc = 0;

  // ganchos para teste automatizado
  window.__cat = { get changes() { return changes; }, reload: async () => { dirty = false; await openFolder(); }, removeBackground, importPhoto, exportImages, selList: () => selList(), save, memFiles, get cat() { return cat; }, get sel() { return sel; }, set sel(v) { sel = v; }, refresh, showPanel, insertCell, moveCell, deleteCell, get pages() { return pages; }, makePdf, prepareUpload };
})();
