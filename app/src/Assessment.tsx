import { Button, Cell, Placeholder, Progress, Section, Spinner, Text, Textarea } from "@telegram-apps/telegram-ui";
import { useEffect, useLayoutEffect, useState } from "react";
import type { AssessmentResult } from "../../src/app/assessment";
import { getAssessment, mediaUrl, submitAssessment } from "./api";
import { useBackButton } from "./telegram";
import { IconGrammar, IconHeadphones, IconPencil } from "./icons";

const CRITERIA = {
  task: "Выполнение задания",
  coherence: "Связность",
  grammar: "Грамматика письма",
  vocabulary: "Словарь и точность",
} as const;

export function Assessment({ visible, onExit }: { visible: boolean; onExit: () => void }) {
  const [items, setItems] = useState<Awaited<ReturnType<typeof getAssessment>>>();
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [step, setStep] = useState(-1);
  const [answers, setAnswers] = useState<Array<number | null>>([]);
  const [writing, setWriting] = useState<string[]>([]);
  const [result, setResult] = useState<AssessmentResult>();
  const [busy, setBusy] = useState(false);
  useBackButton(onExit, visible);
  const showingResult = Boolean(result);
  useLayoutEffect(() => {
    if (visible) window.scrollTo(0, 0);
  }, [visible, step, showingResult]);

  useEffect(() => {
    if (!visible || items) return;
    let active = true;
    getAssessment().then((data) => { if (active) setItems(data); })
      .catch((err: unknown) => { if (active) setError(err instanceof Error ? err.message : "Не получилось открыть тест."); });
    return () => { active = false; };
  }, [visible, items, retry]);

  if (!visible) return null;
  if (!items) return error
    ? <Placeholder header="Не получилось открыть тест" description={error}
        action={<Button onClick={() => { setError(""); setRetry((value) => value + 1); }}>Попробовать снова</Button>} />
    : <div className="center" role="status" aria-label="Загрузка теста"><Spinner size="l" /></div>;

  const { questions, writing: tasks } = items;
  const total = questions.length + tasks.length;
  const question = questions[step];
  const writingIndex = step - questions.length;
  const textTask = tasks[writingIndex];

  const begin = () => {
    setAnswers(questions.map(() => null));
    setWriting(tasks.map(() => ""));
    setError("");
    setResult(undefined);
    setStep(0);
  };
  const finish = async () => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      setResult(await submitAssessment(answers, writing));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не получилось получить результат.");
    } finally {
      setBusy(false);
    }
  };
  const advance = () => {
    if (step === total - 1) void finish();
    else setStep(step + 1);
  };

  return (
    <div className="screen preview word-guess">
      <h1 className="page-title">Диагностика</h1>
      {step < 0 ? (
        <>
          <div className="test-intro">
            <div className="test-scale" aria-hidden="true">
              {["A1", "A2", "B1", "B2", "C1"].map((item, index) =>
                <span key={item}><i style={{ height: 24 + index * 24 }} />{item}</span>)}
            </div>
            <h2>Какой у тебя уровень английского?</h2>
            <p>Покажем результат по каждому навыку и подскажем, что подтянуть.</p>
            <ul>
              <li><IconGrammar />{questions.length} вопросов с вариантами ответа</li>
              <li><IconHeadphones />Для аудирования нужен звук</li>
              <li><IconPencil />{tasks.length} письменных задания с разбором ИИ</li>
            </ul>
          </div>
          <button className="rhythm-button" onClick={begin}>Начать тест</button>
        </>
      ) : result ? (
        <>
          <AssessmentReport result={result} />
          {result.writingError && <Button size="m" mode="bezeled" loading={busy} disabled={busy} onClick={() => void finish()}>Повторить разбор письма</Button>}
          <Button size="m" mode="plain" disabled={busy} onClick={begin}>Пройти заново</Button>
        </>
      ) : (
        <>
          <Text weight="2">{question?.skill ?? "Письмо"} · {step + 1} из {total}</Text>
          <Progress value={((step + 1) / total) * 100} />
          <Text weight="2">{question?.prompt ?? textTask?.prompt}</Text>
          {question?.passage && <Text lang="en" className="word-guess-target">{question.passage}</Text>}
          {question?.listening && <AssessmentAudio key={question.id} id={question.id} />}
          {question && (
            <div className="actions assessment-options">
              {question.options.map((option, index) => (
                <Button key={option} mode={answers[step] === index ? "filled" : "bezeled"}
                  aria-pressed={answers[step] === index} onClick={() => setAnswers((prior) => prior.map((value, i) => i === step ? index : value))}>
                  {option}
                </Button>
              ))}
            </div>
          )}
          {textTask && <Textarea key={textTask.id} lang="en" aria-label="Письменный ответ" maxLength={1600} readOnly={busy}
            value={writing[writingIndex]} onChange={(event) => {
              const value = event.target.value;
              setWriting((prior) => prior.map((answer, i) => i === writingIndex ? value : answer));
            }} />}
          <div className="assessment-navigation">
            {step > 0 && <Button mode="gray" disabled={busy} onClick={() => setStep(step - 1)}>Назад</Button>}
            <Button loading={busy} disabled={busy} onClick={advance}>
              {step === total - 1 ? "Посмотреть результат" : (question ? answers[step] === null : !writing[writingIndex]?.trim()) ? "Пропустить" : "Дальше"}
            </Button>
          </div>
          {busy && <Text role="status" className="hint">Проверяю ответы и разбираю письмо…</Text>}
        </>
      )}
      {error && <Text role="alert" className="danger">{error}</Text>}
    </div>
  );
}

function AssessmentAudio({ id }: { id: string }) {
  const [url, setUrl] = useState<string>();
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    let download: string | undefined;
    void mediaUrl(`/api/assessment/audio/${id}`).then((source) => {
      if (!active) {
        if (source) URL.revokeObjectURL(source);
        return;
      }
      download = source;
      if (source) setUrl(source);
      else setError(true);
    });
    return () => {
      active = false;
      if (download) URL.revokeObjectURL(download);
    };
  }, [id, retry]);
  if (error) return <Button mode="bezeled" onClick={() => { setError(false); setUrl(undefined); setRetry((value) => value + 1); }}>Повторить загрузку аудио</Button>;
  return url
    ? <audio controls src={url} aria-label="Запись для аудирования" onError={() => setError(true)} style={{ width: "100%" }} />
    : <Text role="status" className="hint">Загружаю запись…</Text>;
}

function AssessmentReport({ result }: { result: AssessmentResult }) {
  const writing = result.writing;
  return (
    <>
      <Section header="Баллы по навыкам" footer="Ориентир засчитывает ступени подряд, по три верных ответа из четырёх на каждой. Письмо оценено отдельно.">
        <Cell multiline>{result.band ? `Ориентир по сложности — ${result.band}` : "Порог начального блока пока не пройден"}</Cell>
        {result.skills.map(({ name, correct, total }) => <Cell key={name} after={`${correct} из ${total}`}>{name}</Cell>)}
      </Section>
      {result.focus.length > 0 && (
        <details className="word-guess-target word-guess-details">
          <summary>Темы для повторения</summary>
          {result.focus.map(({ id, skill, topic, prompt, answer, expected }) => (
            <div className="word-guess-turn" key={id}>
              <Text weight="2">{skill} · {topic}</Text>
              <Text>{prompt}</Text>
              {answer && <Text className="hint">Твой ответ · {answer}</Text>}
              <Text>Верный вариант · {expected}</Text>
            </div>
          ))}
        </details>
      )}
      <Section header="Письмо">
        {writing ? (
          <>
            {Object.entries(CRITERIA).map(([key, label]) => (
              <Cell key={key} after={`${writing.scores[key as keyof typeof CRITERIA]} из 3`}>{label}</Cell>
            ))}
            <Cell multiline>{writing.summary}</Cell>
            {writing.examples.map(({ quote, suggestion, reason }, i) => (
              <Cell key={i} multiline description={reason}><span lang="en">{quote} → {suggestion}</span></Cell>
            ))}
            {writing.next.map((tip, i) => <Cell key={i} multiline>{tip}</Cell>)}
          </>
        ) : <Cell multiline>{result.writingError ?? "Письменные задания пропущены."}</Cell>}
      </Section>
    </>
  );
}
