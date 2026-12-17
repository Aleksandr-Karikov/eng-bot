import { and, count, eq, gte, isNull, lt, ne, or } from "drizzle-orm";
import type { Db } from "../db/client";
import { cards, reviewLogs, rooms, users, words, type Room } from "../db/schema";
import { latestDigestMoment, roomTimeZone, WEEK_MS } from "./digest";

export const DEFAULT_WEEKLY_GOAL = 100;
export const KNOW_STAGE = "know";

/** «Уже знаю» закрывает знакомство со словом без проверки памяти. */
export const gradedReview = or(isNull(reviewLogs.stage), ne(reviewLogs.stage, KNOW_STAGE));

export interface GoalProgress {
  target: number;
  done: number;
  auto: boolean;
  byUser: Array<{ name: string; count: number }>;
}

/** Один оценённый ответ — один шаг к цели комнаты, включая «Забыл». */
export async function goalProgress(
  db: Db,
  room: Room,
  now: Date,
  weekStart = latestDigestMoment(now, roomTimeZone(room)).at,
): Promise<GoalProgress> {
  const weekEnd = new Date(weekStart.getTime() + WEEK_MS);
  const byUser = await db
    .select({ name: users.firstName, count: count() })
    .from(reviewLogs)
    .innerJoin(cards, eq(reviewLogs.cardId, cards.id))
    .innerJoin(words, eq(cards.wordId, words.id))
    .innerJoin(users, eq(reviewLogs.userId, users.id))
    .where(and(eq(words.roomId, room.id), gradedReview, gte(reviewLogs.reviewedAt, weekStart), lt(reviewLogs.reviewedAt, weekEnd)))
    .groupBy(users.id, users.firstName);
  return {
    target: room.weeklyGoal || DEFAULT_WEEKLY_GOAL,
    done: byUser.reduce((sum, member) => sum + member.count, 0),
    auto: room.weeklyGoal === 0,
    byUser: byUser.sort((a, b) => b.count - a.count),
  };
}

/** Прогресс недели, которая только что закончилась (для воскресного дайджеста). */
export function lastWeekProgress(db: Db, room: Room, now: Date): Promise<GoalProgress> {
  return goalProgress(db, room, now, new Date(latestDigestMoment(now, roomTimeZone(room)).at.getTime() - WEEK_MS));
}

export async function setWeeklyGoal(db: Db, roomId: number, goal: number): Promise<void> {
  await db.update(rooms).set({ weeklyGoal: goal }).where(eq(rooms.id, roomId));
}
