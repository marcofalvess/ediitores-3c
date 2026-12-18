# Editores 3C no Cloudflare

Site com os dois editores (Catálogo e Lançamentos), servido por um Worker com arquivos estáticos.
O que a equipe salva (catálogo salvo, fotos novas, histórico de 20 versões) fica no KV `DATA`.
Ler é livre; gravar pede a senha da empresa (secret `EDITORES_SENHA` do Worker).

Montar `public/` (os arquivos grandes ficam nos project files, em `web_editores/`):

    tar xzf web_editores.tgz -C /tmp/web; tar xzf app_fonte.tgz -C /tmp/src
    npm pack onnxruntime-web@1.20.1 && tar xzf onnxruntime-web-1.20.1.tgz -C /tmp/ort
    python3 -I build.py /tmp/web /tmp/src /tmp/ort/package/dist

Publicar: `npx wrangler deploy` (com CLOUDFLARE_API_TOKEN e CLOUDFLARE_ACCOUNT_ID).
Teste local: `.dev.vars` com `EDITORES_SENHA=...` e `npx wrangler dev`.
