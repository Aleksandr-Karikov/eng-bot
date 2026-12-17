/** После сборки app/ запусти npx tsx scripts/check-practice.ts. Нужен Chrome или CHROME_PATH. */
import assert from "node:assert/strict";
import { once } from "node:events";
import { mock } from "node:test";
import { sign } from "@telegram-apps/init-data-node";
import puppeteer from "puppeteer-core";
import { startAppServer } from "../src/app/server";
import { createRoom } from "../src/services/rooms";
import { updateUser } from "../src/services/users";
import { saveWord } from "../src/services/words";
import { botHarness } from "../tests/bot-harness";
import { makeUser, T0 } from "../tests/helpers";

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
  await page.setViewport({ width: 320, height: 690 });
  await page.goto(origin + "/app/");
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

  await page.goto(origin + "/app/?tab=translate");
  await click("Заниматься 10 минут");
  for (let i = 0; i < 8; i++) {
    await click(i === 0 ? "Показать выражение" : "Показать вариант");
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
  console.log("Карточка, отмена, тренировка, пересказ и возврат к итогам прошли проверку.");
} finally {
  mock.timers.reset();
  server.close();
  await browser.close();
}
