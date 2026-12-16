import { and, asc, count, desc, eq, gte, inArray, isNull, lte, min, ne, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { cards, drillAnswers, mistakes, reviewLogs, roomMembers, rooms, studyActivities, translationAttempts, users, type Room, type User } from "../db/schema";
import { localMoment, localParts, nextDate, previousDate } from "../time";
import { goalProgress, KNOW_STAGE, type GoalProgress } from "./goals";
import { RESOLVE_STREAK, resolvedTopics } from "./mistakes";
import { personalStats, type PersonalStats } from "./stats";
import { learningSelection, reviewableCards } from "./learning";
import { recallSummary, type RecallSummary } from "./recall-records";
import { phraseRecallStats } from "./phrase-recall";

/** Сколько дней показывать в календаре занятий (12 недель) и вперёд в прогнозе. */
const CALENDAR_DAYS = 84;
const CHART_DAYS = 28;
const FORECAST_DAYS = 7;
const DAY_MS = 24 * 60 * 60_000;

type DashboardUser = Pick<User, "id" | "timezone">;
type WordDay = { date: string; reviews: number; started: number; attempts: number; correct: number };

export interface ProgressDashboard {
  /** Последние семь календарных дней, включая сегодня. */
  week: WordDay[];
  /** Зачтённые переводы — отдельный счётчик из заданий дня, он может пересекаться с correct. */
  activity: Array<WordDay & { credited: number }>;
  /** Новых слов начато за 7 дней (первый ответ по карточке). */
  started7d: number;
  /** Ответов по дням (локальная дата → сколько), последние CALENDAR_DAYS дней, старые первыми. */
  calendar: Array<{ date: string; count: number }>;
}

export interface ProgressReport extends ProgressDashboard {
  stats: PersonalStats;
  recall?: RecallSummary;
  activeLearning: number;
  practice: Array<{ date: string; explained: number; grammar: number }>;
  phraseRecall: Awaited<ReturnType<typeof phraseRecallStats>>;
  /** Сколько повторений придёт в ближайшие дни; просроченные — в сегодня. Новые слова не считаются. */
  forecast: Array<{ date: string; count: number }>;
  goal?: GoalProgress & { room: string };
  /** Открытые темы ошибок: сколько ошибок и сколько верных ответов подряд из RESOLVE_STREAK. */
  topics: Array<{ category: string; count: number; streak: number }>;
  resolveStreak: number;
  /** Отработанные за последнее время темы. */
  resolved: string[];
}

export function progressFriends(db: Db, userId: number) {
  const myRooms = db.select({ roomId: roomMembers.roomId }).from(roomMembers).where(eq(roomMembers.userId, userId));
  return db.selectDistinct({ id: users.id, name: users.firstName, timezone: users.timezone })
    .from(roomMembers)
    .innerJoin(users, eq(users.id, roomMembers.userId))
    .innerJoin(rooms, eq(rooms.id, roomMembers.roomId))
    .where(and(inArray(roomMembers.roomId, myRooms), isNull(rooms.personalOf), ne(users.id, userId), eq(users.shareProgress, true)))
    .orderBy(asc(users.firstName), asc(users.id));
}

function studyCounts(db: Db, userId: number, from: string, to: string, kinds: Array<"translate" | "explain" | "grammar">) {
  return db.select({ date: studyActivities.day, kind: studyActivities.kind, total: count() })
    .from(studyActivities)
    .where(and(eq(studyActivities.userId, userId), gte(studyActivities.day, from), lte(studyActivities.day, to), inArray(studyActivities.kind, kinds)))
    .groupBy(studyActivities.day, studyActivities.kind);
}

export async function progressDashboard(db: Db, user: DashboardUser, now: Date): Promise<ProgressDashboard> {
  const today = localParts(user.timezone, now).date;
  const calendar: ProgressDashboard["calendar"] = [];
  for (let i = 0, day = today; i < CALENDAR_DAYS; i++, day = previousDate(day)) {
    calendar.unshift({ date: day, count: 0 });
  }
  const chartDays = calendar.slice(-CHART_DAYS);
  const firstDay = chartDays[0].date;
  const chartStart = localMoment(user.timezone, firstDay, "00:00");
  const [logs, firstAnswers, attempts, credited] = await Promise.all([
    db.select({ at: reviewLogs.reviewedAt }).from(reviewLogs)
      .where(and(eq(reviewLogs.userId, user.id), gte(reviewLogs.reviewedAt, localMoment(user.timezone, calendar[0].date, "00:00")), lte(reviewLogs.reviewedAt, now))),
    db.select({ at: min(reviewLogs.reviewedAt) }).from(reviewLogs)
      .where(and(eq(reviewLogs.userId, user.id), lte(reviewLogs.reviewedAt, now)))
      .groupBy(reviewLogs.cardId)
      .having(eq(count(sql`case when ${reviewLogs.stage} = ${KNOW_STAGE} then 1 end`), 0)),
    db.select({ at: translationAttempts.reviewedAt, correct: translationAttempts.correct }).from(translationAttempts)
      .where(and(eq(translationAttempts.userId, user.id), gte(translationAttempts.reviewedAt, chartStart), lte(translationAttempts.reviewedAt, now))),
    studyCounts(db, user.id, firstDay, today, ["translate"]),
  ]);
  const byDay = new Map(calendar.map((d) => [d.date, d]));
  for (const { at } of logs) {
    const day = byDay.get(localParts(user.timezone, at).date);
    if (day) day.count++;
  }
  const creditsByDay = new Map(credited.map(({ date, total }) => [date, total]));
  const activity = chartDays.map(({ date, count }) => ({
    date, reviews: count, started: 0, attempts: 0, correct: 0, credited: creditsByDay.get(date) ?? 0,
  }));
  const activityByDay = new Map(activity.map((d) => [d.date, d]));
  const weekAgo = now.getTime() - 7 * DAY_MS;
  let started7d = 0;
  for (const { at } of firstAnswers) {
    if (!at) continue;
    if (at.getTime() >= weekAgo) started7d++;
    if (at < chartStart) continue;
    const day = activityByDay.get(localParts(user.timezone, at).date);
    if (day) day.started++;
  }
  for (const { at, correct } of attempts) {
    const day = activityByDay.get(localParts(user.timezone, at).date);
    if (day) {
      day.attempts++;
      if (correct) day.correct++;
    }
  }
  const week = activity.slice(-7).map(({ date, reviews, started, attempts, correct }) => ({ date, reviews, started, attempts, correct }));
  return { calendar, week, activity, started7d };
}

export async function progressReport(db: Db, user: User, room: Room | undefined, now: Date): Promise<ProgressReport> {
  const today = localParts(user.timezone, now).date;
  const dashboard = await progressDashboard(db, user, now);
  const practice = dashboard.activity.map(({ date }) => ({ date, explained: 0, grammar: 0 }));
  const practiceByDay = new Map(practice.map((d) => [d.date, d]));
  for (const { date, kind, total } of await studyCounts(db, user.id, practice[0].date, today, ["explain", "grammar"])) {
    const day = practiceByDay.get(date);
    if (!day) continue;
    if (kind === "explain") day.explained = total;
    if (kind === "grammar") day.grammar = total;
  }
  const { active } = await learningSelection(db, user.id);
  const due = await db
    .select({ due: cards.due })
    .from(cards)
    .where(and(eq(cards.userId, user.id), reviewableCards(db, active.map(({ id }) => id))));
  const forecastDays: string[] = [];
  for (let i = 0, d = today; i < FORECAST_DAYS; i++, d = nextDate(d)) forecastDays.push(d);
  const perDue = new Map<string, number>();
  for (const c of due) {
    const date = c.due.getTime() <= now.getTime() ? today : localParts(user.timezone, c.due).date;
    perDue.set(date, (perDue.get(date) ?? 0) + 1);
  }
  const forecast = forecastDays.map((date) => ({ date, count: perDue.get(date) ?? 0 }));

  return {
    ...dashboard,
    practice,
    recall: await recallSummary(db, user, now),
    phraseRecall: await phraseRecallStats(db, user.id),
    stats: await personalStats(db, user, now),
    activeLearning: active.length,
    forecast,
    goal: room ? { room: room.name, ...(await goalProgress(db, room, now)) } : undefined,
    topics: await openTopics(db, user.id),
    resolveStreak: RESOLVE_STREAK,
    resolved: [...(await resolvedTopics(db, user.id, now)).keys()],
  };
}

/** Открытые темы: ошибок в теме и верных ответов подряд после последней новой ошибки — как в recordDrillAnswer. */
async function openTopics(db: Db, userId: number): Promise<ProgressReport["topics"]> {
  const open = await db
    .select({ category: mistakes.category, createdAt: mistakes.createdAt })
    .from(mistakes)
    .where(and(eq(mistakes.userId, userId), isNull(mistakes.resolvedAt)))
    .orderBy(desc(mistakes.createdAt));
  const topics = new Map<string, { count: number; latest: Date }>();
  for (const m of open) {
    const t = topics.get(m.category);
    if (t) t.count++;
    else topics.set(m.category, { count: 1, latest: m.createdAt });
  }
  const result: ProgressReport["topics"] = [];
  for (const [category, { count, latest }] of topics) {
    const answers = await db
      .select({ correct: drillAnswers.correct })
      .from(drillAnswers)
      .where(and(eq(drillAnswers.userId, userId), eq(drillAnswers.category, category), gte(drillAnswers.createdAt, latest)))
      .orderBy(desc(drillAnswers.createdAt), desc(drillAnswers.id));
    let streak = 0;
    while (streak < answers.length && answers[streak].correct) streak++;
    result.push({ category, count, streak });
  }
  return result.sort((a, b) => b.count - a.count);
}
