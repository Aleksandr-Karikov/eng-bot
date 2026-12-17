import { describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import type { AddressInfo } from "node:net";
import { startCaptureServer } from "../src/capture/server";
import { sign } from "@telegram-apps/init-data-node";
import type { AppItem } from "../src/app/api";
import { cards, reviewLogs, words } from "../src/db/schema";
import { createApp } from "../src/app/server";
import { saveCloze } from "../src/services/cloze";
import { createRoom, joinRoom } from "../src/services/rooms";
import { getUser } from "../src/services/users";
import { quotaUsed, QUOTAS } from "../src/services/limits";
import { getWord } from "../src/services/words";
import { updateUser } from "../src/services/users";
import { saveWord } from "../src/services/words";
import { botHarness } from "./bot-harness";
import { at, DAY, T0, makeUser } from "./helpers";

const TOKEN = "123:test-token";

const joinRoomFor = (h: ReturnType<typeof botHarness>, roomId: number, userId: number) => joinRoom(h.db, { roomId, userId, now: T0, makeCurrent: true });

async function setup() {
  const h = botHarness();
  const user = await updateUser(h.db, (await makeUser(h.db, 100)).id, { canDm: true });
  const room = await createRoom(h.db, { name: "R", createdBy: user.id, now: T0 });
  await saveWord(h.db, { roomId: room.id, addedBy: user.id, draft: { term: "bank", translation: "берег", explanation: "", example: "", usefulness: 3 }, now: T0 });
  const app = createApp({ deps: h.deps, botToken: TOKEN });
  const auth = { authorization: `tma ${sign({ user: { id: 100, first_name: "User100" } }, TOKEN, new Date())}` };
  return { h, app, auth };
}

describe("📚 Mini App API", () => {
  it("knows the user only by Telegram's signed init data", async () => {
    const { app, auth } = await setup();
    expect((await app.request("/api/me")).status).toBe(401);
    expect((await app.request("/api/today")).status).toBe(401);
    const forged = `tma ${sign({ user: { id: 100, first_name: "X" } }, "999:other", new Date())}`;
    expect((await app.request("/api/me", { headers: { authorization: forged } })).status).toBe(401);
    const me = await (await app.request("/api/me", { headers: auth })).json();
    expect(me).toMatchObject({ ok: true, name: "User100", room: "R", due: { review: 0, fresh: 1 } });
  });

  it("gives the /learn queue and takes answers like the bot does", async () => {
    const { h, app, auth } = await setup();
    const { cards: queue } = await (await app.request("/api/queue", { headers: auth })).json();
    expect(queue).toMatchObject([{ isNew: true, stage: "en_ru", word: { term: "bank", translation: "берег", usefulness: 3 } }]);
    const today = async () => (await app.request("/api/today", { headers: auth })).json();
    const cardGoal = (progress: number) => ({ daily: { tasks: expect.arrayContaining([expect.objectContaining({ id: "cards", progress })]) } });
    expect(await today()).toMatchObject({ ...cardGoal(0), streak: 0, me: { due: { fresh: 1 } } });
    const answer = (body: object) => app.request("/api/answer", { method: "POST", headers: { ...auth, "content-type": "application/json" }, body: JSON.stringify(body) });
    expect(await (await answer({ cardId: queue[0].cardId, reps: 0, answer: "good", stage: "en_ru" })).json()).toEqual({ ok: true, result: "ok" });
    expect(await (await answer({ cardId: queue[0].cardId, reps: 0, answer: "good", stage: "en_ru" })).json()).toEqual({ ok: true, result: "stale" });
    expect(await today()).toMatchObject({ ...cardGoal(1), streak: 1 });
    const summary = await (await app.request("/api/queue?summary=1", { headers: auth })).json();
    expect(summary.goal.progress).toBe(1);
    expect((await h.db.select().from(reviewLogs)).map((l) => l.stage)).toEqual(["app_en_ru"]);
    expect((await answer({ cardId: queue[0].cardId, reps: 1, answer: "hack" })).status).toBe(400);
    // ↩️ Отменить последний свайп — и ответить заново.
    const undo = () => app.request("/api/undo", { method: "POST", headers: { ...auth, "content-type": "application/json" }, body: JSON.stringify({ cardId: queue[0].cardId }) });
    expect((await undo()).status).toBe(200);
    expect(await today()).toMatchObject({ ...cardGoal(0), streak: 0 });
    expect(await h.db.select().from(reviewLogs)).toEqual([]);
    expect((await undo()).status).toBe(409);
    expect(await (await answer({ cardId: queue[0].cardId, reps: 0, answer: "again", stage: "en_ru" })).json()).toEqual({ ok: true, result: "ok" });
    void cards;
  });

  it("открывает карточки из /app напрямую и сохраняет параметры запуска", async () => {
    const { h } = await setup();
    h.deps.appUrl = "https://example.test/app/?source=bot";
    await h.bot.handleUpdate(h.message(100, "/app"));
    expect(h.calls.find(c => c.method === "sendMessage")?.payload).toMatchObject({
      reply_markup: { inline_keyboard: [[expect.objectContaining({ web_app: { url: "https://example.test/app/?source=bot&tab=learn" } })]] },
    });
  });

  it("opens at /app without a trailing slash too", async () => {
    const { app } = await setup();
    const res = await app.request("/app");
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/app/");
  });

  it("🇷🇺 translates the example on tap and keeps it — the model is asked once per word", async () => {
    const { h, app, auth } = await setup();
    const translateExample = vi.fn(async () => "Мы сидели на берегу реки.");
    h.deps.enricher = { ...h.deps.enricher, translateExample };
    const ask = (id: number) => app.request(`/api/words/${id}/example`, { method: "POST", headers: auth });
    // У слова из setup примера нет — переводить нечего.
    expect((await ask(1)).status).toBe(404);
    await h.db.update(words).set({ example: "We sat on the river bank." });
    expect(await (await ask(1)).json()).toEqual({ ok: true, translation: "Мы сидели на берегу реки." });
    expect(await (await ask(1)).json()).toEqual({ ok: true, translation: "Мы сидели на берегу реки." });
    expect(translateExample).toHaveBeenCalledTimes(1);
    expect((await getWord(h.db, 1))?.exampleTranslation).toBe("Мы сидели на берегу реки.");
  });

  it("serves audio only for your own cards", async () => {
    const { app, auth } = await setup();
    expect((await app.request("/api/audio?card=999&accent=uk", { headers: auth })).status).toBe(404);
  });

  it("passes /ext/… through to the extension server, so one tunnel serves both", async () => {
    const { h } = await setup();
    await updateUser(h.db, 1, { captureKey: "k1" });
    const server = startCaptureServer(h.deps, 0);
    try {
      await new Promise((r) => server.once("listening", r));
      h.deps.capturePort = (server.address() as AddressInfo).port;
      const app = createApp({ deps: h.deps, botToken: TOKEN });
      expect(await (await app.request("/ext/ping?key=k1")).json()).toMatchObject({ ok: true, name: "User100" });
      expect((await app.request("/ext/ping?key=wrong")).status).toBe(401);
      const post = await app.request("/ext/example", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ key: "k1", wordId: 999, context: "x" }) });
      expect(post.status).not.toBe(401);
    } finally {
      server.close();
    }
  });

  describe("📖 words and ⚙️ settings", () => {
    const post = (app: Awaited<ReturnType<typeof setup>>["app"], auth: object, path: string, body: object = {}) =>
      app.request(path, { method: "POST", headers: { ...auth, "content-type": "application/json" }, body: JSON.stringify(body) });

    it("lists the room's words with my status and opens one", async () => {
      const { app, auth } = await setup();
      const list = await (await app.request("/api/words", { headers: auth })).json();
      expect(list).toMatchObject({ ok: true, room: "R", words: [{ term: "bank", translation: "берег", status: "new", usefulness: 3 }] });
      const { word } = await (await app.request(`/api/words/${list.words[0].id}`, { headers: auth })).json();
      expect(word).toMatchObject({ term: "bank", mine: true, collocations: [], moreContexts: [] });
    });

    it("edits, drops and restores, promotes and deletes like the bot's buttons", async () => {
      const { h, app, auth } = await setup();
      const id = (await (await app.request("/api/words", { headers: auth })).json()).words[0].id;
      expect((await post(app, auth, `/api/words/${id}/edit`, { translation: "" })).status).toBe(400);
      expect((await post(app, auth, `/api/words/${id}/edit`, { translation: "банк", explanation: "финансы" })).status).toBe(200);
      expect(await getWord(h.db, id)).toMatchObject({ translation: "банк", explanation: "финансы" });
      await post(app, auth, `/api/words/${id}/drop`);
      expect((await (await app.request("/api/words", { headers: auth })).json()).words[0].status).toBe("dropped");
      await post(app, auth, `/api/words/${id}/restore`);
      expect((await (await app.request("/api/words", { headers: auth })).json()).words[0].status).toBe("new");
      await post(app, auth, `/api/words/${id}/promote`);
      expect((await getWord(h.db, id))!.usefulness).toBe(2);
      expect((await post(app, auth, `/api/words/${id}/hack`)).status).toBe(400);
      await post(app, auth, `/api/words/${id}/delete`);
      expect(await getWord(h.db, id)).toBeUndefined();
      expect((await app.request(`/api/words/${id}`, { headers: auth })).status).toBe(404);
    });

    it("does not show or change words of rooms I am not in", async () => {
      const { h, app, auth } = await setup();
      const stranger = await makeUser(h.db, 300);
      const other = await createRoom(h.db, { name: "Other", createdBy: stranger.id, now: T0 });
      const saved = await saveWord(h.db, { roomId: other.id, addedBy: stranger.id, draft: { term: "secret", translation: "секрет", explanation: "", example: "" }, now: T0 });
      if (saved.status !== "saved") throw new Error(saved.status);
      const word = saved.word;
      expect((await app.request(`/api/words/${word.id}`, { headers: auth })).status).toBe(404);
      expect((await post(app, auth, `/api/words/${word.id}/delete`)).status).toBe(404);
      expect((await app.request(`/api/audio?word=${word.id}&accent=uk`, { headers: auth })).status).toBe(404);
      expect((await post(app, auth, "/api/settings", { room: other.id })).status).toBe(400);
    });

    it("changes settings one at a time, with the bot's rules", async () => {
      const { h, app, auth } = await setup();
      const { settings } = await (await app.request("/api/settings", { headers: auth })).json();
      expect(settings).toMatchObject({ reminderHour: 20, notifyDue: true, drill: true });
      // Общая комната — текущая; личный словарь «Мои слова» есть всегда, на него можно переключиться.
      expect(settings.rooms).toEqual(expect.arrayContaining([expect.objectContaining({ name: "R", current: true }), expect.objectContaining({ name: "Мои слова", current: false })]));
      expect(settings.modes.map((m: { key: string }) => m.key)).toContain("cloze");
      await post(app, auth, "/api/settings", { reminderHour: 9 });
      await post(app, auth, "/api/settings", { cardPart: "mnemonic", on: false });
      await post(app, auth, "/api/settings", { weeklyReport: false });
      expect(await getUser(h.db, 1)).toMatchObject({ reminderTime: "09:00", cardHidden: "mnemonic", weeklyReport: false });
      for (const key of ["ru_en", "cloze", "sentence", "listen", "collocation"]) await post(app, auth, "/api/settings", { mode: key, on: false });
      const last = await post(app, auth, "/api/settings", { mode: "en_ru", on: false });
      expect(await last.json()).toEqual({ ok: false, error: "Хотя бы один режим должен остаться включённым" });
    });
  });

  describe("🔗 and 🧠 — questions with options in the queue", () => {
    const quiz = { question: "We need to ___ a decision.", options: ["do", "make"], correct: 1, explanation: "make a decision" };

    it("spaces out six exercises in twenty items and fills the remaining places with swipe cards", async () => {
      const { h, app, auth } = await setup();
      await updateUser(h.db, 1, { activeLearningLimit: 20 });
      const [bank] = await h.db.select().from(words);
      for (let i = 1; i < 20; i++) {
        await saveWord(h.db, { roomId: bank.roomId, addedBy: 1,
          draft: { term: `word${i}`, translation: `слово ${i}`, explanation: "", example: "", usefulness: 3 }, now: T0 });
      }
      const allCards = await h.db.select().from(cards);
      for (const card of allCards) {
        await h.db.update(cards).set({ state: 2, stability: 5, reps: 3, due: at(-DAY + card.id) }).where(eq(cards.id, card.id));
      }
      const quizCard = allCards[2];
      await h.db.update(words).set({ collocations: JSON.stringify({ items: [], quiz }) }).where(eq(words.id, quizCard.wordId));
      await saveCloze(h.db, quizCard.wordId, [{ sentence: "Pick ___ here.", answer: "word2", translation: "Выбери слово." }], T0);
      const clozeCard = allCards[19];
      await saveCloze(h.db, clozeCard.wordId, [{ sentence: "Use ___ here.", answer: "word19", translation: "Употреби слово." }], T0);
      const getQueue = async (): Promise<AppItem[]> => (await (await app.request("/api/queue", { headers: auth })).json()).cards;
      const formats = (queue: AppItem[]) => queue.map((item) => item.kind === "drill" ? "drill" : ["en_ru", "ru_en"].includes(item.stage) ? "swipe" : item.stage);

      const queue = await getQueue();
      expect(formats(queue)).toEqual([
        "swipe", "swipe", "listen", "swipe", "swipe", "collocation", "swipe", "swipe", "listen", "swipe",
        "swipe", "sentence", "swipe", "swipe", "listen", "swipe", "swipe", "cloze", "swipe", "swipe",
      ]);
      expect(queue[5]).toMatchObject({ cardId: quizCard.id, quiz });
      expect(queue[17]).toMatchObject({ cardId: clozeCard.id, cloze: { sentence: "Use ___ here." } });
      expect(new Set(queue.map((item) => item.kind === "card" && item.cardId))).toEqual(new Set(allCards.map((card) => card.id)));

      const questions = [{ ...quiz, category: "артикли" }, { ...quiz, category: "времена" }];
      h.deps.drills.set(1, { questions, standalone: false, lastAtCount: 0 });
      const withDrill = await getQueue();
      expect(formats(withDrill)).toEqual(formats(queue).map((stage) => stage === "collocation" ? "drill" : stage));
      expect(questions.map((q) => q.category)).toEqual(["времена"]);
      expect(withDrill[17]).toMatchObject({ cardId: clozeCard.id });
      expect(new Set(withDrill.flatMap((item) => item.kind === "card" ? [item.cardId] : []))).toEqual(new Set(allCards.filter((_, i) => i !== 18).map((card) => card.id)));

      await updateUser(h.db, 1, { modeListen: false, modeSentence: false, modeCloze: false, modeCollocation: false, modeDrill: false });
      expect(formats(await getQueue())).toEqual(Array(20).fill("swipe"));
    });

    it("a seen word with a ready quiz can come as «сочетания», with the right answer filled in", async () => {
      const h = botHarness({ random: () => 0.99 });
      const user = await updateUser(h.db, (await makeUser(h.db, 100)).id, { canDm: true, modeEnRu: false, modeRuEn: false });
      const room = await createRoom(h.db, { name: "R", createdBy: user.id, now: T0 });
      const saved = await saveWord(h.db, { roomId: room.id, addedBy: user.id, draft: { term: "decision", translation: "решение", explanation: "", example: "", usefulness: 3 }, now: T0 });
      if (saved.status !== "saved") throw new Error("dup");
      await h.db.update(words).set({ collocations: JSON.stringify({ items: [{ phrase: "make a decision", translation: "принять решение" }], quiz }) });
      await h.db.update(cards).set({ state: 2, stability: 5, reps: 3, due: new Date(T0.getTime() - 86_400_000) });
      const app = createApp({ deps: h.deps, botToken: TOKEN });
      const auth = { authorization: `tma ${sign({ user: { id: 100, first_name: "User100" } }, TOKEN, new Date())}` };
      const { cards: queue } = await (await app.request("/api/queue", { headers: auth })).json();
      expect(queue[0]).toMatchObject({ kind: "card", stage: "collocation", quiz: { options: ["do", "make"], correct: 1, filled: { before: "We need to ", answer: "make", after: " a decision." } } });
      expect(queue[0].quiz.items).toEqual([{ phrase: "make a decision", translation: "принять решение" }]);
    });

    it("fits the choice question after five cards in a short batch and counts the answer to the topic", async () => {
      const { h, app, auth } = await setup();
      const room = (await h.db.select().from(words))[0].roomId;
      for (const term of ["a1", "a2", "a3", "a4", "a5"]) await saveWord(h.db, { roomId: room, addedBy: 1, draft: { term, translation: term, explanation: "", example: "" }, now: T0 });
      h.deps.drills.set(1, { questions: [{ ...quiz, category: "артикли" }], standalone: false, lastAtCount: 0, retryAfter: Date.now() + 60_000 });
      const { cards: queue } = await (await app.request("/api/queue", { headers: auth })).json();
      expect(queue.map((i: { kind: string }) => i.kind)).toEqual(["card", "card", "card", "card", "card", "drill", "card"]);
      expect(queue[5]).toMatchObject({ category: "артикли", options: ["do", "make"] });
      const res = await app.request("/api/drill", { method: "POST", headers: { ...auth, "content-type": "application/json" }, body: JSON.stringify({ category: "артикли", correct: true }) });
      expect(res.status).toBe(200);
    });
  });

  describe("➕ adding a word from the app", () => {
    it("prepares a draft like /add, then saves it and tells friends", async () => {
      const h = botHarness({
        enricher: {
          enrich: async () => ({ term: "tooth", translation: "зуб", explanation: "часть рта", example: "I lost a tooth.", transcriptionUk: "/tuːθ/", transcriptionUs: "/tuθ/" }),
          extract: async () => [], extractImage: async () => [], check: async () => ({ corrected: "", fixes: [], natural: "" }),
        },
      });
      const me = await updateUser(h.db, (await makeUser(h.db, 100)).id, { canDm: true });
      const friend = await updateUser(h.db, (await makeUser(h.db, 200, "Артём")).id, { canDm: true });
      const room = await createRoom(h.db, { name: "R", createdBy: me.id, now: T0 });
      await joinRoomFor(h, room.id, friend.id);
      const app = createApp({ deps: h.deps, botToken: TOKEN });
      const headers = { authorization: `tma ${sign({ user: { id: 100, first_name: "U" } }, TOKEN, new Date())}`, "content-type": "application/json" };
      const post = (path: string, body: object) => app.request(path, { method: "POST", headers, body: JSON.stringify(body) });

      const { draft } = await (await post("/api/words/prepare", { text: "зуб" })).json();
      expect(draft).toMatchObject({ term: "tooth", translation: "зуб", example: "I lost a tooth." });
      expect((await post("/api/words", { ...draft, translation: "зуб (во рту)" })).status).toBe(200);
      const [saved] = await h.db.select().from(words);
      expect(saved).toMatchObject({ term: "tooth", translation: "зуб (во рту)", addedBy: me.id });
      await new Promise((r) => setTimeout(r, 20));
      expect(h.calls.some((c) => c.method === "sendMessage" && c.payload.chat_id === 200 && String(c.payload.text).includes("tooth"))).toBe(true);
      // Второй раз — уже есть.
      expect((await post("/api/words/prepare", { text: "tooth" })).status).toBe(409);
    });

    it("черновики разных слов упираются в свою квоту, а не в квоту слов", async () => {
      // Дыра из аудита: prepare звал enrich и mnemonics, но счётчик не рос — цикл по разным словам
      // давал неограниченные платные вызовы, при этом слова не сохранялись.
      let enriched = 0;
      const h = botHarness({
        enricher: {
          enrich: async (term: string) => {
            enriched++;
            return { term, translation: "перевод", explanation: "", example: "" };
          },
          extract: async () => [], extractImage: async () => [], check: async () => ({ corrected: "", fixes: [], natural: "" }),
        },
      });
      const me = await updateUser(h.db, (await makeUser(h.db, 100)).id, { canDm: true });
      const room = await createRoom(h.db, { name: "R", createdBy: me.id, now: T0 });
      await joinRoomFor(h, room.id, me.id);
      const app = createApp({ deps: h.deps, botToken: TOKEN });
      const headers = { authorization: `tma ${sign({ user: { id: 100, first_name: "U" } }, TOKEN, new Date())}`, "content-type": "application/json" };
      const post = (path: string, body: object) => app.request(path, { method: "POST", headers, body: JSON.stringify(body) });

      // Первый черновик проходит и тратит ровно одну попытку.
      expect((await post("/api/words/prepare", { text: "one" })).status).toBe(200);
      expect(await quotaUsed(h.db, { userId: me.id, kind: "draft", timeZone: me.timezone, now: h.deps.now() })).toBe(1);

      // Дальше до самого предела, потом отказ — и модель больше не зовётся.
      const rest = QUOTAS.draft.limit - 1;
      for (let i = 0; i < rest; i++) await post("/api/words/prepare", { text: `w${i}` });
      const refused = await post("/api/words/prepare", { text: "over" });
      expect(refused.status).toBe(429);
      expect((await refused.json()).error).toContain("Черновиков");
      // Лимит слов при этом не тронут: черновики — своя квота.
      expect(await quotaUsed(h.db, { userId: me.id, kind: "add_word", timeZone: me.timezone, now: h.deps.now() })).toBe(0);
      expect(enriched).toBe(QUOTAS.draft.limit);
    });
  });

  describe("🎛 training modes", () => {
    it("reviews only, new only, and «трудные» outside the schedule", async () => {
      const { h, app, auth } = await setup();
      const room = (await h.db.select().from(words))[0].roomId;
      await saveWord(h.db, { roomId: room, addedBy: 1, draft: { term: "river", translation: "река", explanation: "", example: "" }, now: T0 });
      // bank — уже знакомое и пора повторять; river — новое.
      const [bank] = await h.db.select().from(cards);
      await h.db.update(cards).set({ state: 2, stability: 3, reps: 4, due: new Date(T0.getTime() - 86_400_000) }).where(eq(cards.id, bank.id));
      const terms = async (mode: string) =>
        (await (await app.request(`/api/queue?mode=${mode}`, { headers: auth })).json()).cards.map((c: { word: { term: string } }) => c.word.term);
      expect(await terms("reviews")).toEqual(["bank"]);
      expect(await terms("fresh")).toEqual(["river"]);

      const { cards: hard } = await (await app.request("/api/queue?mode=hard", { headers: auth })).json();
      expect(hard).toMatchObject([{ practice: true, word: { term: "bank" } }]);
      const res = await app.request("/api/answer", {
        method: "POST",
        headers: { ...auth, "content-type": "application/json" },
        body: JSON.stringify({ cardId: hard[0].cardId, reps: hard[0].reps, answer: "again", stage: "en_ru", practice: true }),
      });
      expect(await res.json()).toEqual({ ok: true, result: "practice" });
      expect(await h.db.select().from(reviewLogs)).toEqual([]);
    });
  });

  it("💡 a different mnemonic replaces the old one for the whole room", async () => {
    const { h, app, auth } = await setup();
    const id = (await h.db.select().from(words))[0].id;
    await h.db.update(words).set({ mnemonic: "старая" });
    const mnemonics = vi.fn(async () => ["новая"]);
    h.deps.tutor.mnemonics = mnemonics;
    const res = await app.request(`/api/words/${id}/mnemonic`, { method: "POST", headers: auth });
    expect(await res.json()).toEqual({ ok: true, mnemonic: "новая" });
    expect(mnemonics).toHaveBeenCalledWith([{ term: "bank", translation: "берег", instead: "старая" }]);
    expect((await h.db.select().from(words))[0].mnemonic).toBe("новая");
  });
});

describe("занятия без босса", () => {
  it("закрывает старые маршруты и убирает игровые настройки", async () => {
    const { app, auth } = await setup();
    for (const path of ["/api/me", "/api/settings", "/api/daily-tasks"]) {
      const res = await app.request(path, { headers: auth });
      expect(res.status).toBe(200);
      expect(await res.text()).not.toMatch(/"(boss|bankDamage|reward|claimed|canClaim)"/);
    }
    for (const path of ["boss", "boss/attack", "boss/attack/move", "boss/combat", "boss/upgrade", "daily-tasks/claim"]) {
      const res = await app.request("/api/" + path, { method: path === "boss" ? "GET" : "POST", headers: auth });
      expect(res.status).toBe(404);
    }
  });

  it("показывает учебные цели без игры в боте", async () => {
    const { h } = await setup();
    for (const command of ["/help", "/settings", "/goal", "/stats"]) {
      await h.bot.handleUpdate(h.message(100, command));
    }
    const replies = JSON.stringify(h.calls.map(call => call.payload));
    expect(replies).toContain("ответов");
    expect(replies).not.toMatch(/босс|\/boss|\/upgrade|🐉| HP/i);
  });
});
