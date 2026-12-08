"use client";

import { useEffect, useState } from "react";

/**
 * Diz se a tela é estreita (celular), para quando o CSS não basta.
 *
 * A central de operações usa isso porque no celular a lista de chamados e a conversa
 * não ficam na tela ao mesmo tempo: só uma aparece. Quem está na lista NÃO está vendo
 * a conversa, então a API precisa continuar mandando o e-mail de aviso — é o parâmetro
 * `visible` do /api/support/sync. Só o CSS esconderia o painel sem contar isso para a API.
 *
 * Começa `false` para o HTML do servidor e do celular combinarem (export estático);
 * o valor certo chega no primeiro efeito, antes de qualquer sync.
 */
export function useTelaEstreita(maxWidth = 760) {
  const [estreita, setEstreita] = useState(false);

  useEffect(() => {
    const consulta = window.matchMedia(`(max-width: ${maxWidth}px)`);
    const aplicar = () => setEstreita(consulta.matches);
    aplicar();
    consulta.addEventListener("change", aplicar);
    return () => consulta.removeEventListener("change", aplicar);
  }, [maxWidth]);

  return estreita;
}
