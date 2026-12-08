"use client";

// Card "Design com propósito": a garrafa PET do topo se monta, enche e tampa toda vez que o card aparece.
// Reaproveita o garrafa-3d.js (mesmo .glb e mesma animação do hero). Importar com dynamic(..., { ssr: false }).
import { useEffect, useRef } from "react";
import { iniciarGarrafa } from "@/lib/garrafa-3d";
import { fonteGlb } from "@/lib/garrafa-glb";

export default function GarrafaMontagem() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let g: ReturnType<typeof iniciarGarrafa> | null = null;
    let io: IntersectionObserver | null = null;

    function montar() {
      if (g || !canvas) return;
      try {
        // Mesmo .gz do hero (o navegador reaproveita do cache); fonteGlb descomprime.
        g = iniciarGarrafa(canvas, { glb: fonteGlb("/garrafa-orange.glb.gz"), piso: false, balanco: 0.15, intro: true });
      } catch {
        return;
      }
      // Repete o enchimento sempre que o card volta a aparecer (carrossel ou rolagem).
      let primeira = true;
      io = new IntersectionObserver(([e]) => {
        if (!e.isIntersecting) return;
        if (primeira) { primeira = false; return; }
        g?.reiniciar();
      }, { threshold: 0.6 });
      io.observe(canvas);
    }

    // No celular a seção 01 inteira está escondida (site.css, seção 26). offsetParent é null
    // quando algum ancestral está display:none — aí não vale criar um segundo contexto WebGL
    // num aparelho pequeno para desenhar o que ninguém vê. Deitar o telefone passa dos 760px
    // e revela a seção, então o mesmo media query avisa quando montar.
    const largo = matchMedia("(min-width: 761px)");
    const aoMudarLargura = () => { if (largo.matches) montar(); };
    if (canvas.offsetParent !== null) montar();
    else largo.addEventListener("change", aoMudarLargura);

    return () => {
      largo.removeEventListener("change", aoMudarLargura);
      io?.disconnect();
      g?.destruir();
    };
  }, []);

  return <canvas ref={canvasRef} className="montagem-art" aria-hidden="true" />;
}
