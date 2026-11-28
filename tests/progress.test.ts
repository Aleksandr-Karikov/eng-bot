import { sign } from "@telegram-apps/init-data-node";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app/server";
import { cards, reviewLogs } from "../src/db/schema";
import { KNOW_STAGE } from "../src/services/goals";
import { recordDrillAnswer, recordMistakes } from "../src/services/mistakes";
import { progressReport } from "../src/services/progress";
import { answerCard } from "../src/services/review";
import { createRoom, ensurePersonalRoom, joinRoom } from "../src/services/rooms";
import { recordStudyActivity } from "../src/services/study-activities";
import { recordTranslationAttempt } from "../src/services/translate";
import { updateUser } from "../src/services/users";
import { saveWord } from "../src/services/words";
import { localParts } from "../src/time";
import { botHarness } from "./bot-harness";
import { at, DAY, T0, makeUser } from "./helpers";

describe("📊 progress", () => {
  it("counts today's answers, a forecast without new words, the goal and open mistake topics", async () => {
    const h = botHarness();
    const user = await updateUser(h.db, (await makeUser(h.db, 100)).id, { canDm: true, modeBoss: false });
    const room = await createRoom(h.db, { name: "R", createdBy: user.id, now: T0 });
    for (const term of ["bank", "river", "tree"]) await saveWord(h.db, { roomId: room.id, addedBy: user.id, draft: { term, translation: term, explanation: "", example: "" }, now: T0 });
    const [first, second] = await h.db.select().from(cards);
    await answerCard(h.db, { userId: user.id, cardId: first.id, expectedReps: 0, answer: "good", now: T0 });
    await answerCard(h.db, { userId: user.id, cardId: second.id, expectedReps: 0, answer: "again", now: T0 });
    await recordMistakes(h.db, user.id, [{ wrong: "a", right: "the", category: "артикли" }, { wrong: "on", right: "in", category: "предлоги" }, { wrong: "an", right: "the", category: "артикли" }], T0);
    await recordDrillAnswer(h.db, user.id, "артикли", true, new Date(T0.getTime() + 1000));

    const r = await progressReport(h.db, user, room, new Date(T0.getTime() + 60_000));
    expect(r.calendar).toHaveLength(84);
    expect(r.calendar.at(-1)).toEqual({ date: localParts(user.timezone, T0).date, count: 2 });
    expect(r.started7d).toBe(2);
    expect(r.activeLearning).toBe(2);
    expect(r.forecast).toHaveLength(7);
    // Ответили на две карточки — в прогнозе только они, третья (новая) не считается.
    expect(r.forecast.reduce((a, d) => a + d.count, 0)).toBe(2);
    // Личный режим выключен, поэтому «Помню» и «Забыл» дают 2 + 1 HP цели комнаты.
    expect(r.goal).toMatchObject({ room: "R", done: 3 });
    expect(r.topics).toEqual([
      { category: "артикли", count: 2, streak: 1 },
      { category: "предлоги", count: 1, streak: 0 },
    ]);
    expect(r.resolveStreak).toBe(3);
  });

  it("groups attempts by local day and counts only first study of each word", async () => {
    const h = botHarness();
    const user = await makeUser(h.db, 100);
    const room = await ensurePersonalRoom(h.db, user.id, T0);
    for (const term of ["bank", "tree", "river"]) await saveWord(h.db, {
      roomId: room.id, addedBy: user.id, draft: { term, translation: term, explanation: "", example: "" }, now: T0,
    });
    const [old, fresh, known] = await h.db.select().from(cards);
    const midnight = 8 * 60 * 60_000; // 17:00 UTC, 00:00 в Новосибирске.
    const log = (cardId: number, reviewedAt: Date, stage = "en_ru") => ({
      cardId, userId: user.id, rating: "good", reviewedAt, stage,
    });
    await h.db.insert(reviewLogs).values([
      log(old.id, at(-14 * DAY)), log(old.id, T0),
      log(fresh.id, T0), log(fresh.id, at(midnight)),
      log(known.id, T0, KNOW_STAGE), log(known.id, at(midnight)),
    ]);
    await recordTranslationAttempt(h.db, user.id, true, at(midnight - 1));
    await recordTranslationAttempt(h.db, user.id, false, at(midnight));
    await recordTranslationAttempt(h.db, user.id, true, at(-7 * DAY));
    await recordStudyActivity(h.db, user, at(-14 * DAY), "translate", "legacy translation", 0);
    await recordStudyActivity(h.db, user, at(-28 * DAY), "translate", "outside window", 0);
    await recordStudyActivity(h.db, user, T0, "translate", "current translation", 0);
    await recordStudyActivity(h.db, user, T0, "explain", "bank", 2);
    await recordStudyActivity(h.db, user, T0, "explain", "bank", 2);
    await recordStudyActivity(h.db, user, T0, "grammar", "7", 2);
    await recordStudyActivity(h.db, user, T0, "daily", "cards", 10);
    const { week, activity, practice } = await progressReport(h.db, user, room, at(midnight));
    expect(week).toHaveLength(7);
    expect(week[0]).toEqual({ date: "2026-10-10", reviews: 0, started: 0, attempts: 0, correct: 0 });
    expect(week.slice(-2)).toEqual([
      { date: "2026-10-15", reviews: 3, started: 1, attempts: 1, correct: 1 },
      { date: "2026-10-16", reviews: 2, started: 0, attempts: 1, correct: 0 },
    ]);
    expect(activity).toHaveLength(28);
    expect(activity[0]).toEqual({ date: "2026-09-19", reviews: 0, started: 0, attempts: 0, correct: 0, credited: 0 });
    expect(activity.find(({ date }) => date === "2026-10-01"))
      .toMatchObject({ reviews: 1, started: 1, attempts: 0, correct: 0, credited: 1 });
    expect(activity.at(-2)).toMatchObject({ attempts: 1, correct: 1, credited: 1 });
    expect(activity.reduce((sum, day) => sum + day.credited, 0)).toBe(2);
    expect(practice.at(-2)).toEqual({ date: "2026-10-15", explained: 1, grammar: 1 });
    expect(practice.at(-1)).toEqual({ date: "2026-10-16", explained: 0, grammar: 0 });
  });

  it("serves only opted-in shared-room friends and removes access when sharing is turned off", async () => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(T0.getTime());
    try {
      const h = botHarness();
      const viewer = await makeUser(h.db, 100);
      const friend = await makeUser(h.db, 200, "Друг");
      const outsider = await updateUser(h.db, (await makeUser(h.db, 300)).id, { shareProgress: true });
      for (const name of ["R1", "R2"]) {
        const room = await createRoom(h.db, { name, createdBy: viewer.id, now: T0 });
        await joinRoom(h.db, { roomId: room.id, userId: friend.id, now: T0, makeCurrent: false });
      }
      const personal = await ensurePersonalRoom(h.db, viewer.id, T0);
      // Даже ошибочная запись в списке участников личного словаря не даёт права на сводку.
      await joinRoom(h.db, { roomId: personal.id, userId: outsider.id, now: T0, makeCurrent: false });
      await recordTranslationAttempt(h.db, friend.id, true, T0);
      await recordStudyActivity(h.db, friend, T0, "translate", "some sentence", 0);
      await recordStudyActivity(h.db, friend, T0, "explain", "some word", 2);
      const botToken = "123:test-token";
      const app = createApp({ deps: h.deps, botToken });
      const headers = (telegramId: number) => ({
        authorization: `tma ${sign({ user: { id: telegramId, first_name: "User" } }, botToken, T0)}`,
        "content-type": "application/json",
      });
      const own = async () => (await app.request("/api/progress", { headers: headers(viewer.telegramId) })).json();
      const detail = (id: number) => app.request(`/api/progress/friends/${id}`, { headers: headers(viewer.telegramId) });
      const share = (shareProgress: boolean | string) => app.request("/api/progress/share", {
        method: "POST", headers: headers(friend.telegramId), body: JSON.stringify({ shareProgress, userId: viewer.id }),
      });
      expect(await own()).toMatchObject({ friends: [], shareProgress: false });
      expect((await detail(friend.id)).status).toBe(404);
      expect((await share("true")).status).toBe(400);
      expect((await share(true)).status).toBe(200);
      expect(await own()).toMatchObject({ friends: [{ id: friend.id, name: "Друг" }], shareProgress: false });
      expect((await detail(outsider.id)).status).toBe(404);
      const visible = await detail(friend.id);
      expect(visible.headers.get("cache-control")).toBe("no-store");
      const report = await visible.json();
      expect(Object.keys(report).sort()).toEqual(["activity", "calendar", "id", "name", "ok", "week"]);
      expect(report.week.at(-1)).toMatchObject({ attempts: 1, correct: 1 });
      expect(report.activity.at(-1)).toEqual({
        date: "2026-10-15", reviews: 0, started: 0, attempts: 1, correct: 1, credited: 1,
      });
      expect((await share(false)).status).toBe(200);
      expect((await detail(friend.id)).status).toBe(404);
      expect(await own()).toMatchObject({ friends: [] });
    } finally {
      clock.mockRestore();
    }
  });
});
