import { and, countDistinct, eq, gte, lt } from "drizzle-orm";
import type { Db } from "../db/client";
import { reviewLogs, studyActivities, type User } from "../db/schema";
import { localMoment, localParts, nextDate } from "../time";
import { gradedReview } from "./goals";

type Player = Pick<User, "id" | "timezone">;
type Kind = typeof studyActivities.$inferSelect.kind;

const eventKey = (userId: number, day: string, kind: Kind, subject: string) =>
  JSON.stringify([userId, day, kind, subject]);

export async function recordStudyActivity(db: Db, player: Player, now: Date, kind: Kind, subject: string) {
  const day = localParts(player.timezone, now).date;
  await db.insert(studyActivities).values({
    key: eventKey(player.id, day, kind, subject), userId: player.id, day, kind, energyDeci: 0,
  }).onConflictDoNothing();
}

const DAILY_TASKS = [
  { id: "cards", title: "Пройди 5 разных карточек", target: 5 },
  { id: "translate", title: "Верно переведи 3 предложения", target: 3 },
  { id: "explain", title: "Объясни 2 разных слова", target: 2 },
  { id: "grammar", title: "Реши 3 разных задания по грамматике", target: 3 },
] as const;

export async function dailyTasks(db: Db, player: Player, now: Date) {
  const day = localParts(player.timezone, now).date;
  const start = localMoment(player.timezone, day, "00:00");
  const end = localMoment(player.timezone, nextDate(day), "00:00");
  const [reviews, activities] = await Promise.all([
    db.select({ total: countDistinct(reviewLogs.cardId) }).from(reviewLogs).where(and(
      eq(reviewLogs.userId, player.id), gte(reviewLogs.reviewedAt, start), lt(reviewLogs.reviewedAt, end),
      gradedReview,
    )),
    db.select({ kind: studyActivities.kind }).from(studyActivities)
      .where(and(eq(studyActivities.userId, player.id), eq(studyActivities.day, day))),
  ]);
  const progress = {
    cards: reviews[0]?.total ?? 0,
    translate: activities.filter(({ kind }) => kind === "translate").length,
    explain: activities.filter(({ kind }) => kind === "explain").length,
    grammar: activities.filter(({ kind }) => kind === "grammar").length,
  };
  return {
    day,
    tasks: DAILY_TASKS.map((task) => ({
      ...task, progress: Math.min(task.target, progress[task.id]),
    })),
  };
}

export type DailyTasksState = Awaited<ReturnType<typeof dailyTasks>>;
