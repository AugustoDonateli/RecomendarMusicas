/** A marca do site: um disco iridescente com o miolo escuro (original, não é o logo de ninguém). */
export function Mark({ size = 28, spin = false }: { size?: number; spin?: boolean }) {
  return (
    <span aria-hidden className="relative inline-block shrink-0 rounded-full" style={{ width: size, height: size }}>
      <span className={`mark absolute inset-0 rounded-full ${spin ? "animate-[spin_8s_linear_infinite]" : ""}`} />
      <span className="absolute inset-[34%] rounded-full bg-[#181818]" />
      <span className="absolute inset-[45%] rounded-full bg-white/80" />
    </span>
  );
}

export function Wordmark() {
  return (
    <span className="flex items-center gap-2.5">
      <Mark />
      <span className="kicker text-[15px] tracking-tight">
        Recomendar<span className="text-lilac">Músicas</span>
      </span>
    </span>
  );
}
