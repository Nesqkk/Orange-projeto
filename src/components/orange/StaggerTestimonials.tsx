"use client";

import { useState } from "react";
import MorphingPageDots from "./MorphingPageDots";

/**
 * Carrossel da seção "Avaliações", com cartões sobrepostos.
 *
 * A Orange não abriu as vendas, então NÃO EXISTE cliente e não existe avaliação.
 * O que fica aqui são frases de exemplo, para mostrar a forma da seção.
 *
 * Por isso nada neste cartão imita um cliente de verdade: sem nome de pessoa, sem
 * "cliente desde", sem nota em estrelas. Uma nota é um número que alguém deu; um nome
 * com plano ao lado é uma pessoa que existe. Quem passa o olho pela página lê esses dois
 * sinais antes de chegar ao aviso embaixo, e sairia com a impressão errada.
 *
 * Ao receber os primeiros relatos reais e AUTORIZADOS por escrito, troque `exemplos` por
 * eles, devolva nome e nota se as pessoas autorizarem, e apague o aviso e esta nota.
 */
const exemplos = [
  { id: "sabor", quote: "Um sabor que dá vontade de repetir, no meio do trabalho." },
  { id: "garrafa", quote: "A garrafa volta pra gente, e devolver é a parte fácil." },
  { id: "natural", quote: "Suco de verdade: laranja, e mais nada." },
];

export default function StaggerTestimonials() {
  const [activeIndex, setActiveIndex] = useState(0);
  const previousIndex = (activeIndex - 1 + exemplos.length) % exemplos.length;
  const nextIndex = (activeIndex + 1) % exemplos.length;

  return (
    <div className="testimonial-carousel">
      <div className="testimonial-stage">
        {[previousIndex, activeIndex, nextIndex].map((index, position) => {
          const exemplo = exemplos[index];
          const cardPosition = position === 0 ? "previous" : position === 1 ? "current" : "next";
          return (
            <button
              type="button"
              key={exemplo.id}
              className={`testimonial-card ${cardPosition}`}
              onClick={() => setActiveIndex(index)}
              aria-label={`Ver exemplo ${index + 1} de ${exemplos.length}`}
              aria-pressed={index === activeIndex}
            >
              <span className="testimonial-quote-mark">“</span>
              <span className="testimonial-quote">“{exemplo.quote}”</span>
              <span className="testimonial-author">
                <span className="testimonial-avatar" aria-hidden="true">ex</span>
                <span><strong>Exemplo</strong><small>Ainda não há clientes para avaliar</small></span>
              </span>
            </button>
          );
        })}
      </div>
      <MorphingPageDots total={exemplos.length} page={activeIndex} onPageChange={setActiveIndex} />
      <p className="review-disclaimer">
        Estas frases são exemplos escritos pela Orange, não avaliações. Não temos clientes ainda:
        as vendas não abriram. Quando abrirem, só entram aqui relatos reais, com autorização de quem escreveu.
      </p>
      <span className="sr-only" aria-live="polite">Exemplo {activeIndex + 1} de {exemplos.length}</span>
    </div>
  );
}
