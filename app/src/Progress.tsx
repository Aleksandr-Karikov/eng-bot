import { Button, Cell, List, Placeholder, Progress as Bar, Section, Select, Spinner, Switch, Text, Title } from "@telegram-apps/telegram-ui";
import { useEffect, useState } from "react";
import { getFriendProgress, getProgress, setProgressSharing, type FriendProgress, type Progress } from "./api";
import { useBackButton } from "./telegram";
import { LessonButton } from "./LessonButton";

const WEEKDAYS = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];
const MONTHS = ["янв", "фев", "мар", "апр", "мая", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"];

/** 2026-10-24 → «24 окт». */
const dayLabel = (date: string) => `${Number(date.slice(8))} ${MONTHS[Number(date.slice(5, 7)) - 1]}`;
/** День недели по дате (Пн = 0). */
const weekday = (date: string) => (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;

function plural(n: number, one: string, few: string, many: string): string {
  const m10 = n % 10;
  const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 10 || m100 >= 20)) return few;
  return many;
}

const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);

export function ProgressScreen({ onExit }: { onExit: () => void }) {
  const [data, setData] = useState<Progress>();
  const [error, setError] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const [friendId, setFriendId] = useState(0);
  useBackButton(friendId ? () => setFriendId(0) : onExit);

  useEffect(() => {
    const controller = new AbortController();
    getProgress(controller.signal)
      .then(setData)
      .catch((err) => { if (!controller.signal.aborted) setError(errorText(err)); });
    return () => controller.abort();
  }, [attempt]);

  if (error) return <ProgressError error={error} onRetry={() => { setError(undefined); setAttempt(attempt + 1); }} />;
  if (!data) return <ProgressLoading />;

  return (
    <List className="progress-list">
      <Title Component="h1" level="1" weight="2" className="progress-heading">Прогресс</Title>
      {data.friends.length > 0 && (
        <Section>
          <Select header="Чей прогресс" aria-label="Чей прогресс" value={friendId} onChange={(e) => setFriendId(Number(e.target.value))}>
            <option value={0}>Мой прогресс</option>
            {data.friends.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
          </Select>
        </Section>
      )}
      {friendId ? <FriendDashboard key={friendId} id={friendId} /> : (
        <>
          <WeekCharts days={data.week} />
          <PersonalOverview data={data} />
        </>
      )}
      <ProgressSharing
        visible={!friendId}
        shared={data.shareProgress}
        onShare={(shareProgress) => setData({ ...data, shareProgress })}
        hasFriends={data.friends.length > 0}
      />
      {!friendId && <PersonalDetails data={data} />}
    </List>
  );
}

function ProgressLoading() {
  return <div className="center" role="status" aria-label="Загрузка прогресса"><Spinner size="l" /></div>;
}

function ProgressError({ error, onRetry }: { error: string; onRetry: () => void }) {
  return <Placeholder header="Не получилось загрузить" description={error} action={<Button onClick={onRetry}>Повторить</Button>} />;
}

function FriendDashboard({ id }: { id: number }) {
  const [data, setData] = useState<FriendProgress>();
  const [error, setError] = useState<string>();
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    getFriendProgress(id, controller.signal)
      .then(setData)
      .catch((err) => { if (!controller.signal.aborted) setError(errorText(err)); });
    return () => controller.abort();
  }, [id, attempt]);

  if (error) return <ProgressError error={error} onRetry={() => { setError(undefined); setAttempt(attempt + 1); }} />;
  if (!data) return <ProgressLoading />;
  return (
    <>
      <WeekCharts days={data.week} />
      <Section header="Занятия за 12 недель"><Calendar days={data.calendar} /></Section>
    </>
  );
}

function PersonalOverview({ data }: { data: Progress }) {
  const { stats } = data;
  return (
    <>
      <div className="tiles">
        <Tile icon="🔥" value={stats.streak} label={plural(stats.streak, "день подряд", "дня подряд", "дней подряд")} />
        <Tile icon="✅" value={stats.learned} label="выучено" />
        <Tile icon="📚" value={data.activeLearning} label="в подборке" />
        <Tile icon="🆕" value={stats.fresh} label="ещё не начато" />
      </div>
      <div className="form-buttons lesson-row">
        <LessonButton />
      </div>

      <Section header="Занятия за 12 недель">
        <Calendar days={data.calendar} />
      </Section>
    </>
  );
}

function PersonalDetails({ data }: { data: Progress }) {
  return (
    <>
      <Section header="Повторения на неделю" footer="Сколько карточек вернётся на повторение в каждый день, если заниматься каждый день.">
        <Forecast days={data.forecast} />
      </Section>

      {data.goal && (
        <Section header={`🎯 Цель «${data.goal.room}» на неделю`} footer={data.goal.auto ? "Цель одна для всех — 100 HP. Своя — /goal в группе." : undefined}>
          <div className="goal">
            <Text weight="2">
              {data.goal.done} / {data.goal.target} {plural(data.goal.target, "ответ", "ответа", "ответов")}
              {data.goal.done >= data.goal.target ? " · цель выполнена" : ""}
            </Text>
            <Bar value={Math.min(100, (data.goal.done / Math.max(1, data.goal.target)) * 100)} />
          </div>
          {data.goal.byUser.map((u) => (
            <Cell key={u.name} after={<Text className="hint">{u.count}</Text>}>
              {u.name}
            </Cell>
          ))}
        </Section>
      )}

      <Section
        header="🧠 Темы ошибок"
        footer={`Тема отработана после ${data.resolveStreak} верных ответов подряд в вопросах по ошибкам.`}
      >
        {data.topics.length === 0 && <Cell multiline>Открытых тем нет. Ошибки собирает /check.</Cell>}
        {data.topics.map((t) => (
          <Cell key={t.category} multiline subtitle={`${t.count} ${plural(t.count, "ошибка", "ошибки", "ошибок")}`} after={<Dots done={t.streak} of={data.resolveStreak} />}>
            {t.category}
          </Cell>
        ))}
        {data.resolved.length > 0 && <Cell multiline description={data.resolved.join(", ")}>Отработано недавно</Cell>}
      </Section>
    </>
  );
}

function ProgressSharing({ visible, shared, onShare, hasFriends }: {
  visible: boolean; shared: boolean; onShare: (share: boolean) => void; hasFriends: boolean;
}) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();

  async function change(shareProgress: boolean) {
    setSaving(true);
    setError(undefined);
    try {
      onShare((await setProgressSharing(shareProgress)).shareProgress);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setSaving(false);
    }
  }

  if (!visible) return null;
  return (
    <Section header="Друзья" footer="Участники общих комнат смогут увидеть графики твоих занятий по всем словам и переводам.">
      {!hasFriends && <Cell multiline>Пока никто из участников общих комнат не открыл свою сводку.</Cell>}
      <Cell multiline after={<Switch aria-labelledby="progress-share-label" checked={shared} disabled={saving} onChange={(e) => void change(e.target.checked)} />}>
        <span id="progress-share-label">Показывать мой прогресс друзьям</span>
      </Cell>
      {error && <Cell multiline role="alert">Не получилось изменить доступ. {error}</Cell>}
    </Section>
  );
}

function WeekCharts({ days }: { days: Progress["week"] }) {
  return (
    <>
      <Section header="Слова за 7 дней">
        <WeekChart
          days={days.map(({ date, reviews, started }) => ({ date, total: reviews, part: started }))}
          totalLabel="Ответов"
          labels={["Начато слов", "Другие ответы"]}
          empty="Ответы на карточки появятся здесь после занятия."
        />
      </Section>
      <Section header="Переводы за 7 дней">
        <WeekChart
          days={days.map(({ date, attempts, correct }) => ({ date, total: attempts, part: correct }))}
          totalLabel="Попыток"
          labels={["Верно", "С ошибками"]}
          empty="Проверенных переводов пока нет. История собирается с обновления."
        />
      </Section>
    </>
  );
}

type ChartDay = { date: string; total: number; part: number };

function WeekChart({ days, labels, totalLabel, empty }: { days: ChartDay[]; labels: [string, string]; totalLabel: string; empty: string }) {
  const [pickedDate, setPickedDate] = useState<string>();
  const max = Math.max(0, ...days.map((day) => day.total));
  if (!max) return <Cell multiline>{empty}</Cell>;

  const picked = days.find(({ date }) => date === pickedDate);
  const summary = picked ?? days.reduce((sum, day) => ({
    total: sum.total + day.total, part: sum.part + day.part,
  }), { total: 0, part: 0 });

  return (
    <div className="week-chart">
      <div className="forecast week-chart-bars">
        {days.map(({ date, total, part }) => (
          <button
            key={date}
            type="button"
            className="fc-day chart-day"
            aria-label={`${dayLabel(date)}. ${labels[0]}: ${part}. ${labels[1]}: ${total - part}.`}
            aria-pressed={date === pickedDate}
            onClick={() => setPickedDate(date === pickedDate ? undefined : date)}
          >
            <span className="fc-value">{total}</span>
            <span className="fc-track">
              <span className="fc-bar chart-stack" style={{ height: `${total ? Math.max(6, total / max * 100) : 0}%` }}>
                <span className="chart-part" style={{ height: `${total ? part / total * 100 : 0}%` }} />
              </span>
            </span>
            <span className="fc-label">{dayLabel(date)}</span>
          </button>
        ))}
      </div>
      <div className="chart-summary" role="status">
        <span className="chart-total">{picked && `${dayLabel(picked.date)} · `}{totalLabel} <b>{summary.total}</b></span>
        <span className="chart-key">{labels[0]} <b>{summary.part}</b></span>
        <span className="chart-key chart-key-rest">{labels[1]} <b>{summary.total - summary.part}</b></span>
      </div>
    </div>
  );
}

function Tile({ icon, value, label }: { icon: string; value: number; label: string }) {
  return (
    <div className="tile">
      <div className="tile-value">
        <span className="tile-icon" aria-hidden="true">{icon}</span>
        {value}
      </div>
      <Text className="hint">{label}</Text>
    </div>
  );
}

/** Верных подряд из нужных: ●●○. */
function Dots({ done, of }: { done: number; of: number }) {
  return (
    <span className="dots" aria-label={`${done} из ${of}`}>
      {Array.from({ length: of }, (_, i) => (
        <span key={i} className={i < done ? "dot on" : "dot"} />
      ))}
    </span>
  );
}

/** Календарь: столбец — неделя (Пн сверху), клетка — день; ярче — больше ответов. Тап — сколько в тот день. */
function Calendar({ days }: { days: Progress["calendar"] }) {
  const [picked, setPicked] = useState<{ date: string; count: number }>();
  const max = Math.max(1, ...days.map((d) => d.count));
  const level = (n: number) => (n === 0 ? 0 : Math.min(4, Math.ceil((n / max) * 4)));
  const lead = days.length ? weekday(days[0].date) : 0;
  const cells: Array<{ date: string; count: number } | undefined> = [...Array.from({ length: lead }, () => undefined), ...days];
  const active = days.filter((d) => d.count > 0).length;
  return (
    <div className="calendar-wrap">
      {/* Колонок столько, сколько недель вышло с учётом сдвига к понедельнику (обычно 12–13). */}
      <div className="calendar" style={{ gridTemplateColumns: `22px repeat(${Math.ceil(cells.length / 7)}, 1fr)` }}>
        {WEEKDAYS.map((w, i) => (
          <span key={w} className="cal-label" style={{ gridRow: i + 1, gridColumn: 1 }}>
            {i % 2 === 0 ? w : ""}
          </span>
        ))}
        {cells.map((d, i) =>
          d ? (
            <button
              key={d.date}
              className={`cal-cell l${level(d.count)}${picked?.date === d.date ? " picked" : ""}`}
              style={{ gridRow: (i % 7) + 1, gridColumn: Math.floor(i / 7) + 2 }}
              aria-label={`${dayLabel(d.date)}: ${d.count}`}
              onClick={() => setPicked(d)}
            />
          ) : null,
        )}
      </div>
      <Text className="hint cal-caption">
        {picked
          ? `${dayLabel(picked.date)} — ${picked.count} ${plural(picked.count, "ответ", "ответа", "ответов")}`
          : `Занимался ${active} ${plural(active, "день", "дня", "дней")} из ${days.length}. Тапни клетку — сколько в тот день.`}
      </Text>
    </div>
  );
}

/** Прогноз: столбик на день, число над ним. */
function Forecast({ days }: { days: Progress["forecast"] }) {
  const max = Math.max(1, ...days.map((d) => d.count));
  return (
    <div className="forecast">
      {days.map((d, i) => (
        <div key={d.date} className="fc-day">
          <span className="fc-value">{d.count}</span>
          <div className="fc-track">
            <div className="fc-bar" style={{ height: `${d.count ? Math.max(6, (d.count / max) * 100) : 0}%` }} />
          </div>
          <span className="fc-label">{i === 0 ? "Сегодня" : i === 1 ? "Завтра" : WEEKDAYS[weekday(d.date)]}</span>
        </div>
      ))}
    </div>
  );
}
