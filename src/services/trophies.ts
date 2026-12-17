import { and, asc, desc, eq, gte, lt } from "drizzle-orm";
import type { Db } from "../db/client";
import { cards, reviewLogs, rooms, roomMembers, trophies, users, words, type Room, type User } from "../db/schema";
import { FALLBACK_TZ, latestDigestMoment, roomTimeZone, WEEK_MS } from "./digest";
import { localParts } from "../time";
import { DEFAULT_WEEKLY_GOAL, gradedReview } from "./goals";

/**
 * 🏆 Трофеи недели.
 *
 * Правила, из которых всё следует:
 *
 * 1. Трофей — следствие обычной тренировки, а не отдельное действие. Ничего не награждается за «зайди».
 * 2. Учитываются оценки карточек, кроме «Уже знаю».
 * 3. Сравнение с другими доступно в общих комнатах.
 *
 * Выдаются раз в неделю, в воскресенье вместе с дайджестом — когда неделя закрыта и считать есть что.
 */

/** Как часто выдаётся трофей: раз в жизни или каждую неделю. */
export type TrophyRepeat = "once" | "weekly";

export interface TrophyDef {
  kind: string;
  emoji: string;
  title: string;
  /** Условие словами — показывается в коллекции, чтобы было видно, как получить. */
  how: string;
  repeat: TrophyRepeat;
  /** Нужна комната с 2+ участниками: «больше всех» среди одного себя бессмысленно. */
  needsCompany?: boolean;
}

export const TROPHIES: TrophyDef[] = [
  // Общая цель и личный вклад
  { kind: "team-win", emoji: "🏆", title: "Победа команды", how: "участвовал в выполнении цели комнаты", repeat: "weekly", needsCompany: true },
  { kind: "overkill", emoji: "🔥", title: "С запасом", how: "комната выполнила не менее 150% цели недели", repeat: "weekly" },
  { kind: "top", emoji: "👑", title: "Больше всех", how: "больше всех ответов в комнате", repeat: "weekly", needsCompany: true },
  { kind: "almost", emoji: "🥈", title: "Почти", how: "второе место, отставание ≤5%", repeat: "weekly", needsCompany: true },

  // 🃏 Мемные — все одноразовые
  { kind: "night", emoji: "🌙", title: "Ночной охотник", how: "от 10 ответов за неделю, из них ≥30% между 00:00 и 05:00", repeat: "once" },
  { kind: "forgetful", emoji: "😭", title: "Забывчивый", how: "больше всех «Забыл» в комнате", repeat: "once", needsCompany: true },

  // 💪 Упорство
  { kind: "iron-week", emoji: "🔥", title: "Железная неделя", how: "отвечал все 7 дней без пропуска", repeat: "weekly" },
  { kind: "early-bird", emoji: "🌅", title: "Ранняя птица", how: "от 10 ответов за неделю, из них ≥50% до 9 утра", repeat: "weekly" },

  // 🎓 Умения
  { kind: "listener", emoji: "🎧", title: "На слух", how: "≥20 диктантов за неделю", repeat: "weekly" },
  { kind: "writer", emoji: "✍️", title: "Писатель", how: "≥10 своих предложений за неделю", repeat: "weekly" },
  { kind: "sniper", emoji: "🎯", title: "Снайпер", how: "точность ≥90% при ≥100 ответах", repeat: "weekly" },
];

export const TROPHY_BY_KIND = new Map(TROPHIES.map((t) => [t.kind, t]));

/**
 * Час суток в поясе комнаты: «ночной охотник» и «ранняя птица» должны считаться там, где живёт комната,
 * а не по общему поясу. Иначе у человека в Москве ночные ответы попадали бы в «утро».
 */
const hourIn = (at: Date, timeZone: string = FALLBACK_TZ) => Number(localParts(timeZone, at).time.slice(0, 2));

/** Ключ недели — дата воскресенья по поясу комнаты, как у цели и дайджеста. */
export const weekKey = (now: Date, timeZone: string = FALLBACK_TZ): string => latestDigestMoment(now, timeZone).date;

/** Найденный трофей до записи в базу. */
export interface FoundTrophy {
  kind: string;
  value: number;
}

export interface WeekFacts {
  week: string;
  room: Room;
  /** Сырые ответы каждого: для «Железной недели» и точности. */
  answers: Map<number, Array<{ rating: string; stage: string | null; at: Date }>>;
  target: number;
  done: number;
  members: number;
  /** Пояс комнаты: в нём считаются «ночь» и «утро» — там же, где кончается неделя. */
  timeZone: string;
}

/** Собираем всё, что нужно трофеям за одну неделю, одним проходом по данным комнаты. */
export async function weekFacts(db: Db, room: Room, now: Date): Promise<WeekFacts> {
  const week = latestDigestMoment(now, roomTimeZone(room));
  const end = week.at;
  const start = new Date(end.getTime() - WEEK_MS);
  const rows = await db
    .select({ userId: reviewLogs.userId, rating: reviewLogs.rating, stage: reviewLogs.stage, at: reviewLogs.reviewedAt })
    .from(reviewLogs)
    .innerJoin(cards, eq(reviewLogs.cardId, cards.id))
    .innerJoin(words, eq(cards.wordId, words.id))
    .where(and(eq(words.roomId, room.id), gradedReview, gte(reviewLogs.reviewedAt, start), lt(reviewLogs.reviewedAt, end)))
    .orderBy(asc(reviewLogs.reviewedAt), asc(reviewLogs.id));

  const answers = new Map<number, Array<{ rating: string; stage: string | null; at: Date }>>();
  for (const r of rows) {
    const list = answers.get(r.userId) ?? [];
    list.push({ rating: r.rating, stage: r.stage, at: r.at });
    answers.set(r.userId, list);
  }
  return {
    week: week.date,
    room,
    answers,
    target: room.weeklyGoal || DEFAULT_WEEKLY_GOAL,
    done: rows.length,
    members: (await db.select().from(roomMembers).where(eq(roomMembers.roomId, room.id))).length,
    timeZone: roomTimeZone(room),
  };
}

/** Трофеи одного человека за закрытую неделю. Чистая функция — тестируется без базы. */
export function trophiesFor(facts: WeekFacts, userId: number, alreadyOnce: Set<string>): FoundTrophy[] {
  const mineAnswers = facts.answers.get(userId) ?? [];
  const mine = mineAnswers.length;
  const found: FoundTrophy[] = [];
  const add = (kind: string, value = mine) => {
    const def = TROPHY_BY_KIND.get(kind);
    if (!def) return;
    if (def.needsCompany && facts.members < 2) return;
    // Одноразовый трофей второй раз не выдаём — ни в этом сезоне, ни в прошлом.
    if (def.repeat === "once" && alreadyOnce.has(kind)) return;
    found.push({ kind, value });
  };

  if (!mine) return found;
  if (facts.done >= facts.target) add("team-win");
  if (facts.done >= facts.target * 1.5) add("overkill");

  const others = [...facts.answers.keys()].filter((id) => id !== userId);
  if (others.length) {
    const counts = others.map(id => facts.answers.get(id)!.length);
    const max = Math.max(...counts);
    if (mine > max) add("top");
    else if (counts.filter(n => n > mine).length === 1 && max - mine <= max * 0.05) add("almost");
    // 😭 Забывчивый: больше всех «Забыл».
    const forgot = (id: number) => (facts.answers.get(id) ?? []).filter((a) => a.rating === "again").length;
    if (forgot(userId) > Math.max(...others.map(forgot))) add("forgetful", forgot(userId));
  }

  // 🌙 Ночной охотник: треть ответов после полуночи.
  const night = mineAnswers.filter((a) => hourIn(a.at, facts.timeZone) < 5).length;
  if (mineAnswers.length >= 10 && night / mineAnswers.length >= 0.3) add("night", night);

  // 💪 Упорство
  const days = new Set(mineAnswers.map((a) => new Date(`${localParts(facts.timeZone, a.at).date}T12:00:00Z`).getUTCDay()));
  if (days.size === 7) add("iron-week", 7);
  const morning = mineAnswers.filter((a) => hourIn(a.at, facts.timeZone) < 9).length;
  if (mineAnswers.length >= 10 && morning / mineAnswers.length >= 0.5) add("early-bird", morning);

  // 🎓 Умения
  const staged = (s: string[]) => mineAnswers.filter((a) => a.stage !== null && s.includes(a.stage)).length;
  if (staged(["listen", "app_listen"]) >= 20) add("listener", staged(["listen", "app_listen"]));
  if (staged(["sentence", "app_sentence"]) >= 10) add("writer", staged(["sentence", "app_sentence"]));
  const good = mineAnswers.filter((a) => a.rating !== "again").length;
  if (mineAnswers.length >= 100 && good / mineAnswers.length >= 0.9) add("sniper", mineAnswers.length);

  return found;
}

/**
 * Выдать трофеи за только что закрытую неделю во всех комнатах.
 * Идемпотентно: уникальный индекс (userId, kind, week) не даёт выдать дважды.
 *
 * Неделя считается по поясу каждой комнаты, поэтому отбор идёт внутри цикла, а не одним ключом на всех:
 * у комнаты в Москве и в Новосибирске это разные даты воскресенья.
 */
export interface CollectTrophiesOptions {
  dryRun?: boolean;
  weeklyOnly?: boolean;
  /**
   * Считать только комнаты, которых не было в прошлый тик: у них `trophiesWeek` не равен текущей неделе.
   *
   * Включает фоновый цикл; скрипт бэкфилла (`scripts/backfill-trophies.ts`) выключает, потому что там
   * намеренно пересчитываются прошлые недели. Без этого различия бэкфилл после первого прогона
   * перестал бы находить что-либо.
   */
  onlyFreshWeeks?: boolean;
}

export async function collectTrophies(db: Db, now: Date, options: CollectTrophiesOptions = {}): Promise<Array<{ user: User; earned: TrophyDef[] }>> {
  const already = await db.select({ userId: trophies.userId, kind: trophies.kind, week: trophies.week }).from(trophies);
  const onceHad = new Map<number, Set<string>>();
  for (const row of already) {
    const set = onceHad.get(row.userId) ?? new Set<string>();
    set.add(row.kind);
    onceHad.set(row.userId, set);
  }
  const mintedThisWeek = new Map<string, Set<string>>();
  for (const row of already) {
    const set = mintedThisWeek.get(row.week) ?? new Set<string>();
    set.add(`${row.userId}:${row.kind}`);
    mintedThisWeek.set(row.week, set);
  }

  const result: Array<{ user: User; earned: TrophyDef[] }> = [];
  for (const room of await db.select().from(rooms)) {
    // Недельный расчёт дорогой: читает всю таблицу trophies и считает weekFacts по каждой комнате.
    // Фоновый тик идёт раз в минуту, поэтому комнату, за которую неделя уже посчитана, пропускаем
    // до всякой работы (E11). Отметку ставит вызывающий — после того как трофеи реально выданы.
    const week = weekKey(now, roomTimeZone(room));
    if (options.onlyFreshWeeks && room.trophiesWeek === week) continue;
    const facts = await weekFacts(db, room, now);
    if (facts.done === 0) {
      // Пустая неделя: пересчитывать её каждый тик незачем — отмечаем, что смотрели.
      if (options.onlyFreshWeeks && !options.dryRun) await markTrophiesWeek(db, room.id, week);
      continue;
    }
    const weeksThis = mintedThisWeek.get(week) ?? new Set<string>();
    mintedThisWeek.set(week, weeksThis);
    for (const userId of facts.answers.keys()) {
      const fresh = trophiesFor(facts, userId, onceHad.get(userId) ?? new Set()).filter((t) => !weeksThis.has(`${userId}:${t.kind}`) && (!options.weeklyOnly || TROPHY_BY_KIND.get(t.kind)?.repeat === "weekly"));
      if (fresh.length === 0) continue;
      for (const t of fresh) {
        weeksThis.add(`${userId}:${t.kind}`);
        if (TROPHY_BY_KIND.get(t.kind)?.repeat === "once") {
          const had = onceHad.get(userId) ?? new Set<string>();
          had.add(t.kind);
          onceHad.set(userId, had);
        }
        if (options.dryRun) continue;
        await db
          .insert(trophies)
          .values({ userId, kind: t.kind, week, roomId: room.id, roomName: room.name, value: t.value, createdAt: now })
          .onConflictDoNothing();
      }
      const [user] = await db.select().from(users).where(eq(users.id, userId));
      if (user) result.push({ user, earned: fresh.map((f) => TROPHY_BY_KIND.get(f.kind)!).filter(Boolean) });
    }
    // Неделя посчитана — вторую попытку делать не нужно. Ставится здесь, а не до расчёта: если упасть
    // посередине, отметки не будет, и следующий тик повторит работу, а не потеряет трофеи.
    if (options.onlyFreshWeeks && !options.dryRun) await markTrophiesWeek(db, room.id, week);
  }
  return result;
}

/**
 * Отметить неделю, за которую трофеи комнаты посчитаны.
 *
 * Нужна только фоновому циклу (см. `onlyFreshWeeks`). Бэкфилл её не ставит и не читает: он намеренно
 * пересчитывает прошлые недели, и отметка «уже смотрели» там была бы ошибкой.
 */
export async function markTrophiesWeek(db: Db, roomId: number, week: string): Promise<void> {
  await db.update(rooms).set({ trophiesWeek: week }).where(eq(rooms.id, roomId));
}

/** Коллекция человека: что получено и сколько раз, новые сверху. */
export async function userTrophies(db: Db, userId: number) {
  const rows = await db.select().from(trophies).where(eq(trophies.userId, userId)).orderBy(desc(trophies.id));
  const counts = new Map<string, { def: TrophyDef; count: number; lastWeek: string; room: string }>();
  for (const row of rows) {
    const def = TROPHY_BY_KIND.get(row.kind);
    if (!def) continue;
    const entry = counts.get(row.kind);
    if (entry) entry.count++;
    else counts.set(row.kind, { def, count: 1, lastWeek: row.week, room: row.roomName });
  }
  return {
    earned: [...counts.values()],
    remaining: TROPHIES.filter(def => !counts.has(def.kind)),
    total: counts.size,
    of: TROPHIES.length,
  };
}
