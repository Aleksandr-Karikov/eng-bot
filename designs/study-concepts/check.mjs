/** Запуск из корня проекта через node designs/study-concepts/check.mjs. */
import assert from "node:assert/strict";
import puppeteer from "puppeteer-core";

const browser = await puppeteer.launch(process.env.CHROME_PATH
  ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" });
try {
  const page = await browser.newPage();
  const problems = [];
  page.on("pageerror", error => problems.push(error.message));
  page.on("request", request => {
    if (!request.url().startsWith("file:")) problems.push(request.url());
  });
  const click = (parent, action) => page.click(parent + ' [data-action="' + action + '"]');
  await page.goto(new URL("./index.html", import.meta.url).href);
  await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
  for (const width of [320, 390, 768, 1024, 1280]) {
    await page.setViewport({ width, height: width === 320 ? 690 : 844 });
    for (const theme of ["light", "dark"]) {
      await page.click("#theme");
      for (const i of width <= 1020 ? [0, 1, 2] : [0]) {
        if (width <= 1020) await click("#mobile", i);
        for (const step of ["start", "card", "reveal", "translate", "result", "progress"]) {
          await click("#jump", step);
          const sizes = await page.evaluate(() => Array.from(document.querySelectorAll(".screen"))
            .filter(el => el.clientWidth).map(el => [el.dataset.theme, el.scrollWidth - el.clientWidth]));
          assert.deepEqual(sizes, Array(width <= 1020 ? 1 : 3).fill([theme, 0]), width + " " + step);
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        }
      }
    }
    await page.click("#theme");
  }

  await page.setViewport({ width: 1366, height: 880 });
  for (const index of [0, 1, 2]) {
    await page.click("#reset");
    const parent = ".c" + index;
    const act = action => click(parent, action);
    const contains = (selector, text) => page.$eval(parent + " " + selector,
      (el, expected) => el.innerText.includes(expected), text);
    if (index !== 0) await act("card");
    for (let n = 0; n < 3; n++) {
      await act("reveal");
      await act("example");
      await act(n === 1 ? "miss" : "know");
    }
    assert.ok(await contains(".outcome", "2 из 3"));
    await act("undo");
    await act("miss");
    assert.ok(await contains(".outcome", "1 из 3"));
    await act("translate");
    assert.ok(await page.$eval(parent + " .primary", el => el.disabled));
    if (index === 1) {
      for (const j of [1, 4, 5, 3, 2, 0]) await act("add-" + j);
      await act("remove-1");
    } else await page.type(parent + " textarea", "I won't meet the deadline.");
    await act("check");
    assert.ok(await contains(".feedback", "Можно так сказать"));
    await act("result");
    await act("progress");
    await act("result");
    await act("reset");
  }
  await click(".c2", "translate");
  await page.type(".c2 textarea", "<em>another option</em>");
  await click(".c2", "check");
  assert.ok(await page.$eval(".c2 .mine", el => el.textContent === "<em>another option</em>" && !el.children.length));
  await click(".c2", "again");
  await click(".c2", "hint");
  assert.ok(await page.$eval(".c2 .feedback", el => el.innerText.includes("Пример ответа")));
  assert.deepEqual(problems, []);
  console.log("Три занятия, обе темы и адаптивная раскладка проверены.");
} finally {
  await browser.close();
}
