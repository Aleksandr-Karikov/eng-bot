import { Placeholder, Spinner } from "@telegram-apps/telegram-ui";
import { useEffect, useState } from "react";
import { getToday, reportTimezone, type Me, type TodayData } from "./api";
import { IconArrow, IconCards, IconChart, IconChat, IconFlame, IconHome } from "./icons";
import { days } from "./Recall";
import scene from "./evening.svg";

export const tabs = [
  ["today", "Сегодня", IconHome],
  ["learn", "Карточки", IconCards],
  ["translate", "Перевод", IconChat],
  ["progress", "Прогресс", IconChart],
] as const;
export type Tab = (typeof tabs)[number][0];

export function StudyTabs({ page, onPick }: { page: Tab; onPick: (tab: Tab) => void }) {
  return <nav className="study-tabs" aria-label="Основные разделы">
    {tabs.map(([id, label, Icon]) => (
      <button key={id} type="button" aria-current={page === id ? "page" : undefined} onClick={() => onPick(id)}>
        <Icon size={21} />{label}
      </button>
    ))}
  </nav>;
}

export function Streak({ count }: { count: number }) {
  return count > 0 ? <span className="day-streak" aria-label={days(count) + " подряд"}>
    <IconFlame size={18} />{days(count)}
  </span> : null;
}

export function DayRing({ value, target, label = "Карточки за день" }: { value: number; target: number; label?: string }) {
  const ticks = 120;
  return <div className="day-ring" role="progressbar" aria-label={label}
    aria-valuemin={0} aria-valuemax={target} aria-valuenow={value}>
    <svg viewBox="0 0 260 260" aria-hidden="true">
      {Array.from({ length: ticks }, (_, i) =>
        <path key={i} d={i % (ticks / target) === 0 ? "M130 8v32" : "M130 8v22"}
          stroke={i < ticks * value / target
            ? `color-mix(in srgb, var(--mint), var(--lime) ${Math.round(i / ticks * 100)}%)`
            : "var(--track)"}
          strokeWidth="3.3" strokeLinecap="round" transform={`rotate(${i * 3} 130 130)`} />)}
      {Array.from({ length: target }, (_, i) =>
        <circle key={i} cx="130" cy="48" r="1.5" transform={`rotate(${i * 360 / target} 130 130)`} fill="var(--muted)" />)}
    </svg>
    <div><b>{value}<small>/{target}</small></b><span>{label}</span></div>
  </div>;
}

const plural = new Intl.PluralRules("ru");
function cardsLeft(n: number) {
  const form = plural.select(n);
  return `До цели ещё ${n} ${form === "one" ? "карточка" : form === "few" ? "карточки" : "карточек"}`;
}

export function Today({ pending, onMe, onStudy, onSets, onOpen }: {
  pending: Set<Promise<unknown>>;
  onMe: (me: Me) => void;
  onStudy: () => void;
  onSets: (setId?: number) => void;
  onOpen: (page: Tab | "daily-tasks") => void;
}) {
  const [data, setData] = useState<TodayData>();
  const [error, setError] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const load = async () => {
      // Дата зависит от часового пояса, а последний свайп мог ещё не дойти до сервера.
      await Promise.allSettled([reportTimezone(), ...pending]);
      if (signal.aborted) return;
      const next = await getToday(signal);
      if (signal.aborted) return;
      onMe(next.me);
      setData(next);
      setError(undefined);
    };
    void load().catch((err: unknown) => {
      if (!signal.aborted) setError(err instanceof Error ? err.message : "Не удалось обновить цель.");
    });
    const resume = () => { if (!document.hidden) setAttempt(n => n + 1); };
    document.addEventListener("visibilitychange", resume);
    return () => {
      controller.abort();
      document.removeEventListener("visibilitychange", resume);
    };
  }, [attempt, onMe, pending]);

  const goal = data?.daily.tasks.find(t => t.id === "cards");
  if (error) return <Placeholder header="Не удалось обновить цель" description={error}
    action={<button className="rhythm-button" onClick={() => { setError(undefined); setAttempt(n => n + 1); }}>Попробовать снова</button>} />;
  if (!data || !goal) return <div className="center" role="status" aria-label="Загружаю цель"><Spinner size="l" /></div>;

  const { me, streak, daily } = data;
  const translation = daily.tasks.find(t => t.id === "translate");
  const ready = me.due.review + me.due.fresh;
  const left = goal.target - goal.progress;
  const empty = me.total === 0;
  const lead = empty ? "Начни с первого набора слов" : !left ? "Цель на сегодня выполнена" :
    ready ? cardsLeft(left) : me.nextReview ? "Следующее повторение " + me.nextReview : "Все доступные карточки пройдены";
  const label = empty ? "Выбрать слова" : !ready ? "Мой прогресс" :
    !left ? "Ещё карточки" : goal.progress ? "Продолжить занятие" : "Начать занятие";
  const action = empty ? () => onSets(me.starterSet?.id) : ready ? onStudy : () => onOpen("progress");
  return <main className="today-panel">
    <div className="today-heading"><h1>Сегодня</h1><Streak count={streak} /></div>
    <DayRing value={goal.progress} target={goal.target} />
    <div className="today-plan">
      <strong>{lead}</strong>
      <button className="rhythm-button" onClick={action}>{label}<IconArrow /></button>
    </div>
    <div className="today-links">
      <button className="scene-link" onClick={() => onOpen("translate")}>
        <img src={scene} alt="" />
        <span>Перевод и диалоги<small>{translation ? `Переводы за день · ${translation.progress} из ${translation.target}` : "Личная тренировка"}</small></span>
        <IconArrow size={18} />
      </button>
      <button className="day-link" onClick={() => onOpen("daily-tasks")}>
        Задания на день
        <span>{daily.tasks.filter(t => t.progress >= t.target).length} из {daily.tasks.length}</span>
      </button>
    </div>
  </main>;
}
