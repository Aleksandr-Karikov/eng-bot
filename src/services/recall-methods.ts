import { and, desc, eq, gte, inArray, isNotNull, isNull, lte } from "drizzle-orm";
import type { Db } from "../db/client";
import { reviewLogs as logs, type User } from "../db/schema";
import { localPartsFormatter, nextDate } from "../time";

const METHODS = ["mnemonic", "context", "example", "own"] as const;
export type RecallMethod = typeof METHODS[number];
const isMethod = (value: unknown): value is RecallMethod => METHODS.some((method) => method === value);
const HOUR = 60 * 60_000;
const MIN_CARDS = 4;
const SWIPES = new Set(["app_en_ru", "app_ru_en", "en_ru", "ru_en"]);

/** Поздняя запись не должна попасть на следующий ответ после отмены. Ключ выдаётся на один свайп. */
export async function finishRecall(db: Db, userId: number, now: Date, body: Record<string, unknown>) {
  const { cardId, key, method, seconds } = body;
  if (typeof cardId !== "number" || !Number.isSafeInteger(cardId) || typeof key !== "string" || key.length !== 36 ||
    !isMethod(method) || typeof seconds !== "number" || !Number.isInteger(seconds) || seconds < 1 || seconds > 120) return false;
  await db.update(logs).set({ recallMethod: method, recallSeconds: seconds, recallAt: now, recallKey: null }).where(and(
    eq(logs.userId, userId), eq(logs.cardId, cardId), eq(logs.recallKey, key), isNull(logs.recallAt),
    gte(logs.reviewedAt, new Date(now.getTime() - HOUR)), lte(logs.reviewedAt, now),
  ));
  // Удалённый, чужой и уже принятый ключи неотличимы для клиента.
  return true;
}

type MethodStat = { method: RecallMethod; checked: number; remembered: number; seconds: number };
export type RecallProfile = { stats: MethodStat[]; preferred?: RecallMethod };

/** Сглаживаем скорость парой условных успехов за 40 с, чтобы быстрый случайный ответ не решал выбор. */
function preferredMethod(stats: MethodStat[]) {
  const speed = (row: MethodStat) => (row.remembered + 2) / (row.seconds + 40);
  const [first, second] = stats.filter((row) => row.checked >= MIN_CARDS).sort((a, b) => speed(b) - speed(a));
  if (second && first.remembered >= first.checked / 2 && speed(first) > speed(second) * 1.1) return first.method;
}

/** На каждую карточку берём последнюю подходящую пару. Между упражнением и ответом не должно быть других оценок. */
export async function recallProfile(db: Db, user: Pick<User, "id" | "timezone">, now: Date): Promise<RecallProfile | undefined> {
  const since = new Date(now.getTime() - 60 * 24 * HOUR);
  const studied = db.select({ id: logs.cardId }).from(logs).where(and(
    eq(logs.userId, user.id), gte(logs.reviewedAt, since), isNotNull(logs.recallAt),
  ));
  const rows = await db.select({
    cardId: logs.cardId, at: logs.reviewedAt, stage: logs.stage, rating: logs.rating,
    method: logs.recallMethod, seconds: logs.recallSeconds, finished: logs.recallAt,
  }).from(logs).where(and(
    eq(logs.userId, user.id), gte(logs.reviewedAt, since), lte(logs.reviewedAt, now), inArray(logs.cardId, studied),
  )).orderBy(desc(logs.reviewedAt), desc(logs.id));
  if (!rows.length) return;
  const local = localPartsFormatter(user.timezone);
  const next = new Map<number, typeof rows[number]>();
  const counted = new Set<number>();
  const totals = new Map<RecallMethod, MethodStat>();
  for (const row of rows) {
    const { cardId, method, seconds, finished } = row;
    if (counted.has(cardId)) continue;
    const answer = next.get(cardId);
    next.set(cardId, row);
    if (!answer || !isMethod(method) || !seconds || !finished || !SWIPES.has(answer.stage ?? "")) continue;
    if (answer.at.getTime() - finished.getTime() < 6 * HOUR || local(answer.at).date !== nextDate(local(finished).date)) continue;
    const stat = totals.get(method) ?? { method, checked: 0, remembered: 0, seconds: 0 };
    stat.checked++;
    stat.seconds += seconds;
    if (answer.rating === "good" || answer.rating === "easy") stat.remembered++;
    totals.set(method, stat);
    counted.add(cardId);
  }
  const stats = [...totals.values()].sort((a, b) => b.checked - a.checked);
  return { stats, preferred: preferredMethod(stats) };
}
