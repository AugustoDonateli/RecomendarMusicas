import { LoginError } from "@/components/LoginError";
import { SetupChecklist } from "@/components/SetupChecklist";

const LAYERS = [
  { t: "Cartão de cada música", d: "Mais de 150 características por faixa: tags da comunidade, energia, época, BPM, quão nichada é, tipo de vocal, produção, humor, cena e contexto cultural (ex.: “viralizou no TikTok em 2020”)." },
  { t: "Um modelo só seu", d: "Um modelo estatístico próprio, que aprende com cada sinal e sabe o quanto ainda não sabe. Ele testa coisas novas na medida certa e para de testar o que já entendeu." },
  { t: "Aprendizado sutil", d: "Ouviu até o fim, pulou, ouviu depois no próprio Spotify, curtiu, tirou da playlist… Tudo ensina o site, sem você precisar avaliar nada." },
  { t: "Perfil que se ajusta sozinho", d: "Nicho ↔ popular, energia, época, descoberta. Cada controle começa no automático e se ajusta aos poucos. Se você mexer, ele respeita; se travar, ninguém muda." },
  { t: "Um cientista do seu gosto", d: "A IA escreve um dossiê com padrões e hipóteses (ex.: “prefere vocal feminino sussurrado; rejeita autotune”) e testa essas hipóteses nas próximas listas." },
];

export default function Home() {
  return (
    <div className="py-16">
      <SetupChecklist />
      <LoginError />
      <section className="max-w-3xl">
        <p className="text-accent font-medium mb-4">Para quem acha as recomendações do Spotify fracas</p>
        <h1 className="text-5xl font-bold tracking-tight leading-[1.05]">
          Recomendações que entendem <span className="text-accent">exatamente</span> o que você curte.
        </h1>
        <p className="text-lg text-muted mt-6 leading-relaxed">
          Conecte seu Spotify. O site lê suas mais ouvidas, curtidas e playlists, entende seus padrões mais finos e recomenda música nova com a % de chance de você gostar e o porquê. Você
          ouve aqui ou exporta a playlist pro Spotify, e ele aprende com cada escolha.
        </p>
        <div className="mt-10 flex items-center gap-4">
          <a href="/api/auth/login" className="btn btn-primary text-lg !px-7 !py-3">
            Entrar com Spotify
          </a>
          <span className="text-sm text-muted">Só leitura do seu histórico. Playlists são criadas quando você pede.</span>
        </div>
      </section>

      <section className="mt-24">
        <h2 className="text-2xl font-semibold mb-8">Como a precisão funciona</h2>
        <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-4">
          {LAYERS.map((l, i) => (
            <div key={l.t} className="card p-6">
              <div className="text-accent font-mono text-sm mb-2">0{i + 1}</div>
              <h3 className="font-semibold text-lg mb-2">{l.t}</h3>
              <p className="text-muted text-sm leading-relaxed">{l.d}</p>
            </div>
          ))}
          <div className="card p-6 border-accent/40">
            <div className="text-accent font-mono text-sm mb-2">✓</div>
            <h3 className="font-semibold text-lg mb-2">Precisão medida, não prometida</h3>
            <p className="text-muted text-sm leading-relaxed">Um painel mostra semana a semana quantas sugestões você ouviu até o fim, salvou e ouviu depois, e compara o % previsto com o que aconteceu.</p>
          </div>
        </div>
      </section>
    </div>
  );
}
