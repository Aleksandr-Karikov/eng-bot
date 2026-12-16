import { sign } from "@telegram-apps/init-data-node";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { createApp } from "../src/app/server";
import { appQueue } from "../src/app/api";
import { cards, reviewLogs } from "../src/db/schema";
import { ALL_PARTS } from "../src/services/card-view";
import { recallProfile, type RecallMethod } from "../src/services/recall-methods";
import { createRoom, joinRoom } from "../src/services/rooms";
import { updateUser } from "../src/services/users";
import { saveWord } from "../src/services/words";
import { recallCues } from "../app/src/recallPractice";
import { botHarness } from "./bot-harness";
import { at, DAY, HOUR, makeUser, MIN, T0 } from "./helpers";

async function setup(size = 1) {
  const h = botHarness();
  const { db } = h;
  h.setNow(T0);
  const user = await updateUser(db, (await makeUser(db, 100)).id, { timezone: "Asia/Novosibirsk", shareProgress: true });
  const room = await createRoom(db, { name: "R", createdBy: user.id, now: T0 });
  for (let i = 0; i < size; i++) {
    await saveWord(db, { roomId: room.id, addedBy: user.id, now: T0,
      draft: { term: "term" + i, translation: "слово", explanation: "", example: "A term.", mnemonic: "Образ" } });
  }
  const friend = await makeUser(db, 200);
  await joinRoom(db, { roomId: room.id, userId: friend.id, now: T0, makeCurrent: true });
  const token = "123:test-token";
  const api = createApp({ deps: h.deps, botToken: token });
  const request = (path: string, body?: object, id = 100) => api.request("/api/" + path, {
    method: body ? "POST" : "GET",
    headers: { authorization: `tma ${sign({ user: { id, first_name: "Test" } }, token, T0)}`, "content-type": "application/json" },
    body: body && JSON.stringify(body),
  });
  const own = await db.select().from(cards).where(eq(cards.userId, user.id));
  const add = (i: number, when: number, rating = "good", stage = "app_ru_en", method?: RecallMethod, seconds = 10) =>
    db.insert(reviewLogs).values({ userId: user.id, cardId: own[i].id, reviewedAt: at(when), rating, stage,
      ...(method ? { recallAt: at(when + MIN), recallSeconds: seconds, recallMethod: method } : {}) });
  const profile = (ms = DAY * 2) => recallProfile(db, user, at(ms));
  return { h, user, db, own, request, add, profile };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(T0);
});
afterEach(() => vi.useRealTimers());

describe("личный подбор упражнений", () => {
  it("связывает завершённую тренировку с одним ответом владельца, переживает дубли и отмену", async () => {
    const { h, db, own, request, profile } = await setup();
    const cardId = own[0].id;
    const swipe = { cardId, reps: 0, stage: "en_ru", answer: "again", trackRecall: true };
    const { recallKey } = await (await request("answer", swipe)).json();
    expect(recallKey).toEqual(expect.any(String));
    const input = { cardId, key: recallKey, method: "example", seconds: 15 };
    const send = (params = {}, id = 100) => request("recall-practice", { ...input, ...params }, id);
    expect((await send({ seconds: 0 })).status).toBe(400);
    expect((await send({ seconds: 121 })).status).toBe(400);
    expect((await send({ method: "random" })).status).toBe(400);
    await send({}, 200);
    await send({ cardId: 999 });
    expect(await profile()).toBeUndefined();
    await request("undo", { cardId });
    const retry = await (await request("answer", swipe)).json();
    await send();
    expect(await profile()).toBeUndefined();
    h.setNow(at(MIN));
    await send({ key: retry.recallKey });
    await send({ key: retry.recallKey, seconds: 2, method: "own" });
    expect(await db.select().from(reviewLogs)).toMatchObject([{ recallKey: null, recallMethod: "example", recallSeconds: 15 }]);
    expect((await profile())?.stats).toEqual([]);
    h.setNow(at(DAY));
    await request("answer", { ...swipe, reps: 1, answer: "good" });
    expect((await profile())?.stats).toEqual([{ method: "example", seconds: 15, checked: 1, remembered: 1 }]);
    await request("undo", { cardId });
    expect((await profile())?.stats).toEqual([]);
  });

  it("учитывает только ближайший ответ на следующий местный день, включая неудачу", async () => {
    const { add, profile } = await setup(6);
    for (let i = 0; i < 6; i++) await add(i, 0, "again", "app_en_ru", "mnemonic");
    await add(0, 7 * HOUR); // тот же день
    await add(0, DAY);
    await add(1, 8 * HOUR, "again", "ru_en"); // местная полночь
    await add(1, DAY);
    await add(2, 2 * DAY);
    await add(3, DAY, "good", "app_cloze");
    await add(3, DAY + HOUR);
    await add(4, DAY, "good", "know");
    await add(5, 6 * HOUR, "again", "app_en_ru", "context");
    await add(5, 9 * HOUR); // граница даты без длинной паузы
    expect((await profile())?.stats).toEqual([{ method: "mnemonic", checked: 1, remembered: 0, seconds: 10 }]);
    expect(await profile(63 * DAY)).toBeUndefined();
  });

  it("не выбирает фаворита при близкой скорости и при редких успехах", async () => {
    const { add, profile, db } = await setup(8);
    for (let i = 0; i < 8; i++) {
      await add(i, 0, "again", "app_en_ru", i < 4 ? "own" : "example", i < 4 ? 10 : 11);
      await add(i, DAY);
    }
    expect((await profile())?.preferred).toBeUndefined();
    await db.update(reviewLogs).set({ rating: "again" });
    await db.update(reviewLogs).set({ recallSeconds: 100 }).where(eq(reviewLogs.recallMethod, "example"));
    expect((await profile())?.preferred).toBeUndefined();
  });

  it("сравнивает время при равном числе успехов, сохраняет альтернативы и не отдаёт данные другу", async () => {
    const { add, db, h, user, profile, request } = await setup(8);
    for (let i = 0; i < 8; i++) {
      await add(i, 0, "again", "app_en_ru", i < 4 ? "example" : "mnemonic", i < 4 ? 8 : 20);
      if (i < 7) await add(i, DAY);
    }
    expect((await profile())?.preferred).toBeUndefined();
    await add(7, DAY);
    // Вторая пара того же слова не увеличивает выборку.
    await add(0, 2 * DAY, "again", "app_en_ru", "example", 8);
    await add(0, 3 * DAY);
    h.setNow(at(3 * DAY));
    const me = await (await request("me")).json();
    expect(me.recallPreference).toBe("example");
    const report = await (await request("progress")).json();
    expect(report.methods.stats).toContainEqual({ method: "example", checked: 4, remembered: 4, seconds: 32 });
    const shared = await request("progress/friends/" + user.id, undefined, 200);
    expect(shared.status).toBe(200);
    expect(await shared.json()).not.toHaveProperty("methods");
    expect(await recallProfile(db, { ...user, id: user.id + 1 }, at(3 * DAY))).toBeUndefined();
    const [card] = await appQueue(h.deps, user);
    if (card.kind !== "card") throw new Error("expected card");
    expect(recallCues(card, ALL_PARTS, me.recallPreference, 0.74)[0].method).toBe("example");
    expect(recallCues(card, ALL_PARTS, me.recallPreference, 0.99)[0].method).toBe("own");
    expect(recallCues(card, ALL_PARTS, undefined, 0.4)[0].method).toBe("example");
    expect(recallCues(card, { ...ALL_PARTS, example: false }, me.recallPreference).map((c) => c.method)).not.toContain("example");
    expect(recallCues(card, ALL_PARTS, me.recallPreference).map((c) => c.method)).toContain("own");
  });
});
