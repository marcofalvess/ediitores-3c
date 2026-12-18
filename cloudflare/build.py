# Monta a pasta public/ do site a partir da versão web dos editores.
import os, json, shutil, re, sys
W = sys.argv[1]            # pasta extraída de web_editores.tgz
SRC = sys.argv[2]          # pasta extraída de app_fonte.tgz (app/)
ORT = sys.argv[3]          # onnxruntime-web/dist
HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, 'public')
shutil.rmtree(OUT, ignore_errors=True)
os.makedirs(OUT + '/lib'); os.makedirs(OUT + '/ai')
for f in ['pdf-lib.min.js', 'fontkit.umd.min.js', 'pdfjs.min.js', 'pdfjs.worker.min.js']:
    shutil.copy(f'{SRC}/app/lib/{f}', OUT + '/lib/')
shutil.copy(f'{ORT}/ort.bundle.min.mjs', OUT + '/lib/')
for f in os.listdir(W + '/ai'):
    if f.endswith('.zip'): shutil.copy(f'{W}/ai/{f}', OUT + '/ai/')
CDN = {
 'https://cdnjs.cloudflare.com/ajax/libs/pdf-lib/1.17.1/pdf-lib.min.js': '/lib/pdf-lib.min.js',
 'https://unpkg.com/@pdf-lib/fontkit@1.1.1/dist/fontkit.umd.min.js': '/lib/fontkit.umd.min.js',
 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js': '/lib/pdfjs.min.js',
 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js': '/lib/pdfjs.worker.min.js',
 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.20.1/dist/ort.bundle.min.mjs': '/lib/ort.bundle.min.mjs',
}
import hashlib
VER = hashlib.sha256(b''.join(open(os.path.join(HERE, p), 'rb').read() for p in ['desk-web.js', 'app/app.js', 'app/engine.js', 'app/index-catalogo.html', 'app/index-lancamentos.html'])).hexdigest()[:10]
def sub(s):
    for a, b in CDN.items(): s = s.replace(a, b)
    return s
APPSRC = os.path.join(HERE, 'app')   # código dos editores: fica no repositório (fonte única)
for app in ['catalogo', 'lancamentos']:
    o = f'{OUT}/{app}'
    os.makedirs(o + '/data')
    # dados originais (catálogo de partida e pacotes de fotos): vêm de web_editores.tgz
    for f in ['catalog.json', 'packs.json']: shutil.copy(f'{W}/{app}/data/{f}', f'{o}/data/')
    for f in ['app.js', 'engine.js', 'bgworker-web.js']: shutil.copy(f'{APPSRC}/{f}', o)
    shutil.copytree(f'{APPSRC}/lib', f'{o}/lib')
    shutil.copy(f'{APPSRC}/index-{app}.html', f'{o}/index.html')
    shutil.copy(f'{HERE}/desk-web.js', o)
    for f in ['index.html', 'app.js', 'bgworker-web.js']:
        p = f'{o}/{f}'; s = sub(open(p, encoding='utf-8').read())
        if f == 'index.html':
            s = re.sub(r'<meta name="claude:search"[^>]*>\n?', '', s)
            s = s.replace('<meta charset="utf-8">', '<meta charset="utf-8">\n<link rel="icon" href="/icon.png">', 1)
            # cada publicação muda o endereço dos scripts: ninguém fica com uma parte velha e outra nova
            for js in ['desk-web.js', 'engine.js', 'app.js', 'lib/fonts.js']:
                s = s.replace(f'<script src="{js}"></script>', f'<script src="{js}?v={VER}"></script>')
        assert 'cdnjs' not in s and 'unpkg' not in s and 'jsdelivr' not in s, (app, f)
        open(p, 'w', encoding='utf-8').write(s)
    ix = json.load(open(f'{o}/data/packs.json'))
    n = len(ix['packs'])
    ix['packs'] = {str(i): f'data/pack{i}.zip' for i in range(1, n + 1)}
    for i in range(1, n + 1): shutil.copy(f'{W}/{app}_packs/pack{i}.zip', f'{o}/data/')
    info = json.load(open(f'{W}/ai/info.json'))
    ix['ai'] = {'wasm': ['/ai/ort_wasm.zip', *info['wasm']], 'model': [[f'/ai/modelo{i+1}.zip', *m] for i, m in enumerate(info['model'])]}
    json.dump(ix, open(f'{o}/data/packs.json', 'w'), separators=(',', ':'))
shutil.copy(f'{SRC}/app/icon.png', OUT + '/icon.png')
shutil.copy(f'{SRC}/app/lib/logo_3c_dark.svg', OUT + '/logo.svg')
shutil.copy(f'{HERE}/home.html', OUT + '/index.html')
open(OUT + '/_headers', 'w').write('''/*
  Cross-Origin-Opener-Policy: same-origin
  Cross-Origin-Embedder-Policy: credentialless
/catalogo/*
  Cache-Control: no-cache
/lancamentos/*
  Cache-Control: no-cache
/ai/*
  Cache-Control: public, max-age=604800
/lib/*
  Cache-Control: public, max-age=604800
''')
big = [(p, os.path.getsize(p)) for d, _, fs in os.walk(OUT) for p in [os.path.join(d, f) for f in fs] if os.path.getsize(p) > 25 * 1024 * 1024]
assert not big, big
print('ok', sum(len(fs) for _, _, fs in os.walk(OUT)), 'arquivos')
