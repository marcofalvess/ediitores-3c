# Editores 3C no Cloudflare

Site com os dois editores (Catálogo e Lançamentos), servido por um Worker com arquivos estáticos.
Este é o meio oficial de atualizar os catálogos: tudo aqui foi feito para não perder nem corromper nada.

## Como os dados ficam guardados

- **Arquivos** (catálogo salvo, compactado em gzip; fotos novas): blobs no KV `DATA`. Cada um é gravado uma vez
  e nunca muda. Vai com tamanho e SHA-256; o servidor recusa o que chega diferente e o navegador confere de novo ao ler.
- **Estado** (versão atual, histórico, índice das fotos): Durable Object `Estado`, um por editor. É a única fonte da
  verdade, com leitura sempre atualizada e gravação atômica.
- **Salvar** = enviar o arquivo e depois `POST /api/<editor>/salvar` com `base` (a versão de onde a pessoa partiu).
  Se outra pessoa salvou no meio, o servidor responde 409 e o editor pergunta o que fazer; ninguém grava por cima sem saber.
  O `commit` (id aleatório) torna o pedido repetível sem duplicar quando a internet cai na resposta.
- **Antes de salvar**, o navegador confere o catálogo (linhas, itens, fotos, símbolos, arquivos originais) e pede
  confirmação se a versão nova tiver bem menos itens ou linhas. O servidor ainda recusa catálogo que use foto não enviada.
- **Histórico**: as 200 últimas versões, com quem salvou e quantos itens. Botão **Versões** no editor: baixar ou restaurar
  (restaurar cria uma versão nova; nada é apagado). O navegador nunca apaga arquivos.
- **Rascunho**: enquanto há alterações não salvas, uma cópia fica no IndexedDB do computador e é oferecida de volta ao reabrir.
- **Aviso**: a cada 45 s o editor verifica se alguém salvou uma versão nova e mostra uma faixa.
- Abas abertas antes de uma atualização continuam funcionando (rotas `/api/<editor>/doc/...` antigas passam pelo estado novo).

Ler é livre; gravar pede a senha da empresa (secret `EDITORES_SENHA` do Worker).

## Código

- `app/`: código dos editores (app.js, engine.js, index-*.html, lib/). **Fonte única**: mude aqui.
- `desk-web.js`: ponte do editor com o servidor (salvar, ler, versões, rascunho).
- `src/worker.js`: servidor (API + Durable Object).
- Dados grandes (catálogo original, pacotes de fotos, IA) ficam nos project files, em `web_editores/`.

## Montar e publicar

    tar xzf web_editores.tgz -C /tmp/web; tar xzf app_fonte.tgz -C /tmp/src
    npm pack onnxruntime-web@1.20.1 && tar xzf onnxruntime-web-1.20.1.tgz -C /tmp/ort
    python3 -I build.py /tmp/web /tmp/src /tmp/ort/package/dist

Testar antes de publicar (servidor local com `.dev.vars` contendo `EDITORES_SENHA=teste123`):

    npx wrangler dev --port 8787 &
    node test/api.test.mjs http://127.0.0.1:8787 teste123 full
    node test/e2e.test.cjs http://127.0.0.1:8787 teste123

Publicar: `npx wrangler deploy` (com CLOUDFLARE_API_TOKEN e CLOUDFLARE_ACCOUNT_ID). Depois, conferir em produção
(usa o editor oculto "teste", não mexe nos catálogos): `node test/api.test.mjs https://editores-3c.3cautomotivemeli.workers.dev "$EDITORES_SENHA"`.
