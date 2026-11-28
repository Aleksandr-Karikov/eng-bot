import { EN, langForms } from "../lang";
import { and, asc, eq, inArray } from "drizzle-orm";
import { State } from "ts-fsrs";
import type { Deps } from "../bot/context";
import { CARD_PART_LABELS, MODE_LABELS, NEW_PER_DAY_CHOICES } from "../bot/keyboards";
import { cards, reviewLogs, rooms, words, type CardRow, type User, type Word } from "../db/schema";
import { CARD_PARTS, cardView, toggleCardPart, type CardPart } from "../services/card-view";
import { autoVoice, toggleVoiceAccent, VOICE_ACCENTS, type VoiceAccent } from "../services/voice";
import { dropCard, restoreCard } from "../services/cards";
import { storedCollocations } from "../services/collocations";
import { KNOW_STAGE } from "../services/goals";
import { isSpacedReview, learningSelection } from "../services/learning";
import { isStormHard } from "../services/storm";
import { checkAndCount, checkAndCountWord, QUOTAS, wordsLeft } from "../services/limits";
import { ensurePersonalRoom, getRoom, isMember, listUserRooms } from "../services/rooms";
import { isLearned } from "../services/stats";
import { ACTIVE_LEARNING_CHOICES, DEFAULT_ACTIVE_LEARNING_LIMIT, DEFAULT_NEW_PER_DAY, MAX_LEARNING_LIMIT, setActiveLearningLimit, setNewPerDay, updateUser, type UserPatch } from "../services/users";
import { deleteWord, getWord, listRoomWords, parseAddInput, saveWord, setMnemonic, setUsefulness, updateWord, findWord, normalizeTerm } from "../services/words";
import type { CorrectionWord } from "../llm/enricher";
import { prepareWord } from "../services/prepare-word";
import { broadcastWord } from "../bot/word-flow";
import { localPartsFormatter } from "../time";

/** Как слово идёт у этого человека: нет карточки — убрал у себя («🙈 Не для меня»). */
export type WordStatus = "new" | "learning" | "known" | "hard" | "scheduled" | "paused" | "dropped";

export interface AppWordItem {
  id: number;
  term: string;
  translation: string;
  usefulness: number | null;
  status: WordStatus;
  room?: string;
  /** Местное время повтора. null — уже доступен, отсутствие — без расписания в обычной очереди. */
  nextReview?: string | null;
}

/** Слова текущей комнаты и общая личная подборка активного обучения. */
export async function appWords(deps: Deps, user: User) {
  const { limit, active } = await learningSelection(deps.db, user.id);
  const room = user.currentRoomId != null ? await getRoom(deps.db, user.currentRoomId) : undefined;
  if (!room) return { room: null, words: [], active: [], limit };
  const list = await listRoomWords(deps.db, room.id);
  const ids = list.map((w) => w.id);
  const mine = ids.length ? await deps.db.select().from(cards).where(and(eq(cards.userId, user.id), inArray(cards.wordId, ids))) : [];
  const history = new Map<number, string[]>();
  const markedKnown = new Set<number>();
  const cardIds = mine.map((c) => c.id);
  if (cardIds.length) {
    const logs = await deps.db
      .select({ cardId: reviewLogs.cardId, rating: reviewLogs.rating, stage: reviewLogs.stage })
      .from(reviewLogs)
      .where(inArray(reviewLogs.cardId, cardIds)).orderBy(asc(reviewLogs.id));
    for (const { cardId, rating, stage } of logs) {
      history.set(cardId, [...(history.get(cardId) ?? []), rating]);
      if (stage === KNOW_STAGE) markedKnown.add(cardId);
    }
  }
  const byWord = new Map(mine.map((c) => [c.wordId, c]));
  const activeIds = new Set(active.map(({ id }) => id));
  const now = deps.now();
  const localTime = localPartsFormatter(user.timezone);
  const nextReview = ({ state, due }: Pick<CardRow, "state" | "due">) => {
    if (state === State.New) return undefined;
    if (due <= now) return null;
    const { date, time } = localTime(due);
    const [year, month, day] = date.split("-");
    return `${day}.${month}.${year} в ${time}`;
  };
  const roomItems = list.map((w): AppWordItem => {
    const card = byWord.get(w.id);
    const status: WordStatus = !card
      ? "dropped"
      : activeIds.has(card.id)
        ? isStormHard(history.get(card.id) ?? []) ? "hard" : "learning"
        : card.state === State.New
          ? "new"
          : isLearned(card) || (card.reps === 1 && markedKnown.has(card.id))
            ? "known"
            : isSpacedReview(card) ? "scheduled" : "paused";
    return {
      id: w.id, term: w.term, translation: w.translation, usefulness: w.usefulness, status,
      nextReview: card && status !== "paused" ? nextReview(card) : undefined,
    };
  });
  const activeRows = await deps.db.select({ id: words.id, term: words.term, translation: words.translation, usefulness: words.usefulness, room: rooms.name })
    .from(words).innerJoin(rooms, eq(words.roomId, rooms.id))
    .where(inArray(words.id, active.map(({ wordId }) => wordId)));
  const statusByWord = new Map(roomItems.map(({ id, status }) => [id, status]));
  const activeByWord = new Map(activeRows.map((word) => [word.id, word]));
  return {
    room: room.name,
    words: roomItems,
    limit,
    active: active.flatMap((card): AppWordItem[] => {
      const word = activeByWord.get(card.wordId);
      return word ? [{ ...word, status: statusByWord.get(card.wordId) ?? "learning", nextReview: nextReview(card) }] : [];
    }),
  };
}

/** Слово — только из комнаты, где человек состоит: чужие слова через API не достать и не изменить. */
export async function memberWord(deps: Deps, user: User, wordId: number): Promise<Word | undefined> {
  const word = Number.isInteger(wordId) ? await getWord(deps.db, wordId) : undefined;
  return word && (await isMember(deps.db, word.roomId, user.id)) ? word : undefined;
}

export async function appWordDetails(deps: Deps, user: User, word: Word) {
  const [card] = await deps.db.select({ id: cards.id }).from(cards).where(and(eq(cards.userId, user.id), eq(cards.wordId, word.id)));
  return {
    id: word.id,
    term: word.term,
    translation: word.translation,
    explanation: word.explanation,
    example: word.example,
    context: word.context,
    moreContexts: JSON.parse(word.moreContexts || "[]") as Array<{ text: string; title: string }>,
    collocations: storedCollocations(word)?.items ?? [],
    mnemonic: word.mnemonic,
    leechHelp: word.leechHelp,
    usefulnessNote: word.usefulnessNote,
    partOfSpeech: word.partOfSpeech,
    cefr: word.cefr,
    forms: JSON.parse(word.forms || "[]") as Array<{ form: string; label: string }>,
    synonyms: JSON.parse(word.synonyms || "[]") as Array<{ term: string; translation: string }>,
    antonyms: JSON.parse(word.antonyms || "[]") as Array<{ term: string; translation: string }>,
    transcriptionUk: word.transcriptionUk,
    transcriptionUs: word.transcriptionUs,
    usefulness: word.usefulness,
    hasPicture: Boolean(word.imageFileId || deps.pictures?.find(word)),
    mine: Boolean(card),
  };
}

export type WordAction = "drop" | "restore" | "promote" | "delete";

/** Те же действия, что «⚙️ Управление словом» в боте. */
export async function appWordAction(deps: Deps, user: User, word: Word, action: WordAction): Promise<void> {
  if (action === "drop") await dropCard(deps.db, user.id, word.id);
  else if (action === "restore") await restoreCard(deps.db, user.id, word.id, deps.now());
  else if (action === "promote") await setUsefulness(deps.db, word.id, 2, "отмечено вручную как полезное");
  else await deleteWord(deps.db, word.id);
}

/** ✏️ Перевод и объяснение; слово и пример — как были. Прогресс у всех сохраняется. */
export async function appEditWord(deps: Deps, word: Word, body: { translation?: unknown; explanation?: unknown }) {
  const translation = typeof body.translation === "string" ? body.translation.trim().slice(0, 300) : "";
  const explanation = typeof body.explanation === "string" ? body.explanation.trim().slice(0, 1000) : word.explanation;
  if (!translation) return { ok: false as const, error: "Перевод не может быть пустым" };
  await updateWord(deps.db, word.id, { translation, explanation, example: word.example });
  return { ok: true as const };
}

export interface CorrectionDraft {
  id: string;
  userId: number;
  expiresAt: number;
  before: Word;
  after: Word;
  instruction: string;
  message: string;
}

/** Модель возвращает только patch: остальные сведения не приходится восстанавливать из её ответа. */
export async function appCorrectWord(deps: Deps, word: Word, instruction: string, previous?: CorrectionDraft) {
  if (!deps.enricher.correctWord) throw new Error("Correction unavailable");
  const base = previous?.after ?? word;
  const request = previous ? `${previous.instruction}\nУточнение: ${instruction}` : instruction;
  const input: CorrectionWord = {
    term: base.term, translation: base.translation, explanation: base.explanation, example: base.example,
    transcriptionUk: base.transcriptionUk, transcriptionUs: base.transcriptionUs, mnemonic: base.mnemonic,
    collocations: base.collocations, leechHelp: base.leechHelp, context: base.context, moreContexts: base.moreContexts,
  };
  const correction = await deps.enricher.correctWord(input, request);
  const before = previous?.before ?? word;
  const after = { ...base, ...correction.patch };
  if ((normalizeTerm(before.term) !== normalizeTerm(after.term) || before.translation.trim() !== after.translation.trim()) && after.collocations) {
    // Сочетания видны при согласовании, старый вопрос с пропуском к новому значению уже не подходит.
    after.collocations = JSON.stringify({ items: (JSON.parse(after.collocations) as { items: unknown }).items });
  }
  return { before, after, instruction: request, message: correction.message };
}

export async function appApplyCorrection(deps: Deps, draft: CorrectionDraft) {
  const { before, after } = draft;
  const clash = await findWord(deps.db, before.roomId, after.term);
  if (clash && clash.id !== before.id) return { status: 409, body: { ok: false, error: `«${after.term}» уже есть в комнате — ничего не изменено` } };
  const result = await updateWord(deps.db, before.id, {
    term: after.term, translation: after.translation, explanation: after.explanation, example: after.example,
    transcriptionUk: after.transcriptionUk, transcriptionUs: after.transcriptionUs, mnemonic: after.mnemonic,
    collocations: after.collocations, leechHelp: after.leechHelp,
  }, before);
  if (result.status !== "updated") return { status: 409, body: { ok: false, error: "Карточка уже изменилась или удалена. Открой её заново и подготовь новую правку" } };
  return { status: 200, body: { ok: true } };
}

export function correctionEffects(before: Word, after: Word): string[] {
  const termChanged = normalizeTerm(before.term) !== normalizeTerm(after.term);
  const meaningChanged = termChanged || before.translation.trim() !== after.translation.trim();
  return [
    ...(termChanged ? ["Озвучка будет подготовлена заново для нового слова."] : []),
    ...(meaningChanged ? ["Старая картинка и задания с пропусками будут сброшены; вопрос на сочетания будет убран. Сами сочетания останутся как в предложенной карточке."] : []),
  ];
}

export async function appSettings(deps: Deps, user: User) {
  const rooms = await listUserRooms(deps.db, user.id);
  const view = cardView(user);
  return {
    rooms: rooms.map((r) => ({ id: r.id, name: r.name, current: r.id === user.currentRoomId })),
    reminderHour: Number(user.reminderTime.slice(0, 2)),
    notifyDue: user.notifyDue,
    weeklyReport: user.weeklyReport,
    modes: MODE_LABELS.map(([key, label, field]) => ({ key, label, on: Boolean(user[field]) })),
    drill: user.modeDrill,
    // 🐉 Рубильник выключен — переключателя нет вовсе: настройка, которая ничего не меняет, только путает.
    ...(deps.bossEnabled === false ? {} : { boss: user.modeBoss }),
    card: CARD_PART_LABELS.map(([key, label]) => ({ key, label, on: view[key] })),
    newPerDay: user.newPerDay,
    // Списки нужны старой вкладке Mini App, открытой до обновления.
    newPerDayChoices: NEW_PER_DAY_CHOICES.map((c) => c.value),
    activeLearningLimit: user.activeLearningLimit,
    activeLearningChoices: ACTIVE_LEARNING_CHOICES,
    learningLimits: { max: MAX_LEARNING_LIMIT, recommendedDaily: DEFAULT_NEW_PER_DAY, recommendedActive: DEFAULT_ACTIVE_LEARNING_LIMIT },
    // 🗣 Озвучка карточек: accent — что играть самому при показе карточки, null — выключена.
    voice: { accent: autoVoice(user) ?? null, accents: EN.accents.map((a) => ({ key: a, label: EN.accentLabel[a] })) },
  };
}

/** Одна настройка за раз — как одна кнопка в /settings. Ошибка — текстом для человека. */
export async function appChangeSetting(deps: Deps, user: User, body: Record<string, unknown>): Promise<{ ok: true; user: User } | { ok: false; error: string }> {
  let patch: UserPatch | undefined;
  if (typeof body.room === "number") {
    if (!(await isMember(deps.db, body.room, user.id))) return { ok: false, error: "Ты не в этой комнате" };
    patch = { currentRoomId: body.room };
  } else if (typeof body.reminderHour === "number" && Number.isInteger(body.reminderHour) && body.reminderHour >= 0 && body.reminderHour <= 23) {
    patch = { reminderTime: `${String(body.reminderHour).padStart(2, "0")}:00` };
  } else if (typeof body.notifyDue === "boolean") patch = { notifyDue: body.notifyDue };
  else if (typeof body.weeklyReport === "boolean") patch = { weeklyReport: body.weeklyReport };
  else if (typeof body.drill === "boolean") patch = { modeDrill: body.drill };
  else if (typeof body.boss === "boolean") {
    // Рубильник выключен — личную настройку не меняем: включать то, что всё равно не показывается, странно.
    if (deps.bossEnabled === false) return { ok: false, error: "Босс сейчас выключен целиком" };
    patch = { modeBoss: body.boss };
  }
  else if (typeof body.mode === "string" && typeof body.on === "boolean") {
    const entry = MODE_LABELS.find(([key]) => key === body.mode);
    if (!entry) return { ok: false, error: "Нет такого режима" };
    const field = entry[2];
    if (!body.on && MODE_LABELS.every(([, , f]) => f === field || !user[f])) return { ok: false, error: "Хотя бы один режим должен остаться включённым" };
    patch = { [field]: body.on };
  } else if (typeof body.voice === "string" && (body.voice === "off" || (VOICE_ACCENTS as readonly string[]).includes(body.voice))) {
    patch = { voiceAccent: toggleVoiceAccent(user.voiceAccent, body.voice as VoiceAccent | "off") };
  } else if (typeof body.newPerDay === "number") {
    const updated = await setNewPerDay(deps.db, user.id, body.newPerDay);
    return updated ? { ok: true, user: updated } : { ok: false, error: `Введи целое число от 0 до ${MAX_LEARNING_LIMIT}` };
  } else if (typeof body.activeLearningLimit === "number") {
    const updated = await setActiveLearningLimit(deps.db, user.id, body.activeLearningLimit);
    return updated ? { ok: true, user: updated } : { ok: false, error: `Введи целое число от 1 до ${MAX_LEARNING_LIMIT}` };
  } else if (typeof body.cardPart === "string" && typeof body.on === "boolean") {
    const part = body.cardPart as CardPart;
    if (!CARD_PARTS.includes(part)) return { ok: false, error: "Нет такой части карточки" };
    if (cardView(user)[part] !== body.on) patch = { cardHidden: toggleCardPart(user.cardHidden, part) };
    else return { ok: true, user };
  }
  if (!patch) return { ok: false, error: "Непонятная настройка" };
  return { ok: true, user: await updateUser(deps.db, user.id, patch) };
}

/** ➕ Слово из приложения, шаг 1: черновик (как /add) — перевод, транскрипция, пример, полезность, запоминалка. */
export async function appPrepareWord(deps: Deps, user: User, body: { text?: unknown; personal?: unknown; context?: unknown }) {
  const parsed = typeof body.text === "string" ? parseAddInput(body.text.slice(0, 200)) : null;
  if (!parsed) return { status: 400, body: { ok: false, error: "Напиши слово или фразу" } };
  const personal = body.personal === true;
  const now = deps.now();
  const roomId = personal ? (await ensurePersonalRoom(deps.db, user.id, now)).id : user.currentRoomId;
  if (roomId == null) return { status: 400, body: { ok: false, error: "Сначала выбери комнату в настройках" } };
  // Два лимита, и оба нужны. `wordsLeft` отвечает на «есть ли куда сохранять» — иначе человек
  // готовил бы черновик, зная, что сохранить не сможет. `draft` считает сам вызов модели: без него
  // `prepare` зовёт `enrich` и `mnemonics`, но ничего не записывает, поэтому перебор разных слов
  // давал неограниченные платные вызовы.
  const left = await wordsLeft(deps.db, { userId: user.id, timeZone: user.timezone, now });
  if (left.left <= 0) return { status: 429, body: { ok: false, error: QUOTAS[left.kind].refusal } };
  const draftQuota = await checkAndCount(deps.db, { userId: user.id, kind: "draft", timeZone: user.timezone, now });
  if (!draftQuota.allowed) return { status: 429, body: { ok: false, error: draftQuota.refusal } };
  const context = personal ? text(body.context, 500) : "";
  const prepared = await prepareWord(deps, roomId, { ...parsed, context: context || undefined });
  const destination = personal ? "в личном словаре" : "в комнате";
  if (prepared.status === "exists") return { status: 409, body: { ok: false, error: `«${prepared.term}» уже есть ${destination}` } };
  if (prepared.status === "no-english") return { status: 422, body: { ok: false, error: `Не получилось подобрать ${langForms().neut} слово для «${prepared.term}» — напиши ${langForms().adv}` } };
  return { status: 200, body: { ok: true, draft: prepared.draft } };
}

const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

/** Шаг 2: сохранить (перевод и объяснение человек мог поправить) и разослать друзьям «знаешь?», как из бота. */
export async function appAddWord(deps: Deps, user: User, body: Record<string, unknown>) {
  const term = text(body.term, 120);
  const translation = text(body.translation, 300);
  if (!term || !translation) return { status: 400, body: { ok: false, error: "Нужны слово и перевод" } };
  const personal = body.personal === true;
  const now = deps.now();
  const roomId = personal ? (await ensurePersonalRoom(deps.db, user.id, now)).id : user.currentRoomId;
  if (roomId == null) return { status: 400, body: { ok: false, error: "Сначала выбери комнату в настройках" } };
  const usefulness = typeof body.usefulness === "number" && [1, 2, 3].includes(body.usefulness) ? body.usefulness : null;
  const result = await saveWord(deps.db, {
    roomId,
    addedBy: user.id,
    recallGroup: personal ? (deps.random() < 0.5 ? "extra" : "regular") : undefined,
    draft: {
      term,
      translation,
      explanation: text(body.explanation, 1000),
      example: text(body.example, 500),
      transcriptionUk: text(body.transcriptionUk, 120),
      transcriptionUs: text(body.transcriptionUs, 120),
      mnemonic: text(body.mnemonic, 1000),
      usefulness,
      usefulnessNote: text(body.usefulnessNote, 300),
      context: personal ? text(body.context, 500) : undefined,
    },
    now,
  });
  const destination = personal ? "в личном словаре" : "в комнате";
  if (result.status === "duplicate") return { status: 409, body: { ok: false, error: `«${term}» уже есть ${destination}` } };
  if (result.status === "no-room") return { status: 400, body: { ok: false, error: "Комнату уже удалили" } };
  if (result.status === "too-long") return { status: 400, body: { ok: false, error: `Слишком длинно: до ${result.limit} символов. Для фразы такого размера лучше разбить на слова` } };
  // Расход — только за действительно сохранённое слово: дубль и удалённая комната места не занимают.
  await checkAndCountWord(deps.db, { userId: user.id, timeZone: user.timezone, now });
  if (!personal) void broadcastWord(deps, result.word, result.members, user).catch((err) => console.error("App word broadcast failed", err));
  return { status: 200, body: { ok: true, id: result.word.id } };
}

/** 💡 Другая запоминалка для слова — для всей комнаты, как и прежняя. */
/**
 * 💡 Другая запоминалка. Слово «другая» здесь существенно: в отличие от кнопки в боте, которая отдаёт
 * готовую из базы, этот путь **всегда** зовёт модель и перезаписывает запоминалку для всей комнаты —
 * иначе кнопка не выполняла бы своего обещания.
 *
 * Поэтому квота `draft`: это тот же вызов модели, что в черновике.
 */
export async function appNewMnemonic(deps: Deps, user: User, word: Word) {
  const quota = await checkAndCount(deps.db, { userId: user.id, kind: "draft", timeZone: user.timezone, now: deps.now() });
  if (!quota.allowed) return { status: 429, body: { ok: false, error: quota.refusal } };
  try {
    const [mnemonic] = await deps.tutor.mnemonics([{ term: word.term, translation: word.translation, instead: word.mnemonic || undefined }]);
    if (!mnemonic) return { status: 502, body: { ok: false, error: "Не получилось придумать — попробуй ещё раз" } };
    await setMnemonic(deps.db, word.id, mnemonic);
    return { status: 200, body: { ok: true, mnemonic } };
  } catch (err) {
    console.error("App mnemonic failed", err);
    return { status: 502, body: { ok: false, error: "Не получилось придумать — попробуй ещё раз" } };
  }
}
