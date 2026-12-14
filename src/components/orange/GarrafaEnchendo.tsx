"use client";

// As duas garrafas enchendo, lado a lado: PET 300 ml e vidro 500 ml.
// Vem do pacote orange-garrafa-3d v2 (src/components/GarrafaEnchendo.tsx), com três mudanças
// para este projeto:
//   1. `fonteGlb` em vez da URL do .glb — a Hostinger não comprime model/gltf-binary, então o
//      que o navegador baixa é o .glb.gz (metade do tamanho). Ver src/lib/garrafa-glb.ts.
//   2. Os estilos foram para src/styles/site.css (seção 23), como o resto do site, em vez do
//      `import './garrafa-enchendo.css'` do pacote.
//   3. Falha de WebGL esconde o cartão inteiro, não só o canvas: um cartão com legenda e
//      botão "encher de novo" sem garrafa nenhuma não quer dizer nada.
// No page.tsx, importe com dynamic(() => import(...), { ssr: false }): WebGL só no navegador.
import { useEffect, useRef, useState } from "react";
import { iniciarVitrine, type IdGarrafa, type Vitrine } from "@/lib/garrafa-3d";
import { fonteGlb } from "@/lib/garrafa-glb";

const GLB: Record<IdGarrafa, string> = {
  pet: "/garrafa-orange.glb.gz",
  vidro: "/garrafa-vidro.glb.gz",
};

const NOME: Record<IdGarrafa, [string, string]> = {
  pet: ["PET", "300 ml"],
  vidro: ["Vidro", "500 ml"],
};

export default function GarrafaEnchendo({ tipo, legenda = true }: { tipo: IdGarrafa; legenda?: boolean }) {
  const cartaoRef = useRef<HTMLElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const vitrineRef = useRef<Vitrine | null>(null);
  const [falhou, setFalhou] = useState(false);

  useEffect(() => {
    const cartao = cartaoRef.current;
    const canvas = canvasRef.current;
    if (!cartao || !canvas) return;
    // A 3D só é montada quando o cartão chega perto da tela, e enche de novo a cada volta.
    // `saiu` evita reiniciar na primeira vez, quando o enchimento já está acontecendo.
    let saiu = false;
    const observer = new IntersectionObserver(([entrada]) => {
      if (!entrada.isIntersecting) {
        if (vitrineRef.current) saiu = true;
        return;
      }
      if (!vitrineRef.current) {
        vitrineRef.current = iniciarVitrine(canvas, {
          garrafas: { [tipo]: { glb: fonteGlb(GLB[tipo]) } },
          mostrar: tipo,
          // Piso espelhado desenha a cena duas vezes: fica fora do celular.
          piso: !matchMedia("(max-width: 760px)").matches,
          desvanecer: [0.84, 0.99],
          intro: !matchMedia("(prefers-reduced-motion: reduce)").matches,
          aoErro: () => setFalhou(true),
        });
      } else if (saiu) {
        vitrineRef.current.reiniciar();
      }
      saiu = false;
    }, { threshold: 0.45 });
    observer.observe(cartao);
    return () => {
      observer.disconnect();
      vitrineRef.current?.destruir();
      vitrineRef.current = null;
    };
  }, [tipo]);

  if (falhou) return null;

  const [nome, ml] = NOME[tipo];
  return (
    <figure ref={cartaoRef} className="garrafa-cartao">
      <canvas
        ref={canvasRef}
        tabIndex={0}
        role="application"
        aria-roledescription="garrafa 3D interativa"
        aria-label={`Garrafa ${tipo === "pet" ? "PET de 300 ml" : "de vidro de 500 ml"} de suco de laranja Orange sendo enchida e tampada. Depois, arraste ou use as setas para girar.`}
      />
      {legenda && <figcaption className="garrafa-nome">{nome} <small>{ml}</small></figcaption>}
      <button type="button" className="garrafa-de-novo" onClick={() => vitrineRef.current?.reiniciar()}>
        Encher de novo
      </button>
    </figure>
  );
}

/** As duas lado a lado; empilham no celular. */
export function GarrafasEnchendo() {
  return (
    <div className="garrafas-duas">
      <GarrafaEnchendo tipo="pet" />
      <GarrafaEnchendo tipo="vidro" />
    </div>
  );
}
