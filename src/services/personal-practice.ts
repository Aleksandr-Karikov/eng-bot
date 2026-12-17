import { and, asc, count, desc, eq, inArray, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { cards, practiceEvents, reviewLogs, translationMistakes, words } from "../db/schema";
import { learningSelection, reviewableCards } from "./learning";
import { contrasts } from "./practice-contrasts";
import { patterns, TranslationLesson } from "./translation-lesson";
import { TRANSLATION_MISTAKE_STREAK } from "./translation-mistakes";

const DAY = 86_400_000;
type Event = typeof practiceEvents.$inferSelect;
export type PracticeTarget = Pick<Event, "skill" | "kind"> & { cardId?: number };
export type DialogueTarget = PracticeTarget & {
  term: string; translation: string; explanation: string;
  scene?: { situation: string; line: string };
};

const starters = [
  { term: "I'm looking for", translation: "Я ищу", scene: {
    situation: "В магазине нужно найти подарок для сестры.", line: "Hi! What can I help you with today?" } },
  { term: "running late", translation: "опаздываю", scene: {
    situation: "Ты застрял в пробке. Встреча уже началась.", line: "Where are you? Should we wait for you?" } },
  { term: "I'd like", translation: "Мне бы хотелось", scene: {
    situation: "Закажи напиток в кафе.", line: "What can I get you to drink?" } },
  { term: "I'm not sure", translation: "Я не уверен", scene: {
    situation: "Рабочий график ещё не готов. Друг зовёт в поход.", line: "Are you free this Saturday?" } },
];
export type PracticePlan = {
  pair: typeof contrasts[number]; round: number;
  dialogs: DialogueTarget[]; wordCardId?: number;
};

function history(db: Db, userId: number) {
  return db.select().from(practiceEvents).where(eq(practiceEvents.userId, userId)).orderBy(asc(practiceEvents.reviewedAt));
}

// Высшая подтверждённая ступень, а не оценка сегодняшнего знания или уровня языка.
async function vocabulary(db: Db, userId: number, events: Event[], now: Date) {
  const cutoff = now.getTime() - 7 * DAY;
  const rank = sql`case
    when ${reviewLogs.stage} in ('sentence', 'app_sentence', 'translate') then 3
    when ${reviewLogs.stage} in ('ru_en', 'app_ru_en', 'cloze', 'app_cloze') then 2
    when ${reviewLogs.stage} in ('en_ru', 'app_en_ru', 'listen', 'app_listen') then 1
    else 0 end`;
  const rows = await db.select({
    id: cards.id, term: words.term,
    rank: sql<number>`max(${rank})`,
    before: sql<number>`max(case when ${reviewLogs.reviewedAt} < ${cutoff} then ${rank} else 0 end)`,
  })
    .from(cards).innerJoin(words, eq(cards.wordId, words.id))
    .leftJoin(reviewLogs, and(eq(reviewLogs.cardId, cards.id), eq(reviewLogs.userId, userId), inArray(reviewLogs.rating, ["good", "easy"])))
    .where(eq(cards.userId, userId)).groupBy(cards.id, words.term).orderBy(asc(cards.due), asc(cards.id));
  const byId = new Map(rows.map(row => [row.id, row]));
  for (const event of events) {
    if (!event.cardId || event.outcome !== "hit") continue;
    const row = byId.get(event.cardId);
    if (!row) continue;
    const level = event.kind === "word" ? 3 : 4;
    row.rank = Math.max(row.rank, level);
    if (event.reviewedAt.getTime() < cutoff) row.before = Math.max(row.before, level);
  }
  return rows.filter(row => row.rank > 0);
}

function firstTrained(events: Event[]) {
  const first = new Map<string, Event>();
  for (const e of events) {
    if ((e.kind === "intro" || e.kind === "word") && !first.has(e.skill)) first.set(e.skill, e);
  }
  return first;
}

function dueDialogs(events: Event[], now: Date, eligible: Set<number>) {
  const first = firstTrained(events);
  const done = new Set(events.map(e => e.kind + ":" + e.skill));
  const last = new Map(events.filter(e => e.skill).map(e => [e.skill, e.reviewedAt]));
  const due: DialogueTarget[] = [];
  for (const kind of ["week", "day"] as const) {
    for (const e of first.values()) {
      const age = now.getTime() - e.reviewedAt.getTime();
      if ((kind === "week") !== (age >= 7 * DAY) || done.has(kind + ":" + e.skill)
        || now.getTime() - last.get(e.skill)!.getTime() < DAY) continue;
      const pattern = patterns.find(p => p.phrase === e.skill);
      if (pattern) {
        due.push({ kind, skill: e.skill, term: pattern.phrase, translation: pattern.title, explanation: pattern.tip });
      } else if (e.cardId && eligible.has(e.cardId)) {
        // Текущее значение карточки читается при показе задания.
        due.push({ kind, skill: e.skill, cardId: e.cardId, term: "", translation: "", explanation: "" });
      }
      if (due.length === 2) return due;
    }
  }
  return due;
}

// После ошибки даём ещё одну попытку через занятие. Затем чередуем с новым материалом.
function priority(rows: Event[]) {
  const last = rows.at(-1);
  if (!last) return 0;
  return last.outcome !== "hit" && rows.length < 3 ? -1 : rows.length;
}

export async function personalLesson(db: Db, userId: number, now: Date) {
  const events = await history(db, userId);
  const { active } = await learningSelection(db, userId);
  const available = await db.select({ id: cards.id }).from(cards)
    .where(and(eq(cards.userId, userId), reviewableCards(db, active.map(c => c.id))));
  const eligible = new Set(available.map(c => c.id));
  const dialogs = dueDialogs(events, now, eligible);
  const previous = events.filter(e => e.kind === "intro").at(-1)?.skill;
  const score = (phrase: string) => {
    if (phrase === previous) return Infinity;
    const rows = events.filter(e => e.skill === phrase);
    return priority(rows.filter(e => e.kind !== "intro")) + (rows.length ? 0.1 : 0);
  };
  const pattern = patterns.filter(p => !dialogs.some(d => d.skill === p.phrase))
    .sort((a, b) => score(a.phrase) - score(b.phrase))[0];
  const pairs = events.filter(e => e.kind === "contrast");
  const pairScore = (title: string) => {
    const rows = pairs.filter(e => e.skill === title);
    if (pairs.at(-1)?.skill === title) return Infinity;
    return rows.length - (rows.slice(-2).some(e => e.outcome !== "hit") ? 3 : 0);
  };
  const pair = [...contrasts].sort((a, b) => pairScore(a.title) - pairScore(b.title))[0];
  const round = Math.floor(pairs.filter(e => e.skill === pair.title).length / 2);
  const practiced = new Map(events.filter(e => e.cardId).map(e => [e.cardId, e.reviewedAt.getTime()]));
  const candidates = (await vocabulary(db, userId, events, now))
    .filter(c => eligible.has(c.id) && c.rank < 4 && !dialogs.some(d => d.cardId === c.id)
      && now.getTime() - (practiced.get(c.id) ?? 0) >= DAY)
    .sort((a, b) => (practiced.get(a.id) ?? 0) - (practiced.get(b.id) ?? 0) || a.rank - b.rank);
  if (!dialogs.length) {
    // Даже с пустым словарём можно попробовать ответить собеседнику.
    const index = events.filter(e => e.kind === "dialogue").length % starters.length;
    dialogs.push({ kind: "dialogue", skill: "", explanation: "", ...starters[index] });
  }
  return new TranslationLesson(patterns.indexOf(pattern), { pair, round, dialogs, wordCardId: candidates[0]?.id });
}

export async function practiceProfile(db: Db, userId: number, now: Date) {
  const events = await history(db, userId);
  const vocab = await vocabulary(db, userId, events, now);
  const levels = ["Узнаю", "Вспоминаю", "Использую в задании", "Применяю в диалоге"].map((label, index) => {
    const items = vocab.filter(c => c.rank === index + 1);
    return { label, count: items.length, examples: items.slice(0, 3).map(c => c.term) };
  });
  // Одна карточка за неделю учитывается один раз, даже если прошла несколько ступеней.
  const promoted = vocab.filter(c => c.before > 0 && c.rank > c.before);
  const growth = {
    added: vocab.filter(c => !c.before).length,
    promoted: promoted.length,
    examples: promoted.sort((a, b) => b.rank - a.rank).slice(0, 3)
      .map(c => ({ term: c.term, from: c.before, to: c.rank })),
  };
  const remaining = sql<number>`sum(case when ${translationMistakes.streak} < ${TRANSLATION_MISTAKE_STREAK} then 1 else 0 end)`;
  const errors = await db.select({ category: translationMistakes.category, total: count(), remaining }).from(translationMistakes)
    .where(and(eq(translationMistakes.userId, userId), eq(translationMistakes.direction, "ru-en")))
    .groupBy(translationMistakes.category).orderBy(desc(remaining), desc(count()), asc(translationMistakes.category));
  const skills = new Map<string, { title: string; hits: number; tries: number }>();
  for (const e of events) {
    if (!e.skill || e.cardId || e.kind === "intro" || e.kind === "translation") continue;
    const row = skills.get(e.skill) ?? { title: e.skill, hits: 0, tries: 0 };
    row.tries++;
    if (e.outcome === "hit") row.hits++;
    skills.set(e.skill, row);
  }
  // Вступительный диалог может быть без карточки. Засчитываем и уместный ответ своими словами.
  const replies = events.filter(e => (e.kind === "dialogue" || e.kind === "day" || e.kind === "week") && e.outcome !== "shown");
  const dialogues = { total: replies.length, correct: replies.filter(e => e.outcome !== "missed").length };
  const cutoff = now.getTime() - 7 * DAY;
  const mature = events.filter(e => e.reviewedAt.getTime() <= cutoff);
  const trained = firstTrained(mature);
  const checks = new Map<string, Event>();
  for (const e of events) {
    if (e.kind === "week" && trained.has(e.skill) && !checks.has(e.skill)) checks.set(e.skill, e);
  }
  const hits = [...checks.values()].filter(e => e.outcome === "hit").length;
  const seconds = mature.reduce((sum, e) => sum + e.seconds, 0);
  return {
    dialogues, levels, growth, errors, skills: [...skills.values()].sort((a, b) => a.hits / a.tries - b.hits / b.tries),
    week: { hits, checked: checks.size, trained: trained.size,
      perTen: seconds >= 600 && checks.size ? Math.round(hits * 6000 / seconds) / 10 : null },
  };
}

export async function savePractice(db: Db, input: typeof practiceEvents.$inferInsert) {
  await db.insert(practiceEvents).values(input).onConflictDoNothing();
}
