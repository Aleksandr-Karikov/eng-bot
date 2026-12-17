import { Button, Placeholder, Spinner, Text, Title } from "@telegram-apps/telegram-ui";
import { useEffect, useLayoutEffect, useRef, useState, type MutableRefObject } from "react";
import type { AppTranslation, AppTranslationResult } from "../../src/app/translate";
import type { TranslationDirection } from "../../src/llm/tutor";
import { answerAppTranslation, ApiError, getAppTranslation, startAppTranslation } from "./api";
import { LanguageFixes } from "./LanguageFixes";
import { useTypeKeyboard } from "./useTypeKeyboard";
import { useBackButton } from "./telegram";
import { IconBook, IconCheck, IconChevronDown, IconMic } from "./icons";
import { RebuildPhrase } from "./RebuildPhrase";
import scene from "./evening.svg";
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
  applied: "Вспомнил без подсказки",
  alternative: "Передал смысл другими словами",
  missed: "Стоит повторить",
  skipped: "Посмотрел ответ",
};

type View = "exercise" | "summary" | "speaking";

function LessonResult({ summary, total, onReview }: {
  summary: NonNullable<AppTranslationResult["summary"]>; total: number; onReview: () => void;
}) {
  const { correct, skipped, fixes } = summary;
  return (
    <section className="lesson-result word-guess-target" aria-label="Результаты">
      <div className="lesson-score" role="status">
        <div className="score-ring">
          <svg viewBox="0 0 84 84" aria-hidden="true">
            <circle cx="42" cy="42" r="37" opacity=".14" />
            <circle cx="42" cy="42" r="37" pathLength={total} strokeDasharray={`${correct} ${total}`} />
          </svg>
          <strong>{Math.round(correct * 100 / total)}<small>%</small></strong>
        </div>
        <dl className="score-counts">
          <div><dt>Верно</dt><dd>{correct} из {total}</dd></div>
          <div><dt>С ошибками</dt><dd>{total - correct - skipped}</dd></div>
          <div><dt>Пропущено</dt><dd>{skipped}</dd></div>
        </dl>
      </div>
      <div className="lesson-outcome">
        <span className="practice-caption">{summary.title}</span>
        <strong lang="en">{summary.phrase}…</strong>
        <span className="btn-label">{summary.check === "applied" && <IconCheck size={18} />}{CHECK_TEXT[summary.check]}</span>
      </div>
      <Button mode="plain" size="m" stretched onClick={onReview}>Разбор последнего ответа</Button>
      {fixes.length > 0 && <details className="practice-details">
        <summary>Исправления · {fixes.length}<IconChevronDown /></summary>
        {fixes.map(({ wrong, right, applied }, index) => (
          <div key={index} className="lesson-fix">
            <span lang="en"><del>{wrong}</del> → <b>{right}</b></span>
            <span className="practice-caption">{applied ? "Исправил в новом предложении" : "Ещё потренируем"}</span>
          </div>
        ))}
      </details>}
    </section>
  );
}

type VocabularyDraft = { text: string; context: string };

function selectedVocabulary(): VocabularyDraft | undefined {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return;
  const node = selection.getRangeAt(0).commonAncestorContainer;
  const source = (node instanceof Element ? node : node.parentElement)?.closest("[data-vocabulary-source]");
  const text = selection.toString().trim();
  if (source && /[a-z]/i.test(text) && text.length <= 120) return { text, context: source.textContent ?? "" };
}

export type TranslationSession = {
  position?: { id: string; top: number; expanded: boolean };
  draft?: { id: string; text: string };
  pending?: ReturnType<typeof getAppTranslation>;
};

export function TranslateScreen({ onExit, sessionRef }: {
  onExit: () => void; sessionRef: MutableRefObject<TranslationSession>;
}) {
  const [retry, setRetry] = useState(0);
  const [exercise, setExercise] = useState<AppTranslation | null>();
  const [answer, setAnswer] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState<VocabularyDraft>();
  const [saved, setSaved] = useState<string>();
  const selectionAtPress = useRef<VocabularyDraft>();
  const [view, setView] = useState<View>("exercise");
  const editing = Boolean(exercise && !exercise.result && !adding);
  const { input, deck, keyboardOpen } = useTypeKeyboard(editing);
  const more = useRef<HTMLDetailsElement>(null);
  const id = exercise?.id;
  useLayoutEffect(() => {
    if (!editing || !id) return;
    const session = sessionRef.current;
    const details = more.current;
    if (session.position?.id === id) {
      if (details) details.open = session.position.expanded;
      window.scrollTo(0, session.position.top);
    }
    return () => {
      session.position = { id, top: window.scrollY, expanded: Boolean(details?.open) };
    };
  }, [editing, id, sessionRef]);

  const show = (next: View) => {
    setView(next);
    window.scrollTo(0, 0);
  };
  useBackButton(view === "speaking" ? () => show("summary") : onExit, !adding);
  const mounted = useRef(false);
  // При возврате сверяем задание с сервером. Черновик живёт только до смены id.
  useEffect(() => {
    mounted.current = true;
    let active = true;
    const session = sessionRef.current;
    // Если ушли прямо во время проверки, дождаться её до запроса текущего шага.
    const load = async () => {
      await session.pending?.catch(() => undefined);
      if (!active) return;
      const { exercise: current } = await getAppTranslation();
      if (!active) return;
      if (current && !current.result && current.id === session.draft?.id) setAnswer(session.draft.text);
      else session.draft = undefined;
      setExercise(current);
      if (current?.result?.summary) setView("summary");
    };
    void load().catch((err: unknown) => {
      if (active) setError(err instanceof Error ? err.message : "Не получилось открыть перевод.");
    });
    return () => { active = false; mounted.current = false; };
  }, [sessionRef, retry]);

  const run = async (request: () => ReturnType<typeof getAppTranslation>) => {
    const session = sessionRef.current;
    if (session.pending) return;
    setBusy(true);
    setError(undefined);
    try {
      session.pending = request();
      const { exercise: current } = await session.pending;
      session.draft = undefined;
      if (!mounted.current) return;
      setExercise(current);
      show("exercise");
      setAnswer("");
      setSaved(undefined);
    } catch (err) {
      const expired = err instanceof ApiError && err.status === 410;
      if (expired) session.draft = undefined;
      if (!mounted.current) return;
      if (expired) {
        setExercise(null);
        show("exercise");
      }
      setError(err instanceof Error ? err.message : "Не получилось продолжить.");
    } finally {
      session.pending = undefined;
      if (mounted.current) setBusy(false);
    }
  };
  if (adding) return (
    <AddWord personal initialText={adding.text} context={adding.context} onExit={() => setAdding(undefined)}
      onAdded={(term) => { setSaved(term); setAdding(undefined); }} />
  );
  if (exercise === undefined) return error
    ? <Placeholder header="Перевод недоступен" description={error}
      action={<Button onClick={() => { setError(undefined); setRetry(value => value + 1); }}>Попробовать снова</Button>} />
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
  const alternatives = (
    <details className="practice-details" key={exercise?.id}>
      <summary>{view === "summary" ? "Другие занятия" : "Сменить занятие"}<IconChevronDown /></summary>
      {!personal && <Button mode="plain" stretched size="m" disabled={busy} onClick={() => start("ru-en", "practice")}>Заниматься 10 минут</Button>}
      {(!lesson || personal) && <Button mode="plain" stretched size="m" disabled={busy} onClick={() => start("ru-en", "start")}>Мини-урок · 6 заданий</Button>}
      {lesson && directions}
    </details>
  );
  if (summary && lesson && view === "speaking") {
    return <Retelling phrase={summary.phrase} onBack={() => show("summary")} />;
  }
  if (summary && lesson && view === "summary") return (
    <div className="screen preview word-guess translate-screen">
      <Title Component="h1" level="2" weight="2">{personal ? "Итоги тренировки" : "Итоги мини-урока"}</Title>
      <LessonResult summary={summary} total={lesson.total} onReview={() => show("exercise")} />
      {error && <Text className="danger" role="alert">{error}</Text>}
      <Button size="l" stretched loading={busy} disabled={busy} onClick={() => start("ru-en", personal ? "practice" : "start")}>
        {personal ? "Ещё одна тренировка" : "Ещё один мини-урок"}
      </Button>
      {personal && <button className="speaking-link" disabled={busy} onClick={() => show("speaking")}>
        <IconMic size={24} />
        <span>Пересказ вслух<small className="practice-caption">3 попытки · 60, 45 и 30 с</small></span>
        <IconChevronDown />
      </button>}
      {alternatives}
    </div>
  );

  return (
    <div ref={deck} className={`screen preview word-guess translate-screen${editing ? " translating" : ""}${keyboardOpen ? " type-deck keyboard-open" : ""}`}>
      <Title Component="h1" level="2" weight="2">{personal ? "Личная тренировка" : lesson ? "Мини-урок" : "Перевод"}</Title>
      {!exercise && (
        <>
          <div className="word-guess-target lesson-intro story-intro">
            <img className="story-view" src={scene} alt="" />
            <strong>Личная тренировка</strong>
            <Text>Ответь собеседнику, разберись с похожими словами и вспомни фразу без подсказки.</Text>
            <Button mode="filled" size="l" stretched disabled={busy}
              onClick={() => start("ru-en", "practice")}>Заниматься 10 минут</Button>
            <Button mode="bezeled" size="m" stretched disabled={busy}
              onClick={() => start("ru-en", "start")}>Мини-урок · 6 заданий</Button>
          </div>
          <Text className="hint">Свободный перевод</Text>
        </>
      )}
      {!lesson && directions}
      {lesson && <div className="lesson-progress">
        <div className="practice-caption" role="status">Задание {lesson.number} из {lesson.total}
          {!line && !exercise?.contrast && exercise && <span>Уровень {exercise.difficulty}/4 · {DIFFICULTY[exercise.difficulty]}</span>}
        </div>
        <progress value={lesson.number - (result ? 0 : 1)} max={lesson.total} aria-label="Выполнено заданий" />
      </div>}
      {exercise && intro && !result && (
        <section key={`tip-${exercise.id}`} className="phrase-tip" aria-label="Как сказать">
          <h2 lang="en">{intro.phrase}…
            <svg aria-hidden="true" viewBox="0 0 70 28" fill="none">
              <circle cx="43" cy="12" r="10" fill="#ffb360" />
              <path d="M3 25 25 12l18 9 14-7 12 11Z" fill="var(--mint)" />
              <path d="M1 25 14 19l17 3 19-8 19 11Z" fill="currentColor" />
              <path d="M10 6q3 0 4 3 1-3 4-3m3-3q2 0 3 2 1-2 3-2" stroke="currentColor" strokeLinecap="round" />
            </svg>
          </h2>
          <span lang="en">{intro.examples[0]?.en}</span>
          <span className="hint">{intro.examples[0]?.ru}</span>
          <details className="practice-details" ref={more}>
            <summary>Как использовать<IconChevronDown size={16} /></summary>
            <strong>{intro.title}</strong>
            <p>{intro.tip}</p>
            {intro.examples.slice(1).map(pair => <div key={pair.en}>
              <span lang="en">{pair.en}</span> <span className="hint">{pair.ru}</span>
            </div>)}
          </details>
        </section>
      )}
      {error && <Text className="danger" role="alert">{error}</Text>}
      {!exercise ? busy && <Text className="hint" role="status">Готовлю предложение…</Text> : (
        <>
          {line && !result && <img className="story-view compact" src={scene} alt="" />}
          <section className={line ? "word-guess-target dialogue-scene" : "word-guess-target"} aria-label={line ? "Диалог" : "Предложение для перевода"}>
            {line && <Text className="dialogue-line" lang="en">{line}</Text>}
            {!result && <span className="practice-caption">{line ? "Ответь по-английски своими словами" : intro ? "Теперь скажи по-английски" :
              lang === "en" ? "Переведи на английский" : "Переведи на русский"}</span>}
            {!lesson && !result && <span className="practice-caption">{DIFFICULTY[exercise.difficulty]} · {exercise.difficulty}/4</span>}
            <Text weight="2" lang={lang === "en" ? "ru" : "en"} data-vocabulary-source={lang === "ru" && result ? "" : undefined}>{exercise.source}</Text>
          </section>
          {result ? (
            <div className="word-guess-turn">
              {result.answer && <Text className="word-guess-clue" lang={lang} data-vocabulary-source={lang === "en" && result.review?.correct ? "" : undefined}>{result.answer}</Text>}
              <section className="word-guess-feedback" aria-label="Разбор перевода">
                {result.review && (result.review.correct || !result.review.fixes.length) && <strong className="practice-verdict">
                  {result.review.correct && <IconCheck size={19} />}
                  {result.review.correct ? line ? "Ответ подходит" : "Перевод верный" : "Есть что поправить"}
                </strong>}
                {result.levelChange && <div className="level-change" role="status">
                  {result.levelChange.to > exercise.difficulty
                    ? "Четыре верных перевода на этом уровне. Усложняю задания"
                    : "После нескольких ошибок попробуем предложения попроще"}
                  {" · "}<span>{exercise.difficulty} → {result.levelChange.to}/4</span>
                </div>}
                {result.review?.verdict && <Text className="hint">{result.review.verdict}</Text>}
                <LanguageFixes fixes={result.review?.fixes ?? []} lang={lang} />
                {result.delayed && <Text className="hint">{result.delayed === "week" ? "Спустя неделю" : "Спустя сутки"} · {result.review?.correct && result.review.usedWord ? "вспомнил сам" : "ещё потренируем"}</Text>}
                {result.contrast && <Text><b>{result.contrast.title}</b> · {result.contrast.tip}</Text>}
                {result.reference !== result.answer && !(line && result.review?.usedWord) && <div className="practice-example">
                  <span className="practice-caption">{line ? "Здесь пригодится" : "Один из вариантов"}</span>
                  <Text lang={lang} data-vocabulary-source={lang === "en" ? "" : undefined}>{result.reference}</Text>
                </div>}
                {result.review?.natural && ![result.reference, result.answer].includes(result.review.natural) &&
                  <Text lang={lang} data-vocabulary-source={lang === "en" ? "" : undefined}>{result.review.natural}</Text>}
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
                {Boolean(result.rememberedMistakes) && <Text className="hint">Вернёмся к ошибке в новом примере.</Text>}
              </section>
              {lang === "en" && !line && <RebuildPhrase key={exercise.id} phrase={result.reference} />}
              <div className="next-translation">
                {saved && <Text className="hint" role="status">«{saved}» добавлено в личный словарь.</Text>}
                <Button size="l" stretched loading={busy} disabled={busy}
                  onClick={() => summary ? show("summary") : start(exercise.direction, lesson ? "continue" : undefined)}>
                  {summary ? "К итогам" : lesson ? "Дальше" : "Следующее предложение"}
                </Button>
              </div>
              <div className="actions">
                <Button size="m" mode="plain" stretched disabled={busy}
                  title="Можно выделить слово или фразу в английском тексте"
                  onPointerDown={() => { selectionAtPress.current = selectedVocabulary(); }}
                  onClick={(event) => {
                    const selected = (event.detail ? selectionAtPress.current : undefined) ?? selectedVocabulary();
                    const context = lang === "en" ? result.reference : exercise.source;
                    selectionAtPress.current = undefined;
                    setAdding(selected ?? { text: "", context });
                  }}><span className="btn-label"><IconBook size={18} />В личный словарь</span></Button>
              </div>
            </div>
          ) : (
            <form className="actions translation-entry" onSubmit={(event) => {
              event.preventDefault();
              if (answer.trim()) void run(() => answerAppTranslation(exercise.id, answer.trim()));
            }}>
              <textarea ref={input} rows={2} aria-label={line ? "Твоя реплика" : "Твой перевод"} lang={lang} placeholder={line ? "Напиши ответ" : "Напиши свой перевод"}
                value={answer} readOnly={busy} maxLength={600} onChange={(event) => {
                  sessionRef.current.draft = { id: exercise.id, text: event.target.value };
                  setAnswer(event.target.value);
                }} />
              <Button size="l" stretched type="submit" loading={busy} disabled={busy || !answer.trim()}>{line ? "Проверить ответ" : "Проверить перевод"}</Button>
              <Button size="m" type="button" mode="plain" disabled={busy}
                onClick={() => void run(() => answerAppTranslation(exercise.id, "", true))}>{line ? "Показать выражение" : "Показать вариант"}</Button>
            </form>
          )}
        </>
      )}
      {exercise && !summary && alternatives}
    </div>
  );
}
