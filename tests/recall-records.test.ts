import { sign } from "@telegram-apps/init-data-node";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app/server";
import { cards, reviewLogs } from "../src/db/schema";
import { sendReminders } from "../src/reminder-loop";
import { practiceProfile } from "../src/services/personal-practice";
import { recallChallenges, recallSummary } from "../src/services/recall-records";
import { recordAnswer } from "../src/services/review";
import { createRoom } from "../src/services/rooms";
import { updateUser } from "../src/services/users";
import { saveWord } from "../src/services/words";
import { botHarness } from "./bot-harness";
import { at, DAY, HOUR, makeUser, T0 } from "./helpers";

async function setup() {
  const h = botHarness();
  const { db } = h;
  const user = await updateUser(db, (await makeUser(db, 100)).id, { canDm: true, reminderTime: "14:00" });
  const room = await createRoom(db, { name: "R", createdBy: user.id, now: T0 });
  await saveWord(db, { roomId: room.id, addedBy: user.id, now: T0,
    draft: { term: "R&D", translation: "разработка", explanation: "", example: "" } });
  const [card] = await db.select().from(cards);
  const base = { userId: user.id, cardId: card.id };
  const log = (ms: number, rating = "good", stage?: string) =>
    db.insert(reviewLogs).values({ ...base, reviewedAt: at(ms), rating, stage });
  const answer = (ms: number, expectedReps: number) =>
    recordAnswer(db, { ...base, now: at(ms), expectedReps, answer: "good" });
  return { h, db, user, card, log, answer };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(T0);
});
afterEach(() => vi.useRealTimers());

describe("личные рекорды на повторении", () => {
  it("считает рост по лучшим успешным ответам до и после границы недели", async () => {
    const { db, user, log } = await setup();
    await log(0, "good", "app_en_ru");
    await log(2 * DAY, "again", "app_sentence");
    await log(5 * DAY, "good", "app_ru_en");
    expect((await practiceProfile(db, user.id, at(8 * DAY))).growth).toEqual({
      added: 0, promoted: 1, examples: [{ term: "R&D", from: 1, to: 2 }],
    });
  });

  it("от напоминания до результата в Mini App и боте, повтор запроса и отмена", async () => {
    const { h, db, user, card, answer } = await setup();
    await answer(0, 0);
    await answer(4 * DAY, 1);
    const now = at(16 * DAY);
    h.setNow(now);
    await db.update(cards).set({ due: now });
    const dm = vi.fn(async () => true);
    const deps = { db, now: () => now, notifier: { dm }, appUrl: "https://example.test/app?v=2" };
    expect(await sendReminders(deps)).toBe(1);
    expect(await sendReminders(deps)).toBe(0);
    expect(dm).toHaveBeenCalledWith(expect.objectContaining({ id: user.id }),
      expect.stringContaining("Вспомнишь слово спустя 12 дней?</b> Твой рекорд для него — 4 дня."),
      expect.objectContaining({ reply_markup: expect.objectContaining({
        inline_keyboard: [[expect.objectContaining({ callback_data: expect.any(String) })],
          [expect.objectContaining({ web_app: { url: "https://example.test/app/?v=2&tab=reviews" } })]],
      }) }));
    expect(dm).not.toHaveBeenCalledWith(expect.anything(), expect.stringMatching(/R(&amp;|&)D|разработка/), expect.anything());
    await h.bot.handleUpdate(h.message(100, "/learn"));
    expect(h.calls.some(({ payload }) => String(payload.text).includes("Вспомнишь слово спустя 12 дней?"))).toBe(true);
    const token = "123:test-token";
    const app = createApp({ deps: h.deps, botToken: token });
    const headers = { authorization: `tma ${sign({ user: { id: 100, first_name: "Test" } }, token, T0)}`, "content-type": "application/json" };
    const get = async (path: string) => (await app.request(path, { headers })).json();
    const post = (path: string, body: object) => app.request(path, { method: "POST", headers, body: JSON.stringify(body) });
    const queue = "/api/queue?mode=reviews";
    expect((await get("/api/queue?mode=hard")).cards[0]).not.toHaveProperty("challenge");
    // Итог короткой серии показывает рекорды, даже если на сегодня остались повторения.
    expect(await get(queue + "&summary=1")).toMatchObject({ cards: [], recall: { today: 0 } });
    const [{ challenge, reps }] = (await get(queue)).cards;
    expect(challenge).toEqual({ days: 12, previous: 4 });
    const body = { cardId: card.id, reps, answer: "good" };
    expect(await (await post("/api/answer", { ...body, practice: true })).json()).toMatchObject({ result: "practice" });
    expect((await get("/api/progress")).recall.today).toBe(0);
    expect(await (await post("/api/answer", body)).json()).toMatchObject({ result: "ok" });
    expect(await (await post("/api/answer", body)).json()).toMatchObject({ result: "stale" });
    const result = await get(queue);
    expect(result.cards).toEqual([]);
    expect(result.recall).toEqual({ today: 1, highlights: [{ term: "R&D", days: 12, previous: 4 }],
      milestones: [{ days: 1, total: 1, added: 0 }, { days: 7, total: 1, added: 1 }, { days: 30, total: 0, added: 0 }] });
    expect((await get("/api/progress")).recall).toEqual(result.recall);
    expect((await get("/api/today")).recall).toEqual(result.recall);
    await h.bot.handleUpdate(h.message(100, "/learn"));
    expect(h.calls.some(({ payload }) => String(payload.text).includes("<b>R&amp;D</b> — вспомнил спустя 12 дней"))).toBe(true);
    expect((await post("/api/undo", body)).status).toBe(200);
    expect((await get(queue)).cards[0].challenge).toEqual(challenge);
    expect((await get("/api/progress")).recall).toMatchObject({ today: 0, highlights: [] });
    expect((await get("/api/today")).recall).toMatchObject({ today: 0, highlights: [] });
  });

  it("не даёт рекорд за знакомство, быстрый повтор после провала или чужую карточку", async () => {
    const { db, user, card, log } = await setup();
    await log(0, "easy", "know");
    await log(10 * DAY);
    await log(40 * DAY, "again");
    await log(40 * DAY + 60_000);
    expect(await recallSummary(db, user, at(41 * DAY))).toBeUndefined();
    expect((await recallChallenges(db, user.id, at(41 * DAY), [card.id])).size).toBe(0);
    await log(71 * DAY, "easy");
    const other = await makeUser(db, 200);
    expect(await recallSummary(db, other, at(75 * DAY))).toBeUndefined();
    expect((await recallChallenges(db, other.id, at(110 * DAY), [card.id])).size).toBe(0);
    expect((await recallSummary(db, user, at(71 * DAY)))?.milestones[2]).toEqual({ days: 30, total: 1, added: 1 });
  });

  it("сверяет полные сутки, не выдаёт повторный рекорд за равный интервал и меняет день в местную полночь", async () => {
    const { db, user, card, log } = await setup();
    await log(0);
    await log(7 * DAY);
    expect((await recallSummary(db, user, at(7 * DAY + 8 * HOUR - 1)))?.today).toBe(1);
    expect((await recallSummary(db, user, at(7 * DAY + 8 * HOUR)))?.today).toBe(0);
    expect((await recallChallenges(db, user.id, at(15 * DAY - 1), [card.id])).size).toBe(0);
    await log(15 * DAY - 1);
    expect((await recallSummary(db, user, at(15 * DAY)))?.today).toBe(0);
  });
});
