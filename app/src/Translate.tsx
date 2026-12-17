import { Button, Placeholder, Spinner, Text, Textarea, Title } from "@telegram-apps/telegram-ui";
import { useEffect, useRef, useState } from "react";
import type { AppTranslation } from "../../src/app/translate";
import type { TranslationDirection } from "../../src/llm/tutor";
import { answerAppTranslation, ApiError, getAppTranslation, startAppTranslation } from "./api";
import { LanguageFixes } from "./LanguageFixes";
import { useBackButton } from "./telegram";
import { Retelling } from "./Retelling";
import { AddWord } from "./AddWord";

const DIRECTIONS = [
  { id: "ru-en", label: "На английский", description: "Русский → английский" },
  { id: "en-ru", label: "На русский", description: "Английский → русский" },
] as const;
const RECALL_RESULT = {
  recalled: "Ты вспомнил сохранённую фразу",
  alternative: "Перевод верный. Здесь также подходит",
  missed: "В этой ситуации пригодится",
  shown: "Выражение из твоего словаря",
};

const DIFFICULTY = {
  1: "Короткие фразы",
  2: "Повседневная речь",
  3: "Связная речь",
  4: "Оттенки смысла",
};

const CHECK_TEXT = {
  applied: "вспомнил без подсказки.",
  alternative: "ты перевёл верно другими словами. Попробуй эту фразу в следующий раз.",
  missed: "стоит ещё потренировать.",
  skipped: "пока с подсказкой. Попробуй ещё раз позже.",
};

type VocabularyDraft = { text: string; context: string };

function selectedVocabulary(): VocabularyDraft | undefined {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return;
  const node = selection.getRangeAt(0).commonAncestorContainer;
  const source = (node instanceof Element ? node : node.parentElement)?.closest("[data-vocabulary-source]");
  const text = selection.toString().trim();
  if (source && /[a-z]/i.test(text) && text.length <= 120) return { text, context: source.textContent ?? "" };
}

export function TranslateScreen({ onExit }: { onExit: () => void }) {
  const [exercise, setExercise] = useState<AppTranslation | null>();
  const [answer, setAnswer] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState<VocabularyDraft>();
  const [saved, setSaved] = useState<string>();
  const selectionAtPress = useRef<VocabularyDraft>();
  useBackButton(onExit, !adding);
  const pending = useRef(false);
  useEffect(() => {
    let active = true;
    getAppTranslation().then((response) => {
      if (active) setExercise(response.exercise);
    }).catch((err: unknown) => {
      if (active) setError(err instanceof Error ? err.message : "Не получилось открыть перевод.");
    });
    return () => { active = false; };
  }, []);

  const run = async (request: () => ReturnType<typeof getAppTranslation>) => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError(undefined);
    try {
      setExercise((await request()).exercise);
      window.scrollTo(0, 0);
      setAnswer("");
      setSaved(undefined);
    } catch (err) {
      if (err instanceof ApiError && err.status === 410) setExercise(null);
      setError(err instanceof Error ? err.message : "Не получилось продолжить.");
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };
  if (adding) return (
    <AddWord personal initialText={adding.text} context={adding.context} onExit={() => setAdding(undefined)}
      onAdded={(term) => { setSaved(term); setAdding(undefined); }} />
  );
  if (exercise === undefined) return error
    ? <Placeholder header="Перевод недоступен" description={error}
      action={<Button onClick={() => void run(getAppTranslation)}>Попробовать снова</Button>} />
    : <div className="center"><Spinner size="l" /></div>;

  const start = (direction: TranslationDirection, mode?: "start" | "continue" | "practice") =>
    void run(() => startAppTranslation(direction, exercise?.id, mode));
  const lang = exercise?.direction === "en-ru" ? "ru" : "en";
  const result = exercise?.result;
  const practice = result?.mistakePractice;
  const lesson = exercise?.lesson;
  const personal = lesson?.personal;
  const line = exercise?.line;
  const intro = lesson?.intro;
  const summary = result?.summary;
  const directions = (
    <div className="translate-directions" role="group" aria-label="Направление перевода">
      {DIRECTIONS.map(({ id, label, description }) => {
        const selected = !lesson && exercise?.direction === id;
        return (
          <Button size="m" key={id} mode={selected ? "filled" : "bezeled"}
            aria-label={description} aria-pressed={selected} disabled={busy}
            onClick={() => { if (!selected) start(id); }}>
            {label}
          </Button>
        );
      })}
    </div>
  );
  return (
    <div className="screen preview word-guess translate-screen">
      <Title Component="h1" level="2" weight="2">{personal ? "Личная тренировка" : lesson ? "Мини-урок" : "Перевод предложений"}</Title>
      {!lesson && (
        <>
          <div className={exercise ? "actions" : "word-guess-target lesson-intro"}>
            {!exercise && <Text>Ответь собеседнику, разберись с похожими словами и вспомни фразу без подсказки.</Text>}
            <Button mode={exercise ? "plain" : "filled"} size={exercise ? "m" : "l"} stretched disabled={busy}
              onClick={() => start("ru-en", "practice")}>Заниматься 10 минут</Button>
            <Button mode="bezeled" size="m" stretched disabled={busy}
              onClick={() => start("ru-en", "start")}>Мини-урок · 6 заданий</Button>
          </div>
          {!exercise && <Text className="hint">Свободный перевод</Text>}
          {directions}
        </>
      )}
      {lesson && !summary && <div className="lesson-progress">
        <Text className="hint" role="status">Задание {lesson.number} из {lesson.total}</Text>
        <progress value={lesson.number - (result ? 0 : 1)} max={lesson.total} aria-label="Выполнено заданий" />
      </div>}
      {intro && !result && (
        <section className="word-guess-target lesson-intro" aria-label="Как сказать">
          <Text weight="2">{intro.title}</Text>
          <Title Component="h2" level="2" weight="2" className="word-guess-phrase" lang="en">{intro.phrase}…</Title>
          <Text>{intro.tip}</Text>
          {intro.examples.map(pair => <div key={pair.en}>
            <Text lang="en">{pair.en}</Text> <Text className="hint">{pair.ru}</Text>
          </div>)}
        </section>
      )}
      {summary && lesson && (
        <section className="word-guess-target lesson-intro" aria-label="Итоги урока" role="status">
          <Text className="hint">Итоги урока · верно {summary.correct} из {lesson.total}{summary.skipped > 0 && ` · пропущено ${summary.skipped}`}</Text>
          <Text weight="2">{summary.title}</Text>
          <Text><b lang="en">{summary.phrase}…</b> — {CHECK_TEXT[summary.check]}</Text>
          {summary.fixes.map(({ wrong, right, applied }, index) => (
            <div key={index}>
              <Text className="hint">{applied ? "Исправил в новом предложении" : "Ещё потренируем"}</Text>
              <Text lang="en"><del>{wrong}</del> → <b>{right}</b></Text>
            </div>
          ))}
        </section>
      )}
      {personal && summary && <Retelling phrase={summary.phrase} />}
      {error && <Text className="danger" role="alert">{error}</Text>}
      {!exercise ? busy && <Text className="hint" role="status">Готовлю предложение…</Text> : (
        <>
          <section className="word-guess-target" aria-label={line ? "Диалог" : "Предложение для перевода"}>
            <Text className="hint">{result ? "Задание" : line ? "Ответь по-английски своими словами" : intro ? "Теперь попробуй сам" : "Переведи"}</Text>
            {!line && !exercise.contrast && <Text className="word-guess-phrase">Сложность {exercise.difficulty}/4 · {DIFFICULTY[exercise.difficulty]}</Text>}
            <Text weight="2" lang={lang === "en" ? "ru" : "en"} data-vocabulary-source={lang === "ru" && result ? "" : undefined}>{exercise.source}</Text>
            {line && <Text lang="en">«{line}»</Text>}
          </section>
          {result ? (
            <div className="word-guess-turn">
              {result.answer && <Text className="word-guess-clue" lang={lang}>{result.answer}</Text>}
              <section className="word-guess-feedback" aria-label="Разбор перевода">
                {result.review && <Text weight="2">{result.review.correct ? line ? "Ответ подходит" : "Перевод верный" : "Есть что поправить"}</Text>}
                {result.review?.verdict && <Text className="hint">{result.review.verdict}</Text>}
                <LanguageFixes fixes={result.review?.fixes ?? []} lang={lang} />
                {result.delayed && <Text className="hint">{result.delayed === "week" ? "Спустя неделю" : "Спустя сутки"} · {result.review?.correct && result.review.usedWord ? "вспомнил сам" : "ещё потренируем"}</Text>}
                {result.contrast && <Text><b>{result.contrast.title}</b> · {result.contrast.tip}</Text>}
                <Text><b>{line ? "Здесь пригодится" : "Один из вариантов"}</b> <span lang={lang} data-vocabulary-source={lang === "en" ? "" : undefined}>{result.reference}</span></Text>
                {result.review?.natural && <Text lang={lang} data-vocabulary-source={lang === "en" ? "" : undefined}>{result.review.natural}</Text>}
                {result.recall && (
                  <Text><b>{RECALL_RESULT[result.recall.outcome]}</b> <span lang="en">«{result.recall.term}»</span></Text>
                )}
                {practice && (
                  <div className="word-guess-turn">
                    <Text weight="2">Повтор личной ошибки</Text>
                    <Text lang={lang}><del>{practice.wrong}</del> → <b>{practice.right}</b></Text>
                    <Text className="hint">{practice.streak >= practice.target
                      ? "Ошибка отработана."
                      : practice.correct === true ? `Верных повторов подряд: ${practice.streak} из ${practice.target}.`
                        : "Вернёмся к этой ошибке в другом предложении."}</Text>
                  </div>
                )}
                {Boolean(result.rememberedMistakes) && <Text className="hint">Сохранил исправления для следующих переводов.</Text>}
              </section>
              <div className="actions">
                {saved && <Text className="hint" role="status">«{saved}» добавлено в личный словарь.</Text>}
                <Text className="hint">Выдели в английском тексте слово или фразу, которую хочешь запомнить.</Text>
                <Button size="m" mode="bezeled" stretched disabled={busy}
                  onPointerDown={() => { selectionAtPress.current = selectedVocabulary(); }}
                  onClick={(event) => {
                    const selected = (event.detail ? selectionAtPress.current : undefined) ?? selectedVocabulary();
                    const context = lang === "en" ? result.reference : exercise.source;
                    selectionAtPress.current = undefined;
                    setAdding(selected ?? { text: "", context });
                  }}>В личный словарь</Button>
                <Button size="l" stretched loading={busy} disabled={busy} onClick={() => start(exercise.direction, summary ? personal ? "practice" : "start" : lesson ? "continue" : undefined)}>
                  {summary ? personal ? "Ещё одна тренировка" : "Ещё один мини-урок" : personal ? "Дальше" : "Следующее предложение"}
                </Button>
              </div>
            </div>
          ) : (
            <form className="actions" onSubmit={(event) => {
              event.preventDefault();
              if (answer.trim()) void run(() => answerAppTranslation(exercise.id, answer.trim()));
            }}>
              <Textarea aria-label={line ? "Твоя реплика" : "Твой перевод"} lang={lang} placeholder={line ? "Напиши ответ" : "Напиши свой перевод"}
                value={answer} readOnly={busy} maxLength={600} onChange={(event) => setAnswer(event.target.value)} />
              <Button size="l" stretched type="submit" loading={busy} disabled={busy || !answer.trim()}>{line ? "Проверить ответ" : "Проверить перевод"}</Button>
              <Button size="m" type="button" mode="plain" disabled={busy}
                onClick={() => void run(() => answerAppTranslation(exercise.id, "", true))}>{line ? "Показать выражение" : "Показать вариант"}</Button>
            </form>
          )}
        </>
      )}
      {lesson && <details className="word-guess-details" key={exercise?.id}>
        <summary>{summary ? "Другие занятия" : "Сменить занятие"}</summary>
        <Button mode="plain" size="m" stretched disabled={busy} onClick={() => start("ru-en", personal ? "start" : "practice")}>
          {personal ? "Мини-урок · 6 заданий" : "Заниматься 10 минут"}
        </Button>
        {directions}
      </details>}
    </div>
  );
}
