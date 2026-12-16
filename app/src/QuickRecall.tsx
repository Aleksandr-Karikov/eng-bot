import { Button } from "@telegram-apps/telegram-ui";
import { useState } from "react";
import { normalizeAnswer } from "../../src/services/normalize-answer";
import type { Card, CardView } from "./api";
import { recallCues, recallHint, type QuickStep } from "./recallPractice";
import { useTypeKeyboard } from "./useTypeKeyboard";

export function QuickRecall({ card, view, step, onFinish }: {
  card: Card; view: CardView; step: QuickStep; onFinish: (cue?: number) => void;
}) {
  const [index, setIndex] = useState(step.kind === "check" ? step.cue : 0);
  const [hinted, setHinted] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const [typed, setTyped] = useState("");
  const { term, translation } = card.word;
  const cues = recallCues(card, view);
  const cue = cues[index % cues.length];
  const intro = step.kind === "cue";
  const produce = card.quickRecall === "ru_en";
  const hint = recallHint(card, view);
  const question = produce ? translation : term;
  const answer = produce ? term : translation;
  const canType = !intro && produce && !revealed;
  const { input, deck, keyboardOpen } = useTypeKeyboard<HTMLInputElement>(canType);
  const exact = normalizeAnswer(typed) === normalizeAnswer(term);
  const reveal = () => {
    if (typed.trim() && !exact) setIndex(index + 1);
    setRevealed(true);
  };

  return (
    <div ref={deck} className={`deck type-deck quick-recall${keyboardOpen ? " keyboard-open" : ""}`}>
      <section className="card type-card" aria-label={intro ? "Запоминание" : "Самопроверка"}>
        <div className="quick-label">{intro ? card.isNew ? "Новое слово" : "Разберём слово" : "Самопроверка · без оценки"}</div>
        <div className="quick-focus">
          {!intro && <div>{produce ? "Как это по-английски?" : "Что это значит?"}</div>}
          <strong>{intro ? term : question}</strong>
          {canType && <input ref={input} className="gap-input" value={typed} onChange={(e) => setTyped(e.target.value)}
            aria-label="Ответ по-английски" placeholder="Напиши или скажи вслух" autoComplete="off" autoCapitalize="off"
            spellCheck={false} autoCorrect="off" onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) reveal(); }} />}
          {revealed && typed.trim() && <div role="status">{exact
            ? hinted ? "Верно с подсказкой" : "Вспомнил без подсказки!"
            : <>Твой ответ — {typed}<br />В карточке</>}</div>}
          {(intro || revealed) && <b className="answer" aria-live="polite">{intro ? translation : answer}</b>}
        </div>
        {intro || revealed ? (
          <div className="quick-cue">
            <b>{cue.title}</b>
            <div>{cue.text}</div>
            {cues.length > 1 && <Button mode="plain" size="m" onClick={() => setIndex(index + 1)}>Другая подсказка</Button>}
          </div>
        ) : hint && (hinted
          ? <div className="quick-cue" lang="en">{hint}</div>
          : <Button mode="plain" size="m" onClick={() => setHinted(true)}>Подсказка в контексте</Button>)}
        {intro && <div className="hint">Чуть позже попробуй вспомнить {produce ? "слово по переводу" : "значение слова"} без подсказки.</div>}
      </section>
      <div className="actions fixed">
        {revealed ? <Button stretched size="l" onClick={() => onFinish()}>Дальше</Button> : (
          <div className="row">
            <Button mode="gray" size="l" onClick={() => onFinish()}>Пропустить</Button>
            <Button stretched size="l" onClick={() => intro ? onFinish(index) : reveal()}>
              {intro ? "Дальше" : "Сверить"}
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
