import { describe, expect, it, vi } from "vitest";
import { reviewLogs, rooms, words } from "../src/db/schema";
import { startReminderLoop } from "../src/reminder-loop";
import { createRoom } from "../src/services/rooms";
import { updateUser } from "../src/services/users";
import { saveWord } from "../src/services/words";
import { botHarness } from "./bot-harness";
import { at, DAY, HOUR, makeUser, T0 } from "./helpers";

describe("тихая группа", () => {
  it("молчит утром и вечером воскресенья, личный отчёт сохраняется", async () => {
    const { db } = botHarness();
    const user = await updateUser(db, (await makeUser(db, 100)).id,
      { canDm: true, timezone: "Asia/Novosibirsk", weeklyReport: true });
    const room = await createRoom(db, { name: "R", createdBy: user.id, now: T0, telegramChatId: -500 });
    for (const term of ["red", "green", "blue"]) {
      await saveWord(db, { roomId: room.id, addedBy: user.id, now: T0, draft: { term, translation: "цвет", explanation: "", example: "" } });
    }
    await db.insert(reviewLogs).values({ userId: user.id, cardId: 1, reviewedAt: T0, rating: "good" });
    const notifier = { dm: vi.fn(async () => true), group: vi.fn(async () => true) };
    const story = vi.fn(async () => true);
    let now = at(3 * DAY - 6 * HOUR); // Воскресенье, 10:00 в Новосибирске.
    const deps = { db, now: () => now, notifier, story };
    vi.useFakeTimers();
    const stop = startReminderLoop(deps);
    try {
      await vi.advanceTimersByTimeAsync(0);
      now = at(3 * DAY + 4 * HOUR);
      await vi.advanceTimersByTimeAsync(120_000);
      expect(notifier.group).not.toHaveBeenCalled();
      expect(story).not.toHaveBeenCalled();
      expect(notifier.dm).toHaveBeenCalledWith(expect.objectContaining({ id: user.id }), expect.stringContaining("Твоя неделя"), expect.anything());
      expect(notifier.dm).not.toHaveBeenCalledWith(expect.anything(), expect.stringContaining("Итоги недели"), expect.anything());
      expect(await db.select().from(rooms)).toMatchObject([{ lastWordOfDayDate: null, lastDigestDate: null }]);
      expect((await db.select().from(words)).every((word) => !word.featuredAt)).toBe(true);
    } finally {
      stop();
      vi.useRealTimers();
    }
  });

  it("справка и пояс комнаты не обещают групповые рассылки", async () => {
    const h = botHarness();
    const user = await makeUser(h.db, 100);
    await createRoom(h.db, { name: "R", createdBy: user.id, now: T0 });
    for (const command of ["/help", "/roomtz"]) await h.bot.handleUpdate(h.message(100, command));
    const text = h.calls.filter((call) => call.method === "sendMessage").map((call) => call.payload.text).join("\n");
    expect(text).toContain("/story");
    expect(text).toContain("Пояс комнаты");
    expect(text).not.toMatch(/слово дня|итоги недели в группе/iu);
  });
});
