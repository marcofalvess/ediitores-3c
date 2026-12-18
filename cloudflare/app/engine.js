/* Motor do catálogo 3C: paginação, layout das células e geração do PDF.
   Funciona no navegador (window.CatEngine) e no Node (module.exports). */
(function (root) {
  'use strict';

  const FONTS = ['Kanit-Regular', 'Kanit-Italic', 'Kanit-MediumItalic', 'Kanit-SemiBoldItalic', 'Kanit-BoldItalic'];
  const DEFAULTS = {
    frame: '244fcd13011a',
    title: 'f5c94137ae1e',
  };
  const DARK = '#222323', DARK2 = '#1d1d1b', WHITE = '#ffffff';

  // ---------------------------------------------------------------- paginação
  // Cada seção começa numa página nova. Células ocupam posições da grade 5x5 em
  // ordem de leitura; 'pagebreak' força a próxima célula para a página seguinte.
  function paginate(cat) {
    const per = cat.grid.cols * cat.grid.rows;
    const pages = [];
    cat.sections.forEach((sec, si) => {
      let page = null;
      const newPage = (byOverflow) => { page = { section: si, slots: [], byOverflow: !!byOverflow }; pages.push(page); };
      newPage();
      sec.cells.forEach((cell, ci) => {
        if (cell.t === 'pagebreak') {
          // quebra "automática" (espaço que sobrou no fim da página original): se a página atual
          // nasceu de itens que transbordaram, a quebra é absorvida e o conteúdo segue junto,
          // empurrando o resto do catálogo. Quebra colocada pelo usuário (manual) sempre vale.
          // numa linha já reorganizada pelo editor (sec.flow), só valem as quebras manuais
          if (!cell.manual && sec.flow) return;
          if (!cell.manual && page.byOverflow && !page.absorbed) { page.absorbed = true; return; }
          if (page.slots.length > 0) newPage();
          else page.breaks = (page.breaks || 0) + 1;
          return;
        }
        // espaços vazios que vieram do PDF original somem quando a linha passa a fluir
        if (cell.t === 'blank' && !cell.manual && sec.flow) return;
        if (page.slots.length >= per) newPage(true);
        page.slots.push({ cell, index: ci, pos: page.slots.length });
      });
    });
    pages.forEach((p, i) => { p.number = i + 1; });
    return pages;
  }

  function slotOrigin(cat, pos) {
    const g = cat.grid;
    const col = pos % g.cols, row = Math.floor(pos / g.cols);
    return { x: g.x0 + col * g.dx, y: g.y0 + row * g.dy, col, row };
  }

  // ---------------------------------------------------------------- texto automático
  function wrapLines(text, font, size, maxW, measure) {
    const out = [];
    String(text).split('\n').forEach(hard => {
      hard = hard.trim();
      if (!hard) return;
      const words = hard.split(/\s+/);
      let cur = '';
      words.forEach(w => {
        const t = cur ? cur + ' ' + w : w;
        if (!cur || measure(font, size, t) <= maxW) cur = t;
        else { out.push(cur); cur = w; }
      });
      if (cur) out.push(cur);
    });
    return out;
  }

  // escolhe o maior corpo da lista que cabe na largura e no número de linhas
  function fit(text, font, sizes, maxW, maxLinesFor, measure, hardOk) {
    for (const z of sizes) {
      const lines = wrapLines(text, font, z, maxW, measure);
      const hard = String(text).split('\n').filter(t => t.trim()).length;
      if (lines.length <= Math.max(hardOk ? hard : 0, maxLinesFor(z)) && lines.every(l => measure(font, z, l) <= maxW + 0.01)) return { z, lines };
    }
    const z = sizes[sizes.length - 1];
    return { z, lines: wrapLines(text, font, z, maxW, measure) };
  }

  // formas maiúsculas (hífen e parênteses mais altos), como o Illustrator faz em texto todo em caixa alta
  const CAP = { '-': '\ue000', '(': '\ue001', ')': '\ue002', '[': '\ue003', ']': '\ue004' };
  function capForms(s) { return /[a-zà-ÿ]/.test(s) ? s : s.replace(/[-()[\]]/g, c => CAP[c]); }

  function centered(lines, font, z, cx, baselines, color, measure, caps) {
    return lines.map((s, i) => {
      const w = measure(font, z, s);
      const o = { s, f: font, z, c: color, x: +(cx - w / 2).toFixed(2), y: +baselines[i].toFixed(2), w };
      if (caps && capForms(s) !== s) o.g = capForms(s);
      return o;
    });
  }

  // Regras tiradas das medianas do catálogo original (coordenadas relativas à célula, em pt)
  // largura de uma linha com condensação (sx) e espaçamento entre letras (tc)
  function lineWidth(m, l) { return (l.sx || 1) * (m(l.f, l.z, l.s) + (l.tc || 0) * l.z * l.s.length); }

  const AUTO = {
    code(text, m, fs) {
      const r = fit(text, 'Kanit-Italic', fs ? [fs] : [8, 7.25, 7, 6.35, 6, 5.5, 5], 58, z => (z >= 6.35 ? 1 : 2), m);
      const n = r.lines.length, lh = r.z * 0.715;
      const base = n === 1 ? [90.78] : r.lines.map((_, i) => 91.85 - (n - 1 - i) * lh);
      return centered(r.lines, 'Kanit-Italic', r.z, 36.63, base, DARK, m);
    },
    aplic(text, m, fs) {
      const r = fit(text, 'Kanit-Italic', fs ? [fs] : [10, 9, 8, 7.5, 7, 6.5, 6, 5.5, 5], 104, z => (z >= 10 ? 1 : z >= 7 ? 2 : 3), m);
      const n = r.lines.length, lh = r.z * 1.2;
      const mean = n === 1 ? 106.66 : n === 2 ? 106.31 : 105.39;
      const first = mean - (n - 1) * lh / 2;
      return centered(r.lines, 'Kanit-Italic', r.z, 56.94, r.lines.map((_, i) => first + i * lh), DARK, m);
    },
    info(text, m, fs) {
      const r = fit(text, 'Kanit-Regular', fs ? [fs] : [8, 7, 6.5, 6, 5.5, 5, 4.5], 104, z => (z >= 7 ? 1 : z >= 5.5 ? 3 : 4), m, true);
      const n = r.lines.length, lh = r.z * 1.2;
      const first = n <= 2 ? 126.5 : 132.28 - lh;
      return centered(r.lines, 'Kanit-Regular', r.z, 56.9, r.lines.map((_, i) => first + i * lh), DARK2, m, true);
    },
    ref(text, m, label, fs) {
      const vals = String(text).split('\n').map(s => s.trim()).filter(Boolean)
        .map(s => (/^\[.*\]$/.test(s) ? s : '[' + s + ']'));
      if (!vals.length) return [];
      let z = fs || 6;
      while (!fs && z > 4 && vals.some(v => m('Kanit-Regular', z, v) > 70)) z -= 0.25;
      const n = vals.length, lh = z * 1.2;
      const last = n === 1 ? 84.79 : 88.3;
      const out = vals.map((s, i) => {
        const w = m('Kanit-Regular', z, s);
        const o = { s, f: 'Kanit-Regular', z, c: DARK2, x: +(109.8 - w).toFixed(2), y: +(last - (n - 1 - i) * lh).toFixed(2), w };
        if (capForms(s) !== s) o.g = capForms(s);
        return o;
      });
      const lab = label || 'Cod/Ref Original:';
      const lz = fs ? +(4.75 * fs / 6).toFixed(2) : 4.75;
      const lw = m('Kanit-Regular', lz, lab);
      const lw2 = lw - 0.02 * lz * lab.length;
      out.unshift({ s: lab, f: 'Kanit-Regular', z: lz, tc: -0.02, c: DARK2, x: +(109.95 - lw2).toFixed(2), y: +(out[0].y - 8.12 * (fs ? fs / 6 : 1)).toFixed(2), w: lw2 });
      return out;
    },
    infolabel() {
      return [{ s: 'INFO. COMPLEMENTARES:', f: 'Kanit-Regular', z: 3, c: DARK2, x: 4.19, y: 118.89 }];
    },
    title(text, m, fs) {
      const lines = String(text).split('\n').map(s => s.trim()).filter(Boolean);
      const z = fs || 13.1167, lh = z, n = lines.length;
      const mean = n === 1 ? 69.61 : n >= 5 ? 64.4 : 63.05;
      const first = mean - (n - 1) * lh / 2;
      return lines.map((s, i) => ({ s, f: 'Kanit-BoldItalic', z, sx: 0.915, tc: -0.02, c: WHITE, x: 9.34, y: +(first + i * lh).toFixed(2) }));
    },
  };

  // Modelo "Lançamentos" (grade 4x4, faixa de categoria em cima, logo da marca)
  const DARKL = '#1d1d1b';
  const AUTO_LANC = {
    cat(text, m, fs) {
      const r = fit(String(text).replace(/\n/g, ' '), 'Kanit-Italic', fs ? [fs] : [7, 6.5, 6, 5.5, 5, 4.5], 94, () => 1, m);
      return centered(r.lines.slice(0, 1), 'Kanit-Italic', r.z, 69.1, [10.14], WHITE, m);
    },
    code(text, m, fs) {
      const r = fit(String(text).replace(/\n/g, ' '), 'Kanit-Italic', fs ? [fs] : [8, 7.5, 7, 6.5, 6, 5.5, 5], 46, () => 1, m);
      return centered(r.lines.slice(0, 1), 'Kanit-Italic', r.z, 41.1, [101.42], WHITE, m);
    },
    aplic(text, m, fs) {
      const r = fit(text, 'Kanit-Regular', fs ? [fs] : [12, 11, 10, 9, 8, 7, 6], 124, z => (z >= 10 ? 2 : 3), m);
      const n = r.lines.length, lh = r.z * 1.2;
      const mean = n >= 3 ? 120.2 : 121.6;
      const first = mean - (n - 1) * lh / 2;
      return centered(r.lines, 'Kanit-Regular', r.z, 68.9, r.lines.map((_, i) => first + i * lh), DARKL, m);
    },
    info(text, m, fs) {
      const r = fit(text, 'Kanit-Regular', fs ? [fs] : [10, 9, 8, 7, 6, 5], 124, z => (z >= 9 ? 2 : 3), m, true);
      const lh = r.z * 1.2;
      return centered(r.lines, 'Kanit-Regular', r.z, 68.9, r.lines.map((_, i) => 147.06 + i * lh), DARKL, m, true);
    },
    ref(text, m, label, fs) {
      const vals = String(text).split('\n').map(s => s.trim()).filter(Boolean)
        .map(s => (/^\[.*\]$/.test(s) ? s : '[' + s + ']'));
      if (!vals.length) return [];
      let z = fs || 7;
      while (!fs && z > 4.5 && vals.some(v => m('Kanit-Regular', z, v) > 62)) z -= 0.25;
      const n = vals.length, lh = z * 1.2;
      const first = n === 1 ? 93.8 : 93.8 - (n - 1) * lh / 2;
      const out = vals.map((s, i) => {
        const w = m('Kanit-Regular', z, s) - 0.02 * z * s.length;
        const o = { s, f: 'Kanit-Regular', z, tc: -0.02, c: DARKL, x: +(132.4 - w).toFixed(2), y: +(first + i * lh).toFixed(2), w };
        if (capForms(s) !== s) o.g = capForms(s);
        return o;
      });
      const lab = (label || 'Cod/Ref Original') .replace(/:?$/, ':');
      const lw = m('Kanit-Regular', z, lab) - 0.02 * z * lab.length;
      out.unshift({ s: lab, f: 'Kanit-Regular', z, tc: -0.02, c: DARKL, x: +(131.3 - lw).toFixed(2), y: +(first - lh).toFixed(2), w: lw });
      return out;
    },
    infolabel() {
      return [{ s: 'INFO. COMPLEMENTARES:', f: 'Kanit-Regular', z: 3.583, c: DARKL, x: 6.6, y: 137.53 }];
    },
  };
  const isLanc = cat => !!(cat && cat.template === 'lanc');

  // ---------------------------------------------------------------- layout da célula
  // Retorna primitivas relativas à célula: sym, img, text
  function layoutCell(cell, m, cat) {
    const ops = [];
    const A = isLanc(cat) ? AUTO_LANC : AUTO;
    const dframe = (cat && cat.defaults && cat.defaults.frame) || DEFAULTS.frame;
    const txt = cell.txt || {};
    const T = (arr) => arr.forEach(l => ops.push({ k: 'text', ...l }));
    if (cell.t === 'item') {
      ops.push({ k: 'sym', id: cell.frame || dframe, x: 0, y: 0 });
      if (cell.art) ops.push({ k: 'sym', id: cell.art, x: 0, y: 0 });
      (cell.photos || []).forEach(p => ops.push({ k: 'img', id: p.img, m: p.m }));
      (cell.badges || []).forEach(b => ops.push({ k: 'sym', id: b.sym, x: b.x, y: b.y }));
      T(txt.infolabel || A.infolabel());
      if (txt.reflabel || txt.ref) { T(txt.reflabel || []); T(txt.ref || []); }
      const fs = cell.fs || {};
      if (!(txt.reflabel || txt.ref) && cell.ref) T(A.ref(cell.ref, m, cell.refLabel, fs.ref));
      if (A.cat) T(txt.cat || (cell.cat ? A.cat(cell.cat, m, fs.cat) : []));
      T(txt.code || (cell.code ? A.code(cell.code, m, fs.code) : []));
      T(txt.aplic || (cell.aplic ? A.aplic(cell.aplic, m, fs.aplic) : []));
      T(txt.info || (cell.info ? A.info(cell.info, m, fs.info) : []));
      T(txt.other || []);
    } else if (cell.t === 'title') {
      ops.push({ k: 'sym', id: cell.sym || DEFAULTS.title, x: 0, y: 0 });
      T(txt.title || AUTO.title(cell.text || '', m, (cell.fs || {}).title));
      T(txt.other || []);
    }
    return ops;
  }

  // primitivas da página inteira em coordenadas da página (y para baixo)
  function layoutPage(cat, page, m) {
    const sec = cat.sections[page.section];
    const ops = [];
    const hd = sec.header || {};
    if (hd.bg) ops.push({ k: 'bg', file: hd.bg.file, page: hd.bg.page || 0, preview: hd.bg.preview });
    if (hd.sym) ops.push({ k: 'sym', id: hd.sym, x: 0, y: 0 });
    (hd.photos || []).forEach(p => ops.push({ k: 'img', id: p.img, m: p.m }));
    const orig = (hd.lines || []).map(l => l.s).join(' ').replace(/\s+/g, ' ').trim();
    if (hd.lines && hd.lines.length && sec.title.replace(/\s+/g, ' ').trim() !== orig) {
      const l0 = { ...hd.lines[0] }; delete l0.tj;
      // título trocado: centraliza no mesmo ponto do original e diminui se não couber
      const cx = l0.x + (l0.w || 0) / 2;
      let w = m(l0.f, l0.z, sec.title);
      if (w > 150) { l0.z = +(l0.z * 150 / w).toFixed(3); w = m(l0.f, l0.z, sec.title); }
      l0.x = +(cx - w / 2).toFixed(2); l0.w = +w.toFixed(2);
      ops.push({ k: 'text', ...l0, s: sec.title });
    } else (hd.lines || []).forEach(l => ops.push({ k: 'text', ...l }));
    (hd.extra || []).forEach(l => ops.push({ k: 'text', ...l }));
    // datas que acompanham a última alteração do catálogo
    (hd.dates || []).forEach(d => {
      const s = (d.prefix || '') + (cat.updated || '');
      const w = m(d.f, d.z, s);
      const x = d.align === 'center' ? d.cx - w / 2 : d.x;
      ops.push({ k: 'text', s, f: d.f, z: d.z, c: d.c, x: +x.toFixed(2), y: d.y, w });
    });
    if (sec.footer) ops.push({ k: 'sym', id: sec.footer, x: 0, y: 0 });
    if (!sec.nopnum) {
      const pn = sec.pnum || (cat.pnum) || { f: 'Kanit-SemiBoldItalic', z: 11.667, c: WHITE, x: 294.6, y: 820.15, w: 6 };
      const s = String(page.number - (cat.pnumOffset || 0));
      const cx = pn.x + (pn.w || 0) / 2;
      const w = m(pn.f, pn.z, s);
      ops.push({ k: 'text', s, f: pn.f, z: pn.z, c: pn.c, x: +(cx - w / 2).toFixed(2), y: pn.y });
    }
    page.slots.forEach(sl => {
      const o = slotOrigin(cat, sl.pos);
      if (sl.cell.dy) o.y += sl.cell.dy;
      layoutCell(sl.cell, m, cat).forEach(op => ops.push(offset(op, o.x, o.y)));
    });
    return ops;
  }

  function offset(op, ox, oy) {
    if (op.k === 'img') { const mm = op.m; return { k: 'img', id: op.id, m: [mm[0], mm[1], mm[2], mm[3], mm[4] + ox, mm[5] + oy] }; }
    return { ...op, x: op.x + ox, y: op.y + oy };
  }

  // ---------------------------------------------------------------- PDF
  function hexToRgb(h) { const n = parseInt(h.slice(1), 16); return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255]; }
  const f3 = v => { const s = (Math.round(v * 1000) / 1000).toString(); return s === '-0' ? '0' : s; };

  function symbolContent(sym) {
    let out = '';
    let lastFill = null;
    for (const p of sym.paths) {
      if (p.fill !== lastFill) { const c = hexToRgb(p.fill || '#000000'); out += `${f3(c[0])} ${f3(c[1])} ${f3(c[2])} rg\n`; lastFill = p.fill; }
      const re = /([MLCHVZ])([^MLCHVZ]*)/g; let mt; let cx = 0, cy = 0;
      while ((mt = re.exec(p.d))) {
        const a = mt[2].trim() ? mt[2].trim().split(/[\s,]+/).map(Number) : [];
        switch (mt[1]) {
          case 'M': out += `${a[0]} ${a[1]} m\n`; cx = a[0]; cy = a[1]; break;
          case 'L': out += `${a[0]} ${a[1]} l\n`; cx = a[0]; cy = a[1]; break;
          case 'C': out += `${a[0]} ${a[1]} ${a[2]} ${a[3]} ${a[4]} ${a[5]} c\n`; cx = a[4]; cy = a[5]; break;
          case 'H': out += `${a[0]} ${cy} l\n`; cx = a[0]; break;
          case 'V': out += `${cx} ${a[0]} l\n`; cy = a[0]; break;
          case 'Z': out += 'h\n'; break;
        }
      }
      out += 'f\n';
    }
    return out;
  }

  /* opts:
       PDFLib, fontkit, fontBytes: {name: Uint8Array}, loadFile: async (relPath) => Uint8Array,
       prepareUpload: async (imageEntry, maxWpt, maxHpt) => {jpg, alpha, w, h} (somente navegador)
       onProgress: (done, total) => void
  */
  async function buildPdf(cat, opts) {
    const L = opts.PDFLib;
    const { PDFDocument, PDFName, PDFNumber, PDFHexString, PDFRawStream, PDFBool, PDFNull, PDFArray, PDFDict, rgb } = L;
    const doc = await PDFDocument.create();
    doc.registerFontkit(opts.fontkit);
    doc.setProducer('Editor de Catálogo 3C');
    doc.setCreator('Editor de Catálogo 3C');
    const ctx = doc.context;
    const font = await doc.embedFont(opts.fontBytes, { subset: true });
    const measure = (f, z, s) => font.widthOfTextAtSize(s, z);
    // opts.cells: gera uma página por retângulo (para exportar imagem)
    const CELLS = opts.cells || null;
    const PW = CELLS ? cat.grid.dx : cat.page.w;
    const H = CELLS ? cat.grid.dy : cat.page.h;

    // objetos PDF serializados (imagens originais com bytes intactos)
    const refCache = new Map();
    function toPdf(v, deps) {
      if (v === null || v === undefined) return PDFNull;
      if (typeof v === 'number') return PDFNumber.of(v);
      if (typeof v === 'boolean') return v ? PDFBool.True : PDFBool.False;
      if (Array.isArray(v)) { const a = PDFArray.withContext(ctx); v.forEach(e => a.push(toPdf(e, deps))); return a; }
      if (v.n !== undefined) return PDFName.of(v.n);
      if (v.hex !== undefined) return PDFHexString.of(v.hex);
      if (v.ref !== undefined) return deps.get(v.ref);
      if (v.d) { const d = PDFDict.withContext(ctx); for (const k of Object.keys(v.d)) d.set(PDFName.of(k), toPdf(v.d[k], deps)); return d; }
      throw new Error('valor desconhecido ' + JSON.stringify(v));
    }
    function collectRefs(v, acc) {
      if (v && typeof v === 'object') {
        if (Array.isArray(v)) v.forEach(e => collectRefs(e, acc));
        else if (v.ref !== undefined) acc.add(v.ref);
        else if (v.d) Object.values(v.d).forEach(e => collectRefs(e, acc));
      }
      return acc;
    }
    async function objRef(key) {
      if (refCache.has(key)) return refCache.get(key);
      const ent = cat.objs[key];
      const deps = new Map();
      for (const k of collectRefs(ent.v, new Set())) deps.set(k, await objRef(k));
      const val = toPdf(ent.v, deps);
      let ref;
      if (ent.raw) {
        const bytes = await opts.loadFile(ent.raw);
        ref = ctx.register(PDFRawStream.of(val, bytes));
      } else ref = ctx.register(val);
      refCache.set(key, ref);
      return ref;
    }
    async function uploadRef(key, maxW, maxH) {
      const ck = 'up:' + key;
      if (refCache.has(ck)) return refCache.get(ck);
      const im = cat.images[key];
      const r = await opts.prepareUpload(im, maxW, maxH);
      const dict = { Type: 'XObject', Subtype: 'Image', Width: r.w, Height: r.h, ColorSpace: 'DeviceRGB', BitsPerComponent: 8, Filter: 'DCTDecode' };
      if (r.alpha) {
        const sm = ctx.flateStream(r.alpha, { Type: 'XObject', Subtype: 'Image', Width: r.w, Height: r.h, ColorSpace: 'DeviceGray', BitsPerComponent: 8 });
        dict.SMask = ctx.register(sm);
      }
      const ref = ctx.register(ctx.stream(r.jpg, dict));
      refCache.set(ck, ref);
      return ref;
    }

    // símbolos vetoriais como Form XObjects (desenhados uma vez, reutilizados)
    const symRef = new Map();
    function symbolRef(id) {
      if (symRef.has(id)) return symRef.get(id);
      const s = cat.symbols[id];
      const b = s.bbox;
      const form = ctx.flateStream(symbolContent(s), {
        Type: 'XObject', Subtype: 'Form', FormType: 1,
        BBox: [b[0] - 1, b[1] - 1, b[2] + 1, b[3] + 1], Matrix: [1, 0, 0, -1, 0, 0], Resources: {},
      });
      const ref = ctx.register(form);
      symRef.set(id, ref);
      return ref;
    }

    // tamanho máximo (pt) com que cada foto nova aparece, para reduzir a 300 dpi
    const pages = CELLS ? CELLS.map(() => ({})) : paginate(cat);
    const uploadMax = new Map();
    const pageOps = CELLS ? CELLS.map(c => layoutCell(c, measure, cat)) : pages.map(p => layoutPage(cat, p, measure));
    pageOps.forEach(ops => ops.forEach(op => {
      if (op.k === 'img' && cat.images[op.id] && cat.images[op.id].upload) {
        const w = Math.hypot(op.m[0], op.m[1]), h = Math.hypot(op.m[2], op.m[3]);
        const cur = uploadMax.get(op.id) || [0, 0];
        uploadMax.set(op.id, [Math.max(cur[0], w), Math.max(cur[1], h)]);
      }
    }));

    for (let i = 0; i < pages.length; i++) {
      const page = doc.addPage([PW, H]);
      const names = new Map();
      let fontName = null;
      const xo = async (kind, key, refFn) => {
        const k = kind + key;
        if (names.has(k)) return names.get(k);
        const nm = page.node.newXObject(kind, await refFn());
        names.set(k, nm); return nm;
      };
      for (const op of pageOps[i]) {
        if (op.k === 'bg') {
          // fundo vetorial copiado da página original (cabeçalho, rodapé, capa)
          const k = 'bg:' + op.file + ':' + op.page;
          if (!refCache.has(k)) { const [emb] = await doc.embedPdf(await opts.loadFile(op.file), [op.page]); refCache.set(k, emb); }
          page.drawPage(refCache.get(k), { x: 0, y: 0 });
          continue;
        }
        if (op.k === 'sym') {
          if (!cat.symbols[op.id]) continue;
          const nm = await xo('S', op.id, async () => symbolRef(op.id));
          page.pushOperators(L.pushGraphicsState(), L.concatTransformationMatrix(1, 0, 0, 1, op.x, H - op.y), L.drawObject(nm), L.popGraphicsState());
        } else if (op.k === 'img') {
          const im = cat.images[op.id];
          if (!im) continue;
          const nm = await xo('Im', op.id, async () => im.upload ? uploadRef(op.id, ...uploadMax.get(op.id)) : objRef(im.obj));
          const [a, b, c, d, e, f] = op.m;
          page.pushOperators(L.pushGraphicsState(), L.concatTransformationMatrix(a, -b, -c, d, c + e, H - d - f), L.drawObject(nm), L.popGraphicsState());
        } else if (op.k === 'text') {
          if (!fontName) fontName = page.node.newFontDictionary('F', font.ref);
          const c = hexToRgb(op.c || '#000000');
          const z = op.z, sx = op.sx || 1, sk = op.sk || 0, tw = op.tw || 0;
          const arr = PDFArray.withContext(ctx);
          const items = op.tj || [op.g || op.s];
          for (const it of items) {
            if (typeof it === 'number') { arr.push(PDFNumber.of(it)); continue; }
            if (!tw) { arr.push(font.encodeText(it)); continue; }
            // Tw não vale em fontes de 2 bytes: aplica o espaçamento de palavra como ajuste do TJ
            it.split(/( )/).forEach(p => { if (!p) return; arr.push(font.encodeText(p)); if (p === ' ') arr.push(PDFNumber.of(-tw * 1000)); });
          }
          page.pushOperators(
            L.beginText(), L.setFillingRgbColor(c[0], c[1], c[2]), L.setFontAndSize(fontName, 1),
            L.setCharacterSpacing(op.tc || 0),
            L.setTextMatrix(sx * z, 0, sk * z, z, op.x, H - op.y),
            L.PDFOperator.of('TJ', [arr]), L.endText());
        }
      }
      if (opts.onProgress) opts.onProgress(i + 1, pages.length);
      if (opts.yieldEvery && i % opts.yieldEvery === 0) await new Promise(r => setTimeout(r, 0));
    }
    return await doc.save({ useObjectStreams: true, addDefaultPage: false });
  }

  const api = { AUTO_LANC, isLanc, capForms, lineWidth, FONTS, DEFAULTS, AUTO, paginate, slotOrigin, layoutCell, layoutPage, buildPdf, symbolContent, hexToRgb };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.CatEngine = api;
})(typeof window !== 'undefined' ? window : globalThis);
