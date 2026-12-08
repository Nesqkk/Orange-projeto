// Baixa o .glb do modelo 3D, descomprimindo quando vem em gzip.
//
// Por que isto existe fora do garrafa-3d.js: a v1 do motor descomprimia sozinha, e a v2 tirou
// essa parte. Mas o servidor da Hostinger NÃO comprime model/gltf-binary (conferido: o .glb
// desce com 669 KB e sem Content-Encoding, enquanto o CSS desce em gzip), então o
// scripts/comprimir-glb.mjs gera um .glb.gz no build e é ele que o navegador baixa — 304 KB
// em vez de 669 KB, menos da metade.
//
// Fazer isto aqui, e não dentro do garrafa-3d.js, mantém o motor idêntico ao que vem no pacote
// do modelo: a próxima versão dele é só copiar por cima, sem reaplicar remendo nenhum. O tipo
// FonteGlb do motor aceita justamente uma função que devolve os bytes, que é o que usamos.

/**
 * Devolve os bytes do modelo para o garrafa-3d.js.
 *
 * `url` terminada em `.gz` é o modelo comprimido. Num navegador sem `DecompressionStream`
 * (Safari anterior ao 16.4, por exemplo) baixa o `.glb` cru da mesma pasta, que continua
 * publicado ao lado do `.gz`.
 */
export async function carregarGlb(url: string, sinal?: AbortSignal): Promise<ArrayBuffer> {
  const comprimido = /\.gz$/i.test(url);
  const alvo = comprimido && typeof DecompressionStream !== "function" ? url.replace(/\.gz$/i, "") : url;

  const resposta = await fetch(alvo, sinal ? { signal: sinal } : undefined);
  if (!resposta.ok) throw new Error(`GLB ${alvo}: HTTP ${resposta.status}`);
  const bytes = await resposta.arrayBuffer();

  // Decide pela assinatura do gzip (1f 8b), não pela extensão: se um dia o servidor passar a
  // mandar o .gz com Content-Encoding, o navegador já descomprime e os bytes chegam prontos —
  // descomprimir de novo estragaria o arquivo.
  const inicio = new Uint8Array(bytes, 0, Math.min(2, bytes.byteLength));
  if (inicio[0] !== 0x1f || inicio[1] !== 0x8b) return bytes;

  const fluxo = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Response(fluxo).arrayBuffer();
}

/** Igual a `carregarGlb`, mas no formato que o motor espera na opção `glb`. */
export function fonteGlb(url: string): () => Promise<ArrayBuffer> {
  return () => carregarGlb(url);
}
