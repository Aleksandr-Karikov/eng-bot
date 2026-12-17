import { sign } from "@telegram-apps/init-data-node";
import { afterEach, expect, it, vi } from "vitest";
import { createApp } from "../src/app/server";
import type { AppTranslation } from "../src/app/translate";
import { translationAttempts, translationMistakes } from "../src/db/schema";
import type { TranslationInput, TranslationReviewInput } from "../src/llm/tutor";
import { clearMistakes } from "../src/services/mistakes";
import { botHarness } from "./bot-harness";
import { at, DAY, makeUser, MIN, T0 } from "./helpers";

afterEach(() => vi.useRealTimers());

async function setup() {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  vi.setSystemTime(T0);
  const h = botHarness();
  const user = await makeUser(h.db, 100);
  await makeUser(h.db, 200);
  const token = "123:test-token";
  const app = createApp({ deps: h.deps, botToken: token });
  let n = 0;
  const generate = vi.fn(async ({ mistake }: TranslationInput) => ({
    ru: mistake ? "Возможно, сегодня я задержусь." : `Обычное предложение ${++n}.`,
    en: mistake ? "I might be late today." : `Regular sentence ${n}.`, word: "", topic: "",
  }));
  const grade = vi.fn(async ({ answer, mistake }: TranslationReviewInput) => {
    const wrong = answer.includes("I can");
    return {
      correct: !wrong, fixes: wrong ? [{ wrong: "I can", right: "I might", why: "Возможность" }] : [],
      natural: "", verdict: "", corrected: "", usedWord: answer.includes("I might"),
      mistakeCorrect: mistake ? answer.includes("I might") : undefined,
    };
  });
  h.deps.tutor.translationTask = generate;
  h.deps.tutor.reviewTranslation = grade;
  const request = (body?: object, player = 100, suffix = "") => app.request("/api/translate" + suffix, {
    headers: { authorization: `tma ${sign({ user: { id: player, first_name: "Test" } }, token, T0)}`, "content-type": "application/json" },
    ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
  });
  const exercise = async (response: Response | Promise<Response>): Promise<AppTranslation> => {
    const r = await response;
    expect(r.status).toBe(200);
    return (await r.json()).exercise;
  };
  const next = (previousId?: string, lesson?: string, direction = "ru-en") =>
    exercise(request({ previousId, lesson, direction }));
  const answer = (id: string, text?: string) =>
    exercise(request({ id, answer: text, skip: !text }, 100, "/answer"));
  return { ...h, user, generate, grade, request, exercise, next, answer };
}

it("teaches a phrase, revisits a mistake after two tasks and checks independent recall privately", async () => {
  const { db, generate, grade, request, exercise, next, answer } = await setup();
  const first = await next(undefined, "start");
  expect(first.lesson).toMatchObject({ number: 1, total: 6, intro: { phrase: "I might" } });
  expect(first.lesson?.intro?.examples).toHaveLength(2);
  expect(JSON.stringify(first)).not.toContain("ten minutes late");
  expect(await next(first.id, "continue")).toEqual(first);
  expect(await exercise(request(undefined, 200))).toBeNull();
  const failed = await answer(first.id, "I can be ten minutes late.");
  expect(failed.result?.rememberedMistakes).toBe(1);
  expect(await answer(first.id)).toEqual(failed);
  expect(await exercise(request())).toEqual(failed);
  generate.mockRejectedValueOnce(new Error("offline"));
  expect((await request({ previousId: first.id, direction: "ru-en", lesson: "continue" })).status).toBe(503);
  expect(await exercise(request())).toEqual(failed);
  let current = first;
  for (const number of [2, 3]) {
    const step = await next(current.id, "continue");
    expect(await next(current.id, "continue")).toEqual(step);
    expect(step.lesson).toEqual({ number, total: 6 });
    expect(generate.mock.lastCall?.[0].mistake).toBeUndefined();
    await answer(step.id, "Regular sentence.");
    current = step;
  }
  const quick = await next(current.id, "continue");
  expect(generate.mock.lastCall?.[0].practice).toEqual({ direction: "ru-en", difficulty: quick.difficulty });
  expect(generate.mock.lastCall?.[0].mistake).toMatchObject({ wrong: "I can", right: "I might" });
  expect(JSON.stringify(quick)).not.toContain("I might");
  expect((await answer(quick.id, "I might be late today.")).result?.mistakePractice).toMatchObject({ streak: 1 });
  expect(await db.select().from(translationMistakes)).toMatchObject([{ streak: 1, dueAt: at(DAY) }]);
  const fifth = await next(quick.id, "continue");
  expect(fifth.source).toBe("Возможно, я поеду туда завтра.");
  expect(JSON.stringify(fifth)).not.toContain("I might");
  await answer(fifth.id, "I might go there tomorrow.");
  const last = await next(fifth.id, "continue");
  expect(last.lesson).toEqual({ number: 6, total: 6 });
  expect(last.source).not.toBe(first.source);
  expect(JSON.stringify(last)).not.toContain("I might");
  const result = await answer(last.id);
  expect(result.result?.summary).toMatchObject({
    correct: 4, skipped: 1, check: "applied", fixes: [{ wrong: "I can", right: "I might", applied: true }],
  });
  expect(await answer(last.id)).toEqual(result);
  expect(await next(last.id, "continue")).toEqual(result);
  expect(grade).toHaveBeenCalledTimes(5);
  expect(await db.select().from(translationAttempts)).toHaveLength(5);
  const another = await next(last.id, "start");
  expect(another.lesson?.intro?.phrase).not.toBe(first.lesson?.intro?.phrase);
  expect((await next(another.id)).lesson).toBeUndefined();
});

it.each([
  [undefined, "skipped", 0], ["Perhaps I'll go there tomorrow.", "alternative", 1], ["I can go tomorrow.", "missed", 0],
] as const)("does not claim recall for %s", async (text, check, correct) => {
  const { next, answer } = await setup();
  let step = await next(undefined, "start");
  for (let n = 1; n < 6; n++) {
    if (n === 4) expect(step.source).toBe("Возможно, я поеду туда завтра.");
    await answer(step.id, n === 4 ? text : undefined);
    step = await next(step.id, "continue");
  }
  const summary = (await answer(step.id)).result?.summary;
  expect(summary).toMatchObject({ check, correct, skipped: text ? 5 : 6,
    fixes: check === "missed" ? [{ right: "I might", applied: false }] : [] });
});

it("keeps quick practice in the original direction and honours clearing mistakes", async () => {
  const { db, user, next, answer, generate, request } = await setup();
  expect((await request({ direction: "en-ru", lesson: "start" })).status).toBe(400);
  const first = await next();
  await answer(first.id, "I can.");
  const reverse = await next(first.id, undefined, "en-ru");
  await answer(reverse.id, "Перевод");
  const second = await next(reverse.id);
  await answer(second.id, "First.");
  const third = await next(second.id);
  expect(generate.mock.lastCall?.[0].mistake).toBeUndefined();
  await answer(third.id, "Second.");
  await clearMistakes(db, user.id);
  await next(third.id);
  expect(generate.mock.lastCall?.[0].mistake).toBeUndefined();
  vi.advanceTimersByTime(31 * MIN);
  expect((await request({ direction: "ru-en", lesson: "continue", previousId: third.id })).status).toBe(410);
});

it("revisits a reverse translation in free practice before ten minutes and keeps the normal retry on failure", async () => {
  const { db, deps, generate, next, answer } = await setup();
  deps.tutor.reviewTranslation = vi.fn(async () => ({
    correct: false, corrected: "", natural: "", usedWord: null, verdict: "", mistakeCorrect: false,
    fixes: [{ wrong: "фактически", right: "на самом деле", why: "" }],
  }));
  const reverse = (id?: string) => next(id, undefined, "en-ru");
  let step = await reverse();
  await answer(step.id, "Фактически.");
  for (let i = 0; i < 2; i++) {
    step = await reverse(step.id);
    expect(generate.mock.lastCall?.[0].mistake).toBeUndefined();
    await answer(step.id);
  }
  step = await reverse(step.id);
  expect(generate.mock.lastCall?.[0].mistake).toMatchObject({ direction: "en-ru", right: "на самом деле" });
  expect((await answer(step.id, "Фактически.")).result?.mistakePractice).toMatchObject({ correct: false, streak: 0 });
  expect(await db.select().from(translationMistakes)).toMatchObject([{ streak: 0, dueAt: at(10 * MIN) }]);
});

it("adapts the next task from independent attempts across sessions, separately by direction", async () => {
  const { db, next, answer, grade, generate, request } = await setup();
  const intro = await next(undefined, "start");
  await answer(intro.id, "I might be ten minutes late.");
  expect(await db.select().from(translationAttempts)).toMatchObject([{ direction: "ru-en", difficulty: null }]);
  let step = await next(intro.id, "continue");
  for (let i = 0; i < 3; i++) {
    expect(step.difficulty).toBe(2);
    await answer(step.id, "Yes.");
    await answer(step.id, "Yes.");
    step = await next(step.id);
  }
  expect(step.difficulty).toBe(2);
  await answer(step.id);
  step = await next(step.id);
  grade.mockRejectedValueOnce(new Error("offline"));
  expect((await request({ id: step.id, answer: "Yes." }, 100, "/answer")).status).toBe(503);
  expect(await db.select().from(translationAttempts)).toHaveLength(4);
  await answer(step.id, "Yes.");
  vi.advanceTimersByTime(31 * MIN);
  const harder = await next();
  expect(harder.difficulty).toBe(3);
  expect(generate.mock.lastCall?.[0].practice).toEqual({ direction: "ru-en", difficulty: 3 });
  const reverse = await next(harder.id, undefined, "en-ru");
  expect(reverse.difficulty).toBe(2);
  expect(generate.mock.lastCall?.[0].practice).toEqual({ direction: "en-ru", difficulty: 2 });
  const lesson = await next(reverse.id, "start");
  expect(lesson.difficulty).toBe(3);
  expect(lesson.source).toContain("пробка");
  await answer(lesson.id, "I can.");
  const ordinary = await next(lesson.id, "continue");
  await answer(ordinary.id, "I can.");
  const another = await next(ordinary.id, "continue");
  expect(another.difficulty).toBe(3);
  await answer(another.id, "I can.");
  const check = await next(another.id, "continue");
  expect(check.difficulty).toBe(2);
  expect(check.source).toBe("Возможно, я поеду туда завтра.");
});
