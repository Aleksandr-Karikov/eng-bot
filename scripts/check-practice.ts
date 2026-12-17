/** После сборки app/ запусти npx tsx scripts/check-practice.ts. Нужен Chrome или CHROME_PATH. */
import assert from "node:assert/strict";
import { once } from "node:events";
import { mock } from "node:test";
import { sign } from "@telegram-apps/init-data-node";
import puppeteer from "puppeteer-core";
import { startAppServer } from "../src/app/server";
import { cards } from "../src/db/schema";
import { createRoom } from "../src/services/rooms";
import { updateUser } from "../src/services/users";
import { saveWord } from "../src/services/words";
import { botHarness } from "../tests/bot-harness";
import { newCard, review } from "../src/srs/srs";
import { at, DAY, makeUser, T0 } from "../tests/helpers";

const { db, deps } = botHarness();
const user = await updateUser(db, (await makeUser(db, 100)).id, {
  cardHidden: "audio,picture", modeDrill: false, modeRuEn: false, modeSentence: false, modeCloze: false,
  modeCollocation: false, modeListen: false,
});
const room = await createRoom(db, { name: "Английский", createdBy: user.id, now: T0 });
await saveWord(db, { roomId: room.id, addedBy: user.id, now: T0,
  draft: { term: "reluctant", translation: "неохотный", example: "", explanation: "" } });

const botToken = "123:test-token";
const browser = await puppeteer.launch(process.env.CHROME_PATH
  ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" });
const server = startAppServer({ deps, botToken }, 0);
try {
  await once(server, "listening");
  const addr = server.address();
  assert(addr && typeof addr !== "string");
  const origin = "http://127.0.0.1:" + addr.port;
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  // Проверка срока подписи Telegram использует часы процесса.
  mock.timers.enable({ apis: ["Date"], now: T0 });
  const auth = sign({ user: { id: 100, first_name: "Test" } }, botToken, T0);
  let ratings = 0;
  await page.setRequestInterception(true);
  page.on("request", r => {
    if (r.url() === origin + "/api/answer") ratings++;
    if (r.url().startsWith(origin + "/api/")) {
      void r.continue({ headers: { ...r.headers(), authorization: "tma " + auth } });
    } else void r.continue();
  });
  const click = async (label: string) => {
    const button = await page.waitForFunction(text => Array.from(document.querySelectorAll("button"))
      .find(el => !el.disabled && el.offsetHeight && el.innerText.trim() === text)!, {}, label);
    await button.click();
    await button.dispose();
  };
  const menu = async (label: string) => {
    await page.click('[aria-label="Меню"]');
    await click(label);
  };
  await page.setViewport({ width: 320, height: 690 });
  await page.goto(origin + "/app/?tab=boss");
  await page.waitForSelector(".day-ring");
  await menu("Слова");
  await page.waitForSelector(".word-list-control");
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.type(".word-search", "неохот");
  await page.click(".word-list-control");
  await page.waitForSelector(".word-head");
  await menu("Настройки");
  await page.waitForSelector(".settings-list");
  assert.doesNotMatch(await page.$eval(".settings-list", el => el.textContent), /босс/i);
  await menu("Сегодня");
  await page.goto(origin + "/app/");
  await page.waitForSelector(".day-ring");
  assert.equal(await page.$eval(".day-ring", el => el.getAttribute("aria-valuenow")), "0");
  assert.equal(await page.$(".card-spoiler"), null);
  await page.click(".today-plan button");
  await page.waitForSelector(".card-spoiler", { visible: true });
  assert.equal(await page.$eval(".card-reveal-content", el => el.hasAttribute("hidden")), true);
  await page.focus(".card-spoiler");
  await page.keyboard.press("Enter");
  await page.waitForSelector(".card-reveal-content", { visible: true });
  await page.evaluate(() => {
    const good = Array.from(document.querySelectorAll("button")).find(el => el.innerText === "Помню")!;
    good.click();
    good.click();
  });
  await page.waitForSelector('[aria-label="Отменить последний ответ"]');
  assert.equal(ratings, 1);
  await page.click('[aria-label="Отменить последний ответ"]');
  await page.waitForSelector(".card-spoiler", { visible: true });

  // Возврат через вкладки сохраняет режим, счётчик и уже показанный ответ.
  for (const term of ["shortage", "inhibit", "affair", "before", "after", "find", "keep", "tell", "wish", "see", "make"]) {
    await saveWord(db, { roomId: room.id, addedBy: user.id, now: T0,
      draft: { term, translation: "пример", example: "An example.", explanation: "Пояснение." } });
  }
  const old = review(newCard(at(-45 * DAY)).fsrs, "easy", at(-45 * DAY));
  await db.update(cards).set({ ...old, due: T0 });
  await page.evaluate(() => localStorage.setItem("wordboss-mode", "fresh"));
  await page.goto(origin + "/app/?tab=learn");
  await page.waitForSelector(".card-spoiler", { visible: true });
  assert.equal(await page.$eval(".top-count", el => el.textContent), "0 / 10");
  assert.equal(await page.$eval(".study-tabs", el => getComputedStyle(el).display), "none");
  await page.click('[aria-label="Показать режимы"]');
  await click("Без зачёта");
  await click("Показать ответ");
  await click("Забыл");
  await page.waitForFunction(() => document.querySelector(".top-count")?.textContent === "1 / 12");
  await click("Показать ответ");
  const question = await page.$eval(".term", el => el.textContent);
  await menu("Перевод");
  await click("Карточки");
  assert.equal(await page.$eval(".term", el => el.textContent), question);
  assert.equal(await page.$eval(".top-count", el => el.textContent), "1 / 12");
  await page.waitForSelector(".card-reveal-content", { visible: true });
  await menu("Задания на день");
  await page.waitForSelector(".task-list button", { visible: true });
  await page.click(".task-list button");
  await page.waitForSelector(".card-spoiler", { visible: true });
  for (let n = 0; n < 10; n++) {
    await click("Показать ответ");
    await click(n === 0 ? "Забыл" : "Помню");
    if (n === 0) await click("Дальше");
    if (n === 2) {
      await click("Сверить");
      await menu("Прогресс");
      await click("Карточки");
      await page.waitForSelector(".quick-recall", { visible: true });
      await click("Дальше");
    }
  }
  await page.waitForSelector(".learn-result");
  assert.match(await page.$eval(".learn-result", el => el.textContent), /Вспомнил 9 из 10/);
  await page.waitForSelector(".learn-result .day-ring");
  await click("Сегодня");
  await page.waitForSelector(".today-panel .day-ring");
  assert.equal(await page.$eval(".today-panel .day-ring", el => el.getAttribute("aria-valuenow") === el.getAttribute("aria-valuemax")), true);
  assert.equal(await page.$eval(".today-plan button", el => el.textContent.trim()), "Перейти к переводу");
  await click("Карточки");
  await page.click(".round-words summary");
  await page.waitForSelector(".round-words .result-stat", { visible: true });
  await page.click('[aria-label="Отменить последний ответ"]');
  await page.waitForSelector(".card-spoiler", { visible: true });
  assert.equal(await page.$eval(".top-count", el => el.textContent), "9 / 10");
  await click("Показать ответ");
  await click("Помню");
  await click("Продолжить занятие");
  await page.waitForSelector(".card-spoiler", { visible: true });
  assert.equal(await page.$eval(".top-count", el => el.textContent), "0 / 2");

  await page.goto(origin + "/app/?tab=translate");
  await click("Заниматься 10 минут");
  const draft = "I'm looking for a gift.";
  await page.waitForSelector(".translate-screen textarea");
  await page.type(".translate-screen textarea", draft);
  const position = await page.evaluate(() => {
    window.scrollTo(0, document.body.scrollHeight);
    return window.scrollY;
  });
  await click("Прогресс");
  await page.waitForSelector(".rhythm-week");
  await page.waitForSelector(".vocabulary-growth");
  assert.equal(await page.$$(".week-plot > div").then(items => items.length), 7);
  await page.$eval(".learning-awards summary", el => el.scrollIntoView({ block: "center" }));
  await page.click(".learning-awards summary");
  await page.waitForSelector(".learning-awards[open] small", { visible: true });
  await page.click(".learning-awards summary");
  await page.$eval(".chart-details summary", el => el.scrollIntoView({ block: "center" }));
  await page.click(".chart-details summary");
  await page.waitForSelector(".progress-period", { visible: true });
  await click("Перевод");
  await page.waitForSelector(".translate-screen textarea");
  assert.equal(await page.$eval(".translate-screen textarea", el => el.value), draft);
  assert.equal(await page.evaluate(() => window.scrollY), position);
  for (let i = 0; i < 8; i++) {
    if (i === 1) {
      await page.waitForSelector(".translate-screen textarea");
      assert.equal(await page.$eval(".translate-screen textarea", el => el.value), "");
    }
    if (i === 3) {
      await page.waitForSelector(".phrase-tip");
      await page.type(".translate-screen textarea", "My answer");
      assert.equal((await page.$$(".phrase-tip")).length, 1);
      assert.ok(await page.$eval(".translation-entry button[type=submit]", el =>
        el.getBoundingClientRect().bottom <= document.querySelector(".study-tabs")!.getBoundingClientRect().top));
    }
    await click(i === 0 ? "Показать выражение" : "Показать вариант");
    await page.waitForSelector(".word-guess-feedback", { visible: true });
    assert.equal(await page.$(".phrase-tip"), null);
    await click(i === 7 ? "К итогам" : "Дальше");
  }
  await page.waitForSelector(".lesson-result");
  assert.equal(await page.$(".speaking-round"), null);
  assert.equal(await page.$("textarea"), null);
  for (const width of [320, 390, 768]) {
    await page.setViewport({ width, height: 844 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    assert.ok(await page.$eval(".translate-screen > button", el => el.getBoundingClientRect().height <= 60));
  }
  await page.click(".speaking-link");
  await click("Запустить таймер");
  await click("Завершить попытку");
  await click("К итогам");
  await click("Разбор последнего ответа");
  await click("К итогам");
  await page.reload();
  await page.waitForSelector(".lesson-result");
  assert.equal(await page.$(".speaking-round"), null);
  // Разбор позволяет повторить фразу без нового запроса проверки.
  deps.tutor.translationTask = async () => ({ ru: "Я не успеваю в срок.", en: "I will miss the deadline.", word: "", topic: "" });
  await page.click(".translate-screen > .practice-details summary");
  await click("На английский");
  await page.waitForSelector(".translate-screen textarea");
  assert.equal(await page.$(".rebuild"), null);
  await click("Показать вариант");
  await page.waitForSelector(".rebuild summary");
  await page.click(".rebuild summary");
  for (const word of ["I", "will", "miss", "the", "deadline."]) await click(word);
  assert.match(await page.$eval(".rebuild", el => el.textContent), /Получилось/);
  console.log("Цель дня, карточки, отмена, тренировка, пересказ, прогресс и повтор фразы проверены.");
} finally {
  mock.timers.reset();
  server.close();
  await browser.close();
}
