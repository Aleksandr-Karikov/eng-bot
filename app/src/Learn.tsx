import { DayRing } from "./Today";
import type { CardGoal } from "./api";
import type { RecallSummary } from "../../src/services/recall-records";
import { roundItems, roundWords, ROUND_SIZE, type RoundAnswer } from "./studyRound";
import { QuickRecall } from "./QuickRecall";
import { hasRepeat, nextRecall, scheduleRecall, startRecall, type CueChoice, type QuickStep } from "./recallPractice";
import { RecallPrompt, RecallResults } from "./Recall";
import { CorrectionForm } from "./CorrectionForm";
import { cardAudioPath, preloadAudio } from "./sound";
import { setStudyLanguage, studyLanguage } from "./language";

import { motion, useReducedMotion } from "motion/react";
import { Button, Chip, Placeholder, Progress, Spinner, Text } from "@telegram-apps/telegram-ui";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { addWord, ApiError, getMe, getQueue, queueRevision, pictureUrl, prepareWord, finishRecall, sendAnswer, sendDrillAnswer, undoAnswer, wordAction, type CardAnswer, type Card, type DrillItem, type Me, type QueueItem, type QueueMode } from "./api";
import { ChoiceCard } from "./ChoiceCard";
import { TypeCard } from "./TypeCard";
import { DialogueCard } from "./DialogueCard";
import { LessonButton } from "./LessonButton";
import { SwipeCard } from "./SwipeCard";
import { IconChevronDown, IconChevronUp, IconPencil, IconUndo, IconBolt } from "./icons";
import { haptic, notify, useBackButton } from "./telegram";

const MODES: Array<{ id: QueueMode; label: string }> = [
  { id: "all", label: "Всё" },
  { id: "reviews", label: "Повторы" },
  { id: "fresh", label: "Новые" },
  { id: "hard", label: "Без зачёта" },
];

/** Свёрнута ли шапка с режимами — помним на устройстве: кто свернул ради места, не хочет сворачивать снова. */
function savedFolded(): boolean {
  try {
    return localStorage.getItem("wordboss-header-folded") !== "0";
  } catch {
    return true;
  }
}

/** При открытии восстанавливаем последний режим с зачётом. */
function savedMode(): QueueMode {
  try {
    const m = localStorage.getItem("wordboss-mode");
    return m === "reviews" || m === "fresh" ? m : "all";
  } catch {
    return "all";
  }
}

/** Сколько последних свайпов можно отменить подряд. */
const UNDO_DEPTH = 5;
type AnswerResult = Pick<Awaited<ReturnType<typeof sendAnswer>>, "result" | "energy" | "recallKey">;

/** Карточки: очередь /learn со свайпами. */
export function Learn({ pending, onToday, dailyVisit, visible, corner, onSets, onSettings, onBoss, onLearning, onDaily }: {
  pending: Set<Promise<unknown>>; onToday: () => void;
  dailyVisit: number; visible: boolean; corner: ReactNode; onSets: (setId?: number) => void; onSettings: () => void; onBoss: () => void; onLearning: () => void; onDaily: () => void;
}) {
  const [correcting, setCorrecting] = useState<Card["word"]>();
  useBackButton(onToday, !correcting);
  const [me, setMe] = useState<Me>();
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [mode, setMode] = useState<QueueMode>(() => dailyVisit ? "all" :
    new URLSearchParams(window.location.search).get("tab") === "reviews" ? "reviews" : savedMode());
  const [goal, setGoal] = useState<CardGoal>();
  const [recall, setRecall] = useState<RecallSummary>();
  const [done, setDone] = useState(0);
  const [answers, setAnswers] = useState<RoundAnswer[]>([]);
  const [sessionEnergy, setSessionEnergy] = useState(0);
  const [dialogueVersion, setDialogueVersion] = useState(0);
  const [burst, setBurst] = useState<{ id: number; energy: number }>();
  const damageSequence = useRef(0);
  const reducedMotion = useReducedMotion();
  const showEnergy = useCallback((energy: number) => {
    if (energy === 0) return;
    setSessionEnergy((total) => total + energy);
    const id = ++damageSequence.current;
    setBurst({ id, energy });
  }, []);
  /** Шапка с режимами свёрнута — на карточку уходит больше места. */
  const [headerFolded, setHeaderFolded] = useState(savedFolded);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string>();
  /** Отвеченные карточки (последняя — в конце) и их запросы: отмена ждёт, пока ответ дойдёт до сервера. */
  const [history, setHistory] = useState<Array<{ card: Card; sent: Promise<AnswerResult | undefined>; dropped?: boolean; step?: QuickStep }>>([]);

  const loadVersion = useRef(0);
  const lastLoad = useRef<{ mode?: QueueMode; extra: boolean; completed: number }>({ extra: false, completed: 0 });
  const revision = useRef(queueRevision);
  const initial = useRef(true);
  const daily = useRef(dailyVisit);
  const sessionVersion = useRef(0);
  const suspended = useRef(false);

  const load = useCallback(async (completed = 0, extra = false) => {
    const version = ++loadVersion.current;
    lastLoad.current = { mode, extra, completed };
    revision.current = queueRevision;
    setLoading(true);
    setError(undefined);
    try {
      // Сначала дождаться отправленных оценок: иначе сервер вернёт только что пройденную карточку
      // ещё раз, со старым состоянием, — и ответ на неё получит «Уже учтено».
      await Promise.allSettled([...pending]);
      const summaryOnly = completed >= ROUND_SIZE && (mode === "reviews" || mode === "all");
      const [info, batch] = await Promise.all([getMe(), getQueue(mode, { extra, summaryOnly })]);
      if (version !== loadVersion.current) return;
      setStudyLanguage(info.language);
      setMe(info);
      const resumeReviews = initial.current && mode === "fresh" && !batch.cards.length && info.due.review > 0;
      initial.current = false;
      if (resumeReviews) {
        loadVersion.current++;
        setMode("reviews");
        return;
      }
      const items = roundItems(mode, batch.cards, completed);
      setQueue(items);
      // Иногда FSRS уже вернул это слово. Штатный повтор заменяет вторую проверку.
      setHistory((h) => h.map((entry) => entry.step?.kind === "check" && hasRepeat(entry.card, items)
        ? { ...entry, step: undefined } : entry));
      setRecall(batch.recall);
      setGoal(batch.goal);
    } catch (err) {
      if (version === loadVersion.current) setError(err instanceof Error ? err.message : String(err));
    } finally {
      if (version === loadVersion.current) setLoading(false);
    }
  }, [mode, pending]);

  const resetRound = useCallback(() => {
    loadVersion.current++;
    sessionVersion.current++;
    setLoading(true);
    setError(undefined);
    setQueue([]);
    setDone(0);
    setAnswers([]);
    setSessionEnergy(0);
    setBurst(undefined);
    setHistory([]);
    setCorrecting(undefined);
  }, []);

  const changeMode = useCallback((next: QueueMode) => {
    if (next === mode) return;
    haptic.select();
    if (next !== "hard") {
      try {
        localStorage.setItem("wordboss-mode", next);
      } catch {
        // хранилище недоступно — режим просто не запомнится
      }
    }
    initial.current = false;
    resetRound();
    setMode(next);
  }, [mode, resetRound]);

  const restart = (extra = false) => {
    resetRound();
    void load(0, extra);
  };

  useEffect(() => {
    if (!visible) {
      suspended.current = true;
      return;
    }
    // Первый показ или явная смена режима. Не запрашиваем очередь дважды при повторном эффекте.
    if (lastLoad.current.mode !== mode) {
      suspended.current = false;
      daily.current = dailyVisit;
      void load();
      return;
    }
    if (!suspended.current) return;
    const fromDaily = daily.current !== dailyVisit;
    daily.current = dailyVisit;
    suspended.current = false;
    if (fromDaily && mode !== "all" && (mode === "hard" || !queue.length || revision.current !== queueRevision)) {
      changeMode("all");
      return;
    }
    if (revision.current !== queueRevision || (!queue.length && (fromDaily || (!done && !loading && !error)))) {
      resetRound();
      void load();
      return;
    }
    // Возвращаемся к тому же заданию, включая уже открытый разбор.
    let active = true;
    getMe().then((info) => {
      if (!active) return;
      setStudyLanguage(info.language);
      setMe(info);
    }).catch(() => {});
    return () => { active = false; };
  }, [load, visible, dailyVisit, mode, queue.length, done, loading, error, resetRound, changeMode]);

  // Картинки текущей и пары следующих карточек — заранее, пока человек вспоминает слово.
  useEffect(() => {
    if (me?.view.picture === false) return;
    for (const next of queue.slice(0, 3)) if (next.kind === "card" && next.word.hasPicture) void pictureUrl(next.cardId);
  }, [queue, me]);

  // Озвучка текущей и пары следующих — тоже заранее: тап по кнопке озвучки (и диктант) играют сразу.
  // Выбранный вариант озвучивается сам при показе ответа, поэтому его грузим первым.
  useEffect(() => {
    if (me?.view.audio === false) return;
    const accents = me?.voice ? [me.voice, ...studyLanguage().accents.map((a) => a.key).filter((a) => a !== me.voice)] : studyLanguage().accents.map((a) => a.key);
    for (const next of queue.slice(0, 3)) {
      if (next.kind === "card") for (const a of accents) preloadAudio(cardAudioPath(next.cardId, a));
    }
  }, [queue, me]);

  /** Следующее задание; очередь кончилась — догружаем. */
  const advance = useCallback(() => {
    setDone((n) => n + 1);
    const [current, next] = queue;
    // Ответ на повтор мог вернуть слово в изучение и занять свободное место.
    const nextIsFirstNew = next?.kind === "card" && next.isNew && !next.extra && (current?.kind !== "card" || !current.isNew);
    if (!next || nextIsFirstNew) {
      setQueue([]);
      if (mode !== "hard") void load(current?.kind === "card" && current.extra ? 0 : done + 1);
    } else {
      setQueue((q) => q.slice(1));
    }
  }, [load, mode, queue, done]);

  /** Оценка карточки уходит в фоне; её можно отменить. */
  const rate = useCallback((card: Card, value: CardAnswer) => {
    const session = sessionVersion.current;
    const sent = sendAnswer(card, value).then((r) => {
      if (session === sessionVersion.current && (r.result === "ok" || r.result === "practice")) {
        showEnergy(r.energy ?? 0);
        if (value !== "drop" && value !== "know" && !(card.isNew && value === "easy")) setAnswers(all => [...all, { card, correct: value !== "again" }]);
      }
      if (r.result !== "ok") setHistory((h) => h.filter((entry) => entry.sent !== sent));
      if (r.result === "stale") notify(card.needsDecision ? "Карточка уже изменилась" : "Ответ уже учтён");
      if (r.result === "waiting") notify("Слово осталось в очереди.");
      return r;
    }).catch(() => {
      setHistory((h) => h.filter((entry) => entry.sent !== sent));
      notify(value === "drop" ? "Не получилось убрать слово. Оно останется в очереди." : "Ответ не сохранён. Карточка останется в очереди.");
      return undefined;
    });
    pending.add(sent);
    void sent.finally(() => pending.delete(sent));
    // Вне зачёта отменять нечего — ответ и так не записан.
    if (!card.practice) setHistory((h) => [...h, { card, sent, dropped: value === "drop", step: startRecall(card, value) }].slice(-UNDO_DEPTH));
    return sent;
  }, [showEnergy, pending]);

  /** Свайп — сразу следующая карточка. */
  const answer = useCallback(
    (card: Card, value: CardAnswer) => {
      haptic.tap(value === "again" ? "medium" : "light");
      const sent = rate(card, value);
      if (!card.needsDecision) {
        advance();
        return;
      }
      const version = loadVersion.current;
      return sent.then((result) => {
        if (version !== loadVersion.current) return;
        if (result?.result === "ok") advance();
        if (result?.result === "stale" || result?.result === "waiting") {
          if (card.extra) return advance();
          setQueue([]);
          void load(done);
        }
      });
    },
    [rate, advance, load, done],
  );

  /** Ответ на вопрос по ошибкам: счёт темы — в разбор, если он что-то говорит. */
  const answerDrill = useCallback(async (item: DrillItem, correct: boolean) => {
    const progress = await sendDrillAnswer(item, correct).catch(() => null);
    if (!progress) return;
    if (progress.resolved) return <Text className="block">Тема «{progress.category}» отработана — больше её не предлагаю.</Text>;
    if (!correct) return <Text className="hint">Тема «{progress.category}»: счёт заново.</Text>;
  }, []);

  /** Свайпнул не туда — ответ отменяется, карточка снова сверху. */
  const undo = useCallback(async () => {
    const last = history.at(-1);
    if (!last) return;
    const session = sessionVersion.current;
    setHistory((h) => h.slice(0, -1));
    haptic.tap("light");
    try {
      const recorded = await last.sent;
      if (recorded?.result !== "ok") return;
      if (last.dropped) {
        await wordAction(last.card.word.id, "restore");
        setDone((n) => Math.max(0, n - 1));
        setQueue([]);
        await load(Math.max(0, done - 1));
        return;
      }
      await undoAnswer(last.card);
      if (session !== sessionVersion.current) return;
      setAnswers(all => all.filter(entry => entry.card !== last.card));
      showEnergy(-(recorded.energy ?? 0));
      if (last.card.stage === "sentence") setDialogueVersion((v) => v + 1);
      setQueue((q) => [last.card, ...q.filter((c) => c.kind !== "card" || c.cardId !== last.card.cardId)]);
      setDone((n) => Math.max(0, n - 1));
    } catch (err) {
      haptic.done(false);
      notify(err instanceof Error ? err.message : String(err));
    }
  }, [history, load, showEnergy, done]);

  const card = queue[0];
  const upcoming = nextRecall(history, done, card?.kind === "card" ? card : undefined, !card && !loading && !error);
  const practice = upcoming?.step?.kind === "check" && (loading || error) ? undefined : upcoming;
  const finishPractice = (cue?: CueChoice) => {
    const step = practice && cue !== undefined
      ? scheduleRecall(practice.card, done, cue, queue) : undefined;
    setHistory((h) => h.map((entry) => entry === practice ? { ...entry, step } : entry));
  };
  const session = sessionVersion.current;
  const typedRated = (card: Card, energy: number, correct: boolean) => {
    if (session !== sessionVersion.current) return;
    showEnergy(energy);
    setAnswers(all => [...all, { card, correct }]);
    if (!card.practice) setHistory((h) => [...h, { card, sent: Promise.resolve({ result: "ok" as const, energy }) }].slice(-UNDO_DEPTH));
  };
  const total = done + queue.length;
  // Кнопки в углу видны всегда — и на загрузке, и на «Готово», чтобы до слов и настроек можно было дойти.
  const fold = () => {
    const next = !headerFolded;
    setHeaderFolded(next);
    try {
      localStorage.setItem("wordboss-header-folded", next ? "1" : "0");
    } catch {
      // хранилище недоступно — настройка просто не запомнится
    }
  };
  const header = (
    <header className="top">
      {/* Свернуть шапку с режимами: на телефоне каждая полоса отнимает место у карточки.
          В итогах оставляем доступ к смене режима. */}
      {card || done ? (
        <button
          className="corner-button fold-button"
          aria-label={headerFolded ? "Показать режимы" : "Свернуть шапку"}
          aria-expanded={!headerFolded}
          onClick={fold}
        >
          {headerFolded ? <IconChevronDown size={16} /> : <IconChevronUp size={16} />}
        </button>
      ) : null}
      <Text weight="2" className="top-title">
        {headerFolded && mode !== "all" ? MODES.find(m => m.id === mode)?.label : me?.room ?? "Карточки"}
      </Text>
      <div className="top-right">
        {card && (
          <Text className="hint top-count">
            {done} / {total}
          </Text>
        )}
        {history.length > 0 && (
          <button className="corner-button" aria-label="Отменить последний ответ" onClick={() => void undo()}>
            <IconUndo size={18} />
          </button>
        )}
        {!practice && card?.kind === "card" && (
          <button className="corner-button" aria-label="Исправить слово с ИИ" onClick={() => setCorrecting(card.word)}>
            <IconPencil size={18} />
          </button>
        )}
        {corner}
      </div>
    </header>
  );

  const damageEffect = me?.boss ? (
    <div className="damage-bursts" role="status" aria-live="polite" aria-atomic="false">
      {burst && (
        <motion.div
          key={burst.id}
          className={`damage-burst${burst.energy < 0 ? " damage-burst-undo" : ""}`}
          initial={{ opacity: 0 }}
          animate={{ opacity: [0, 1, 1, 0], y: reducedMotion ? 0 : [6, 0, 0, -8] }}
          transition={{ duration: 1.15, times: [0, 0.12, 0.75, 1] }}
          onAnimationComplete={() => setBurst(current => current?.id === burst.id ? undefined : current)}
        >
          {burst.energy > 0 ? <IconBolt size={16} /> : <IconUndo size={16} />}
          {burst.energy > 0 ? "+" : ""}{burst.energy.toLocaleString("ru-RU")}
        </motion.div>
      )}
    </div>
  ) : null;

  const count = (id: QueueMode) =>
    !me ? undefined : id === "all" ? me.due.review + me.due.fresh : id === "reviews" ? me.due.review : id === "fresh" ? me.due.fresh : undefined;
  // На пустом экране режимы нужны, чтобы из «Новые» можно было перейти к повторам.
  const modes = headerFolded && (card || done) ? null : (
    <div className="chips modes" role="group" aria-label="Режим обучения">
      {MODES.map((m) => (
        <Chip key={m.id} Component="button" type="button" className="word-filter"
          aria-pressed={mode === m.id} mode={mode === m.id ? "mono" : "outline"} onClick={() => changeMode(m.id)}>
          {m.label}
          {count(m.id) ? ` ${count(m.id)}` : ""}
        </Chip>
      ))}
    </div>
  );


  if (correcting) return (
    <>
      <div className="floating-menu">{corner}</div>
      <CorrectionForm word={correcting} onDone={(saved) => {
        setCorrecting(undefined);
        if (saved) {
          setHistory([]);
          setQueue([]);
          void load(done);
        }
      }} />
    </>
  );

  if (practice?.step && me) return (
    <div className="screen">
      {header}
      {modes}
      {damageEffect}
      <Progress value={total ? (done / total) * 100 : 0} />
      <QuickRecall key={`${practice.card.cardId}-${practice.step.kind}`} card={practice.card}
        view={me.view} step={practice.step} preferred={me.recallPreference} onFinish={finishPractice}
        onChecked={({ method, elapsed }) => {
          // Свайп отправляется в фоне. При отмене или сбое его ключ уже недействителен.
          void practice.sent.then((result) => {
            if (result?.recallKey) return finishRecall(practice.card.cardId, result.recallKey, method,
              Math.max(1, Math.min(120, Math.round(elapsed / 1000))));
          }).catch(() => {}); // Пропуск наблюдения не должен мешать занятию.
        }} />
    </div>
  );

  if (error || !card) {
    return (
      <div className="screen learn-status">
        {header}
        {modes}
        {damageEffect}
        {error ? (
          <Placeholder header="Не получилось загрузить" description={error}
            action={<Button onClick={() => void load(lastLoad.current.completed, lastLoad.current.extra)}>Попробовать снова</Button>} />
        ) : loading ? (
          <div className="center">
            <Spinner size="l" />
          </div>
        ) : (
          <Done goal={goal} recall={recall} done={done} energy={sessionEnergy} me={me} mode={mode}
            answers={answers} onSets={onSets} onContinue={() => restart()} onMode={changeMode} onExtra={() => restart(true)}
            onSettings={onSettings} onBoss={onBoss} onLearning={onLearning} onDaily={onDaily} />
        )}
      </div>
    );
  }

  return (
    <div className="screen">
      {header}
      {modes}
      {damageEffect}
      {!headerFolded && mode === "hard" && <Text className="hint practice-note">Ответы не идут в зачёт</Text>}
      {card.kind === "card" && card.extra && <Text className="hint practice-note">Сверх плана · ответы засчитываются</Text>}
      <Progress value={total ? (done / total) * 100 : 0} />
      {card.kind === "card" && card.challenge && <RecallPrompt challenge={card.challenge} />}
      {card.kind === "drill" ? (
        <ChoiceCard
          key={card.id}
          title={`Работа над ошибками · ${card.category}`}
          quiz={card}
          onAnswer={(correct) => answerDrill(card, correct)}
          onNext={advance}
        />
      ) : card.stage === "sentence" ? (
        <DialogueCard
          key={`${card.cardId}-${card.reps}-${dialogueVersion}`}
          card={card}
          onRated={(energy, correct) => typedRated(card, energy, correct)}
          onNext={advance}
          onFallback={() => setQueue((q) => q[0] === card ? [{ ...card, stage: "en_ru" }, ...q.slice(1)] : q)}
        />
      ) : card.stage === "cloze" || card.stage === "listen" ? (
        <TypeCard
          key={`${card.cardId}-${card.reps}`}
          card={card}
          voice={me?.voice}
          // Оценил сервер при проверке — в историю для отмены (запрос уже прошёл).
          onRated={(energy, correct) => typedRated(card, energy, correct)}
          onRateSelf={(a) => void rate(card, a)}
          onNext={advance}
        />
      ) : card.stage === "collocation" && card.quiz ? (
        <ChoiceCard
          key={`${card.cardId}-${card.reps}`}
          title={
            <>
              Какое слово подходит к <b>{card.word.term}</b>?
            </>
          }
          quiz={card.quiz}
          extra={
            card.quiz.items.length > 0 && (
              <ul className="collocation-list">
                {card.quiz.items.map((c) => (
                  <CollocationReview key={c.phrase} {...c} />
                ))}
              </ul>
            )
          }
          onAnswer={(correct) => void rate(card, correct ? "good" : "again")}
          onNext={advance}
        />
      ) : (
        <SwipeCard key={`${card.cardId}-${card.reps}`} card={card} view={me?.view} voice={me?.voice} onAnswer={(a) => answer(card, a)} />
      )}
    </div>
  );
}

function CollocationReview({ phrase, translation }: { phrase: string; translation: string }) {
  const [state, setState] = useState<"ready" | "saving" | "saved">("ready");
  const save = async () => {
    setState("saving");
    try {
      await addWord(await prepareWord(`${phrase} — ${translation}`));
      setState("saved");
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setState("saved");
        return;
      }
      setState("ready");
      notify(err instanceof Error ? err.message : String(err));
    }
  };
  return (
    <li>
      <b>{phrase}</b> — {translation}
      <div>
        {state === "saved" ? <Text className="hint" role="status">В словаре</Text> : (
          <Button size="s" mode="plain" loading={state === "saving"} disabled={state === "saving"}
            aria-label={`Добавить «${phrase}» в словарь`} onClick={() => void save()}>В словарь</Button>
        )}
      </div>
    </li>
  );
}

/**
 * Конец очереди. Два разных случая, и раньше они выглядели одинаково:
 *
 * - **всё повторил** (`total > 0`) — честное «появятся сами, бот напомнит», так и есть;
 * - **нечего учить** (`total === 0`) — новичок, который только что открыл бота и увидел пустоту.
 *   Ему нельзя говорить «жди»: ждать нечего, слов нет вовсе. Вместо этого один тап до готового
 *   набора A1.
 */
function Done({ goal, done, answers, energy, recall, me, mode, onSets, onContinue, onMode, onExtra, onSettings, onBoss, onLearning, onDaily }: {
  done: number;
  answers: RoundAnswer[];
  energy: number;
  recall?: RecallSummary;
  goal?: CardGoal;
  me?: Me;
  mode: QueueMode;
  onSets: (setId?: number) => void;
  onContinue: () => void;
  onMode: (mode: QueueMode) => void;
  onExtra: () => void;
  onSettings: () => void;
  onBoss: () => void;
  onLearning: () => void;
  onDaily: () => void;
}) {
  const starter = me?.starterSet;
  const { remembered, missed, introduced } = roundWords(answers);
  const reviewed = remembered.length + missed.length;
  const results = <>
    {reviewed > 0 && <span className="result-stat">Вспомнил {remembered.length} из {reviewed}</span>}
    {introduced.length > 0 && <span className="result-stat">Новых слов · {introduced.length}</span>}
    {missed.length > 0 && <span className="result-stat">Ещё повторить · {missed.join(", ")}</span>}
  </>;
  const details = (remembered.length > 0 || introduced.length > 0) && (
    <details className="practice-details round-words">
      <summary>Слова этой серии<IconChevronDown /></summary>
      {remembered.length > 0 && <span className="result-stat">Вспомнил · {remembered.join(", ")}</span>}
      {introduced.length > 0 && <span className="result-stat">Новые · {introduced.join(", ")}</span>}
    </details>
  );

  if (mode === "hard" && done > 0) {
    return (
      <Placeholder
        className="learn-result"
        header="Тренировка завершена"
        description={<>{results}Пройдено без зачёта · {done}. Расписание сохранено.</>}
        action={
          <div className="actions learn-result-actions">
            <Button size="l" stretched onClick={() => onMode("all")}>К обучению</Button>
            <Button size="l" mode="bezeled" stretched onClick={onContinue}>Ещё круг</Button>
            {details}
          </div>
        }
      />
    );
  }

  if (starter && done === 0) {
    return (
      <Placeholder className="learn-result"
        header="Пока нечего учить"
        description={`Возьми готовый набор — «${starter.title}», ${starter.total} слов. Листаешь: знаю / учу / не для меня. Взятое сразу появится здесь.`}
        action={
          <div className="actions learn-result-actions">
            <Button size="l" stretched onClick={() => onSets(starter.id)}>
              Начать с «{starter.title}»
            </Button>
            <Button mode="plain" size="m" stretched onClick={() => onSets()}>Выбрать другой набор</Button>
          </div>
        }
      />
    );
  }

  const notice = mode !== "hard" ? me?.limitNotices?.[mode] : undefined;
  const extraLabel = mode !== "hard" ? me?.extraLabels?.[mode] : undefined;
  const { review = 0, fresh = 0, limits } = me?.due ?? {};
  const ready = { all: review + fresh, reviews: review, fresh, hard: 0 }[mode];
  const otherMode = mode === "fresh" && review ? "reviews" : mode === "reviews" && fresh ? "fresh" : undefined;
  const showExtra = !ready && Boolean(notice && extraLabel);
  const continuation = ready ? { label: done && ready >= ROUND_SIZE && mode !== "fresh" ? `Ещё ${ROUND_SIZE} заданий` : "Продолжить занятие", run: onContinue }
    : otherMode && {
      label: otherMode === "reviews" ? `К повторам · ${review}` : `К новым словам · ${fresh}`,
      run: () => onMode(otherMode),
    };
  const emptyHeader = { all: "Сейчас нечего повторять", reviews: "Сейчас нечего повторять", fresh: "Сейчас нет новых карточек", hard: "Сейчас нет трудных карточек" };
  return (
    <Placeholder
      className="learn-result"
      header={done ? (goal && goal.progress === goal.target ? "Цель на день выполнена" : "Серия завершена")
        : notice ? "Достигнут лимит" : emptyHeader[mode]}
      description={<>
        {results}
        {me?.boss && energy > 0 && <span className="result-stat">За занятие +{energy.toLocaleString("ru-RU", { maximumFractionDigits: 1 })} ⚡</span>}
        {notice && <span className="result-detail">{notice}</span>}
        {notice && limits && <span className="result-detail">
          {limits.dailyLimit > 0 ? `Сегодня начато ${limits.introduced} из ${limits.dailyLimit} новых слов.` : "Дневной лимит выключен."}
          <br />Сейчас в «Учу» · {limits.active}. Лимит · {limits.activeLimit}.
        </span>}
        {mode !== "hard" && me?.nextReview && <span className="result-detail">Следующее повторение {me.nextReview}</span>}
      </>}
      action={
        <div className="actions learn-result-actions">
          {continuation && <Button size="l" stretched onClick={continuation.run}>{continuation.label}</Button>}
          {details}
          {recall && recall.today > 0 && <details className="practice-details result-records">
            <summary>Рекорды сегодня · {recall.today}<IconChevronDown /></summary>
            <RecallResults summary={recall} />
          </details>}
          {showExtra && <Button size="l" mode={continuation ? "bezeled" : "filled"} stretched onClick={onExtra}>{extraLabel}</Button>}
          <Button size="l" mode={continuation || showExtra ? "bezeled" : "filled"} stretched onClick={onLearning}>Открыть «Учу»</Button>
          <details className="practice-details result-more">
            <summary>Другие занятия<IconChevronDown /></summary>
            <div className="row result-links">
              {done > 0 && me?.boss && <Button mode="plain" size="m" onClick={onBoss}>К боссу</Button>}
              {done > 0 && <Button mode="plain" size="m" onClick={onDaily}>Задания на день</Button>}
              {notice ? <Button mode="plain" size="m" onClick={onSettings}>Настройки лимитов</Button>
                : <Button mode="plain" size="m" onClick={() => onSets()}>Наборы слов</Button>}
            </div>
            {!notice && <LessonButton />}
          </details>
        </div>
      }
    >
      {goal && done > 0 && <DayRing value={goal.progress} target={goal.target} />}
    </Placeholder>
  );
}
