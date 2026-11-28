import { sign } from "@telegram-apps/init-data-node";
import { afterEach, expect, it, vi } from "vitest";
import { createApp } from "../src/app/server";
import type { AppTranslation } from "../src/app/translate";
import { translationMistakes } from "../src/db/schema";
import { buildTranslationReviewPrompt, buildTranslationTaskPrompt, parseTranslationReview, type TranslationInput, type TranslationReviewInput } from "../src/llm/tutor";
import { clearMistakes } from "../src/services/mistakes";
import { botHarness } from "./bot-harness";
import { at, DAY, makeUser, MIN, T0 } from "./helpers";

afterEach(() => vi.useRealTimers());

it("remembers concrete translation mistakes and reschedules independent checks in new contexts", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(T0);
  const h = botHarness();
  const user = await makeUser(h.db, 100);
  const stranger = await makeUser(h.db, 200);
  const token = "123:test-token";
  let app = createApp({ deps: h.deps, botToken: token });
  const post = async (path: string, body: object, telegramId = 100) => {
    const response = await app.request(path, {
      method: "POST",
      headers: { authorization: `tma ${sign({ user: { id: telegramId, first_name: "User" } }, token, T0)}`, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    expect(response.status).toBe(200);
    return (await response.json()).exercise as AppTranslation;
  };
  const next = (previousId?: string, direction = "ru-en", player?: number) =>
    post("/api/translate", { previousId, direction }, player);
  const answer = (exercise: AppTranslation, text: string) =>
    post("/api/translate/answer", { id: exercise.id, answer: text });
  const category = "предлоги";
  const pair = { wrong: "depends of", right: "depends on", category };
  const original = "Срок выполнения зависит от погоды.";
  let repeatedSource: string | undefined;
  let ordinary = 0;
  const generate = vi.fn(async ({ mistake }: TranslationInput) => ({
    ru: mistake ? repeatedSource ?? `Расписание поездок зависит от сезона ${h.deps.now().getUTCDate()}.` : ordinary++ === 0 ? original : `Обычное предложение ${ordinary}.`,
    en: mistake?.direction === "en-ru" ? "The new route is eventually ready." : "The schedule depends on the season.",
    topic: "", word: "",
  }));
  const grade = vi.fn(async ({ mistake, direction, answer }: TranslationReviewInput) => {
    const reverseError = direction === "en-ru" && answer === "Это на самом деле.";
    const correct = !answer.includes("depends of") && !reverseError;
    return {
      correct, corrected: "", natural: "", usedWord: null, verdict: "Разбор.",
      fixes: reverseError ? [{ wrong: "на самом деле", right: "в конце концов", category: "выбор слова", why: "" }]
        : correct ? [] : [{ ...pair, why: "" }, { wrong: "teh", right: "the", slip: true, why: "" }, { wrong: "made up", right: "example", why: "" }],
      ...(mistake ? { mistakeCorrect: answer.includes("depends on") ? true : answer.includes("depends of") ? false : null } : {}),
    };
  });
  h.deps.tutor.translationTask = generate;
  h.deps.tutor.reviewTranslation = grade;

  const initial = await next();
  const failed = await answer(initial, "The deadline depends of teh weather.");
  expect(failed.result?.rememberedMistakes).toBe(1);
  expect(await answer(initial, "The deadline depends of teh weather.")).toEqual(failed);
  expect(await h.db.select().from(translationMistakes)).toMatchObject([
    { userId: user.id, direction: "ru-en", ...pair, source: original, streak: 0, dueAt: at(10 * MIN) },
  ]);
  const warmup = await next(initial.id);
  expect(generate.mock.lastCall?.[0].mistake).toBeUndefined();
  h.setNow(at(10 * MIN));
  await next(undefined, "ru-en", stranger.telegramId);
  expect(generate.mock.lastCall?.[0].mistake).toBeUndefined();
  const reverse = await next(warmup.id, "en-ru");
  expect(generate.mock.lastCall?.[0].mistake).toBeUndefined();
  expect((await answer(reverse, "Это на самом деле.")).result?.rememberedMistakes).toBe(1);

  repeatedSource = original + "!";
  const fallback = await next(reverse.id);
  expect(generate.mock.calls.at(-2)?.[0]).toMatchObject({ mistake: { ...pair, direction: "ru-en" }, avoid: expect.arrayContaining([original]) });
  expect(buildTranslationTaskPrompt(generate.mock.calls.at(-2)![0])).toContain("Испытай именно различие");
  expect(fallback.source).not.toBe(repeatedSource);
  repeatedSource = undefined;

  const firstRepeat = await next(fallback.id);
  expect(firstRepeat).not.toHaveProperty("mistake");
  const alternative = await answer(firstRepeat, "The season determines the schedule.");
  expect(alternative.result).toMatchObject({ review: { correct: true }, mistakePractice: { correct: null, streak: 0 } });
  expect(buildTranslationReviewPrompt(grade.mock.lastCall![0])).toContain("mistake_correct");
  expect(parseTranslationReview('{"correct":true,"mistake_correct":null}')).toMatchObject({ mistakeCorrect: null });
  expect(await answer(firstRepeat, "The schedule depends on the season.")).toEqual(alternative);
  const between = await next(firstRepeat.id, "en-ru");
  expect(generate.mock.lastCall?.[0].mistake).toBeUndefined();
  h.setNow(at(20 * MIN));
  const reverseRepeat = await next(between.id, "en-ru");
  expect(generate.mock.lastCall?.[0].mistake).toMatchObject({ direction: "en-ru", right: "в конце концов" });
  const skipped = await post("/api/translate/answer", { id: reverseRepeat.id, skip: true });
  expect(skipped.result?.mistakePractice).toMatchObject({ correct: null, streak: 0 });

  h.setNow(at(DAY + 10 * MIN));
  app = createApp({ deps: h.deps, botToken: token });
  repeatedSource = firstRepeat.source;
  const duplicate = await next();
  expect(generate.mock.calls.at(-2)?.[0].avoid).toContain(firstRepeat.source);
  expect(duplicate.source).not.toBe(firstRepeat.source);
  repeatedSource = undefined;
  let current = await next(duplicate.id);
  for (const [streak, day] of [[1, 2], [2, 5], [3, 8]]) {
    expect((await answer(current, "The schedule depends on the season.")).result?.mistakePractice).toMatchObject({ correct: true, streak });
    h.setNow(at(day * DAY + 10 * MIN));
    const ordinaryTask = await next(current.id);
    expect(generate.mock.lastCall?.[0].mistake).toBeUndefined();
    current = await next(ordinaryTask.id);
  }
  expect(generate.mock.lastCall?.[0].mistake).toBeUndefined();
  await clearMistakes(h.db, user.id);
  expect(await h.db.select().from(translationMistakes)).toEqual([]);
});
