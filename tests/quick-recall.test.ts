import { describe, expect, it } from "vitest";
import { nextRecall, recallCues, recallHint, scheduleRecall, startRecall } from "../app/src/recallPractice";
import { roundItems, roundWords } from "../app/src/studyRound";
import { appQueue } from "../src/app/api";
import { cards, words } from "../src/db/schema";
import { ALL_PARTS, cardView } from "../src/services/card-view";
import { createRoom } from "../src/services/rooms";
import { updateUser } from "../src/services/users";
import { saveWord } from "../src/services/words";
import { botHarness } from "./bot-harness";
import { T0, makeUser } from "./helpers";

async function setup() {
  const h = botHarness({ random: () => 0 });
  const user = await updateUser(h.db, (await makeUser(h.db, 100)).id, {
    modeCloze: false, modeSentence: false, modeListen: false, modeCollocation: false, modeDrill: false,
  });
  const room = await createRoom(h.db, { name: "R", createdBy: user.id, now: T0 });
  await saveWord(h.db, { roomId: room.id, addedBy: user.id, now: T0,
    draft: { term: "bank", translation: "берег", explanation: "", example: "We sat on the river bank.",
      context: "The bank was steep.", mnemonic: "Банка на берегу" } });
  const [card] = await appQueue(h.deps, user);
  if (card.kind !== "card") throw new Error("expected a card");
  return { h, user, card };
}

describe("самопроверка в Mini App", () => {
  it("предлагает воспроизвести новое слово, учитывает режимы и не тренирует уже знакомые или убранные", async () => {
    const { card, h, user } = await setup();
    expect(card.quickRecall).toBe("ru_en");
    expect(startRecall(card, "again")).toEqual({ kind: "cue" });
    expect(startRecall(card, "good")).toEqual({ kind: "cue" });
    for (const value of ["know", "drop", "easy"] as const) expect(startRecall(card, value)).toBeUndefined();
    expect((await appQueue(h.deps, { ...user, modeRuEn: false }))[0]).toMatchObject({ quickRecall: "en_ru" });
    await h.db.update(words).set({ usefulness: 1 });
    expect((await appQueue(h.deps, user))[0]).toMatchObject({ quickRecall: "en_ru" });
  });

  it("после «Забыл» повторяет направление ошибки и не добавляет тренировку в режиме без зачёта", async () => {
    const { user, h } = await setup();
    await h.db.update(cards).set({ state: 2, reps: 3, due: T0 });
    const [review] = await appQueue(h.deps, user);
    if (review.kind !== "card") throw new Error("expected a card");
    expect(review.quickRecall).toBe("en_ru");
    expect(startRecall(review, "good")).toBeUndefined();
    expect(startRecall(review, "again")).toEqual({ kind: "cue" });
    expect(recallCues(review, ALL_PARTS)[0].text).toBe(review.word.context);
    expect(recallHint(review, ALL_PARTS)).toBe(review.word.example);
    expect((await appQueue(h.deps, { ...user, modeEnRu: false }))[0]).toMatchObject({ quickRecall: "ru_en" });
    const [practice] = await appQueue(h.deps, user, "hard");
    expect(practice).toMatchObject({ practice: true });
    if (practice.kind === "card") expect(startRecall(practice, "again")).toBeUndefined();
  });

  it("ждёт два других ответа, учитывает отмену, короткую очередь и штатный повтор", async () => {
    const { card } = await setup();
    const intro = { card, step: startRecall(card, "again") };
    expect(nextRecall([intro], 0, card, false)).toBeUndefined();
    expect(nextRecall([intro], 1, undefined, false)).toBe(intro);
    const check = { card, step: scheduleRecall(card, 1, { method: "example", elapsed: 1000 }, []) };
    expect(nextRecall([check], 2, undefined, false)).toBeUndefined();
    expect(nextRecall([check], 3, undefined, false)).toBe(check);
    expect(nextRecall([check, intro], 3, undefined, false)).toBe(intro);
    expect(nextRecall([], 3, undefined, false)).toBeUndefined();
    expect(nextRecall([check], 1, undefined, true)).toBe(check);
    expect(scheduleRecall(card, 1, { method: "example", elapsed: 1000 }, [{ ...card, reps: 1 }])).toBeUndefined();
  });

  it("скрывает все вхождения и не подменяет часть слова, учитывает пустые и выключенные материалы", async () => {
    const { card } = await setup();
    expect(recallCues(card, ALL_PARTS)[0].text).toBe(card.word.mnemonic);
    expect(recallHint(card, ALL_PARTS)).toBe("We sat on the river ___.");
    const hidden = cardView({ cardHidden: "context,mnemonic,example" });
    expect(recallHint(card, hidden)).toBeUndefined();
    expect(recallCues(card, hidden)).toMatchObject([{ title: "Свяжи слово с собой" }]);
    card.word.context = "";
    card.word.example = "Bank or BANK?";
    expect(recallHint(card, ALL_PARTS)).toBe("___ or ___?");
    card.word.example = "The banker smiled.";
    expect(recallHint(card, ALL_PARTS)).toBeUndefined();
    card.word.term = "hold on";
    card.word.example = "Please hold on!";
    expect(recallHint(card, ALL_PARTS)).toBe("Please ___!");
    card.word.example = "";
    card.word.mnemonic = "";
    expect(recallCues(card, ALL_PARTS)).toEqual(recallCues(card, hidden));
  });
});

describe("итог серии в Mini App", () => {
  it("оставляет место только для оставшихся заданий и сохраняет отдельные подборки целиком", async () => {
    const { card } = await setup();
    const items = Array.from({ length: 12 }, (_, i) => ({ ...card, cardId: i, isNew: false }));
    expect(roundItems("reviews", items, 0)).toEqual(items.slice(0, 10));
    expect(roundItems("all", items, 7)).toEqual(items.slice(0, 3));
    expect(roundItems("all", items, 10)).toEqual([]);
    expect(roundItems("hard", items, 0)).toHaveLength(12);
    expect(roundItems("fresh", items, 0)).toHaveLength(12);
    expect(roundItems("all", items.map(c => ({ ...c, extra: true })), 0)).toHaveLength(12);
  });

  it("учитывает последний ответ на каждую карточку и отделяет знакомство от повторений", async () => {
    const { card } = await setup();
    const review = { ...card, cardId: 20, isNew: false, word: { ...card.word, term: "river" } };
    const other = { ...review, cardId: 21, word: { ...card.word, term: "steep" } };
    expect(roundWords([
      { card, correct: true }, { card: review, correct: false },
      { card: review, correct: true }, { card: other, correct: false },
    ])).toEqual({ introduced: ["bank"], remembered: ["river"], missed: ["steep"] });
  });
});
