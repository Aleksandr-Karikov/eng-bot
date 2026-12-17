import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { digestText } from "../src/bot/texts";
import { reviewLogs, combatSpends, trophies } from "../src/db/schema";
import { DEFAULT_WEEKLY_GOAL, goalProgress, setWeeklyGoal } from "../src/services/goals";
import { createRoom, getRoom, joinRoom } from "../src/services/rooms";
import { updateUser } from "../src/services/users";
import { saveWord } from "../src/services/words";
import { botHarness } from "./bot-harness";
import { makeUser } from "./helpers";

// Новосибирск = UTC+7. 2026-10-18 — воскресенье, неделя начинается в 20:00.
const nsk = (iso: string) => new Date(`${iso}+07:00`);

async function setup(db: ReturnType<typeof botHarness>["db"]) {
  const alice = await updateUser(db, (await makeUser(db, 100, "Alice")).id, { canDm: true });
  const bob = await makeUser(db, 200, "Bob");
  const room = await createRoom(db, { name: "R", createdBy: alice.id, now: nsk("2026-10-01T10:00") });
  await joinRoom(db, { roomId: room.id, userId: bob.id, now: nsk("2026-10-01T10:00"), makeCurrent: true });
  const saved = await saveWord(db, { roomId: room.id, addedBy: alice.id, draft: { term: "bank", translation: "берег", explanation: "", example: "" }, now: nsk("2026-10-01T10:00") });
  if (saved.status !== "saved") throw new Error("not saved");
  const review = async (userId: number, at: Date, n = 1) => {
    for (let i = 0; i < n; i++) await db.insert(reviewLogs).values({ userId, cardId: userId === alice.id ? 1 : 2, rating: "good", reviewedAt: at });
  };
  return { alice, bob, room, review };
}

describe("🎯 room goal for the week", () => {
  // Цель фиксированная: прошлая неделя в неё не входит (E3 — иначе прокачка сжимала бы цель,
  // E4 — иначе честные «Забыл» её раздували). Число одно и то же при любом прошлом.
  it("goal is fixed and does not depend on last week", () => {
    expect(DEFAULT_WEEKLY_GOAL).toBe(100);
  });

  it("counts this week's reviews of the room by member, against a fixed or a set goal", async () => {
    const h = botHarness();
    const { alice, bob, room, review } = await setup(h.db);
    await review(alice.id, nsk("2026-10-15T12:00"), 60);
    await review(alice.id, nsk("2026-10-19T09:00"), 3);
    await review(bob.id, nsk("2026-10-19T10:00"), 5);
    const now = nsk("2026-10-19T12:00");
    expect(await goalProgress(h.db, room, now)).toEqual({ target: 100, done: 8, auto: true, byUser: [{ name: "Bob", count: 5 }, { name: "Alice", count: 3 }] });
    await setWeeklyGoal(h.db, room.id, 8);
    const fresh = (await getRoom(h.db, room.id))!;
    expect((await goalProgress(h.db, fresh, now)).target).toBe(8);
  });

  it("counts old banked answers once, ignoring attacks and ungraded cards", async () => {
    const h = botHarness();
    const { alice, room } = await setup(h.db);
    const now = nsk("2026-10-19T10:00");
    await h.db.insert(reviewLogs).values([
      { userId: alice.id, cardId: 1, rating: "good", banked: true, damageDeci: 240, reviewedAt: now },
      { userId: alice.id, cardId: 1, rating: "easy", stage: "know", reviewedAt: now },
    ]);
    await h.db.insert(combatSpends).values({
      userId: alice.id, target: "boss", roomId: room.id, requestId: "legacy", damageDeci: 240, at: now,
    });
    expect((await goalProgress(h.db, room, now)).done).toBe(1);
  });

  it("/goal sets and shows the goal with a progress bar", async () => {
    const h = botHarness();
    await setup(h.db);
    await h.bot.handleUpdate(h.message(100, "/goal 300"));
    const text = String(h.calls.filter((c) => c.method === "sendMessage").at(-1)?.payload.text);
    expect(text).toContain("/300 ответов");
    expect(text).toContain("░░░░░░░░░░");
    await h.bot.handleUpdate(h.message(100, "/goal много"));
    expect(String(h.calls.at(-1)?.payload.text)).toContain("Формат: /goal 600");
  });

  it("the digest tells whether the goal was reached", () => {
    const goal = { target: 100, done: 120, auto: true, byUser: [] };
    expect(digestText("R", [{ name: "A", added: 0, reviews7d: 120, learned: 0, streak: 0 }], [], goal)).toContain("🎯 Цель недели: 120/100 ✅");
  });
});

describe("недельный расчёт трофеев не повторяется на каждом тике (E11)", () => {
  /**
   * `sendTrophies` зовётся в цикле напоминаний раз в минуту. До E11 `collectTrophies` на каждом вызове
   * читал всю таблицу `trophies` и считал `weekFacts` по каждой комнате — ~10 080 прогонов в неделю
   * вместо одного. Теперь комната, за которую неделя уже посчитана (`rooms.trophies_week`), пропускается
   * до всякой работы.
   */
  it("повторный тик в ту же неделю ничего не пересчитывает и не дублирует трофеи", async () => {
    const { collectTrophies } = await import("../src/services/trophies");
    const { rooms } = await import("../src/db/schema");
    const h = botHarness();
    const { alice, room } = await setup(h.db);
    await setWeeklyGoal(h.db, room.id, 1);
    await h.db.insert(reviewLogs).values({ userId: alice.id, cardId: 1, rating: "good", reviewedAt: nsk("2026-10-19T10:00") });
    const now = nsk("2026-10-25T20:00");

    // Первый тик: трофеи выданы, отметка недели поставлена.
    const first = await collectTrophies(h.db, now, { onlyFreshWeeks: true });
    expect(first.find((r) => r.user.id === alice.id)?.earned.length).toBeGreaterThan(0);
    const minted = await h.db.select().from(trophies);
    expect(minted.length).toBeGreaterThan(0);
    const [marked] = await h.db.select().from(rooms).where(eq(rooms.id, room.id));
    expect(marked.trophiesWeek).not.toBeNull();

    // Второй тик в ту же неделю: комната пропущена, новых трофеев нет.
    expect(await collectTrophies(h.db, now, { onlyFreshWeeks: true })).toEqual([]);
    // И таблица не выросла — повторной выдачи не было.
    expect(await h.db.select().from(trophies)).toHaveLength(minted.length);

    // Следующая неделя считается заново: отметка не мешает.
    const nextWeek = nsk("2026-11-01T20:00");
    await h.db.insert(reviewLogs).values({ userId: alice.id, cardId: 1, rating: "good", reviewedAt: nsk("2026-10-27T10:00") });
    expect(await collectTrophies(h.db, nextWeek, { onlyFreshWeeks: true })).not.toEqual([]);
  });

  it("бэкфилл без флага по-прежнему видит прошлые недели", async () => {
    const { collectTrophies } = await import("../src/services/trophies");
    const h = botHarness();
    const { alice, room } = await setup(h.db);
    await setWeeklyGoal(h.db, room.id, 1);
    await h.db.insert(reviewLogs).values({ userId: alice.id, cardId: 1, rating: "good", reviewedAt: nsk("2026-10-19T10:00") });
    const now = nsk("2026-10-25T20:00");
    const preview = await collectTrophies(h.db, now, { weeklyOnly: true, dryRun: true });
    expect(preview.map(row => row.user.id)).toEqual([alice.id]);
    expect(await h.db.select().from(trophies)).toHaveLength(0);
    // Скрипт бэкфилла зовёт collectTrophies БЕЗ onlyFreshWeeks: отметка его не должна касаться.
    await collectTrophies(h.db, now, { onlyFreshWeeks: true });
    // Даже после отметки недели вызов без флага пересчитывает и, если что-то не выдано, выдаёт.
    const backfill = await collectTrophies(h.db, now, { weeklyOnly: true, dryRun: true });
    expect(backfill).toEqual([]);
  });
});
