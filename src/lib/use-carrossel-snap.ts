"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Acompanha um carrossel de rolagem horizontal com scroll-snap.
 *
 * A rolagem em si é do navegador (CSS `scroll-snap-type`), então o gesto continua
 * nativo e funciona sem JavaScript. Este hook só existe para dois extras:
 * saber qual item está no centro (para acender o indicador) e levar até um item
 * quando a pessoa toca no indicador.
 *
 * `itemCount` entra para o índice nunca passar do último item quando a lista muda.
 */
export function useCarrosselSnap(itemCount: number) {
  const trilhaRef = useRef<HTMLDivElement | null>(null);
  const [ativo, setAtivo] = useState(0);

  const medir = useCallback(() => {
    const trilha = trilhaRef.current;
    if (!trilha) return;
    const centro = trilha.scrollLeft + trilha.clientWidth / 2;
    let maisPerto = 0;
    let menorDistancia = Infinity;
    // HTMLCollection de elementos, não de nós de texto: a ordem é a do DOM.
    Array.from(trilha.children).forEach((filho, indice) => {
      if (!(filho instanceof HTMLElement)) return;
      const meio = filho.offsetLeft + filho.offsetWidth / 2;
      const distancia = Math.abs(meio - centro);
      if (distancia < menorDistancia) {
        menorDistancia = distancia;
        maisPerto = indice;
      }
    });
    setAtivo(Math.min(maisPerto, Math.max(0, itemCount - 1)));
  }, [itemCount]);

  useEffect(() => {
    const trilha = trilhaRef.current;
    if (!trilha) return;
    medir();
    // passive: a medição não cancela a rolagem, e o navegador não precisa esperar por ela.
    trilha.addEventListener("scroll", medir, { passive: true });
    // Girar o aparelho ou mudar a largura muda qual item está centrado.
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(medir) : null;
    observer?.observe(trilha);
    return () => {
      trilha.removeEventListener("scroll", medir);
      observer?.disconnect();
    };
  }, [medir]);

  const irPara = useCallback((indice: number) => {
    const trilha = trilhaRef.current;
    const alvo = trilha?.children[indice];
    if (!trilha || !(alvo instanceof HTMLElement)) return;
    // Centraliza o item sem mover a página na vertical.
    const destino = alvo.offsetLeft - (trilha.clientWidth - alvo.offsetWidth) / 2;
    trilha.scrollTo({ left: Math.max(0, destino), behavior: "smooth" });
  }, []);

  return { trilhaRef, ativo, irPara };
}
