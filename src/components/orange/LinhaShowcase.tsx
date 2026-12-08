"use client";

// Copo e garrafa Orange em 3D (por enquanto só na cor preta), sobre o fundo do site,
// com uma barra para trocar de produto, mudar o ângulo e dar zoom.
// No page.tsx, importe com dynamic(() => import(...), { ssr: false }): o WebGL só existe no navegador.
import { useEffect, useRef, useState } from "react";
import { PRODUTOS, iniciarLinha, type Linha3D, type ProdutoLinha } from "@/lib/linha-3d";
import { apiFetch } from "@/lib/api";

export default function LinhaShowcase() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const linhaRef = useRef<Linha3D | null>(null);
  const [produto, setProduto] = useState<ProdutoLinha>("copo");
  // O 3D monta depois (perto da tela): se a pessoa já trocou de produto, ele já nasce no escolhido.
  const produtoRef = useRef<ProdutoLinha>("copo");
  const [falhou, setFalhou] = useState(false);
  // Os números saem pela ordem de pagamento confirmado. O próximo número livre vem da API (vendas reais);
  // NEXT_PUBLIC_FOUNDERS_VENDIDOS só vale até a resposta chegar ou se a API estiver fora.
  const vendidosBuild = Math.min(1000, Math.max(0, Number(process.env.NEXT_PUBLIC_FOUNDERS_VENDIDOS) || 0));
  const [vendas, setVendas] = useState<{ proximo: number; esgotado: boolean }>({ proximo: vendidosBuild + 1, esgotado: vendidosBuild >= 1000 });
  const esgotado = vendas.esgotado;
  const numero = Math.min(vendas.proximo, 1000);
  const numeroTexto = String(numero).padStart(4, "0");
  const numeroRef = useRef(numero);
  numeroRef.current = numero;

  useEffect(() => {
    let ativo = true;
    apiFetch("/api/products/kit-founders", { cache: "no-store" })
      .then(async (resposta) => {
        if (!resposta.ok) return;
        const { product } = await resposta.json() as { product: { nextNumber?: number; soldOut?: boolean; stockLimit?: number | null } };
        if (!ativo || typeof product.nextNumber !== "number") return;
        const limite = product.stockLimit ?? 1000;
        setVendas({ proximo: product.nextNumber, esgotado: !!product.soldOut || product.nextNumber > limite });
      })
      .catch(() => undefined);
    return () => { ativo = false; };
  }, []);

  // O número gravado no copo 3D acompanha o número da página (se o 3D já montou com o número antigo).
  useEffect(() => { linhaRef.current?.numero(numero); }, [numero]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    // Montar o 3D trava a página por 1,5 s num celular. Fica abaixo do topo, então só monta quando
    // estiver chegando perto da tela, e no tempo ocioso do navegador, para não brigar com as garrafas do topo.
    let ocioso = 0;
    const montar = () => {
      try {
        linhaRef.current = iniciarLinha(canvas, { produto: produtoRef.current, cor: "preto", numero: numeroRef.current });
      } catch {
        setFalhou(true);
      }
    };
    const io = new IntersectionObserver(([e]) => {
      if (!e.isIntersecting) return;
      io.disconnect();
      ocioso = typeof requestIdleCallback === "function" ? requestIdleCallback(montar, { timeout: 500 }) : window.setTimeout(montar, 0);
    }, { rootMargin: "400px 0px" });
    io.observe(canvas);
    return () => {
      io.disconnect();
      if (typeof cancelIdleCallback === "function") cancelIdleCallback(ocioso); else clearTimeout(ocioso);
      linhaRef.current?.destruir();
      linhaRef.current = null;
    };
  }, []);

  if (falhou) return null;
  const P = PRODUTOS[produto]; // usado no rótulo do canvas

  return (
    <div className="linha-3d">
      <div className="linha-palco">
        <canvas ref={canvasRef} tabIndex={0} aria-label={`${P.titulo} em 3D. Arraste para girar.`} />
      </div>
      <div className="linha-produtos" role="group" aria-label="Produto">
        {(["copo", "garrafa"] as const).map((p) => (
          <button key={p} type="button" aria-pressed={produto === p} onClick={() => { setProduto(p); produtoRef.current = p; linhaRef.current?.produto(p); }}>
            {p === "copo" ? "Copo, 473 ml" : "Garrafa, 600 ml"}
          </button>
        ))}
      </div>
      {/* Founders Edition: o número é o protagonista. O que a pessoa digita aparece gravado no copo e na garrafa acima. */}
      <div className="founders-edicao">
        <div className="founders-numero">
          <p className="founders-algarismos" aria-live="polite"><span className="sr-only">Número </span>{numeroTexto}<span className="founders-total"> / 1000</span></p>
          {esgotado && <p className="founders-status">Os mil números já têm dono. A edição fechou.</p>}
        </div>
        <div className="founders-texto">
          <h3>Mil números. Um deles é seu.</h3>
          <p>Gravado a laser, na ordem de chegada. Quando chegar a mil, fecha.</p>
          <ul className="founders-lista">
            <li>Numerada de 0001 a 1000.</li>
            <li>Novidades chegam antes para quem é fundador.</li>
            <li>Não volta depois que fecha.</li>
          </ul>
          {/* A página do kit mostra preço, disponibilidade e o pagamento (tudo vem do painel). */}
          <a className="button button-dark founders-acao" href="/kit-founders/">
            {esgotado ? "Ver a próxima edição" : `Garantir o número ${numeroTexto}`}
          </a>
        </div>
      </div>
    </div>
  );
}
