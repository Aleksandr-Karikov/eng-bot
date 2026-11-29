import { sign } from "@telegram-apps/init-data-node";
import { afterEach, expect, it, vi } from "vitest";
import { createApp } from "../src/app/server";
import { parseAssessmentFeedback } from "../src/llm/tutor";
import { botHarness } from "./bot-harness";
import { makeUser, T0 } from "./helpers";

afterEach(() => vi.useRealTimers());

it("scores the diagnostic privately, serves audio and preserves scores when the model is down", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(T0);
  const h = botHarness();
  await makeUser(h.db, 100);
  const token = "123:test-token";
  const headers = {
    authorization: `tma ${sign({ user: { id: 100, first_name: "User" } }, token, T0)}`,
    "content-type": "application/json",
  };
  const audio = vi.fn(async () => Buffer.from("test-audio"));
  h.deps.speech.synthesize = audio;
  const assessment = vi.fn()
    .mockRejectedValueOnce(new Error("test failure"))
    .mockResolvedValue(parseAssessmentFeedback(JSON.stringify({
      scores: { task: 2, coherence: 2, grammar: 1, vocabulary: 2 },
      summary: "Смысл передан, проверь формы глагола.",
      examples: [
        { quote: "I arrive late", suggestion: "I'll arrive late", reason: "Событие ещё впереди." },
        { quote: "Missing from answer", suggestion: "Made up", reason: "Убрать." },
      ],
      next: ["Напиши сообщение о переносе поездки."],
    })));
  h.deps.tutor.assessmentFeedback = assessment;
  const app = createApp({ deps: h.deps, botToken: token });
  const get = (path: string) => app.request(path, { headers });
  const post = (body: object) => app.request("/api/assessment", { method: "POST", headers, body: JSON.stringify(body) });
  expect((await app.request("/api/assessment")).status).toBe(401);
  const data = await (await get("/api/assessment")).json();
  expect(data.questions).toHaveLength(20);
  expect(data.writing).toHaveLength(2);
  expect(data.questions.filter(({ listening }: { listening: boolean }) => listening)).toHaveLength(5);
  for (const question of data.questions) {
    expect(question).not.toHaveProperty("correct");
    expect(question).not.toHaveProperty("audio");
    expect(question).not.toHaveProperty("level");
  }
  const sound = await get("/api/assessment/audio/l1?v=1");
  expect(sound.headers.get("content-type")).toBe("audio/mp4");
  expect(await sound.text()).toBe("test-audio");
  expect((await get("/api/assessment/audio/l1")).status).toBe(200);
  expect((await get("/api/assessment/audio/g1")).status).toBe(404);
  expect(audio).toHaveBeenCalledOnce();
  expect((await post({ answers: [0], writing: [] })).status).toBe(400);
  expect(assessment).not.toHaveBeenCalled();
  const answers = [3, 0, 2, 1, 2, 1, 0, 1, 2, 1, 0, 3, 1, 2, 0, 1, 3, 0, 2, 1];
  const gaps = [...answers];
  gaps[0] = 0;
  gaps[5] = 0;
  expect(await (await post({ answers: gaps, writing: ["", ""] })).json()).toMatchObject({
    band: null, writing: null, focus: [
      { skill: "Грамматика", answer: "is", expected: "are" },
      { skill: "Лексика", answer: "cup", expected: "window" },
    ],
  });
  const response = { answers, writing: ["I arrive late because my train is delayed.", ""] };
  const fallback = await (await post(response)).json();
  expect(fallback).toMatchObject({ band: "C1", writing: null, writingError: expect.any(String) });
  const complete = await (await post(response)).json();
  expect(complete.skills.every(({ correct, total }: { correct: number; total: number }) => correct === total)).toBe(true);
  expect(complete.writing).toMatchObject({ scores: { grammar: 1 }, examples: [{ quote: "I arrive late" }] });
  expect(assessment).toHaveBeenLastCalledWith(expect.objectContaining({ samples: [
    { prompt: expect.any(String), answer: response.writing[0] },
  ] }));
});
