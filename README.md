# garimpo

> Antes se chamava RecomendarMúsicas. O projeto na Vercel e o endereço continuam com o nome antigo.

Um site (para desktop) que conecta no seu Spotify, entende o seu gosto em detalhe e recomenda música nova
com **% de chance de você curtir** e **o porquê**. Ele aprende com você o tempo todo, de forma discreta, e
exporta as playlists pro Spotify.

> Status: **F1 + boa parte da F2** do plano.
> - Já funciona: login, importação, análise de cada música, modelo pessoal com aprendizado online, dossiê
>   e hipóteses da IA, 5 modos de recomendação, player com medição de escuta, sinais vindos do Spotify,
>   configurações que se ajustam sozinhas, painel de precisão e exportação.
> - Fica para depois: amigos, embeddings de áudio e importação do Histórico Estendido.

---

## O seu site já está montado

| Parte | Estado |
|---|---|
| Banco (Supabase) | ✅ Projeto `ttsmvhvweniidydykpae` criado, tabelas criadas, acesso público bloqueado |
| Vercel | ✅ Projeto `recomendar-musicas`, ligado a este repositório: cada push nesta branch publica sozinho |
| Endereço | <https://recomendar-musicas.vercel.app> |
| Variáveis já cadastradas | `APP_URL`, `SUPABASE_URL`, `CLAUDE_MODEL`, `SESSION_SECRET`, `CRON_SECRET` (os dois segredos foram gerados aleatoriamente) |
| Testes | ✅ 31 testes de unidade, ponta a ponta com banco de verdade (63 verificações), interface no navegador e as fontes abertas ao vivo |

**Falta só o que depende das suas contas** (ninguém além de você consegue criar):

1. **Spotify**: crie o app (passo 1 abaixo) com o redirect
   `https://recomendar-musicas.vercel.app/api/auth/callback` e cadastre os e-mails em **User Management**.
2. **Chaves**: em **Vercel → recomendar-musicas → Settings → Environment Variables**, adicione:
   - `SPOTIFY_CLIENT_ID` e `SPOTIFY_CLIENT_SECRET` (do app do Spotify);
   - `LASTFM_API_KEY` (passo 2);
   - `ANTHROPIC_API_KEY` (passo 3, recomendado);
   - `SUPABASE_SECRET_KEY`: Supabase → projeto → **Project Settings → API Keys** → **Secret keys** →
     copie a `sb_secret_...`.
3. **Redeploy**: Vercel → **Deployments** → no último, **⋯ → Redeploy** (variáveis novas só valem
   depois de um deploy).

Enquanto faltar algo, a página inicial mostra um aviso dizendo exatamente o quê
(o mesmo que <https://recomendar-musicas.vercel.app/api/health>). Quando sumir, é só entrar com o Spotify.

---

## Como a precisão funciona (em 1 minuto)

1. **O "cartão" de cada música.** São mais de 150 números por faixa:
   - tags da comunidade (Last.fm);
   - energia, clima e dançabilidade (ReccoBeats);
   - BPM (Deezer) e ano do primeiro lançamento (MusicBrainz);
   - quão nichada ela é;
   - o que a IA descreve: tipo de vocal, produção, humor, cena, idioma, contexto cultural
     (ex.: *viralizou no TikTok em 2020*, *trilha de jogo*) e **para que se ouve**
     (pra jogar, treinar, estudar, dirigir, festa, relaxar, dormir, a dois).
2. **Um modelo só seu.** Uma regressão logística bayesiana que aprende com cada sinal e sabe o quanto ainda
   não sabe. Ela usa *Thompson sampling* para testar coisas novas na medida certa.
3. **Sinais sutis.** O site aprende sem você precisar avaliar nada:
   - ouviu até o fim, ouviu boa parte ou pulou (no player do site);
   - salvou;
   - **ouviu depois no próprio Spotify** ou **curtiu depois**;
   - **tirou da playlist exportada**;
   - 👍/👎 e "já conheço" (opcionais);
   - viu no topo da lista e não tocou.
4. **Perfil que se ajusta sozinho.** Os controles são nicho ↔ popular, energia, época, descoberta e
   vocal ↔ instrumental. Cada um começa no automático e muda no máximo um pouco por dia. Se você mexer,
   ele respeita. Com o cadeado, ninguém muda.
5. **Um cientista do seu gosto.** A cada ~25 sinais o Claude reescreve um dossiê com padrões e hipóteses.
   Duas vagas de cada lista testam essas hipóteses, e o resultado confirma ou derruba cada uma.
6. **O fio condutor de cada playlist.** Em "completar playlist" (e num dos seus lados), o site treina um
   modelo **só daquele conjunto**. Ele compara a playlist com o resto da sua biblioteca, com música em geral,
   com faixas "parecidas no gênero" e com as próprias candidatas. Assim aparece o que **define** a playlist,
   mesmo quando não é o gênero: *pra jogar*, *viralizou em 2020*, *anos 80*, *em espanhol*, *aberturas de anime*.
   - As regras claras viram buscas por tag no Last.fm. Exemplo: *pra jogar* → `gaming`.
   - O Claude lê o nome e as faixas e diz o tema com as próprias palavras.
   - Tudo isso aparece no cartão **"O padrão que encontrei"**.

Pipeline de cada lista:

1. **Sementes:** escolhidas conforme o modo.
2. **Candidatas:** similares do Last.fm, grafo de artistas do Last.fm e do Deezer, e sugestões do Claude.
3. **Busca no Spotify.**
4. **Análise na hora** de cada candidata.
5. **Filtros:** já ouvida, "já conheço", excluídos, idioma, música feita por IA.
6. **Modelo pessoal:** fica o top 60.
7. **Claude:** escolhe as 20 finais e explica cada uma.
8. **Calibração:** compara o % previsto com o que aconteceu de verdade.

---

## Antes de começar: limites do Spotify (dez/2026)

- O app fica em **Development Mode**: no máximo **5 usuários** (você + 4 amigos), cadastrados à mão.
- **O dono do app precisa ter Spotify Premium.**
- O Spotify não fornece mais recomendações, *audio features*, artistas relacionados nem popularidade.
  Por isso o site usa Last.fm, Deezer, MusicBrainz, ReccoBeats e Claude. O Spotify fica só com login,
  histórico, sinais e exportação.
- Os termos do Spotify proíbem treinar IA com o conteúdo dele. O modelo aqui é pessoal e usa features
  de fontes abertas. Revise os termos antes de abrir para o público.

---

## Passo a passo para rodar no seu computador

Você vai precisar de: **Node.js 20 ou mais novo** e ~20 minutos.

### 1. Spotify (obrigatório)

1. Entre em <https://developer.spotify.com/dashboard> com a conta **Premium** e clique em **Create app**.
2. Preencha:
   - **Redirect URI:** `http://127.0.0.1:3000/api/auth/callback`.
     Tem que ser exatamente assim: `127.0.0.1`, não `localhost`.
   - **APIs used:** marque **Web API**.
3. Em **Settings**, copie o **Client ID** e o **Client secret**.
4. Em **User Management**, adicione o nome e o e-mail da conta Spotify de cada pessoa que vai usar
   (a sua também). Até 5.

### 2. Last.fm (obrigatório, grátis)

Crie uma chave em <https://www.last.fm/api/account/create> (pode pôr qualquer nome de aplicativo) e copie
a **API key**.

### 3. Anthropic / Claude (recomendado)

1. Crie uma chave em <https://console.anthropic.com/settings/keys> e coloque créditos na conta.
2. Sem a chave o site funciona, mas sem a parte "uau":
   - não há descrições da IA nem dossiê;
   - as explicações das recomendações ficam simples.

### 4. Supabase (o banco de dados, grátis)

1. Crie um projeto em <https://supabase.com/dashboard>.
2. Abra **SQL Editor → New query**, cole todo o conteúdo de `supabase/migrations/0001_init.sql` e clique
   em **Run**.
3. Em **Project Settings → API**, copie:
   - a **Project URL**;
   - uma **Secret key** (`sb_secret_...`). A antiga `service_role` também funciona.

   Essa chave é secreta: ela só fica no servidor, nunca no navegador.

### 5. Variáveis de ambiente

Copie o modelo e preencha com o que você pegou nos passos anteriores:

```bash
cp .env.example .env.local
```

Para o `SESSION_SECRET`, gere um valor aleatório:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

No `MUSICBRAINZ_USER_AGENT`, troque o contato pelo seu e-mail ou site (o MusicBrainz pede isso).

### 6. Rodar

```bash
npm install
```

```bash
npm run dev
```

Abra **<http://127.0.0.1:3000>**. Use esse endereço, não `localhost`, senão o login não volta.

1. **Entrar com Spotify**: o site importa suas mais ouvidas, curtidas e playlists.
2. Deixe a página **Analisando** aberta. Na primeira vez, a análise de cada música leva alguns minutos.
   O modelo fica pronto antes de a análise terminar. As descrições da IA chegam em lote (até ~1 h, com
   50% de desconto).
3. Vá em **Descobrir**, escolha um modo e gere sua primeira lista.

---

## Usando

| Página | O que tem |
|---|---|
| **Descobrir** | 5 modos: pelo meu estilo (ou um dos seus "lados"), tipo essa música, completar playlist, aleatório (distância de 1 a 10) e surpreenda-me. No modo playlist, o cartão "O padrão que encontrei" mostra o fio condutor. Player embutido que mede a escuta, 👍/👎, "já conheço" e **Salvar no Spotify**. |
| **Seu DNA** | Resumo da IA, padrões com % de cobertura, seus lados musicais, hipóteses (em teste, confirmadas ou derrubadas), o que pesa pra você, gêneros, décadas, nicho, som, humores, idiomas, pra que você ouve e contexto cultural. |
| **Precisão** | Semana a semana: ouvidas até o fim, puladas, salvas e ouvidas depois no Spotify. Previsto vs. real (calibração), um teste offline e o custo da IA. |
| **Configurações** | Controles automático/manual/travado, artistas e gêneros excluídos, idiomas, filtro de música feita por IA, quais fontes contam como seu gosto e apagar seus dados. |

Dica: quanto mais você ouve pelo player do site (ou depois, no Spotify), mais preciso ele fica.
Não precisa avaliar nada.

---

## Publicar na internet (Vercel)

Já está feito para o seu site (veja "O seu site já está montado"). Para montar outro do zero:

1. Importe o repositório na Vercel e cadastre as mesmas variáveis do `.env.local`, com
   `APP_URL=https://seu-site.vercel.app` (sem `APP_URL`, o site usa o domínio de produção da Vercel).
2. No Spotify Dashboard, adicione o redirect `https://seu-site.vercel.app/api/auth/callback`.
3. Crie um `CRON_SECRET` aleatório. O `vercel.json` já agenda um cron diário (`/api/cron/daily`) que:
   - lê os sinais do Spotify de todo mundo;
   - atualiza dossiês atrasados;
   - adianta a fila de análise e dá nova chance ao que falhou por serviço fora do ar.
4. As rotas longas (importar, recomendar) usam até 300 s. Na Vercel isso pede o Fluid Compute, que já vem
   ligado por padrão (inclusive no plano Hobby).
5. Abra `/api/health` para conferir a configuração.

---

## Custos aproximados (Claude Opus 5.5)

| Uso | Custo |
|---|---|
| Descrição de cada música | Feita uma vez e reaproveitada por todos os usuários; quase tudo em lote, com 50% de desconto. Cerca de US$ 2–4 por 1.000 músicas. |
| Cada lista de 20 | Cerca de US$ 0,15–0,30: candidatas da IA, descrição das melhores e escolha final. |
| Dossiê | Cerca de US$ 0,10 por atualização. |

O custo real de cada chamada fica salvo (tabela `llm_usage`) e aparece no painel **Precisão**.

Para gastar bem menos, troque `CLAUDE_MODEL` para `claude-sonnet-5-5` ou `claude-haiku-5-5` (perde um pouco
de precisão nas descrições).

---

## Estrutura do código

```
app/                     páginas (/, /importar, /descobrir, /dna, /configuracoes, /precisao) e rotas /api/*
components/              interface: Discover, SpotifyPlayer (mede a escuta), DnaView, SettingsView, PrecisionView, Charts
lib/features/            vocabulário de tags + o vetor ("cartão") de cada música
lib/model/               regressão logística bayesiana, clusters (seus "lados"), configurações aprendidas
lib/reco/                filtros, ranking (Thompson), diversidade (MMR), calibração
lib/pipeline/            recomendação ponta a ponta, aprendizado com sinais, DNA, dossiê
lib/ai/                  Claude: descrições (sync e lote), dossiê, candidatas, escolha final
lib/enrich/              Last.fm, Deezer, MusicBrainz, ReccoBeats e a fila de análise
lib/spotify/             login (PKCE), cliente com limites, importação, busca, sinais do Spotify
supabase/migrations/     esquema do banco
tests/                   testes do motor com dados sintéticos (inclui o teste de holdout)
```

Comandos úteis:

```bash
npm test
```

Placar de padrões: o motor vê 20 faixas de uma playlist e precisa achar as 10 escondidas no meio de 60
distratoras (30 delas do mesmo gênero, mas fora do padrão). São 14 tipos de padrão num mundo sintético.

```bash
PATTERN_REPORT=1 npx vitest run tests/patterns.test.ts --reporter=verbose
```

```bash
npm run lint
```

```bash
npm run typecheck
```

```bash
npm run build
```

---

## Problemas comuns

| Problema | O que fazer |
|---|---|
| "Sua conta do Spotify ainda não foi liberada" | Adicione o e-mail em **User Management** no Spotify Dashboard. |
| `INVALID_CLIENT: Invalid redirect URI` | O redirect no Dashboard precisa ser idêntico ao `APP_URL` + `/api/auth/callback`. |
| O login volta para a página inicial sem entrar | Abra o site por `http://127.0.0.1:3000`, não por `localhost`. |
| "Limite da API do Spotify atingido" | O Development Mode tem limite baixo. Espere alguns minutos. |
| A análise parou | Abra **/importar** e clique em "Só continuar a análise". |
| O player toca só 30 segundos | Entre no Spotify no mesmo navegador (open.spotify.com) para ouvir a música inteira. |
| A página inicial mostra "Falta configurar o site" | Siga a dica de cada item. Depois de mudar variáveis na Vercel, faça **Redeploy**. |
| "Essa chave não tem acesso às tabelas" | Você colou a chave *publishable*. Use a **Secret key** (`sb_secret_...`). |
| Quero saber se Deezer/MusicBrainz/ReccoBeats mudaram | `LIVE=1 npx vitest run tests/live.test.ts` testa as três ao vivo. |

---

## Privacidade

- Os tokens do Spotify e seus dados ficam no **seu** Supabase.
- A sessão é um cookie assinado (httpOnly).
- Para a IA vai só o necessário: nomes de músicas e artistas e estatísticas do gosto. Nunca seu e-mail.
- Em **Configurações → Apagar meus dados** você remove tudo do site.
