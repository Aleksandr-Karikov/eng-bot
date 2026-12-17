import { useState } from "react";
import { IconChevronDown } from "./icons";

/** Уже разобранный пример. Собирается локально, без второй оценки и подсказок в следующем задании. */
export function RebuildPhrase({ phrase }: { phrase: string }) {
  const [picked, setPicked] = useState<number[]>([]);
  const words = phrase.trim().split(/\s+/);
  if (words.length < 3 || words.length > 14) return null;
  const tiles = words.map((word, i) => ({ word, i })).sort((a, b) => a.word.localeCompare(b.word, "en"));
  if (tiles.every(({ word }, i) => word === words[i])) tiles.reverse();
  const complete = picked.length === words.length;
  const match = complete && picked.every((id, i) => words[id] === words[i]);
  return <details className="practice-details rebuild">
    <summary>Собрать фразу по памяти<IconChevronDown /></summary>
    <p className="practice-caption">Повтори пример из разбора. Нажми на слово ещё раз, чтобы вернуть его.</p>
    <div className="phrase-picked" lang="en" aria-live="polite">
      {picked.map(id => <button key={id} onClick={() => setPicked(picked.filter(i => i !== id))}>{words[id]}</button>)}
    </div>
    <div className="phrase-bank" lang="en">
      {tiles.map(({ word, i }) => <button key={i} disabled={picked.includes(i)}
        onClick={() => setPicked([...picked, i])}>{word}</button>)}
    </div>
    <div role="status">{complete && (match ? "Получилось!" : "Порядок отличается от примера.")}</div>
    {picked.length > 0 && <button className="phrase-again" onClick={() => setPicked([])}>Собрать заново</button>}
  </details>;
}
