import { afterEach, describe, expect, it, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { rooms, words } from "../src/db/schema";
import { eq } from "drizzle-orm";
import type { Enrichment, ExtractedItem, WordEnricher } from "../src/llm/enricher";
import { ClaudeCodeEnricher } from "../src/llm/claude-code";
import { OpenRouterBackend } from "../src/llm/openrouter";
import { capture, cleanSelection, explainSelection, readImage } from "../src/capture/capture";
import { quotaUsed, QUOTAS } from "../src/services/limits";
import { usageCounters } from "../src/db/schema";
import { startCaptureServer } from "../src/capture/server";
import { createRoom, joinRoom } from "../src/services/rooms";
import { getUser, updateUser } from "../src/services/users";
import { botHarness, buttonData } from "./bot-harness";
import { T0, makeUser } from "./helpers";

const line = "Let's not beat around the bush, we both know this deal is a long shot.";

async function setup() {
  const enrich = vi.fn(async (_term: string, _hint?: string, _context?: string): Promise<Enrichment> => ({ translation: "ходить вокруг да около", explanation: "", example: "" }));
  const explainInContext = vi.fn<NonNullable<WordEnricher["explainInContext"]>>(async () => ({ translation: "маловероятно", explanation: "", example: "" }));
  const extract = vi.fn(async (_text: string): Promise<ExtractedItem[]> => [
    { term: "beat around the bush", translation: "ходить вокруг да около", explanation: "", example: "" },
    { term: "a long shot", translation: "маловероятно", explanation: "", example: "" },
  ]);
  const enricher: WordEnricher = { enrich, explainInContext, extract, extractImage: async () => [], check: async () => ({ corrected: "", fixes: [], natural: "" }) };
  const h = botHarness({ enricher });
  const user = await updateUser(h.db, (await makeUser(h.db, 100)).id, { canDm: true, captureKey: "secret-key" });
  const friend = await updateUser(h.db, (await makeUser(h.db, 200, "Артём")).id, { canDm: true });
  const room = await createRoom(h.db, { name: "R", createdBy: user.id, now: T0 });
  await joinRoom(h.db, { roomId: room.id, userId: friend.id, now: T0, makeCurrent: true });
  return { h, enrich, explainInContext, extract, user, friend };
}

const dms = (h: ReturnType<typeof botHarness>, chatId: number) =>
  h.calls.filter((c) => c.method === "sendMessage" && c.payload.chat_id === chatId).map((c) => String(c.payload.text));

let server: Server | undefined;
afterEach(() => {
  server?.close();
  server = undefined;
});

describe("words from the browser extension", () => {
  it("explains a selection in its context without adding a word", async () => {
    const { h, enrich, explainInContext, user } = await setup();
    expect(await explainSelection(h.deps, { key: "wrong", text: "long shot", context: line })).toMatchObject({ ok: false, status: 401 });
    expect(await explainSelection(h.deps, { key: "secret-key", text: "", context: line })).toMatchObject({ ok: false, status: 400 });
    expect(await explainSelection(h.deps, { key: "secret-key", text: "a long shot", context: line })).toEqual({
      ok: true, translation: "маловероятно", explanation: "", example: "",
    });
    expect(explainInContext).toHaveBeenCalledExactlyOnceWith("a long shot", line, [], []);
    expect(enrich).not.toHaveBeenCalled();
    expect(await h.db.select().from(words)).toEqual([]);
    expect(await quotaUsed(h.db, { userId: user.id, kind: "explain", timeZone: user.timezone, now: T0 })).toBe(1);
  });

  it("ignores the admin's explain limit and uses a friend's personal limit", async () => {
    const { h, user } = await setup();
    h.deps.adminTelegramId = user.telegramId;
    await h.db.insert(usageCounters).values({ userId: user.id, kind: "explain", period: "2026-10-15", scope: "", count: 30, updatedAt: T0 });
    expect((await explainSelection(h.deps, { key: "secret-key", text: "long shot", context: line })).ok).toBe(true);
    expect(await quotaUsed(h.db, { userId: user.id, kind: "explain", timeZone: user.timezone, now: T0 })).toBe(30);
    h.deps.adminTelegramId = 999;
    expect((await explainSelection(h.deps, { key: "secret-key", text: "long shot", context: line })).ok).toBe(false);
    await updateUser(h.db, user.id, { explainLimit: 100 });
    expect((await explainSelection(h.deps, { key: "secret-key", text: "long shot", context: line })).ok).toBe(true);
  });

  it("uses one extension attempt if the model needs a transport retry", async () => {
    const { h, user } = await setup();
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('{"error":{"code":503}}', { status: 503 }))
      .mockResolvedValueOnce(Response.json({ choices: [{ message: {
        content: JSON.stringify({ translation: "Хочешь помассировать ему плечо?", explanation: "It относится к плечу.", example: "He rubbed my shoulder." }),
      } }] }));
    h.deps.enricher = new ClaudeCodeEnricher({ model: "test-model", timeoutMs: 5_000 },
      new OpenRouterBackend({ apiKey: "test-key", fetchImpl }));
    const selection = "You want to rub it for him";
    const context = `${selection}, Pedro?`;
    const before = ["His shoulder hurts.", "He can't reach it."];
    const after = ["I meant his shoulder."];
    expect(await explainSelection(h.deps, { key: "secret-key", text: selection, context, before, after }))
      .toMatchObject({ ok: true, translation: "Хочешь помассировать ему плечо?" });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    const body = fetchImpl.mock.calls[0][1]?.body;
    expect(typeof body).toBe("string");
    const { messages } = JSON.parse(body as string);
    const prompt = messages.at(-1).content;
    expect(prompt).toContain("Если контекста мало, прямо скажи об этом");
    expect(prompt).not.toContain("Правила словарной формы");
    expect(JSON.parse(prompt.split("\n").at(-1))).toEqual({ before, line: context, after, selection });
    expect(await quotaUsed(h.db, { userId: user.id, kind: "explain", timeZone: user.timezone, now: T0 })).toBe(1);
  });

  it("trims quotes and punctuation around a selection", () => {
    expect(cleanSelection(" “bush,” ")).toBe("bush");
    expect(cleanSelection("— a long shot.")).toBe("a long shot");
  });

  it("adds the selection at once, translated in the sense of the line, with the line as context", async () => {
    const { h, enrich, user } = await setup();
    const result = await capture(h.deps, { key: "secret-key", text: "beat around the bush,", context: line, title: "The Rainmaker S1E3" });
    expect(result).toEqual({ ok: true, added: [{ term: "beat around the bush", translation: "ходить вокруг да около" }], duplicates: [] });
    expect(enrich).toHaveBeenCalledWith("beat around the bush", undefined, line);
    expect((await h.db.select().from(words)).map((w) => [w.term, w.context])).toEqual([["beat around the bush", line]]);
    const dm = dms(h, 100).at(-1)!;
    expect(dm).toContain("➕ <b>beat around the bush</b> — ходить вокруг да около");
    expect(dm).toContain("🎬 <i>The Rainmaker S1E3</i>");
    expect(dm).toContain("<b>beat around the bush</b>, we both");
    void user;
  });

  it("without a selection lets Claude pick from the whole line and reports duplicates", async () => {
    const { h, extract } = await setup();
    await capture(h.deps, { key: "secret-key", text: "beat around the bush", context: line });
    const result = await capture(h.deps, { key: "secret-key", text: "", context: line });
    expect(extract).toHaveBeenCalledWith(line);
    expect(result).toEqual({ ok: true, added: [{ term: "a long shot", translation: "маловероятно" }], duplicates: ["beat around the bush"] });
  });

  it("rejects a wrong key; without a room the word goes to the personal dictionary", async () => {
    const { h, user } = await setup();
    expect(await capture(h.deps, { key: "nope", text: "x", context: line })).toMatchObject({ ok: false, status: 401 });
    await updateUser(h.db, user.id, { currentRoomId: null });
    expect(await capture(h.deps, { key: "secret-key", text: "beat around the bush", context: line })).toMatchObject({ ok: true });
    const [word] = await h.db.select().from(words);
    const [room] = await h.db.select().from(rooms).where(eq(rooms.id, word.roomId));
    expect(room).toMatchObject({ name: "Мои слова", personalOf: user.id });
  });

  it("tells friends right away, each word with «знаешь?» buttons like any new word", async () => {
    const { h } = await setup();
    await capture(h.deps, { key: "secret-key", text: "beat around the bush", context: line });
    await capture(h.deps, { key: "secret-key", text: "a long shot", context: line });
    const prompts = h.calls.filter((c) => c.method === "sendMessage" && c.payload.chat_id === 200);
    expect(prompts).toHaveLength(2);
    expect(String(prompts[0].payload.text)).toContain("beat around the bush");
    expect(JSON.stringify(prompts[1].payload.reply_markup)).toContain("Не для меня");
  });

  it("🔲 reads the text of a screen area for the panel, only with a valid key", async () => {
    const { h } = await setup();
    const readImageMock = vi.fn(async () => "Cracking on nicely, I gather.");
    h.deps.enricher = { ...h.deps.enricher, readImage: readImageMock };
    const image = `data:image/jpeg;base64,${Buffer.from("fake-jpeg").toString("base64")}`;
    expect(await readImage(h.deps, { key: "nope", image })).toMatchObject({ ok: false, status: 401 });
    expect(await readImage(h.deps, { key: "secret-key", image: "not an image" })).toMatchObject({ ok: false, status: 400 });
    expect(await readImage(h.deps, { key: "secret-key", image })).toEqual({ ok: true, text: "Cracking on nicely, I gather." });
    expect(readImageMock).toHaveBeenCalledWith({ data: Buffer.from("fake-jpeg"), mediaType: "image/jpeg" });
  });

  it("🔲 распознавание области считается квотой, а не бесплатным доступом к модели", async () => {
    // Vision-вызов дороже текстового, а ключ расширения едет в query и /ext/* проксируется наружу:
    // без счётчика утёкший ключ давал бы неограниченные платные вызовы.
    const { h } = await setup();
    const readImageMock = vi.fn(async () => "some text");
    h.deps.enricher = { ...h.deps.enricher, readImage: readImageMock };
    const image = `data:image/jpeg;base64,${Buffer.from("fake-jpeg").toString("base64")}`;

    for (let i = 0; i < QUOTAS.read_image.limit; i++) {
      expect(await readImage(h.deps, { key: "secret-key", image })).toMatchObject({ ok: true });
    }
    const refused = await readImage(h.deps, { key: "secret-key", image });
    expect(refused).toMatchObject({ ok: false, status: 429 });
    // Модель не звалась сверх лимита.
    expect(readImageMock).toHaveBeenCalledTimes(QUOTAS.read_image.limit);
  });

  it("listens on localhost: /ping checks the key, /capture adds", async () => {
    const { h, explainInContext } = await setup();
    server = startCaptureServer(h.deps, 0);
    await new Promise((r) => server!.once("listening", r));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    expect(await (await fetch(`${base}/ping?key=secret-key`)).json()).toEqual({ ok: true, name: "User100", room: "R" });
    expect((await fetch(`${base}/ping?key=bad`)).status).toBe(401);
    const before = ["A".repeat(400), " The odds are low. ", "I know.", "Can we leave?", "Wait.", "Give it a chance."];
    const after = ["Let's try anyway.", "Are you sure?", "Yes.", "Let's go.", "Come on.", "Follow me."];
    const explanation = await fetch(`${base}/explain`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({
      key: "secret-key", text: "a long shot", context: line, before: ["Too far back.", ...before], after: [...after, "Too far ahead."],
    }) });
    expect(await explanation.json()).toMatchObject({ ok: true, translation: "маловероятно" });
    expect(explainInContext).toHaveBeenCalledExactlyOnceWith("a long shot", line, ["A".repeat(300), "The odds are low.", ...before.slice(2)], after);
    const res = await fetch(`${base}/capture`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ key: "secret-key", text: "long shot", context: line }) });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { added: unknown[] }).added).toHaveLength(1);
  });

  it("/extension hands out a personal key and can replace it", async () => {
    const { h, user } = await setup();
    h.deps.capturePort = 8787;
    await updateUser(h.db, user.id, { captureKey: null });
    await h.bot.handleUpdate(h.message(100, "/extension"));
    const key = (await getUser(h.db, user.id))!.captureKey!;
    expect(key.length).toBeGreaterThan(20);
    expect(dms(h, 100).at(-1)).toContain(key);
    await h.bot.handleUpdate(h.callback(100, buttonData(h.calls, "🔄 Новый ключ")));
    expect((await getUser(h.db, user.id))!.captureKey).not.toBe(key);
  });
});

describe("📦 the extension right in the chat", () => {
  it("sends a fresh zip of the extension folder", async () => {
    const { h } = await setup();
    h.deps.capturePort = 8787;
    h.deps.appUrl = "https://144.31.167.217/app/";
    await h.bot.handleUpdate(h.message(100, "/extension"));
    await h.bot.handleUpdate(h.callback(100, buttonData(h.calls, "📦 Скачать расширение")));
    await vi.waitFor(() => expect(h.calls.some((c) => c.method === "sendDocument")).toBe(true));
    const doc = h.calls.find((c) => c.method === "sendDocument")!;
    expect(String(doc.payload.caption)).toContain("Загрузить распакованное");
    // Ключ и адрес вписаны в архив — после установки ничего настраивать не нужно.
    const zip = (doc.payload.document as { fileData: Buffer }).fileData;
    const dir = mkdtempSync(join(tmpdir(), "ext-test-"));
    writeFileSync(join(dir, "ext.zip"), zip);
    const preset = JSON.parse(execFileSync("unzip", ["-p", join(dir, "ext.zip"), "wordboss/preset.json"], { encoding: "utf8" }));
    expect(preset).toEqual({ key: "secret-key", server: "https://144.31.167.217/ext" });
    const manifest = JSON.parse(execFileSync("unzip", ["-p", join(dir, "ext.zip"), "wordboss/manifest.json"], { encoding: "utf8" }));
    expect(manifest.host_permissions).toContain("https://144.31.167.217/*");
  });
});
