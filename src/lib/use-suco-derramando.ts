import { useEffect, type RefObject } from "react";

// Suco derramando na tela: na primeira vez que a pessoa chega na seção-alvo (os planos), o suco cai
// do topo e cobre a tela inteira, com borda ondulada e gotas na frente; depois escorre para baixo
// e o conteúdo da seção aparece por baixo dele. Acontece uma vez por carregamento da página.
// Os tempos ficam só no CSS (seção 22 de site.css); o JS acompanha as fases pelos eventos de animação.
// A camada não captura cliques nem trava o scroll. Com "reduzir movimento", não acontece.

// Enquanto o suco cobre a tela, a seção-alvo fica com este atributo e o revelar ao rolar e os
// números que contam esperam; quando ele começa a escorrer, este evento libera os dois.
export const ATRIBUTO_ESPERA = "data-suco-espera";
export const EVENTO_SUCO_ESCORREU = "suco:escorreu";

export function useSucoDerramando(camadaRef: RefObject<HTMLElement | null>, alvoRef: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const camada = camadaRef.current;
    const alvo = alvoRef.current;
    if (!camada || !alvo || !("IntersectionObserver" in window)) return;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    // Rede de segurança: ver o comentário em `salvaVidas`, mais abaixo.
    let salvaVidas: number | undefined;

    const liberar = () => {
      window.clearTimeout(salvaVidas);
      if (!alvo.hasAttribute(ATRIBUTO_ESPERA)) return;
      alvo.removeAttribute(ATRIBUTO_ESPERA);
      window.dispatchEvent(new Event(EVENTO_SUCO_ESCORREU));
    };

    // Fase 2 (escorrer) começou: o conteúdo pode aparecer. Fase 2 terminou: a camada some.
    const aoComecar = (e: AnimationEvent) => { if (e.animationName === "derrame-escoar") liberar(); };
    const aoTerminar = (e: AnimationEvent) => {
      if (e.animationName === "derrame-escoar") camada.classList.remove("is-derramando");
    };
    camada.addEventListener("animationstart", aoComecar);
    camada.addEventListener("animationend", aoTerminar);

    // Dispara assim que o topo da seção encosta no fim da tela, antes do conteúdo dela aparecer.
    const observer = new IntersectionObserver(([entrada]) => {
      if (!entrada.isIntersecting) return;
      observer.disconnect();
      alvo.setAttribute(ATRIBUTO_ESPERA, "");
      camada.classList.add("is-derramando");

      // A seção dos planos só aparece quando este atributo sai, e ele só saía com o
      // `animationstart` de "derrame-escoar". Se essa animação não começar — aba em
      // segundo plano na hora exata, aparelho que engasga, navegador que pula animação —
      // o atributo ficava para sempre e os PLANOS NUNCA APARECIAM naquele carregamento:
      // título, um vão vazio e os pontinhos do carrossel. É o caminho de conversão da
      // página travando em silêncio, e sem erro nenhum no console.
      //
      // Pelo CSS (seção 22), "derrame-escoar" começa em 1,4s. 3s é mais que o dobro:
      // no caminho normal o evento chega muito antes e cancela este prazo, então isto
      // não encosta na animação — só garante que o conteúdo apareça se ela falhar.
      salvaVidas = window.setTimeout(liberar, 3000);
    });
    observer.observe(alvo);

    return () => {
      observer.disconnect();
      window.clearTimeout(salvaVidas);
      camada.removeEventListener("animationstart", aoComecar);
      camada.removeEventListener("animationend", aoTerminar);
      camada.classList.remove("is-derramando");
      liberar();
    };
  }, [camadaRef, alvoRef]);
}
