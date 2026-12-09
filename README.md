# garimpo

> Antes se chamava RecomendarMúsicas. O projeto na Vercel e o endereço continuam com o nome antigo.

Um site (para desktop) que conecta no seu Spotify, entende o seu gosto em detalhe e recomenda música nova
com **% de chance de você curtir** e **o porquê**. Ele aprende com você o tempo todo, de forma discreta, e
exporta as playlists pro Spotify.

> Status: **F1 + F2 + parte da F3** do plano.
> - Já funciona: login, importação, análise de cada música, modelo pessoal com aprendizado online, dossiê
>   e hipóteses da IA, 5 modos de recomendação, player com medição de escuta, sinais vindos do Spotify,
>   configurações que se ajustam sozinhas, painel de precisão e exportação.
> - Novidades: **ouvido de verdade** (o som de cada música é medido pelas prévias, de graça),
>   **histórico completo** do Spotify, **playlist semanal automática**, **modo deslizar**,
>   **pacote do dia** e **retrospectiva do mês**.
> - Fica para depois: amigos.

---

## O seu site já está montado

| Parte | Estado |
|---|---|
| Banco (Supabase) | ✅ Projeto `ttsmvhvweniidydykpae` criado, tabelas criadas, acesso público bloqueado |
| Vercel | ✅ Projeto `recomendar-musicas`, ligado a este repositório: cada push nesta branch publica sozinho |
| Endereço | <https://recomendar-musicas.vercel.app> |
| Variáveis já cadastradas | `APP_URL`, `SUPABASE_URL`, `CLAUDE_MODEL`, `SESSION_SECRET`, `CRON_SECRET` (os dois segredos foram gerados aleatoriamente) |
| Testes | ✅ 68 testes de unidade, ponta a ponta com banco de verdade (72 verificações com ListenBrainz e 69 com Last.fm, mais 71 nas novidades), interface no navegador e as fontes abertas ao vivo |

**Falta só o que depende das suas contas** (ninguém além de você consegue criar):

1. **Spotify**: crie o app (passo 1 abaixo) com o redirect
   `https://recomendar-musicas.vercel.app/api/auth/callback` e cadastre os e-mails em **User Management**.
2. **Chaves**: em **Vercel → recomendar-musicas → Settings → Environment Variables**, adicione:
   - `SPOTIFY_CLIENT_ID` e `SPOTIFY_CLIENT_SECRET` (do app do Spotify);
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
   - tags da comunidade e popularidade (ListenBrainz, grátis; ou Last.fm, se você tiver a chave paga);
   - energia, clima e dançabilidade (ReccoBeats);
   - BPM (Deezer) e ano do primeiro lançamento (MusicBrainz);
   - **o som em si**: o site ouve a prévia de 30 s de cada música (Deezer) e mede brilho, peso dos graves,
     distorção, batida, andamento, tom maior ou menor e o timbre (24 números). Roda no próprio servidor,
     sem IA e sem custo;
   - quão nichada ela é;
   - o que a IA descreve: tipo de vocal, produção, humor, cena, idioma, contexto cultural
     (ex.: *viralizou no TikTok em 2020*, *trilha de jogo*) e **para que se ouve**
     (pra jogar, treinar, estudar, dirigir, festa, relaxar, dormir, a dois).
   - **marcas livres**, sem lista fixa: o que nenhum campo acima previu (ex.: *letra sobre saudade*,
     *música de churrasco*, *pra faxina*). Vêm da IA (que reaproveita a grafia das marcas já usadas) e
     das tags da comunidade que não cabem no vocabulário. Entram no vetor por *hashing*, então qualquer
     marca nova vira número sem migração, e o modelo de cada pessoa aprende o peso dela sozinho.
2. **Um modelo só seu.** Uma regressão logística bayesiana que aprende com cada sinal e sabe o quanto ainda
   não sabe. Ela usa *Thompson sampling* para testar coisas novas na medida certa.
3. **Sinais sutis.** O site aprende sem você precisar avaliar nada:
   - ouviu até o fim, ouviu boa parte ou pulou (no player do site);
   - salvou;
   - **ouviu depois no próprio Spotify** ou **curtiu depois**;
   - **tirou da playlist exportada** (inclusive da playlist semanal);
   - deslizou pra direita ou pra esquerda (modo deslizar);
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
   - As regras claras viram buscas por tag na comunidade (ListenBrainz ou Last.fm). Exemplo: *pra jogar* → `gaming`.
   - O Claude lê o nome e as faixas e diz o tema com as próprias palavras.
   - Tudo isso aparece no cartão **"O padrão que encontrei"**.
7. **Medido, não achado.** Mexer no motor sem medir é chute, e parâmetro demais piora a previsão. Então:
   - **Experimentos intercalados.** Algumas listas misturam duas formas de escolher, faixa sim, faixa não
     (a IA escolhendo a dedo × só o modelo; pesos aprendidos × pesos fixos), e guardam quem escolheu cada
     faixa. Ganha quem levar mais reações boas. O placar (com teste estatístico) fica em Precisão. A IA só é
     chamada nas listas em que ela é um dos lados.
   - **Laboratório em músicas novas.** Uma vez por semana, o modelo treina só com o passado e tenta prever
     como você reagiu às recomendações que vieram depois (AUC). Depois tira um grupo de características por
     vez: se acerta mais sem ele, nas duas metades do teste, aquele grupo ganha um **freio** (o modelo passa a
     exigir mais evidência dele). Nenhum parâmetro novo: só confiança diferente por grupo.
   - **Pesos do ranking aprendidos.** A nota final junta vários fatores (modelo, perfil, fontes, seus lados,
     negativos, quantas fontes concordam). Um combinador pequeno (9 números) aprende quanto cada um vale com
     os resultados reais, partindo dos pesos fixos e só se afastando com evidência.
   - **Prévia vale menos.** Ouvir a prévia de 30 s inteira é um sinal mais fraco que ouvir a faixa inteira.
8. **Você no controle, com o mínimo de esforço.**
   - **Motivo vira controle:** os motivos de cada faixa (*vocal sussurrado*, *“letra sobre saudade”*) têm
     **+** e **−**. "Mais disso" ou "menos disso" vira um sinal direto naquela característica, na hora.
   - **Placar da semana** (acertos, erros, previsto × real) e **hipóteses à vista** no Descobrir.
   - **Viagem:** uma lista que sai de um lado seu e chega em outro (ou fora da bolha), música a música.
   - **Vibe de agora:** lê o que você ouviu no Spotify nas últimas 3 horas e continua no mesmo clima.
   - **Antes de bombar:** o site guarda quantos ouvintes cada faixa tinha quando foi recomendada e mede de
     novo todo mês. As que explodiram depois aparecem como prova de que o garimpo chega antes.

Pipeline de cada lista:

1. **Sementes:** escolhidas conforme o modo.
2. **Candidatas:** músicas parecidas e grafo de artistas da comunidade (ListenBrainz ou Last.fm), artistas
   relacionados do Deezer, buscas por tag e sugestões do Claude.
3. **Busca no Spotify.**
4. **Análise na hora** de cada candidata.
5. **Filtros:** já ouvida, "já conheço", excluídos, idioma, música feita por IA.
6. **Modelo pessoal:** fica o top 60.
7. **Escolha final:** o Claude escolhe a dedo e explica cada uma, ou (nas listas de experimento) a escolha dele é intercalada com a do modelo ou a do combinador, para medir quem acerta mais.
8. **Calibração:** compara o % previsto com o que aconteceu de verdade.

---

## Antes de começar: limites do Spotify (dez/2026)

- O app fica em **Development Mode**: no máximo **5 usuários** (você + 4 amigos), cadastrados à mão.
- **O dono do app precisa ter Spotify Premium.**
- O Spotify não fornece mais recomendações, *audio features*, artistas relacionados nem popularidade.
  Por isso o site usa ListenBrainz, Deezer, MusicBrainz, ReccoBeats e Claude. O Spotify fica só com login,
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

### 2. Tags e músicas parecidas: nada a fazer

Vêm do **ListenBrainz** (da mesma fundação do MusicBrainz): grátis e sem chave.

> **E o Last.fm?** Desde 1º de dezembro de 2026 o Last.fm só libera a API para quem assina o **Pro**.
> Se você assinar, crie a chave em <https://www.last.fm/api/account/create> e coloque em `LASTFM_API_KEY`:
> o site passa a usar o Last.fm no lugar do ListenBrainz (a comunidade dele é maior). Sem a chave, tudo
> funciona do mesmo jeito.

### 3. Anthropic / Claude (recomendado)

1. Crie uma chave em <https://console.anthropic.com/settings/keys> e coloque créditos na conta.
2. Sem a chave o site funciona, mas sem a parte "uau":
   - não há descrições da IA nem dossiê;
   - as explicações das recomendações ficam simples.

### 4. Supabase (o banco de dados, grátis)

1. Crie um projeto em <https://supabase.com/dashboard>.
2. Abra **SQL Editor → New query**, cole todo o conteúdo de `supabase/migrations/0001_init.sql` e clique
   em **Run**. Depois faça o mesmo com `supabase/migrations/0002_weekly_pack_monthly_sound.sql`.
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
| **Descobrir → Lista** | 7 modos: pelo meu estilo (ou um dos seus "lados"), tipo essa música, completar playlist, aleatório (distância de 1 a 10), surpreenda-me, **viagem** (de um lado seu até outro, ou fora da bolha) e **vibe de agora**. Motivos com **+**/**−** ("mais disso / menos disso"), placar da semana, hipóteses em teste e "você ouviu antes de bombar". No modo playlist, o cartão "O padrão que encontrei" mostra o fio condutor. Player embutido que mede a escuta, 👍/👎, "já conheço" e **Salvar no Spotify**. |
| **Descobrir → Deslizar** | Uma música por vez, tocando a prévia na hora. Direita = curti, esquerda = não, pra cima = já conheço (no teclado: ← → ↑ e espaço pra pausar). No fim, salva as curtidas no Spotify. |
| **Descobrir → Pacote do dia** | 5 cartas novas por dia, viradas uma a uma. Cada carta tem raridade (comum, rara, épica, lendária) conforme o quão nichada e o quão certeira ela é. A última é sempre a especial. Abrir em dias seguidos faz sequência, e a coleção vai juntando. |
| **Seu DNA → Retrospectiva do mês** | Em story: quantas recomendações, quantas você ouviu e curtiu, suas mais ouvidas do mês, o melhor achado, as músicas que entraram no seu gosto, como o seu gosto mudou desde o mês passado e os pacotes abertos. Os meses anteriores ficam guardados. |
| **Seu DNA** | Resumo da IA, padrões com % de cobertura, seus lados musicais, hipóteses (em teste, confirmadas ou derrubadas), o que pesa pra você, gêneros, décadas, nicho, som, **o que o ouvido mediu** (ex.: graves pesados, batida marcada, BPM típico), humores, idiomas, pra que você ouve e contexto cultural. |
| **Precisão** | Semana a semana: ouvidas até o fim, puladas, salvas e ouvidas depois no Spotify. Previsto vs. real (calibração), um teste offline, **quem escolhe melhor** (experimentos), o **laboratório** (acerto em músicas novas e freio por grupo, com botão para rodar agora), os **pesos do ranking** aprendidos e o custo da IA. |
| **Configurações** | Controles automático/manual/travado, artistas e gêneros excluídos, idiomas, filtro de música feita por IA, quais fontes contam como seu gosto e apagar seus dados. Também: **Playlist semanal** e **Histórico completo** (abaixo). |

### Playlist semanal automática

Em **Configurações → Playlist semanal**, ligue a chave. O site cria no seu Spotify uma playlist privada
chamada **garimpo da semana** com 30 músicas e troca as faixas sozinho a cada 7 dias (pelo cron, mesmo com o
site fechado). A playlist é a mesma, então dá pra seguir ela no celular. **Tirar uma música dela ensina o que você
não curte**: na troca seguinte, o site percebe o que sumiu e conta como sinal negativo.

### Histórico completo do Spotify

O Spotify só mostra pro site as últimas 50 músicas tocadas. Para ele conhecer **tudo** o que você já ouviu:

1. No Spotify: **Conta → Privacidade → Baixar seus dados**, marque **Histórico de streaming estendido**
   (chega por e-mail, às vezes leva alguns dias).
2. Em **Configurações → Histórico completo**, mande o `.zip` inteiro.

O arquivo é aberto **no seu navegador**; para o site vai só um resumo por música (quantas vezes ouviu, quantas
pulou, quando). Resultado: nada que você já ouviu volta como recomendação, o que você ouviu muito pesa no
modelo e o que você sempre pulava conta contra.

Dica: quanto mais você ouve pelo player do site (ou depois, no Spotify), mais preciso ele fica.
Não precisa avaliar nada.

---

## Publicar na internet (Vercel)

Já está feito para o seu site (veja "O seu site já está montado"). Para montar outro do zero:

1. Importe o repositório na Vercel e cadastre as mesmas variáveis do `.env.local`, com
   `APP_URL=https://seu-site.vercel.app` (sem `APP_URL`, o site usa o domínio de produção da Vercel).
2. No Spotify Dashboard, adicione o redirect `https://seu-site.vercel.app/api/auth/callback`.
3. Crie um `CRON_SECRET` aleatório. O `vercel.json` já agenda dois crons, uma vez por dia cada (o limite do
   plano Hobby; o horário pode variar dentro da hora):
   - `/api/cron/daily`: confere playlists novas ou editadas no Spotify, lê os sinais do Spotify de todo mundo, atualiza dossiês atrasados, adianta a fila de
     análise, dá nova chance ao que falhou por serviço fora do ar e, no dia 1º, guarda a foto do mês que acabou;
   - `/api/cron/weekly`: renova a playlist semanal de quem ligou e já está há 7 dias com a mesma.
4. As rotas longas (importar, recomendar) usam até 300 s. Na Vercel isso pede o Fluid Compute, que já vem
   ligado por padrão (inclusive no plano Hobby).
5. Abra `/api/health` para conferir a configuração.

---

## Custos aproximados (modo econômico: Claude Haiku 5.5)

O site usa o **Haiku 5.5**, o modelo mais barato (US$ 0,10 por milhão de tokens lidos e US$ 0,50 por milhão escritos,
cerca de 40 vezes menos que o Opus). Para uso pessoal, o gasto fica em centavos por mês:

| Uso | Custo |
|---|---|
| Descrição de cada música | Feita uma vez e reaproveitada por todos os usuários, quase tudo em lote (50% de desconto). Alguns centavos por 1.000 músicas. |
| Cada lista de 20 | Frações de centavo. O pacote do dia, o monte do modo deslizar e a playlist semanal são listas também. |
| Ouvido (análise do som) | De graça: roda no servidor, sem IA. |
| Dossiê | Frações de centavo por atualização. |

**Teto mensal:** `AI_MONTHLY_LIMIT_USD` (padrão: US$ 1). Quando o gasto do mês chega nele, a IA descansa até o mês virar
e o site continua funcionando sem ela (recomenda só com o modelo próprio e as fontes abertas).
Sem `ANTHROPIC_API_KEY` o site também funciona, só fica menos esperto.

O plano mensal do Claude (Pro/Max) não cobre o site: a API é cobrada à parte, com créditos comprados no Console.

O custo real de cada chamada fica salvo (tabela `llm_usage`) e aparece no painel **Precisão**.
Para mais precisão nas descrições (e bem mais caro), troque `CLAUDE_MODEL` para `claude-sonnet-5-5` ou `claude-opus-5-5`.

---

## Estrutura do código

```
app/                     páginas (/, /importar, /descobrir, /dna, /configuracoes, /precisao) e rotas /api/*
components/              interface: Discover, SpotifyPlayer (mede a escuta), DnaView, SettingsView, PrecisionView, Charts
lib/features/            vocabulário de tags, o vetor ("cartão") de cada música e o ouvido (sound.ts: análise da prévia)
lib/model/               regressão logística bayesiana, clusters (seus "lados"), configurações aprendidas, grupos (freio), "mais/menos disso"
lib/reco/                filtros, ranking (Thompson + fatores), combinador, interleaving e experimentos, diversidade (MMR), calibração
lib/eval/                holdout offline e o laboratório (AUC em músicas novas, freio por grupo)
lib/pipeline/            recomendação ponta a ponta, aprendizado com sinais, DNA, dossiê, playlist semanal, pacote do dia, mês
lib/pack/                raridade das cartas e sequência de dias
lib/history/             leitura do histórico estendido do Spotify
lib/ai/                  Claude: descrições (sync e lote), dossiê, candidatas, escolha final
lib/enrich/              ListenBrainz (ou Last.fm), Deezer, MusicBrainz, ReccoBeats e a fila de análise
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
| O DNA diz que o ouvido mediu poucas músicas | O ouvido mede algumas dezenas por vez (a fila continua sozinha todo dia). Algumas músicas não têm prévia no Deezer e ficam sem essa parte. |
| A página inicial diz "Falta a atualização do banco" | Rode no SQL Editor do Supabase os arquivos de `supabase/migrations/` que ainda não rodou, em ordem (o mais novo é `0005_playlist_sync.sql`). |
| Criei uma playlist no Spotify e ela não apareceu | O site confere sozinho ao abrir, ao escolher **Completar playlist** e uma vez por dia (só busca as que mudaram). Ela precisa ser sua ou colaborativa, e entram as 30 primeiras da sua biblioteca. A playlist semanal fica de fora de propósito: ela é montada pelo site. |
| A playlist semanal não renovou | Na Vercel, confira se o cron `/api/cron/weekly` aparece em **Settings → Cron Jobs**. Em **Configurações → Playlist semanal** dá pra renovar na mão. |
| Quero saber se Deezer/MusicBrainz/ReccoBeats mudaram | `LIVE=1 npx vitest run tests/live.test.ts` testa as três ao vivo. |

---

## Privacidade

- Os tokens do Spotify e seus dados ficam no **seu** Supabase.
- A sessão é um cookie assinado (httpOnly).
- Para a IA vai só o necessário: nomes de músicas e artistas e estatísticas do gosto. Nunca seu e-mail.
- O histórico completo é lido no seu navegador; o site recebe só o resumo por música.
- As prévias de 30 s do Deezer são baixadas só para medir o som e descartadas na hora; fica salvo só o resultado
  (24 números por música). Antes de abrir o site ao público, revise os termos de uso da API do Deezer.
- Em **Configurações → Apagar meus dados** você remove tudo do site.
