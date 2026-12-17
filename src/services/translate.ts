import { and, desc, eq, isNotNull, inArray, lt, ne, or, isNull } from "drizzle-orm";
import { State } from "ts-fsrs";
import type { Db } from "../db/client";
import { cards, translationAttempts, type TranslationDifficulty, words } from "../db/schema";
import type { TranslationDirection, TranslationInput } from "../llm/tutor";
import { mistakeProfile, recentMistakes } from "./mistakes";
import { LEARNED_STABILITY_DAYS } from "./stats";
import { learningSelection } from "./learning";

const TOPICS = 4;
const WORDS = 6;

// Новые ответы идут первыми. После перехода на другую ступень серия начинается заново.
function adjust(level: TranslationDifficulty, history: boolean[]): TranslationDifficulty {
  const wins = history.filter(Boolean).length;
  if (history[0] && wins >= 4) return level === 1 ? 2 : level === 2 ? 3 : 4;
  if (history[0] === false && (history[1] === false || history.length - wins >= 3)) {
    return level === 4 ? 3 : level === 3 ? 2 : 1;
  }
  return level;
}

export async function translationPace(db: Db, userId: number, direction: TranslationDirection) {
  const rows = await db.select({ level: translationAttempts.difficulty, correct: translationAttempts.correct })
    .from(translationAttempts).where(and(
      eq(translationAttempts.userId, userId), eq(translationAttempts.direction, direction),
      isNotNull(translationAttempts.difficulty),
    )).orderBy(desc(translationAttempts.id)).limit(5);
  const last = rows[0]?.level ?? 2;
  const history: boolean[] = [];
  for (const row of rows) {
    if (row.level !== last) break;
    history.push(row.correct);
  }
  const difficulty = adjust(last, history);
  // Бот может заранее готовить задание, только если ответ не изменит сложность.
  const recent = difficulty === last ? history.slice(0, 4) : [];
  const afterCorrect = adjust(difficulty, [true, ...recent]);
  const afterMistake = adjust(difficulty, [false, ...recent]);
  return { difficulty, afterCorrect, afterMistake, canChange: afterCorrect !== difficulty || afterMistake !== difficulty };
}

export async function recordTranslationAttempt(db: Db, userId: number, correct: boolean, now: Date,
  direction?: TranslationDirection, difficulty?: TranslationDifficulty) {
  // За время открытого задания ученик мог перейти на другую ступень в чате или Mini App.
  const pace = direction && difficulty ? await translationPace(db, userId, direction) : undefined;
  await db.insert(translationAttempts).values({
    userId, correct, reviewedAt: now, direction, difficulty: pace?.difficulty === difficulty ? difficulty : null,
  });
  if (!pace || pace.difficulty !== difficulty) return;
  const to = correct ? pace.afterCorrect : pace.afterMistake;
  if (to !== difficulty) return { to };
}

export interface TranslationMaterial extends TranslationInput {
  /** term → карточка ученика, чтобы засчитать верно употреблённое слово. */
  cardByTerm: Map<string, { cardId: number; wordId: number }>;
}

/** Из чего строить предложения: открытые темы ошибок и слова, которые ещё учатся (не необязательные). */
export async function translationMaterial(db: Db, userId: number, now: Date, random: () => number, avoid: string[]): Promise<TranslationMaterial> {
  const profile = mistakeProfile(await recentMistakes(db, userId, now));
  const { active } = await learningSelection(db, userId);
  const learning = await db
    .select({ cardId: cards.id, wordId: words.id, term: words.term, translation: words.translation })
    .from(cards)
    .innerJoin(words, eq(cards.wordId, words.id))
    .where(
      and(
        eq(cards.userId, userId),
        inArray(cards.id, active.map(({ id }) => id)),
        ne(cards.state, State.New),
        lt(cards.stability, LEARNED_STABILITY_DAYS),
        or(isNull(words.usefulness), ne(words.usefulness, 1)),
      ),
    );
  const picked = learning
    .map((w) => ({ w, key: random() }))
    .sort((a, b) => a.key - b.key)
    .slice(0, WORDS)
    .map((x) => x.w);
  return {
    topics: profile.categories.slice(0, TOPICS).map((c) => ({ category: c.category, examples: c.examples })),
    words: picked.map((w) => ({ term: w.term, translation: w.translation })),
    avoid,
    cardByTerm: new Map(picked.map((w) => [w.term.toLowerCase(), { cardId: w.cardId, wordId: w.wordId }])),
  };
}
