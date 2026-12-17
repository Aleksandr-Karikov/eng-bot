import { Button } from "@telegram-apps/telegram-ui";
import { PageVisible } from "./telegram";
import { useContext, useEffect, useRef, useState } from "react";
import { normalizeAnswer } from "../../src/services/normalize-answer";
import type { RecallMethod } from "../../src/services/recall-methods";
import type { Card, CardView } from "./api";
import { recallCues, recallHint, type CueChoice, type QuickStep } from "./recallPractice";
import { useTypeKeyboard } from "./useTypeKeyboard";

/** Считаем только время видимого шага. Промежуточные карточки в замер не входят. */
function useVisibleTime() {
  const visible = useContext(PageVisible);
  const total = useRef(0);
  const start = useRef<number>();
  useEffect(() => {
    const visibility = () => {
      const now = performance.now();
      if (start.current !== undefined) total.current += now - start.current;
      start.current = !visible || document.hidden ? undefined : now;
    };
    visibility();
    document.addEventListener("visibilitychange", visibility);
    return () => {
      document.removeEventListener("visibilitychange", visibility);
      if (start.current !== undefined) total.current += performance.now() - start.current;
      start.current = undefined;
    };
  }, [visible]);
  return () => total.current + (start.current === undefined ? 0 : performance.now() - start.current);
}

export function QuickRecall({ card, view, step, preferred, onFinish, onChecked }: {
  card: Card; view: CardView; step: QuickStep; preferred?: RecallMethod;
  onFinish: (cue?: CueChoice) => void; onChecked: (choice: CueChoice) => void;
}) {
  const elapsed = useVisibleTime();
  const [draw] = useState(Math.random);
  const cues = recallCues(card, view, preferred, draw);
  const [index, setIndex] = useState(() => step.kind === "check"
    ? Math.max(0, cues.findIndex((c) => c.method === step.cue.method)) : 0);
  const [hinted, setHinted] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const [typed, setTyped] = useState("");
  const { term, translation } = card.word;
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
    if (step.kind === "check") onChecked({ method: step.cue.method, elapsed: step.cue.elapsed + elapsed() });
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
            {intro && preferred === cue.method && <span className="quick-label">По твоим результатам на следующий день</span>}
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
            <Button stretched size="l" onClick={() => intro ? onFinish({ method: cue.method, elapsed: elapsed() }) : reveal()}>
              {intro ? "Дальше" : "Сверить"}
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
