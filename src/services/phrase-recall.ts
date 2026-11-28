import { and, asc, countDistinct, eq, isNotNull, isNull, lte, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { cards, phraseRecalls, words, type User } from "../db/schema";
import { localParts } from "../time";

const DAY = 24 * 60 * 60_000;
const EARLY = 2 * DAY;
const CHECK = 7 * DAY;
const RETRY = 3 * DAY;

type Player = Pick<User, "id" | "timezone">;
type Recall = typeof phraseRecalls.$inferSelect;
export type RecallOutcome = NonNullable<Recall["outcome"]>;
type Candidate = { id: number; term: string; translation: string; context: string; createdAt: Date };

export async function nextPhraseRecall(db: Db, user: Player, now: Date) {
  const day = localParts(user.timezone, now).date;
  const [used] = await db.select({ id: phraseRecalls.id }).from(phraseRecalls)
    .where(and(eq(phraseRecalls.userId, user.id), eq(phraseRecalls.day, day)));
  if (used) return undefined;

  const candidates = await db.select({
    id: words.id, term: words.term, translation: words.translation, context: words.context,
    createdAt: words.createdAt, group: words.recallGroup,
  }).from(words).innerJoin(cards, eq(cards.wordId, words.id)).where(and(
    eq(cards.userId, user.id), eq(words.addedBy, user.id), isNotNull(words.recallGroup),
    lte(words.createdAt, new Date(now.getTime() - EARLY)),
  )).orderBy(asc(words.createdAt), asc(words.id));
  if (!candidates.length) return undefined;

  const history = await db.select({ wordId: phraseRecalls.wordId, kind: phraseRecalls.kind, outcome: phraseRecalls.outcome, shownAt: phraseRecalls.shownAt, prompt: phraseRecalls.prompt })
    .from(phraseRecalls).where(eq(phraseRecalls.userId, user.id));
  const completed = new Map(history.filter(({ outcome }) => outcome !== null).map((row) => [`${row.wordId}:${row.kind}`, row]));
  const candidate = (word: Candidate, kind: Recall["kind"]) => ({
    word, kind, previousPrompts: history.filter(({ wordId }) => wordId === word.id).map(({ prompt }) => prompt),
  });
  let practice: Candidate | undefined;
  let retry: Candidate | undefined;
  for (const word of candidates) {
    const age = now.getTime() - word.createdAt.getTime();
    const checked = completed.get(`${word.id}:check`);
    if (age >= CHECK && !checked) return candidate(word, "check");
    if (checked && checked.outcome !== "recalled" && now.getTime() - checked.shownAt.getTime() >= RETRY && !completed.has(`${word.id}:retry`)) {
      retry ??= word;
    }
    if (word.group === "extra" && age < CHECK && !completed.has(`${word.id}:practice`)) practice ??= word;
  }
  if (practice) return candidate(practice, "practice");
  if (retry) return candidate(retry, "retry");
}

export async function reservePhraseRecall(db: Db, user: Player, recall: Pick<Recall, "id" | "wordId" | "kind" | "shownAt" | "prompt">): Promise<boolean> {
  const day = localParts(user.timezone, recall.shownAt).date;
  const [saved] = await db.insert(phraseRecalls).values({ ...recall, userId: user.id, day }).onConflictDoNothing().returning({ id: phraseRecalls.id });
  return Boolean(saved);
}

export async function finishPhraseRecall(db: Db, userId: number, id: string, outcome: RecallOutcome): Promise<void> {
  await db.update(phraseRecalls).set({ outcome }).where(and(
    eq(phraseRecalls.userId, userId), eq(phraseRecalls.id, id), isNull(phraseRecalls.outcome),
  ));
}

export async function phraseRecallStats(db: Db, userId: number) {
  const rows = await db.select({
    group: words.recallGroup,
    saved: countDistinct(words.id),
    checked: countDistinct(phraseRecalls.wordId),
    recalled: countDistinct(sql`case when ${phraseRecalls.outcome} = 'recalled' then ${phraseRecalls.wordId} end`),
  }).from(words).leftJoin(phraseRecalls, and(
    eq(phraseRecalls.userId, userId), eq(phraseRecalls.wordId, words.id), eq(phraseRecalls.kind, "check"), isNotNull(phraseRecalls.outcome),
  )).where(and(eq(words.addedBy, userId), isNotNull(words.recallGroup))).groupBy(words.recallGroup);
  const stats = { extra: { saved: 0, checked: 0, recalled: 0 }, regular: { saved: 0, checked: 0, recalled: 0 } };
  for (const { group, saved, checked, recalled } of rows) {
    if (group) stats[group] = { saved, checked, recalled };
  }
  return stats;
}
