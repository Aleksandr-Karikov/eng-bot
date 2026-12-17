import { and, asc, eq, isNull, lt, lte, desc, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { translationMistakes } from "../db/schema";
import type { TranslationDirection, TranslationReview } from "../llm/tutor";
import { normalizeTerm } from "./words";

const DAY = 24 * 60 * 60_000;
const FIRST_REPEAT = 10 * 60_000;
export const TRANSLATION_MISTAKE_STREAK = 3;

export type TranslationMistake = typeof translationMistakes.$inferSelect;
const normalized = (text: string) => normalizeTerm(text).replace(/[‘’]/g, "'");

export async function rememberTranslationMistakes(db: Db, userId: number, direction: TranslationDirection,
  source: string, answer: string, review: TranslationReview, now: Date) {
  if (review.correct) return [];
  const original = normalized(answer);
  const dueAt = new Date(now.getTime() + FIRST_REPEAT);
  const unique = new Map<string, typeof translationMistakes.$inferInsert>();
  for (const fix of review.fixes) {
    const wrong = fix.wrong.trim();
    const right = fix.right.trim();
    if (fix.slip || !wrong || !right || wrong.length > 240 || right.length > 240) continue;
    if (!original.includes(normalized(wrong)) || normalized(wrong) === normalized(right)) continue;
    const key = JSON.stringify([normalized(wrong), normalized(right)]);
    unique.set(key, { userId, direction, key, wrong, right, category: fix.category?.trim() || "другое", source, dueAt });
  }
  const saved = [];
  for (const row of unique.values()) {
    const [fix] = await db.insert(translationMistakes).values(row).onConflictDoUpdate({
      target: [translationMistakes.userId, translationMistakes.direction, translationMistakes.key],
      set: { dueAt, streak: 0, exerciseId: null },
    }).returning({ id: translationMistakes.id, wrong: translationMistakes.wrong, right: translationMistakes.right });
    saved.push(fix);
  }
  return saved;
}

// Идентификатор хранится только до конца сессии. После очистки ошибок повтор исчезает.
export async function quickTranslationMistake(db: Db, userId: number, direction: TranslationDirection, id: number) {
  const [mistake] = await db.select().from(translationMistakes).where(and(
    eq(translationMistakes.id, id), eq(translationMistakes.userId, userId), eq(translationMistakes.direction, direction),
    eq(translationMistakes.streak, 0), isNull(translationMistakes.exerciseId),
  ));
  return mistake;
}

export async function dueTranslationMistake(db: Db, userId: number, direction: TranslationDirection, now: Date, prioritizeTopic = false) {
  const priority = prioritizeTopic ? [desc(sql`count(*) over (partition by ${translationMistakes.category})`)] : [];
  const [mistake] = await db.select().from(translationMistakes).where(and(
    eq(translationMistakes.userId, userId), eq(translationMistakes.direction, direction),
    lt(translationMistakes.streak, TRANSLATION_MISTAKE_STREAK), lte(translationMistakes.dueAt, now),
  )).orderBy(...priority, asc(translationMistakes.dueAt), asc(translationMistakes.id)).limit(1);
  return mistake;
}

export async function showTranslationMistake(db: Db, mistake: TranslationMistake, exerciseId: string, prompt: string, now: Date) {
  const [saved] = await db.update(translationMistakes).set({
    exerciseId,
    prompts: [...mistake.prompts, prompt].slice(-6),
    dueAt: new Date(now.getTime() + DAY),
  }).where(and(
    eq(translationMistakes.id, mistake.id), eq(translationMistakes.userId, mistake.userId),
    eq(translationMistakes.dueAt, mistake.dueAt), eq(translationMistakes.streak, mistake.streak),
  )).returning({ id: translationMistakes.id });
  return Boolean(saved);
}

export async function finishTranslationMistake(db: Db, mistake: TranslationMistake, exerciseId: string, correct: boolean | null, now: Date) {
  const streak = correct === null ? mistake.streak : correct ? mistake.streak + 1 : 0;
  const delay = correct === false ? FIRST_REPEAT : correct && streak > 1 ? 3 * DAY : DAY;
  const [saved] = await db.update(translationMistakes).set({ streak, exerciseId: null, dueAt: new Date(now.getTime() + delay) })
    .where(and(
      eq(translationMistakes.id, mistake.id), eq(translationMistakes.userId, mistake.userId),
      eq(translationMistakes.exerciseId, exerciseId),
    )).returning({ streak: translationMistakes.streak });
  if (saved) return { wrong: mistake.wrong, right: mistake.right, correct, streak: saved.streak, target: TRANSLATION_MISTAKE_STREAK };
}
