import { sign } from "@telegram-apps/init-data-node";
import { afterEach, expect, it, vi } from "vitest";
import { createApp } from "../src/app/server";
import type { AppTranslation } from "../src/app/translate";
import { cards, practiceEvents, reviewLogs, translationAttempts, translationMistakes } from "../src/db/schema";
import type { TranslationInput, TranslationReviewInput } from "../src/llm/tutor";
import { practiceProfile, personalLesson } from "../src/services/personal-practice";
import { answerCard } from "../src/services/review";
import { createRoom } from "../src/services/rooms";
import { saveWord } from "../src/services/words";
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
  const advanced = await answer(step.id, "Yes.");
  expect(advanced.result?.levelChange).toEqual({ to: 3 });
  expect(await answer(step.id, "Yes.")).toEqual(advanced);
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
  expect((await answer(another.id, "I can.")).result?.levelChange).toEqual({ to: 2 });
  const check = await next(another.id, "continue");
  expect(check.difficulty).toBe(2);
  expect(check.source).toBe("Возможно, я поеду туда завтра.");
});

it("mixes a hidden dialogue, separated contrasts and an independent lesson check with an empty dictionary", async () => {
  const { db, deps, next, answer, user, request, setNow } = await setup();
  deps.tutor.reviewSentence = vi.fn(async () => ({
    usesWord: false, appropriate: true, verdict: "", natural: "", corrected: "", fixes: [],
  }));
  expect((await request({ lesson: "practice", direction: "en-ru" })).status).toBe(400);
  let step = await next(undefined, "practice");
  expect(step.lesson).toEqual({ number: 1, total: 8, personal: true });
  expect(step.line).toContain("help");
  expect(JSON.stringify(step)).not.toContain("looking for");
  const reply = await answer(step.id, "I need a gift.");
  expect(reply.result?.review).toMatchObject({ correct: true, usedWord: false });
  expect(await answer(step.id)).toEqual(reply);
  const profile = await practiceProfile(db, user.id, T0);
  expect(profile.dialogues).toEqual({ correct: 1, total: 1 });
  expect(profile.levels.every(row => row.count === 0)).toBe(true);
  expect(reply.result?.levelChange).toBeUndefined();
  expect(await db.select().from(translationAttempts)).toHaveLength(0);
  for (let i = 2; i <= 8; i++) {
    step = await next(step.id, "continue");
    expect(step.lesson?.number).toBe(i);
    if (i === 4) expect(step.lesson?.intro?.phrase).toBe("I might");
    else expect(JSON.stringify(step)).not.toContain("I might");
    expect(JSON.stringify(step)).not.toMatch(/borrow|lend/);
    setNow(at((i - 1) * 90_000));
    const checked = await answer(step.id, i === 2 ? undefined : i === 8 ? "I might go." : "Yes.");
    if (i === 5) expect(checked.result?.contrast?.title).toBe("borrow / lend");
    else expect(checked.result?.contrast).toBeUndefined();
    if (i === 8) expect(checked.result?.summary).toMatchObject({ check: "applied", skipped: 1 });
  }
  const events = await db.select().from(practiceEvents);
  expect(events).toHaveLength(8);
  expect(events.map(e => e.outcome).slice(0, 2)).toEqual(["alternative", "shown"]);
  expect(JSON.stringify(events)).not.toContain("I need a gift");
  expect((await practiceProfile(db, user.id, at(DAY))).skills).toContainEqual({ title: "borrow / lend", hits: 0, tries: 2 });
  const upcoming = await personalLesson(db, user.id, at(DAY));
  expect(upcoming.plan?.pair.title).not.toBe("borrow / lend");
  expect(upcoming.phrase).not.toBe("I might");
  expect((await db.select().from(translationAttempts)).filter(row => row.difficulty !== null)).toHaveLength(4);
});

it("checks a mini-lesson after a day and a week only once, without the target or any hint in the task", async () => {
  const { db, deps, user, next, answer, setNow, request } = await setup();
  const scene = vi.fn(async () => ({
    situation: "У тебя задерживается поезд.", line: "Will you be here by six?", hint: "I might be",
  }));
  deps.tutor.dialogueScene = scene;
  deps.tutor.reviewSentence = async ({ answer }) => ({
    usesWord: answer.includes("might"), appropriate: true, verdict: "", natural: "", corrected: "", fixes: [],
  });
  let step = await next(undefined, "start");
  for (let i = 1; i <= 6; i++) {
    if (i > 1) step = await next(step.id, "continue");
    setNow(at(i * 100_000));
    await answer(step.id, "Yes.");
  }
  setNow(at(DAY));
  step = await next(step.id, "practice");
  expect(scene).not.toHaveBeenCalled();
  setNow(at(DAY + 10 * MIN));
  step = await next(step.id, "practice");
  expect(scene).toHaveBeenCalledWith(expect.objectContaining({ term: "I might" }));
  expect(JSON.stringify(step)).not.toContain("might");
  expect((await answer(step.id, "Maybe.")).result).toMatchObject({ delayed: "day", review: { correct: true, usedWord: false } });
  expect((await personalLesson(db, user.id, at(3 * DAY))).dialogue?.kind).toBe("dialogue");
  setNow(at(7 * DAY + 10 * MIN));
  step = await next(step.id, "practice");
  expect(step.line).toBe("Will you be here by six?");
  expect(JSON.stringify(step)).not.toContain("might");
  const checked = await answer(step.id, "I might be late.");
  expect(checked.result?.delayed).toBe("week");
  expect(await answer(step.id)).toEqual(checked);
  expect((await practiceProfile(db, user.id, deps.now())).week).toEqual({ trained: 1, hits: 1, checked: 1, perTen: 1 });
  expect((await personalLesson(db, user.id, at(10 * DAY))).dialogue?.kind).toBe("dialogue");
  expect((await (await request({ direction: "ru-en", lesson: "practice" }, 200)).json()).exercise.line).toContain("help");
  expect(scene).toHaveBeenCalledTimes(2);
});

it("rejects leaked scenes and never turns a skipped weekly check into a hit", async () => {
  const { db, deps, user, next, answer, setNow } = await setup();
  const intro = await next(undefined, "start");
  await answer(intro.id);
  setNow(at(8 * DAY));
  deps.tutor.dialogueScene = async () => ({ situation: "На работе", line: "I might stay. You?", hint: "" });
  const safe = await next(intro.id, "practice");
  expect(safe.line).toBeUndefined();
  expect(JSON.stringify(safe)).not.toContain("might");
  deps.tutor.dialogueScene = async () => ({ situation: "Дорога перекрыта", line: "Are you coming?", hint: "" });
  const blind = await next(safe.id, "practice");
  expect((await answer(blind.id)).result?.delayed).toBe("week");
  expect((await practiceProfile(db, user.id, deps.now())).week).toEqual({ trained: 1, checked: 1, hits: 0, perTen: null });
});

it("promotes a recognised word through production and a delayed dialogue without changing card scheduling", async () => {
  const { db, deps, user, next, answer, setNow } = await setup();
  const room = await createRoom(db, { name: "R", createdBy: user.id, now: T0 });
  await saveWord(db, { roomId: room.id, addedBy: user.id, now: T0, draft: {
    term: "deadline", translation: "срок", explanation: "", example: "Meet a deadline.", mnemonic: "Срок",
  } });
  const [card] = await db.select().from(cards);
  await answerCard(db, { userId: user.id, cardId: card.id, expectedReps: 0, now: T0, answer: "good", stage: "app_en_ru" });
  const levels = async () => (await practiceProfile(db, user.id, deps.now())).levels.map(l => l.count);
  expect(await levels()).toEqual([1, 0, 0, 0]);
  deps.tutor.translationTask = async ({ recall }) => recall
    ? { ru: "Когда срок сдачи?", en: "When is the deadline?", word: "", topic: "" }
    : { ru: "Как дела?", en: "How are you?", word: "", topic: "" };
  deps.tutor.reviewTranslation = async () => ({ correct: true, usedWord: true, fixes: [], natural: "", verdict: "", corrected: "" });
  let step = await next(undefined, "practice");
  for (let i = 1; i <= 6; i++) {
    await answer(step.id);
    step = await next(step.id, "continue");
  }
  expect(step.source).toBe("Когда срок сдачи?");
  expect(JSON.stringify(step)).not.toContain("deadline");
  await answer(step.id, "When is the deadline?");
  expect(await levels()).toEqual([0, 0, 1, 0]);
  deps.tutor.dialogueScene = async ({ term }) => ({ situation: "На работе", line: term === "deadline" ? "What's the rush?" : "Are you coming?", hint: term });
  deps.tutor.reviewSentence = async () => ({ usesWord: true, verdict: "", natural: "", corrected: "", fixes: [] });
  setNow(at(DAY));
  step = await next(step.id, "practice");
  for (let i = 0; i < 6 && step.line !== "What's the rush?"; i++) {
    await answer(step.id);
    step = await next(step.id, "continue");
  }
  expect(step.line).toBe("What's the rush?");
  expect(JSON.stringify(step)).not.toContain("deadline");
  await answer(step.id, "The deadline is today.");
  expect(await levels()).toEqual([0, 0, 0, 1]);
  const growth = async (ms: number) => (await practiceProfile(db, user.id, at(ms))).growth;
  expect(await growth(DAY)).toEqual({ added: 1, promoted: 0, examples: [] });
  expect(await growth(8 * DAY)).toEqual({
    added: 0, promoted: 1, examples: [{ term: "deadline", from: 3, to: 4 }],
  });
  expect(await growth(8 * DAY + 1)).toEqual({ added: 0, promoted: 0, examples: [] });
  expect(await db.select().from(reviewLogs)).toHaveLength(1);
});

it("focuses the review slot on the most frequent due issue and reports progress per topic", async () => {
  const { db, user, next, answer, generate } = await setup();
  const topics = ["артикли", "времена", "времена", "времена"];
  await db.insert(translationMistakes).values(topics.map((category, i) => ({
    userId: user.id, direction: "ru-en" as const, key: String(i), category, source: "Вчера.",
    wrong: "go", right: "went", dueAt: T0, streak: i === 3 ? 3 : 0,
  })));
  const profile = await practiceProfile(db, user.id, T0);
  expect(profile.errors[0]).toEqual({ category: "времена", total: 3, remaining: 2 });
  const start = await next(undefined, "practice");
  await answer(start.id);
  const first = await next(start.id, "continue");
  await answer(first.id);
  await next(first.id, "continue");
  expect(generate.mock.lastCall?.[0].mistake?.category).toBe("времена");
});
