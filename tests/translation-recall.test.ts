import { sign } from "@telegram-apps/init-data-node";
import { afterEach, expect, it, vi } from "vitest";
import { createApp } from "../src/app/server";
import type { AppTranslation } from "../src/app/translate";
import { phraseRecalls, words } from "../src/db/schema";
import { buildTranslationTaskPrompt, type TranslationInput } from "../src/llm/tutor";
import { botHarness } from "./bot-harness";
import { at, DAY, makeUser, T0 } from "./helpers";

afterEach(() => vi.useRealTimers());

it("practises a saved phrase, measures both groups after a week and keeps valid alternatives correct", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(T0);
  const h = botHarness();
  const user = await makeUser(h.db, 100);
  const token = "123:test-token";
  let app = createApp({ deps: h.deps, botToken: token });
  const headers = {
    authorization: `tma ${sign({ user: { id: 100, first_name: "User" } }, token, T0)}`,
    "content-type": "application/json",
  };
  const post = (path: string, data: object) => app.request(path, { method: "POST", headers, body: JSON.stringify(data) });
  const payload = async (request: Response | Promise<Response>) => {
    const result = await request;
    expect(result.status).toBe(200);
    return await result.json();
  };
  const next = async (previousId?: string, direction = "ru-en"): Promise<AppTranslation> =>
    (await payload(post("/api/translate", { previousId, direction }))).exercise;
  const answer = async (id: string, body: object): Promise<AppTranslation> =>
    (await payload(post("/api/translate/answer", { id, ...body }))).exercise;
  const focus = (term: string) => expect.objectContaining({ recall: expect.objectContaining({ term }) });
  const extra = "call it a day";
  const regular = "break the ice";
  const context = "After a long hike, we decided to call it a day.";
  h.deps.random = vi.fn().mockReturnValueOnce(0.25).mockReturnValueOnce(0.75).mockReturnValue(0);
  await payload(post("/api/words", { term: extra, translation: "закончить на сегодня", personal: true, context }));
  await payload(post("/api/words", { term: regular, translation: "разрядить обстановку", personal: true }));
  expect(await h.db.select().from(words)).toMatchObject([
    { term: extra, recallGroup: "extra", context },
    { term: regular, recallGroup: "regular" },
  ]);
  let oldPrompt = false;
  let reusedPrompt: string | undefined;
  const generate = vi.fn(async ({ recall }: TranslationInput) => ({
    ru: recall ? reusedPrompt ?? (oldPrompt ? "После долгого похода мы решили на сегодня закончить." : `Новое предложение на день ${h.deps.now().getUTCDate()}`) : "Обычное предложение на перевод.",
    en: recall ? oldPrompt ? context + "!" : `At work, we decided to ${recall.term}.` : "A regular translation exercise.",
    topic: "", word: recall?.term ?? "",
  }));
  const check = vi.fn(async () => ({
    correct: true, fixes: [], corrected: "", natural: "", usedWord: true, verdict: "Верно.",
  }));
  h.deps.tutor.translationTask = generate;
  h.deps.tutor.reviewTranslation = check;

  const first = await next();
  expect(generate.mock.lastCall?.[0].recall).toBeUndefined();
  h.setNow(at(2 * DAY));
  const reverse = await next(first.id, "en-ru");
  expect(generate.mock.lastCall?.[0].recall).toBeUndefined();

  oldPrompt = true;
  const duplicateContext = await next(reverse.id);
  expect(generate.mock.calls.at(-2)?.[0]).toEqual(focus(extra));
  expect(generate.mock.lastCall?.[0].recall).toBeUndefined();
  expect(await h.db.select().from(phraseRecalls)).toEqual([]);
  expect((await answer(duplicateContext.id, { skip: true })).result?.recall).toBeUndefined();
  oldPrompt = false;

  const early = await next(duplicateContext.id);
  expect(generate).toHaveBeenLastCalledWith(expect.objectContaining({ recall: { term: extra, translation: "закончить на сегодня" }, avoid: expect.arrayContaining([context]) }));
  expect(buildTranslationTaskPrompt(generate.mock.lastCall![0])).toContain("Для проверки памяти");
  expect(generate.mock.lastCall?.[0].practice).toEqual({ direction: "ru-en", difficulty: early.difficulty });
  expect(early).not.toHaveProperty("recall");
  expect(early.source).not.toContain(extra);
  check.mockResolvedValueOnce({ correct: true, fixes: [], corrected: "", natural: "", usedWord: false, verdict: "Верно." });
  const alternative = await answer(early.id, { answer: "Let's wrap it up for today." });
  expect(alternative.result).toMatchObject({ review: { correct: true }, recall: { term: extra, outcome: "alternative" } });
  expect(await answer(early.id, { skip: true })).toEqual(alternative);
  await next(early.id);
  expect(generate.mock.lastCall?.[0].recall).toBeUndefined();
  expect(await h.db.select().from(phraseRecalls)).toMatchObject([{ userId: user.id, kind: "practice", outcome: "alternative" }]);

  h.setNow(at(7 * DAY));
  app = createApp({ deps: h.deps, botToken: token });
  reusedPrompt = early.source;
  const repeatedPractice = await next();
  expect(generate.mock.calls.at(-2)?.[0].avoid).toContain(early.source);
  expect(repeatedPractice.source).not.toBe(early.source);
  expect(await h.db.select().from(phraseRecalls)).toHaveLength(1);
  reusedPrompt = undefined;
  const extraCheck = await next(repeatedPractice.id);
  expect(generate).toHaveBeenLastCalledWith(focus(extra));
  expect((await answer(extraCheck.id, { answer: "We called it a day." })).result?.recall).toEqual({ term: extra, outcome: "recalled" });
  h.setNow(at(8 * DAY));
  const regularCheck = await next(extraCheck.id);
  expect(generate).toHaveBeenLastCalledWith(focus(regular));
  expect((await answer(regularCheck.id, { skip: true })).result?.recall).toEqual({ term: regular, outcome: "shown" });
  h.setNow(at(11 * DAY));
  const retry = await next(regularCheck.id);
  expect(generate).toHaveBeenLastCalledWith(focus(regular));
  expect((await answer(retry.id, { answer: "It broke the ice." })).result?.recall?.outcome).toBe("recalled");
  expect(await h.db.select().from(phraseRecalls)).toMatchObject([
    { kind: "practice", outcome: "alternative" },
    { kind: "check", outcome: "recalled" },
    { kind: "check", outcome: "shown" },
    { kind: "retry", outcome: "recalled" },
  ]);
  expect((await payload(app.request("/api/progress", { headers }))).phraseRecall).toEqual({
    extra: { saved: 1, checked: 1, recalled: 1 },
    regular: { saved: 1, checked: 1, recalled: 0 },
  });
});
