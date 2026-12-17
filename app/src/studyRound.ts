import type { Card, QueueItem, QueueMode } from "./api";

export const ROUND_SIZE = 10;
export type RoundAnswer = { card: Card; correct: boolean };

/** При переходе от повторов к новым сервер перепроверяет лимит. Серию продолжаем с того же места. */
export function roundItems(mode: QueueMode, cards: QueueItem[], completed: number) {
  const first = cards[0];
  if (mode === "hard" || mode === "fresh" || (first?.kind === "card" && first.extra)) return cards;
  return cards.slice(0, Math.max(0, ROUND_SIZE - completed));
}

export function roundWords(answers: RoundAnswer[]) {
  const latest = new Map(answers.map(answer => [answer.card.cardId, answer]));
  const words = [...latest.values()];
  const reviews = words.filter(w => !w.card.isNew);
  return {
    introduced: words.filter(w => w.card.isNew).map(w => w.card.word.term),
    remembered: reviews.filter(w => w.correct).map(w => w.card.word.term),
    missed: reviews.filter(w => !w.correct).map(w => w.card.word.term),
  };
}
