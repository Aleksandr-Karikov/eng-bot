import { Button, Cell, Chip, List, Placeholder, Progress as Bar, Section, Select, Spinner, Switch, Text, Title } from "@telegram-apps/telegram-ui";
import { useEffect, useState } from "react";
import { getFriendProgress, getProgress, setProgressSharing, type FriendProgress, type Progress } from "./api";
import { useBackButton } from "./telegram";
import { RecallResults } from "./Recall";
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
          {data.skills && <SkillMap profile={data.skills} />}
          {data.recall && <RecallResults summary={data.recall} />}
          {data.methods && <MethodResults profile={data.methods} />}
          <ActivityCharts days={data.activity} practice={data.practice} />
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

function SkillMap({ profile }: { profile: NonNullable<Progress["skills"]> }) {
  const { week, levels, skills, errors } = profile;
  const [open, setOpen] = useState(false);
  const known = levels.reduce((n, row) => n + row.count, 0);
  return (
    <Section header="Мои навыки">
      <Cell multiline subtitle={week.checked
        ? `Проверено ${week.checked} из ${week.trained}. ${week.perTen === null ? "Для оценки темпа нужно 10 минут занятий старше недели." : "На 10 минут занятий — " + week.perTen.toLocaleString("ru") + " без подсказки."}`
        : week.trained ? "В «Переводе» начни тренировку на 10 минут, чтобы проверить знакомые выражения."
          : "В «Переводе» выбери занятие на 10 минут. Через неделю проверим, что получается сказать самостоятельно."}>
        {week.checked ? `Спустя неделю без подсказки · ${week.hits} из ${week.checked}` : "Что осталось в памяти"}
      </Cell>
      <Cell multiline subtitle={known ? `Самостоятельно в диалоге · ${levels[3].count}` : "Появится после первых ответов на карточки"}>
        Словарь · {known}
      </Cell>
      {errors[0]?.remaining > 0 && <Cell multiline subtitle={errors[0].category}>Чаще всего стоит повторить</Cell>}
      {(known > 0 || skills.length > 0 || errors.length > 0 || week.checked > 0) && <>
        <Button size="m" mode="plain" stretched aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? "Свернуть" : "Показать карту навыков"}
        </Button>
        {open && <>
          {known > 0 && levels.map(row => <Cell key={row.label} multiline subtitle={row.examples.join(", ")}>
            {row.label} · {row.count}
          </Cell>)}
          {known > 0 && <Cell multiline><Text className="hint">Для каждого слова показан самый сложный способ, которым ты уже отвечал успешно.</Text></Cell>}
          {errors.length > 0 && <Cell multiline>Ошибки в переводе на английский</Cell>}
          {errors.map(row => <Cell key={row.category} multiline subtitle={`Отработано ${row.total - row.remaining} из ${row.total} · осталось ${row.remaining}`}>{row.category}</Cell>)}
          {skills.length > 0 && <Cell multiline subtitle="Верный синоним принимается, но здесь считаю только нужное выражение.">Применил без подсказки</Cell>}
          {skills.map(row => <Cell key={row.title} after={`${row.hits} из ${row.tries}`} multiline>{row.title}</Cell>)}
          {week.checked > 0 && <Cell multiline><Text className="hint">Беру первую проверку каждого слова или конструкции спустя 7 дней. Для расчёта на 10 минут учитываю время до отправки ответа в занятиях и мини-уроках старше недели, до 2 минут на задание.</Text></Cell>}
        </>}
      </>}
    </Section>
  );
}

const METHOD_NAMES = {
  mnemonic: "Ассоциация", context: "Исходная фраза", example: "Пример вслух", own: "Своя фраза",
};

function MethodResults({ profile }: { profile: NonNullable<Progress["methods"]> }) {
  const { preferred, stats } = profile;
  return (
    <Section header="Что запомнилось на следующий день" footer="За последние 60 дней. Учитываю первый ответ после паузы от 6 часов. Время — только на подсказку и самопроверку.">
      <Cell multiline>{preferred
        ? <>Чаще предлагаю «{METHOD_NAMES[preferred]}». Выбираю по числу слов, которые ты вспомнил, и времени на тренировку.</>
        : "Пока сравниваю способы. Начну чаще предлагать один из них, когда проверим хотя бы по 4 слова двумя способами и увидим разницу."}</Cell>
      {stats.map((row) => (
        <Cell key={row.method} multiline subtitle={`Вспомнил ${row.remembered} из ${row.checked} · в среднем ${Math.round(row.seconds / row.checked)} с на слово`}>
          {METHOD_NAMES[row.method]}
        </Cell>
      ))}
    </Section>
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
      <ActivityCharts days={data.activity} />
      <Section header="Занятия за 12 недель"><Calendar days={data.calendar} /></Section>
    </>
  );
}

function PersonalOverview({ data }: { data: Progress }) {
  const { stats, phraseRecall } = data;
  return (
    <>
      {phraseRecall && (phraseRecall.extra.saved > 0 || phraseRecall.regular.saved > 0) && (
        <Section header="Память на сохранённые фразы" footer="Первая проверка проходит не раньше чем через неделю после сохранения, в новом предложении.">
          <Cell multiline subtitle={`Сохранено фраз: ${phraseRecall.extra.saved}`}>
            Назначен ранний повтор · вспомнено {phraseRecall.extra.recalled} из {phraseRecall.extra.checked}
          </Cell>
          <Cell multiline subtitle={`Сохранено фраз: ${phraseRecall.regular.saved}`}>
            Обычный режим · вспомнено {phraseRecall.regular.recalled} из {phraseRecall.regular.checked}
          </Cell>
        </Section>
      )}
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

function ActivityCharts({ days, practice }: { days: Progress["activity"]; practice?: Progress["practice"] }) {
  const [period, setPeriod] = useState<7 | 28>(7);
  const visibleDays = days.slice(-period);
  const step = period === 7 ? 1 : 7;
  return (
    <>
      <Section>
        <div className="progress-period">
          <div className="chips" role="group" aria-label="Период прогресса">
            <Chip Component="button" type="button" className="word-filter" mode={period === 7 ? "mono" : "outline"} aria-pressed={period === 7} onClick={() => setPeriod(7)}>7 дней</Chip>
            <Chip Component="button" type="button" className="word-filter" mode={period === 28 ? "mono" : "outline"} aria-pressed={period === 28} onClick={() => setPeriod(28)}>4 недели</Chip>
          </div>
          <Text className="hint">{dayLabel(visibleDays[0].date)} – {dayLabel(visibleDays[visibleDays.length - 1].date)}</Text>
        </div>
      </Section>
      <Section header="Переводы" footer="В зачёт дня идут разные верно переведённые предложения в Mini App. Точность считается по проверенным попыткам в Mini App и боте.">
        <ActivityChart
          key={period}
          days={visibleDays.map(({ date, attempts, correct, credited }) => ({ date, total: attempts, part: correct, credited }))}
          step={step}
          totalLabel="Проверено"
          labels={["Верно", "С ошибками"]}
          translation
        />
      </Section>
      {practice && (
        <Section
          header="Объяснение слов и грамматика"
          footer="За день каждое успешно объяснённое слово и каждое верно решённое упражнение учитываются один раз."
        >
          <ActivityChart
            key={period}
            days={practice.slice(-period).map(({ date, explained, grammar }) => ({ date, total: explained + grammar, part: explained }))}
            step={step}
            totalLabel="Выполнено"
            labels={["Объяснено слов", "Грамматика"]}
          />
        </Section>
      )}
      <Section header="Карточки">
        <ActivityChart
          key={period}
          days={visibleDays.map(({ date, reviews, started }) => ({ date, total: reviews, part: started }))}
          step={step}
          totalLabel="Ответы"
          labels={["Начато слов", "Другие ответы"]}
        />
      </Section>
    </>
  );
}

type ChartDay = { date: string; total: number; part: number; credited?: number };

function chartSum(days: ChartDay[]) {
  return days.reduce((sum, day) => ({
    total: sum.total + day.total, part: sum.part + day.part, credited: sum.credited + (day.credited ?? 0),
  }), { total: 0, part: 0, credited: 0 });
}

function ActivityChart({ days, step, labels, totalLabel, translation }: {
  days: ChartDay[]; step: number; labels: [string, string]; totalLabel: string; translation?: true;
}) {
  const [pickedDate, setPickedDate] = useState<string>();
  const buckets = Array.from({ length: days.length / step }, (_, i) => {
    const entries = days.slice(i * step, (i + 1) * step);
    const date = entries[0].date;
    const label = step === 1 ? dayLabel(date) : `${dayLabel(date)} – ${dayLabel(entries[entries.length - 1].date)}`;
    return { date, label, ...chartSum(entries) };
  });
  const max = Math.max(1, ...buckets.map(({ total, credited }) => Math.max(total, credited)));
  const barHeight = (count: number) => count ? `${Math.max(5, count / max * 100)}%` : "0%";
  const picked = buckets.find(({ date }) => date === pickedDate);
  const summary = picked ?? chartSum(days);
  const accuracy = summary.total ? `${Math.round(summary.part / summary.total * 100)}%` : "—";

  return (
    <div className={`week-chart${translation ? " translation-chart" : ""}`}>
      <div className="chart-summary" role="status">
        <div className="chart-metrics">
          <span className="chart-metric"><b>{summary.total}</b>{totalLabel}</span>
          {translation && <span className="chart-metric"><b>{accuracy}</b>Точность</span>}
          {picked && <span className="chart-selection hint">{picked.label}</span>}
        </div>
        <span className="chart-key">{labels[0]} <b>{summary.part}</b></span>
        <span className="chart-key chart-key-rest">{labels[1]} <b>{summary.total - summary.part}</b></span>
        {translation && <span className="chart-key chart-key-credit">В зачёт дня <b>{summary.credited}</b></span>}
      </div>
      <div className="forecast week-chart-bars">
        {buckets.map(({ date, label, total, part, credited }) => (
          <button
            key={date}
            type="button"
            className="fc-day chart-day"
            aria-label={`${label}. ${labels[0]}: ${part}. ${labels[1]}: ${total - part}.${translation ? ` В зачёт дня: ${credited}.` : ""}`}
            aria-pressed={date === pickedDate}
            onClick={() => setPickedDate(date === pickedDate ? undefined : date)}
          >
            <span className="fc-value chart-value">{translation && credited ? `${total} / ${credited}` : total}</span>
            <span className="fc-track">
              <span className="fc-bar chart-stack" style={{ height: barHeight(total) }}>
                <span className="chart-part" style={{ height: `${total ? part / total * 100 : 0}%` }} />
              </span>
              {translation && <span className="fc-bar chart-credit" style={{ height: barHeight(credited) }} />}
            </span>
            <span className="fc-label">{dayLabel(date)}</span>
          </button>
        ))}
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
