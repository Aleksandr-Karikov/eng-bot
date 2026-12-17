import { Button, Cell, Input, List, Placeholder, Section, Spinner, Text, Textarea } from "@telegram-apps/telegram-ui";
import { motion, useReducedMotion } from "motion/react";
import { useCallback, useEffect, useState } from "react";
import { askGrammar, getGrammar, getGrammarTopic, sendGrammarAnswer, type GrammarAnswer, type GrammarExercise, type GrammarTopic, type GrammarTopicView } from "./api";
import { haptic, notify, useBackButton } from "./telegram";
import { IconArrow, IconCheck, IconClose } from "./icons";
import { useTypeKeyboard } from "./useTypeKeyboard";

/**
 * 📘 Грамматика: темы по уровням → правило → упражнения → экзамен.
 * В шапке — «Aa», а не книга: книга в этом приложении означает словарь («Слова»).
 *
 * Проверка ответа — на сервере сравнением строк, модель не участвует: поэтому здесь нет ни ожидания,
 * ни ошибок «модель не ответила». Приложение не знает правильный ответ до отправки — иначе подсказка
 * была бы видна в исходниках.
 *
 * Выбор проверяется по тапу. Ввод и сборка предложения отправляются кнопкой «Проверить».
 */
export function Grammar({ onExit }: { onExit: () => void }) {
  const [list, setList] = useState<{ topics: GrammarTopic[]; passed: number; total: number }>();
  const [error, setError] = useState<string>();
  const [level, setLevel] = useState("");
  const [openId, setOpenId] = useState<number>();


  const load = useCallback(() => {
    getGrammar()
      .then(setList)
      .catch((err) => setError(err instanceof Error ? err.message : String(err)));
  }, []);
  useEffect(load, [load]);

  const closeTopic = () => { setOpenId(undefined); load(); };
  useBackButton(openId ? closeTopic : onExit);
  if (error && !list) return <Placeholder header="Не получилось загрузить" description={error} action={<Button onClick={() => { setError(undefined); load(); }}>Попробовать снова</Button>} />;
  if (!list) {
    return (
      <div className="center">
        <Spinner size="l" />
      </div>
    );
  }
  if (list.topics.length === 0) {
    // Без технических подробностей: загрузкой контента занимается бот при обновлении, человек тут ни при чём.
    return <Placeholder header="Грамматика готовится" description="Темы появятся в ближайшее обновление. А пока — карточки: они всегда под рукой." />;
  }
  if (openId !== undefined) {
    return <TopicScreen topicId={openId} onBack={closeTopic} />;
  }

  const levels = [...new Set(list.topics.map(topic => topic.level))];
  const active = level || list.topics.find(t => t.done && !t.passed)?.level || levels[0];
  const topics = list.topics.filter(t => t.level === active);
  return (
    <main className="screen preview grammar-list">
      <h1 className="page-title">Грамматика</h1>
      <div className="course-total">Пройдено тем <b>{list.passed} из {list.total}</b></div>
      <progress aria-label="Пройдено тем" value={list.passed} max={list.total} />
      <div className="level-picker" role="group" aria-label="Уровень">
        {levels.map(item => <button key={item} aria-pressed={active === item} onClick={() => setLevel(item)}>{item}</button>)}
      </div>
      <div className="topic-list">
        {topics.map(topic => (
          <button key={topic.id} onClick={() => { setOpenId(topic.id); window.scrollTo(0, 0); }}>
            <span>{topic.title}<small>{topic.passed ? "Пройдено" : `Упражнения · ${topic.done} из ${topic.total}`}</small></span>
            {topic.passed ? <IconCheck size={20} /> : <IconArrow size={18} />}
          </button>
        ))}
      </div>
    </main>
  );
}

/** Тема: правило и примеры сверху, упражнение снизу. После ответа — разбор и следующее. */
function TopicScreen({ topicId, onBack }: { topicId: number; onBack: () => void }) {
  const [view, setView] = useState<GrammarTopicView>();
  const [error, setError] = useState<string>();
  const [answer, setAnswer] = useState<{ exercise: GrammarExercise; picked: string; result: GrammarAnswer }>();
  const [busy, setBusy] = useState(false);
  const reducedMotion = useReducedMotion();

  const load = useCallback(() => {
    getGrammarTopic(topicId)
      .then((r) => setView(r.topic))
      .catch((err) => setError(err instanceof Error ? err.message : String(err)));
  }, [topicId]);
  useEffect(load, [load]);

  if (error && !view) return <Placeholder header="Тема не открылась" description={error} action={<Button onClick={() => { setError(undefined); load(); }}>Попробовать снова</Button>} />;
  if (!view) {
    return (
      <div className="center">
        <Spinner size="l" />
      </div>
    );
  }

  const next = view.exercises.find((e) => !e.solved) ?? view.exercises[0];
  const current = answer?.exercise ?? next;

  const pick = async (exercise: GrammarExercise, option: string) => {
    if (busy || answer) return;
    setBusy(true);
    try {
      const { result } = await sendGrammarAnswer(exercise.id, option);
      setAnswer({ exercise, picked: option, result });
      haptic.done(result.correct);
      if (!result.correct) notify("Мимо — смотри разбор");
    } catch (err) {
      haptic.done(false);
      notify(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const goNext = async () => {
    if (busy) return;
    setBusy(true);
    try {
      setView((await getGrammarTopic(topicId)).topic);
      setAnswer(undefined);
    } catch {
      notify("Не удалось открыть задание. Попробуй ещё раз.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="screen preview grammar-topic">
      <div className="section-head">
        <h1>{view.title}</h1>
        <Text className="hint">{view.level} · {view.done}/{view.total}{view.passed ? " · сдано" : ""}</Text>
      </div>

      <div className="grammar-rule">
        <p>{view.rule}</p>
        {view.examples.length > 0 && <details>
          <summary>Примеры · {view.examples.length}</summary>
          {view.examples.map((example, i) => <p key={i}>{example}</p>)}
        </details>}
      </div>

      {current && (
        <List>
          <Section header={`Упражнение ${Math.min(view.done + 1, view.total)} из ${view.total}`}>
            {current.kind === "choice" && <Cell multiline>{current.prompt}</Cell>}
            {current.kind === "choice"
              ? (current.options ?? []).map((option) => {
                  const state = !answer
                    ? undefined
                    : option === answer.result.answer
                      ? "right"
                      : option === answer.picked
                        ? "wrong"
                        : "muted";
                  return (
                    <Cell
                      key={option}
                      multiline
                      onClick={() => void pick(current, option)}
                      after={state === "right" ? "✅" : state === "wrong" ? "❌" : undefined}
                      style={state === "muted" ? { opacity: 0.5 } : undefined}
                    >
                      {option}
                    </Cell>
                  );
                })
              : (
                <AnswerInput
                  key={current.id}
                  exercise={current}
                  answered={Boolean(answer)}
                  busy={busy}
                  onSubmit={(text) => void pick(current, text)}
                />
              )}
          </Section>
        </List>
      )}

      {answer && (
        <motion.div
          initial={reducedMotion ? false : { opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          style={{ padding: "0 16px", display: "grid", gap: 8 }}
        >
          <Text weight="2">{answer.result.correct ? "✅ Верно" : "❌ Неверно"}</Text>
          {!answer.result.correct && <Text>Правильно: <b>{answer.result.answer}</b></Text>}
          {answer.result.why && <Text className="hint">{answer.result.why}</Text>}
          <GrammarQuestion key={answer.exercise.id} exerciseId={answer.exercise.id} learnerAnswer={answer.picked} />
          <Button size="m" stretched disabled={busy} loading={busy} onClick={answer.result.passed ? onBack : () => void goNext()}>
            {answer.result.passed ? "Тема сдана · К темам" : "Дальше"}
          </Button>
        </motion.div>
      )}

      {!answer?.result.passed && <Button size="m" mode="plain" stretched onClick={onBack}>К темам</Button>}
      {!current && <Placeholder header="Упражнений нет" description="В этой теме пока нет заданий — загляни позже." />}
    </div>
  );
}

function GrammarQuestion({ exerciseId, learnerAnswer }: { exerciseId: number; learnerAnswer: string }) {
  const [question, setQuestion] = useState("");
  const [reply, setReply] = useState<{ question: string; explanation: string }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const { input, deck, keyboardOpen } = useTypeKeyboard();

  const ask = async () => {
    const text = question.trim();
    if (busy || !text) return;
    input.current?.blur();
    setBusy(true);
    setError(undefined);
    try {
      const { explanation } = await askGrammar(exerciseId, learnerAnswer, text);
      setReply({ question: text, explanation });
      setQuestion("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось получить ответ ИИ.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <details className="word-guess-details">
      <summary>Спросить ИИ</summary>
      {reply && <section className="word-guess-feedback grammar-reply" aria-label="Ответ ИИ" aria-live="polite">
        <Text weight="2">{reply.question}</Text>
        <Text>{reply.explanation}</Text>
      </section>}
      <div ref={deck} className={keyboardOpen ? "type-deck keyboard-open grammar-keyboard" : undefined}>
        <form className="grammar-answer actions" onSubmit={(event) => { event.preventDefault(); void ask(); }}>
          <Textarea ref={input} aria-label="Вопрос по упражнению" placeholder="Что осталось непонятно?"
            value={question} readOnly={busy} maxLength={400} onChange={(event) => setQuestion(event.target.value)} />
          {error && <Text className="danger" role="alert">{error}</Text>}
          <Button type="submit" stretched disabled={busy || !question.trim()} loading={busy}>
            {busy ? "ИИ отвечает…" : "Отправить вопрос"}
          </Button>
        </form>
      </div>
    </details>
  );
}

function AnswerInput({ exercise, answered, busy, onSubmit }: {
  exercise: GrammarExercise;
  answered: boolean;
  busy: boolean;
  onSubmit: (text: string) => void;
}) {
  const [typed, setTyped] = useState<string>();
  const [typing, setTyping] = useState(false);
  const [picked, setPicked] = useState<number[]>([]);
  const words = exercise.words ?? [];
  const hasBank = exercise.kind === "order" && words.length > 0;
  const assembling = hasBank && !typing;
  const sentence = picked.map((index) => words[index]).join(" ");
  const text = assembling ? sentence : (typed ?? sentence);
  const { input, deck, keyboardOpen } = useTypeKeyboard<HTMLInputElement>(!assembling && !answered);

  const locked = answered || busy;

  useEffect(() => {
    if (!assembling && !answered) input.current?.focus();
  }, [assembling, answered, input]);

  const toggleWord = (index: number) => {
    setPicked((current) => current.includes(index) ? current.filter((item) => item !== index) : [...current, index]);
    haptic.tap();
  };

  return (
    <div ref={deck} className={keyboardOpen ? "type-deck keyboard-open grammar-keyboard" : undefined}>
      <Cell className="grammar-prompt" multiline>{exercise.prompt}</Cell>
      <form className="grammar-answer actions" onSubmit={(event) => {
        event.preventDefault();
        if (!locked && text.trim()) onSubmit(text.trim());
      }}>
        {assembling ? (
          <>
            <div className="grammar-tiles grammar-sentence" role="group" aria-label="Собранное предложение">
              {picked.length === 0 && <Text className="hint">Нажимай на слова по порядку</Text>}
              {picked.map((index) => (
                <Button key={index} size="s" mode="bezeled" disabled={locked} aria-label={`Вернуть «${words[index]}»`}
                  after={!locked && <IconClose size={12} />} onClick={() => toggleWord(index)}>{words[index]}</Button>
              ))}
            </div>
            <div className="grammar-tiles" role="group" aria-label="Слова для сборки">
              {words.map((word, index) => (
                <Button key={index} size="s" mode={picked.includes(index) ? "bezeled" : "filled"}
                  aria-pressed={picked.includes(index)} disabled={locked} onClick={() => toggleWord(index)}>{word}</Button>
              ))}
            </div>
          </>
        ) : (
          <Input ref={input} placeholder={hasBank ? "Напиши предложение" : "Впиши ответ"} aria-label="Твой ответ"
            value={text} disabled={locked} onChange={(event) => setTyped(event.target.value)} />
        )}
        {!answered && (
          <div className="grammar-submit">
            <Button type="submit" stretched disabled={locked || !text.trim()} loading={busy}>Проверить</Button>
            {hasBank && <Button mode="plain" disabled={locked} onClick={() => setTyping(!typing)}>
              {typing ? "Собрать из слов" : "Ввести вручную"}
            </Button>}
          </div>
        )}
      </form>
    </div>
  );
}
