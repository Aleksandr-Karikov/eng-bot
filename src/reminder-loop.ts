import { HTML } from "./bot/context";
import { dailyTasksKeyboard, learnKeyboard } from "./bot/keyboards";
import { digestText, dueNoticeText, goalReachedText, reminderText, trophiesText, weeklyReportText } from "./bot/texts";
import { collectWeeklyReports, markWeeklyReportSent } from "./services/weekly-report";
import { collectGoalsReached, lastWeekProgress, markGoalReached } from "./services/goals";
import { collectTrophies } from "./services/trophies";
import { collectDigests, markDigestSent } from "./services/digest";
import { listMembers } from "./services/rooms";
import { bossEnabled, bossFeed } from "./services/boss";
import type { Db } from "./db/client";
import type { Notifier } from "./notifier";
import { collectDailyTasksNotices, collectDueNotices, collectReminders, markDailyTasksNotified, markDueNotice, markReminded } from "./services/reminders";
import { sweep } from "./services/sweep";

export interface ReminderDeps {
  db: Db;
  notifier: Pick<Notifier, "dm">;
  now: () => Date;
  appUrl?: string;
}

/** Отправляет напоминания тем, кому пора. Возвращает число доставленных. */
export async function sendReminders(deps: ReminderDeps): Promise<number> {
  let sent = 0;
  for (const { user, due, date, friend, lastChance, challenge } of await collectReminders(deps.db, deps.now())) {
    try {
      const keyboard = learnKeyboard();
      if (challenge && deps.appUrl && URL.canParse(deps.appUrl)) {
        const url = new URL(deps.appUrl);
        if (url.pathname === "/app") url.pathname = "/app/";
        url.searchParams.set("tab", "reviews");
        if (url.protocol === "https:") keyboard.row().webApp("Проверить себя в карточках", url.href);
      }
      if (await deps.notifier.dm(user, reminderText(due, friend, lastChance, challenge), { ...HTML, reply_markup: keyboard })) {
        await markReminded(deps.db, user.id, date);
        // Ежедневное напоминание тоже считается уведомлением, чтобы «слова появились» не пришло следом.
        await markDueNotice(deps.db, user.id, deps.now());
        sent++;
      }
    } catch (err) {
      console.error("Reminder failed, will retry next tick", user.telegramId, err);
    }
  }
  return sent;
}

export async function sendDailyTasksNotices(deps: ReminderDeps): Promise<number> {
  if (!deps.appUrl || !URL.canParse(deps.appUrl)) return 0;
  const url = new URL(deps.appUrl);
  url.searchParams.set("tab", "daily-tasks");
  const reply_markup = dailyTasksKeyboard(url.href);
  let sent = 0;
  for (const { user, date, completed, total } of await collectDailyTasksNotices(deps.db, deps.now())) {
    try {
      if (await deps.notifier.dm(user, `🎯 Задания на день · выполнено ${completed} из ${total}`, { ...HTML, reply_markup })) {
        await markDailyTasksNotified(deps.db, user.id, date);
        sent++;
      }
    } catch (err) {
      console.error("Daily tasks notice failed, will retry", user.telegramId, err);
    }
  }
  return sent;
}

export interface DigestDeps extends ReminderDeps {
  /** Учитываем общий рубильник в личных поздравлениях с победой. */
  bossEnabled?: boolean;
  /** Папка кэша озвучки и голосовых записей — для уборки (E29). Не заданы — файлы не трогаем. */
  audioDir?: string;
  voiceSamplesDir?: string;
}

/** «Снова появились слова» — между ежедневными напоминаниями. Возвращает число доставленных. */
export async function sendDueNotices(deps: ReminderDeps): Promise<number> {
  let sent = 0;
  for (const { user, dueCount } of await collectDueNotices(deps.db, deps.now())) {
    try {
      if (await deps.notifier.dm(user, dueNoticeText(dueCount), { ...HTML, reply_markup: learnKeyboard() })) {
        await markDueNotice(deps.db, user.id, deps.now());
        sent++;
      }
    } catch (err) {
      console.error("Due notice failed, will retry", user.telegramId, err);
    }
  }
  return sent;
}

/** Личные итоги комнат без привязанной группы. Для групп рассылку не собираем. */
export async function sendDigests(deps: DigestDeps): Promise<void> {
  for (const { room, rows, duels, date } of await collectDigests(deps.db, deps.now())) {
    const text = digestText(room.name, rows, duels, await lastWeekProgress(deps.db, room, deps.now()));
    try {
      let delivered = false;
      for (const member of await listMembers(deps.db, room.id)) delivered = (await deps.notifier.dm(member, text, HTML)) || delivered;
      // Отмечаем только то, что действительно ушло: иначе сбой Telegram съедал итог навсегда.
      if (delivered) await markDigestSent(deps.db, room.id, date);
    } catch (err) {
      console.error("Digest failed, will retry next tick", room.id, err);
    }
  }
}

/** Личное поздравление для участников комнат без группы, которые включили босса. */
export async function sendGoalsReached(deps: DigestDeps): Promise<void> {
  for (const { room, progress, date } of await collectGoalsReached(deps.db, deps.now())) {
    const now = deps.now();
    // Добивающий удар — из той же ленты, что видит Mini App: иначе чат говорит «выполнила цель»,
    // а приложение показывает имя того, кто её закрыл (E12). Ошибку расчёта не превращаем в потерю
    // поздравления: без удара текст всё равно верный.
    const blow = await bossFeed(deps.db, room, now, 1, progress.target)
      .then((feed) => feed.finalBlow)
      .catch(() => undefined);
    const text = goalReachedText(room.name, progress, blow);
    try {
      let delivered = false;
      const recipients = (await listMembers(deps.db, room.id)).filter((member) => bossEnabled(member, deps.bossEnabled));
      for (const member of recipients) delivered = (await deps.notifier.dm(member, text, HTML)) || delivered;
      if (delivered) await markGoalReached(deps.db, room.id, date);
    } catch (err) {
      console.error("Goal message failed, will retry next tick", room.id, err);
    }
  }
}

/**
 * 🏆 Трофеи за закрытую неделю — каждому в личку, кто что-то получил.
 *
 * `onlyFreshWeeks` — комнату, за которую неделя уже посчитана (`rooms.trophies_week`), пропускаем
 * до всякой работы. Без этого признака расчёт шёл на каждом тике (раз в минуту): он читает всю таблицу
 * `trophies` и считает `weekFacts` по каждой комнате, то есть ~10 080 прогонов в неделю вместо одного
 * на комнату (E11). Скрипт бэкфилла этот флаг не ставит — он пересчитывает прошлые недели намеренно.
 */
export async function sendTrophies(deps: DigestDeps): Promise<void> {
  for (const { user, earned } of await collectTrophies(deps.db, deps.now(), { onlyFreshWeeks: true })) {
    if (earned.length === 0) continue;
    const text = trophiesText(earned);
    try {
      await deps.notifier.dm(user, text, HTML);
    } catch (err) {
      console.error("Trophy message failed", user.telegramId, err);
    }
  }
}

/** Личный итог недели — каждому в личку. */
export async function sendWeeklyReports(deps: DigestDeps): Promise<void> {
  for (const { user, report, date } of await collectWeeklyReports(deps.db, deps.now())) {
    try {
      if (await deps.notifier.dm(user, weeklyReportText(report), HTML)) await markWeeklyReportSent(deps.db, user.id, date);
    } catch (err) {
      console.error("Weekly report failed, will retry next tick", user.telegramId, err);
    }
  }
}

/** Уборка — раз в сутки, а не каждую минуту: она не срочная, а полный проход читает таблицы целиком. */
const SWEEP_EVERY_MS = 24 * 60 * 60_000;

export function startReminderLoop(deps: DigestDeps, intervalMs = 60_000): () => void {
  let running = false;
  let sweptAt = 0;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await sendReminders(deps);
      await sendDailyTasksNotices(deps);
      await sendDueNotices(deps);
      await sendDigests(deps);
      await sendGoalsReached(deps);
      await sendWeeklyReports(deps);
      await sendTrophies(deps);
      // Уборка накопившегося (E29): служебные таблицы и осиротевшие файлы. Не чаще раза в сутки
      // и без влияния на остальной тик — сбой уборки не должен мешать напоминаниям.
      if (deps.now().getTime() - sweptAt > SWEEP_EVERY_MS) {
        sweptAt = deps.now().getTime();
        try {
          const result = await sweep(deps.db, {
            now: deps.now(),
            audioDir: deps.audioDir,
            voiceSamplesDir: deps.voiceSamplesDir,
          });
          const total = result.usageCounters + result.dailySpend + result.combatSpends + result.duelPoints;
          if (total > 0 || result.audioFiles > 0 || result.voiceFiles > 0) {
            console.log(
              `Sweep: счётчики ${result.usageCounters}, расход ${result.dailySpend}, бой ${result.combatSpends}, ` +
              `дуэли ${result.duelPoints}, before ${result.beforeCleared}, аудио ${result.audioFiles}, голос ${result.voiceFiles}`,
            );
          }
        } catch (err) {
          console.error("Sweep failed", err);
        }
      }
    } catch (err) {
      console.error("Reminder tick failed", err);
    } finally {
      running = false;
    }
  };
  void tick();
  // setInterval не ждёт промис: ошибку внутри tick ловит сам tick, наружу она не уходит.
  const handle = setInterval(() => void tick(), intervalMs);
  return () => clearInterval(handle);
}
