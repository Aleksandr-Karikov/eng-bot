import { and, eq, inArray, isNull, lte, ne, or, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { cards, reviewLogs, words, type User } from "../db/schema";
import { localMoment, localParts } from "../time";
import { KNOW_STAGE } from "./goals";

const DAY = 86_400_000;
type Learner = Pick<User, "id" | "timezone">;
export type RecallChallenge = { days: number; previous: number };

// Пауза между соседними зачётными ответами. «Забыл» начинает новую паузу,
// поэтому быстрый повтор после ошибки не забирает рекорд за весь интервал.
function intervals(db: Db, userId: number, now: Date, ids?: number[]) {
  const { cardId, reviewedAt, rating, stage, id } = reviewLogs;
  return db.select({
    cardId, reviewedAt, rating,
    gap: sql<number | null>`${reviewedAt} - lag(${reviewedAt}) over (partition by ${cardId} order by ${reviewedAt}, ${id})`.as("gap_ms"),
  }).from(reviewLogs).where(and(
    eq(reviewLogs.userId, userId), lte(reviewedAt, now),
    or(isNull(stage), ne(stage, KNOW_STAGE)),
    ids && inArray(cardId, ids),
  )).as("intervals");
}

function successfulGap(rows: ReturnType<typeof intervals>) {
  return sql`case when ${rows.rating} in ('good', 'easy') then ${rows.gap} end`;
}

export async function recallChallenges(db: Db, userId: number, now: Date, ids: number[]) {
  const challenges = new Map<number, RecallChallenge>();
  if (!ids.length) return challenges;
  const rows = intervals(db, userId, now, ids);
  const history = await db.select({
    cardId: rows.cardId,
    last: sql<number>`max(${rows.reviewedAt})`,
    best: sql<number>`coalesce(max(${successfulGap(rows)}), 0)`,
  }).from(rows).groupBy(rows.cardId);
  for (const { cardId, last, best } of history) {
    const days = Math.floor((now.getTime() - last) / DAY);
    const previous = Math.floor(best / DAY);
    if (days > previous) challenges.set(cardId, { days, previous });
  }
  return challenges;
}

export async function recallSummary(db: Db, user: Learner, now: Date) {
  const start = localMoment(user.timezone, localParts(user.timezone, now).date, "00:00");
  const rows = intervals(db, user.id, now);
  const gap = successfulGap(rows);
  const history = await db.select({
    cardId: rows.cardId,
    best: sql<number>`max(${gap})`,
    before: sql<number>`coalesce(max(case when ${rows.reviewedAt} < ${start.getTime()} then ${gap} end), 0)`,
  }).from(rows).groupBy(rows.cardId).having(sql`max(${gap}) >= ${DAY}`);
  if (!history.length) return;

  // Рубежи вложены: карточка с паузой в месяц входит и в недельный счёт.
  const milestones = [1, 7, 30].map((days) => {
    const reached = history.filter(({ best }) => best >= days * DAY);
    return { days, total: reached.length, added: reached.filter(({ before }) => before < days * DAY).length };
  });
  const records = history.map(({ cardId, best, before }) => ({
    cardId, days: Math.floor(best / DAY), previous: Math.floor(before / DAY),
  })).filter(({ days, previous }) => days > previous)
    .sort((a, b) => b.days - a.days || a.cardId - b.cardId);
  const top = records.slice(0, 3);
  const terms = top.length ? await db.select({ id: cards.id, term: words.term }).from(cards)
    .innerJoin(words, eq(words.id, cards.wordId))
    .where(and(eq(cards.userId, user.id), inArray(cards.id, top.map(({ cardId }) => cardId)))) : [];
  const highlights = top.flatMap(({ cardId, ...record }) => {
    const word = terms.find(({ id }) => id === cardId);
    return word ? [{ ...record, term: word.term }] : [];
  });
  return { milestones, today: records.length, highlights };
}

export type RecallSummary = NonNullable<Awaited<ReturnType<typeof recallSummary>>>;
