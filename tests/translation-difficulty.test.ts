import { expect, it } from "vitest";
import { translationAttempts } from "../src/db/schema";
import { buildTranslationTaskPrompt } from "../src/llm/tutor";
import { recordTranslationAttempt, translationPace } from "../src/services/translate";
import { TranslationLesson } from "../src/services/translation-lesson";
import { makeUser, testDb, T0 } from "./helpers";

it("moves one step at a time, resets the window and ignores old, assisted and stale attempts", async () => {
  const db = testDb();
  const user = await makeUser(db, 100);
  const other = await makeUser(db, 200);
  const level = async () => (await translationPace(db, user.id, "ru-en")).difficulty;
  const submit = async (...answers: boolean[]) => {
    for (const correct of answers) await recordTranslationAttempt(db, user.id, correct, T0, "ru-en", await level());
    return level();
  };
  await db.insert(translationAttempts).values(Array.from({ length: 5 }, () => ({
    userId: user.id, correct: true, reviewedAt: T0,
  })));
  expect(await level()).toBe(2);
  expect(await submit(true, true, false, true)).toBe(2);
  await recordTranslationAttempt(db, user.id, true, T0, "ru-en");
  expect(await level()).toBe(2);
  expect(await submit(true)).toBe(3);
  await recordTranslationAttempt(db, user.id, false, T0, "ru-en", 2);
  expect(await level()).toBe(3);
  expect(await submit(true, true, true)).toBe(3);
  expect(await submit(true)).toBe(4);
  expect(await submit(true, true, true, true, true)).toBe(4);
  expect(await submit(false)).toBe(4);
  expect(await submit(false)).toBe(3);
  expect(await submit(false, true, false, true, false)).toBe(2);
  expect(await submit(false, false)).toBe(1);
  expect(await submit(false, false)).toBe(1);
  expect((await translationPace(db, user.id, "en-ru")).difficulty).toBe(2);
  expect((await translationPace(db, other.id, "ru-en")).difficulty).toBe(2);
});

it("guides the model by direction, grammar and vocabulary for regular and focused tasks", () => {
  const base = { topics: [], words: [], avoid: [] };
  const reverse = buildTranslationTaskPrompt({ ...base, practice: { direction: "en-ru", difficulty: 1 } });
  expect(reverse).toContain("с английского на русский");
  expect(reverse).toContain("Без придаточных");
  expect(reverse).not.toContain("6–14");
  const recall = buildTranslationTaskPrompt({ ...base, practice: { direction: "ru-en", difficulty: 3 },
    recall: { term: "in case", translation: "на случай" } });
  expect(recall).toContain("Свяжи две мысли");
  expect(recall).toContain("in case");
  const mistake = buildTranslationTaskPrompt({ ...base, practice: { direction: "ru-en", difficulty: 4 },
    mistake: { direction: "ru-en", category: "предлоги", wrong: "depends of", right: "depends on" } });
  expect(mistake).toContain("нереальное условие");
  expect(mistake).toContain("depends on");
});

it("varies both lesson prompts without changing the construction or leaking the check", () => {
  const lesson = TranslationLesson.start(undefined, () => 0);
  const levels = [1, 2, 3, 4] as const;
  const guided = levels.map(d => lesson.task(false, d)!);
  expect(new Set(guided.map(task => task.ru)).size).toBe(4);
  for (const task of guided.slice(0, 3)) lesson.finish(task, undefined, []);
  const checks = levels.map(d => lesson.task(false, d)!);
  expect(new Set(checks.map(task => task.ru)).size).toBe(4);
  expect(lesson.reservedSources).toEqual(checks.map(task => task.ru));
  for (const task of checks) {
    expect(task.en).toContain(guided[0].word);
    expect(task.ru).not.toContain(guided[0].word);
  }
});
