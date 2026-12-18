// Recorte de fundo com IA dentro do navegador (modelo ISNet em WebAssembly), num "worker" para a tela não travar.
import * as ort from 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.20.1/dist/ort.bundle.min.mjs';
const S = 1024;
let session = null, loading = null;

async function piece([url, off, len]) {
  const r = await fetch(url); if (!r.ok) throw new Error('não consegui baixar a IA');
  return new Uint8Array(await r.arrayBuffer(), off, len);
}
function load(ai) {
  if (!loading) loading = (async () => {
    postMessage({ progress: 'Baixando a IA (só na primeira vez)…' });
    const wasm = await piece(ai.wasm);
    const parts = await Promise.all(ai.model.map(piece));
    const model = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
    let o = 0; for (const p of parts) { model.set(p, o); o += p.length; }
    ort.env.wasm.wasmBinary = wasm.slice().buffer;
    ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 2) : 1;
    ort.env.wasm.proxy = false;
    session = await ort.InferenceSession.create(model, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
    postMessage({ progress: 'Recortando o produto com IA…' });
  })().catch(e => { loading = null; throw e; });
  return loading;
}

// amostragem bilinear de um canal (src de largura sw x sh) no ponto (fx, fy)
function bil(src, sw, sh, fx, fy, stride, off) {
  if (fx < 0) fx = 0; if (fy < 0) fy = 0;
  if (fx > sw - 1) fx = sw - 1; if (fy > sh - 1) fy = sh - 1;
  const x0 = fx | 0, y0 = fy | 0, x1 = Math.min(x0 + 1, sw - 1), y1 = Math.min(y0 + 1, sh - 1);
  const ax = fx - x0, ay = fy - y0;
  const a = src[(y0 * sw + x0) * stride + off], b = src[(y0 * sw + x1) * stride + off];
  const c = src[(y1 * sw + x0) * stride + off], d = src[(y1 * sw + x1) * stride + off];
  return (a * (1 - ax) + b * ax) * (1 - ay) + (c * (1 - ax) + d * ax) * ay;
}

async function cutout(rgba, w, h, ai) {
  await load(ai);
  const N = S * S;
  // 1) reduz para 1024x1024 e normaliza como no treino do modelo
  const x = new Float32Array(3 * N);
  let mx = 1;
  for (let Y = 0; Y < S; Y++) {
    const fy = (Y + 0.5) * h / S - 0.5;
    for (let X = 0; X < S; X++) {
      const fx = (X + 0.5) * w / S - 0.5, i = Y * S + X;
      // pixels transparentes da foto contam como branco
      const al = bil(rgba, w, h, fx, fy, 4, 3) / 255;
      for (let c = 0; c < 3; c++) {
        const v = bil(rgba, w, h, fx, fy, 4, c) * al + 255 * (1 - al);
        x[c * N + i] = v; if (v > mx) mx = v;
      }
    }
  }
  const mean = [0.485, 0.456, 0.406];
  for (let c = 0; c < 3; c++) for (let i = 0; i < N; i++) x[c * N + i] = x[c * N + i] / mx - mean[c];
  const res = await session.run({ [session.inputNames[0]]: new ort.Tensor('float32', x, [1, 3, S, S]) });
  const p = res[session.outputNames[0]].data;
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < N; i++) { if (p[i] < lo) lo = p[i]; if (p[i] > hi) hi = p[i]; }
  const span = hi - lo || 1;

  // 2) volta ao tamanho da foto e separa produto (1) de fundo (0).
  //    Peças são opacas: nada de "meio transparente" no meio da peça.
  const M = w * h, mask = new Uint8Array(M);
  for (let y = 0; y < h; y++) {
    const fy = (y + 0.5) * S / h - 0.5;
    for (let xx = 0; xx < w; xx++) {
      const fx = (xx + 0.5) * S / w - 0.5;
      mask[y * w + xx] = (bil(p, S, S, fx, fy, 1, 0) - lo) / span > 0.5 ? 1 : 0;
    }
  }

  // 3) tira sujeirinhas soltas (pedaços minúsculos que não são a peça)
  const minArea = Math.max(12, Math.round(M * 0.00015));
  const seen = new Uint8Array(M), stack = new Int32Array(M), comp = [];
  for (let s = 0; s < M; s++) {
    if (!mask[s] || seen[s]) continue;
    let top = 0; stack[top++] = s; seen[s] = 1; comp.length = 0;
    while (top) {
      const i = stack[--top]; comp.push(i);
      const cx = i % w;
      if (cx > 0 && mask[i - 1] && !seen[i - 1]) { seen[i - 1] = 1; stack[top++] = i - 1; }
      if (cx < w - 1 && mask[i + 1] && !seen[i + 1]) { seen[i + 1] = 1; stack[top++] = i + 1; }
      if (i >= w && mask[i - w] && !seen[i - w]) { seen[i - w] = 1; stack[top++] = i - w; }
      if (i < M - w && mask[i + w] && !seen[i + w]) { seen[i + w] = 1; stack[top++] = i + w; }
    }
    if (comp.length < minArea) for (const i of comp) mask[i] = 0;
  }

  // 4) borda suave e limpa (desfoque leve de ~1 px, só na borda)
  let a = new Float32Array(M), t = new Float32Array(M);
  for (let i = 0; i < M; i++) a[i] = mask[i];
  for (let pass = 0; pass < 2; pass++) {
    for (let y = 0; y < h; y++) for (let xx = 0; xx < w; xx++) {
      const i = y * w + xx, l = xx > 0 ? a[i - 1] : a[i], r = xx < w - 1 ? a[i + 1] : a[i];
      t[i] = (l + 2 * a[i] + r) / 4;
    }
    for (let y = 0; y < h; y++) for (let xx = 0; xx < w; xx++) {
      const i = y * w + xx, u = y > 0 ? t[i - w] : t[i], d = y < h - 1 ? t[i + w] : t[i];
      a[i] = (u + 2 * t[i] + d) / 4;
    }
  }

  // 5) tira o "halo" da cor do fundo que gruda na borda da peça
  const out = new Uint8ClampedArray(rgba.length);
  const R = 6;
  for (let i = 0; i < M; i++) {
    const al = a[i] * (rgba[i * 4 + 3] / 255);
    out[i * 4] = rgba[i * 4]; out[i * 4 + 1] = rgba[i * 4 + 1]; out[i * 4 + 2] = rgba[i * 4 + 2];
    out[i * 4 + 3] = Math.round(al * 255);
    if (a[i] <= 0.02 || a[i] >= 0.98) continue;
    const cx = i % w, cy = (i / w) | 0;
    let br = 0, bg = 0, bb = 0, n = 0;
    for (let yy = Math.max(0, cy - R); yy <= Math.min(h - 1, cy + R); yy++)
      for (let xx = Math.max(0, cx - R); xx <= Math.min(w - 1, cx + R); xx++) {
        const j = yy * w + xx;
        if (a[j] < 0.02) { br += rgba[j * 4]; bg += rgba[j * 4 + 1]; bb += rgba[j * 4 + 2]; n++; }
      }
    if (!n) continue;
    br /= n; bg /= n; bb /= n;
    const k = Math.max(a[i], 0.25);
    out[i * 4] = (rgba[i * 4] - (1 - k) * br) / k;
    out[i * 4 + 1] = (rgba[i * 4 + 1] - (1 - k) * bg) / k;
    out[i * 4 + 2] = (rgba[i * 4 + 2] - (1 - k) * bb) / k;
  }
  return out;
}


onmessage = async e => {
  const { id, rgba, w, h, ai } = e.data;
  try {
    const out = await cutout(rgba, w, h, ai);
    postMessage({ id, rgba: out }, [out.buffer]);
  } catch (err) {
    postMessage({ id, error: String((err && err.message) || err) });
  }
};
