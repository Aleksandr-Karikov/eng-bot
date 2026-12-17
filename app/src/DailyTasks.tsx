import { Button, Placeholder, Spinner } from "@telegram-apps/telegram-ui";
import { useEffect, useState } from "react";
import type { DailyTasksState } from "../../src/services/study-activities";
import { getDailyTasks, reportTimezone } from "./api";
import { useBackButton } from "./telegram";
import { DayRing } from "./Today";
import { IconArrow, IconCards, IconChat, IconCheck, IconGrammar, IconTranslate } from "./icons";

const icons = { cards: IconCards, translate: IconTranslate, explain: IconChat, grammar: IconGrammar };
type Task = DailyTasksState["tasks"][number];

export function DailyTasksScreen({ pending, onExit, onOpen }: { pending: Set<Promise<unknown>>; onExit: () => void; onOpen: (id: Task["id"]) => void }) {
  useBackButton(onExit);
  const [data, setData] = useState<DailyTasksState>();
  const [error, setError] = useState<string>();
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    Promise.allSettled([reportTimezone(), ...pending]).then(() => active ? getDailyTasks() : undefined).then((state) => {
      if (active && state) { setData(state); setError(undefined); }
    }).catch((err: unknown) => {
      if (active) setError(err instanceof Error ? err.message : "Не получилось загрузить задания.");
    });
    const resume = () => { if (!document.hidden) setRetry(n => n + 1); };
    document.addEventListener("visibilitychange", resume);
    return () => { active = false; document.removeEventListener("visibilitychange", resume); };
  }, [pending, retry]);

  const reload = () => { setError(undefined); setRetry((value) => value + 1); };
  if (!data || error) return error
    ? <Placeholder header="Задания недоступны" description={error} action={<Button onClick={reload}>Попробовать снова</Button>} />
    : <div className="center"><Spinner size="l" /></div>;

  const completed = data.tasks.filter(task => task.progress === task.target).length;
  return (
    <main className="screen preview daily-plan">
      <h1 className="page-title">Задания на день</h1>
      <DayRing value={completed} target={data.tasks.length} label="Выполнено" />
      <div className="task-list">
        {data.tasks.map(({ id, title, progress, target }) => {
          const Icon = icons[id];
          const done = progress === target;
          return (
            <button type="button" key={id} onClick={() => onOpen(id)} className={done ? "complete" : undefined}>
              <Icon size={22} />
              <span>{title}<progress aria-label={title} value={progress} max={target} /></span>
              <small>{progress}/{target}</small>
              {done ? <IconCheck size={18} /> : <IconArrow size={18} />}
            </button>
          );
        })}
      </div>
      <p className="hint">{completed === data.tasks.length ? "На сегодня всё! Завтра начнём заново." : "Прогресс сохраняется сам. Задания обновятся в полночь."}</p>
    </main>
  );
}
