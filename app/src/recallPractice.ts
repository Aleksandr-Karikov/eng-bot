import type { RecallMethod } from "../../src/services/recall-methods";
import type { Card, CardAnswer, CardView, QueueItem } from "./api";

export type CueChoice = { method: RecallMethod; elapsed: number };
export type QuickStep = { kind: "cue" } | { kind: "check"; after: number; cue: CueChoice };

export function startRecall(card: Card, value: CardAnswer): QuickStep | undefined {
  if (!card.quickRecall || (value !== "again" && !(card.isNew && value === "good"))) return;
  return { kind: "cue" };
}

/** Сначала даём опору для последнего ответа. В конце занятия не теряем проверки короткой очереди. */
export function nextRecall<T extends { card: Card; step?: QuickStep }>(
  history: T[], done: number, current: Card | undefined, finished: boolean,
): T | undefined {
  // Пока «Учу» ждёт ответа сервера, на экране остаётся исходная карточка.
  return history.find((entry) => entry.step?.kind === "cue" && entry.card !== current)
    ?? history.find(({ step }) => step?.kind === "check" && (finished || done >= step.after));
}

/** Если обычная очередь уже вернула слово к моменту проверки, второй показ не нужен. */
export function hasRepeat(card: Card, queue: QueueItem[]) {
  return queue.slice(0, 3).some((item) => item.kind === "card" && item.cardId === card.cardId);
}

export function scheduleRecall(card: Card, done: number, cue: CueChoice, queue: QueueItem[]): QuickStep | undefined {
  if (hasRepeat(card, queue)) return;
  return { kind: "check", after: done + 2, cue };
}

export function recallCues(card: Card, view: CardView, preferred?: RecallMethod, draw = 0) {
  const { mnemonic, example, context } = card.word;
  const cues: { method: RecallMethod; title: string; text: string }[] = [];
  if (view.mnemonic && mnemonic.trim()) cues.push({ method: "mnemonic", title: "Представь этот образ", text: mnemonic });
  if (view.context && context.trim()) cues.push({ method: "context", title: "Вспомни, где встретилось слово", text: context });
  if (view.example && example.trim() && !cues.some((c) => c.text === example)) {
    cues.push({ method: "example", title: "Произнеси фразу вслух", text: example });
  }
  // На повторе начинаем со знакомой ситуации, если она есть.
  if (!card.isNew && cues.length > 1 && cues[0].text === mnemonic) cues.push(...cues.splice(0, 1));
  cues.push({ method: "own", title: "Свяжи слово с собой", text: "Вспомни случай из жизни, когда тебе пригодилось бы это слово. Скажи фразу вслух." });

  // При равных данных пробуем разные способы. После выбора оставляем четверть показов на сравнение.
  const best = cues.findIndex((cue) => cue.method === preferred);
  const first = best < 0 ? Math.floor(draw * cues.length)
    : draw < 0.75 ? best : Math.floor((draw - 0.75) * 4 * cues.length);
  if (first > 0) cues.unshift(...cues.splice(first, 1));
  return cues;
}

/** Пропуск только для точного вхождения. Не вырезаем часть слова или произвольную словоформу. */
export function recallHint(card: Card, view: CardView): string | undefined {
  const { term, example, context } = card.word;
  const sentences = [view.example && example, view.context && context];
  const escaped = term.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (!escaped) return;
  const word = new RegExp(`(^|[^\\p{L}\\p{N}'])${escaped}(?![\\p{L}\\p{N}'])`, "giu");
  for (const sentence of sentences) {
    if (!sentence || /[а-яё]/i.test(sentence)) continue;
    const gap = sentence.replace(word, "$1___");
    if (gap === sentence || !/\p{L}/u.test(gap)) continue;
    if (card.quickRecall === "en_ru") return sentence;
    if (!gap.toLowerCase().includes(term.trim().toLowerCase())) return gap;
  }
}
