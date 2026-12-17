import { randomUUID } from "node:crypto";
import type { Deps } from "../bot/context";
import type { TranslationDifficulty, User } from "../db/schema";
import type { TranslationDirection, TranslationReview, TranslationTask } from "../llm/tutor";
import { revealsDialogueWord } from "../services/dialogue";
import { checkAndCount } from "../services/limits";
import { finishPhraseRecall, nextPhraseRecall, reservePhraseRecall, type RecallOutcome } from "../services/phrase-recall";
import { recordStudyActivity } from "../services/study-activities";
import { recordTranslationAttempt, translationMaterial, translationPace } from "../services/translate";
import { TranslationLesson } from "../services/translation-lesson";
import { dueTranslationMistake, finishTranslationMistake, quickTranslationMistake, rememberTranslationMistakes, showTranslationMistake, type TranslationMistake } from "../services/translation-mistakes";
import { normalizeTerm } from "../services/words";
import { personalLesson, savePractice, type PracticeTarget } from "../services/personal-practice";
import { getDueItemByCard } from "../services/review";
import { conversation, reviewConversation, type Conversation } from "./practice";

const TTL = 30 * 60_000;
type Player = Pick<User, "id" | "timezone">;

export type AppTranslationResult = {
  contrast?: { title: string; tip: string };
  levelChange?: { to: TranslationDifficulty };
  delayed?: "day" | "week";
  answer: string;
  reference: string;
  review?: TranslationReview;
  recall?: { term: string; outcome: RecallOutcome };
  mistakePractice?: NonNullable<Awaited<ReturnType<typeof finishTranslationMistake>>>;
  rememberedMistakes?: number;
  summary?: ReturnType<TranslationLesson["finish"]>;
};
export type AppTranslation = {
  id: string;
  direction: TranslationDirection;
  source: string;
  line?: string;
  contrast?: boolean;
  difficulty: TranslationDifficulty;
  lesson?: ReturnType<TranslationLesson["step"]>;
  result?: AppTranslationResult;
};
type Exercise = {
  id: string; direction: TranslationDirection; task: TranslationTask; difficulty: TranslationDifficulty;
  lesson?: AppTranslation["lesson"];
  target?: PracticeTarget; dialog?: Conversation; shownAt: number;
  recallTerm?: string; mistake?: TranslationMistake; result?: AppTranslationResult;
};
type Session = {
  recent: string[]; exercise?: Exercise; busy: boolean; timeout?: ReturnType<typeof setTimeout>;
  lesson?: TranslationLesson; lastLesson?: number;
  quick: Map<number, { direction: TranslationDirection; remaining: number }>;
};
type Reply = { status: 200; body: { ok: true; exercise: AppTranslation | null } }
  | { status: 400 | 409 | 410 | 429 | 503; body: { ok: false; error: string } };

function show(exercise: Exercise | undefined): Reply {
  return { status: 200, body: { ok: true, exercise: exercise ? {
    id: exercise.id, direction: exercise.direction, difficulty: exercise.difficulty, result: exercise.result, lesson: exercise.lesson,
    line: exercise.dialog?.line, contrast: exercise.target?.kind === "contrast" || undefined,
    source: exercise.direction === "en-ru" ? exercise.task.en : exercise.task.ru,
  } : null } };
}
const fail = (status: Exclude<Reply["status"], 200>, error: string): Reply => ({ status, body: { ok: false, error } });
const sentenceKey = (sentence: string) => normalizeTerm(sentence).replace(/[\p{P}\p{S}]/gu, "").trim();
const sourceOf = (task: TranslationTask, direction: TranslationDirection) => direction === "en-ru" ? task.en : task.ru;

export class AppTranslate {
  private readonly sessions = new Map<number, Session>();

  constructor(private readonly deps: Pick<Deps, "db" | "now" | "random" | "tutor">) {}

  current(userId: number): Reply {
    return show(this.sessions.get(userId)?.exercise);
  }

  async next(user: Player, body: Record<string, unknown>): Promise<Reply> {
    const { direction, previousId } = body;
    if (direction !== "ru-en" && direction !== "en-ru") return fail(400, "Выбери направление перевода.");
    const mode = body.lesson;
    if (mode !== undefined && (direction !== "ru-en" || (mode !== "start" && mode !== "continue" && mode !== "practice"))) {
      return fail(400, "Мини-урок доступен для перевода на английский.");
    }
    const session: Session = this.sessions.get(user.id) ?? { recent: [], busy: false, quick: new Map() };
    if (session.busy) return fail(409, "Предложение уже готовится.");
    if (session.exercise && session.exercise.id !== previousId) return show(session.exercise);
    if (mode === "continue" && (!session.lesson || session.lesson.done || !session.exercise?.result)) {
      if (session.exercise) return show(session.exercise);
      return fail(410, "Урок закончился. Начни новый.");
    }
    this.sessions.set(user.id, session);
    this.keep(user.id, session);
    session.busy = true;
    try {
      const { db, now, random, tutor } = this.deps;
      const { difficulty } = await translationPace(db, user.id, direction);
      const practice = { direction, difficulty } as const;
      const lesson = mode === "practice" ? await personalLesson(db, user.id, now())
        : mode === "start" ? TranslationLesson.start(session.lastLesson, random)
        : mode === "continue" ? session.lesson : undefined;
      const queued = [...session.quick].find(([, q]) => q.direction === direction && q.remaining <= 0);
      let task = lesson?.task(Boolean(queued), difficulty);
      let dialog: Conversation | undefined;
      let target: PracticeTarget | undefined;
      if (lesson?.dialogue) {
        if (lesson.dialogue.kind !== "dialogue" && tutor.dialogueScene) {
          const denied = await this.quota(user);
          if (denied) return denied;
        }
        dialog = await conversation(this.deps, user.id, lesson.dialogue);
        task = dialog?.task;
        target = dialog?.target;
      } else if (lesson?.contrast) {
        target = { kind: "contrast", skill: lesson.contrast.title };
      } else if (task && lesson) {
        target = { kind: lesson.isCheck(task) ? "check" : "intro", skill: lesson.phrase };
      }
      if (!task) {
        const denied = await this.quota(user);
        if (denied) return denied;
      }
      const startedAt = now();
      const recent = lesson ? [...session.recent, ...lesson.reservedSources] : session.recent;
      const quick = !task && queued ? await quickTranslationMistake(db, user.id, direction, queued[0]) : undefined;
      if (!task && queued && !quick) session.quick.delete(queued[0]);
      const cardId = lesson?.stage === "word" && !quick ? lesson.plan?.wordCardId : undefined;
      const card = cardId && await getDueItemByCard(db, user.id, cardId);
      if (card) {
        const { term, translation } = card.word;
        const focused = await tutor.translationTask({ practice, topics: [], words: [], avoid: recent, recall: { term, translation } });
        if (revealsDialogueWord(focused.en, term) && !revealsDialogueWord(focused.ru, term)
          && !recent.some(s => sentenceKey(s) === sentenceKey(focused.ru))) {
          task = { ...focused, word: term };
          target = { kind: "word", skill: "card:" + card.card.id, cardId: card.card.id };
        } else {
          const denied = await this.quota(user);
          if (denied) return denied;
        }
      }
      const focus = !task && !quick && lesson?.stage === "review"
        ? await dueTranslationMistake(db, user.id, direction, startedAt, true) : undefined;
      const recall = !task && !focus && !quick && direction === "ru-en" ? await nextPhraseRecall(db, user, startedAt) : undefined;
      const mistake = quick ?? focus ?? (!task && lesson?.stage !== "review" && !recall && !session.exercise?.mistake
        ? await dueTranslationMistake(db, user.id, direction, startedAt) : undefined);
      const id = randomUUID();
      let recallTerm: string | undefined;
      let practiced: TranslationMistake | undefined;
      if (recall) {
        const { term, translation, context } = recall.word;
        const avoid = [...new Set([...recent, ...recall.previousPrompts, context].filter(Boolean))];
        const focused = await tutor.translationTask({ practice, topics: [], words: [], avoid, recall: { term, translation } });
        if (revealsDialogueWord(focused.en, term) && !revealsDialogueWord(focused.ru, term)
          && sentenceKey(focused.en) !== sentenceKey(context) && !avoid.some((recent) => sentenceKey(recent) === sentenceKey(focused.ru))
          && await reservePhraseRecall(db, user, { id, wordId: recall.word.id, kind: recall.kind, shownAt: now(), prompt: focused.ru })) {
          recallTerm = term;
          task = { ...focused, word: term };
        }
      } else if (mistake) {
        const { wrong, right, category } = mistake;
        const avoid = [...new Set([mistake.source, ...mistake.prompts, ...recent])];
        const focused = await tutor.translationTask({ practice, topics: [], words: [], avoid, mistake: { wrong, right, category, direction } });
        const source = sourceOf(focused, direction);
        if (!avoid.some((prior) => sentenceKey(prior) === sentenceKey(source))
          && await showTranslationMistake(db, mistake, id, source, now())) {
          task = { ...focused, word: "", topic: "" };
          practiced = mistake;
          session.quick.delete(mistake.id);
        }
      }
      if (!task) {
        if (recall || mistake) {
          const denied = await this.quota(user);
          if (denied) return denied;
        }
        const { topics, words, avoid } = await translationMaterial(db, user.id, startedAt, random, recent);
        task = await tutor.translationTask({ practice, topics: lesson?.stage === "review" ? topics.slice(0, 1) : topics, words, avoid });
      }
      session.lesson = lesson;
      if (lesson) session.lastLesson = lesson.index;
      session.exercise = { id, direction, difficulty, task, recallTerm, mistake: practiced, lesson: lesson?.step(), dialog, target, shownAt: now().getTime() };
      session.recent = [...session.recent, task.ru, ...(direction === "en-ru" ? [task.en] : [])].slice(-8);
      return show(session.exercise);
    } catch {
      console.error("App translation task failed");
      return fail(503, "Не получилось подготовить предложение. Попробуй ещё раз.");
    } finally {
      session.busy = false;
    }
  }

  async answer(user: Player, body: Record<string, unknown>): Promise<Reply> {
    const session = this.sessions.get(user.id);
    const exercise = session?.exercise;
    if (!session || !exercise || exercise.id !== body.id) return fail(410, "Это задание уже закончилось.");
    if (exercise.result) return show(exercise);
    if (session.busy) return fail(409, "Перевод уже проверяется.");
    const reference = exercise.direction === "en-ru" ? exercise.task.ru : exercise.task.en;
    const skip = body.skip === true;
    const answer = typeof body.answer === "string" ? body.answer.trim() : "";
    const language = exercise.direction === "en-ru" ? /[а-яё]/i : /[a-z]/i;
    if (!skip && (!language.test(answer) || answer.length > 600)) {
      if (exercise.dialog) return fail(400, "Напиши ответ по-английски.");
      return fail(400, exercise.direction === "en-ru" ? "Напиши перевод по-русски." : "Напиши перевод по-английски.");
    }

    session.busy = true;
    this.keep(user.id, session);
    try {
      const { db, now, tutor } = this.deps;
      const { task, direction, recallTerm, mistake, dialog, target } = exercise;
      const seconds = Math.max(0, Math.min(120, Math.round((now().getTime() - exercise.shownAt) / 1000)));
      if (target?.cardId) {
        const item = await getDueItemByCard(db, user.id, target.cardId);
        if (!item || item.word.term !== task.word) {
          session.exercise = undefined;
          session.lesson = undefined;
          return fail(410, "Слово изменилось. Начни новое занятие.");
        }
      }
      if (skip) {
        await this.track(user, exercise, seconds);
        if (recallTerm) await finishPhraseRecall(db, user.id, exercise.id, "shown");
        const mistakePractice = mistake && await finishTranslationMistake(db, mistake, exercise.id, null, now());
        return this.complete(session, exercise, {
          answer: "", reference, ...(recallTerm ? { recall: { term: recallTerm, outcome: "shown" } } : {}),
          ...(mistakePractice ? { mistakePractice } : {}),
        });
      }
      const denied = await this.quota(user);
      if (denied) return denied;
      const focus = mistake && { wrong: mistake.wrong, right: mistake.right, category: mistake.category };
      const review = dialog ? await reviewConversation(tutor, dialog, answer)
        : await tutor.reviewTranslation({ task, direction, answer, ...(focus ? { mistake: focus } : {}) });
      const checkedAt = now();
      await this.track(user, exercise, seconds, review);
      if (review.correct && !dialog) {
        await recordStudyActivity(db, user, checkedAt, "translate", sentenceKey(task.ru), 0);
      }
      let recallResult: AppTranslationResult["recall"];
      if (recallTerm) {
        const outcome = !review.correct ? "missed"
          : review.usedWord === true ? "recalled" : "alternative";
        await finishPhraseRecall(db, user.id, exercise.id, outcome);
        recallResult = { term: recallTerm, outcome };
      }
      const mistakePractice = mistake && await finishTranslationMistake(db, mistake, exercise.id, review.mistakeCorrect ?? null, checkedAt);
      const saved = dialog ? [] : await rememberTranslationMistakes(db, user.id, direction, sourceOf(task, direction), answer, review, checkedAt);
      const levelChange = dialog ? undefined : await recordTranslationAttempt(db, user.id, review.correct, checkedAt, direction,
        exercise.lesson?.intro || target?.kind === "contrast" ? undefined : exercise.difficulty);
      return this.complete(session, exercise, {
        answer, reference, review, levelChange, ...(recallResult ? { recall: recallResult } : {}),
        ...(mistakePractice ? { mistakePractice } : {}), ...(saved.length ? { rememberedMistakes: saved.length } : {}),
      }, saved);
    } catch {
      console.error("App translation answer failed");
      return fail(503, "Не получилось проверить перевод. Попробуй отправить его ещё раз.");
    } finally {
      session.busy = false;
    }
  }

  private complete(session: Session, exercise: Exercise, result: AppTranslationResult,
    saved: Awaited<ReturnType<typeof rememberTranslationMistakes>> = []): Reply {
    for (const q of session.quick.values()) {
      if (q.direction === exercise.direction) q.remaining--;
    }
    // Одно быстрое исправление на ответ. Остальные остаются в обычной очереди.
    for (const fix of saved) session.quick.delete(fix.id);
    if (saved.length) session.quick.set(saved[0].id, { direction: exercise.direction, remaining: 2 });
    const practice = exercise.mistake && result.mistakePractice && {
      id: exercise.mistake.id, wrong: exercise.mistake.wrong, right: exercise.mistake.right, applied: result.mistakePractice.correct === true,
    };
    if (session.lesson?.stage === "second" && session.lesson.contrast) {
      const { title, tip } = session.lesson.contrast;
      result.contrast = { title, tip };
    }
    const kind = exercise.target?.kind;
    if (kind === "day" || kind === "week") result.delayed = kind;
    result.summary = session.lesson?.finish(exercise.task, result.review, saved, practice);
    exercise.result = result;
    return show(exercise);
  }

  private async track(user: Player, exercise: Exercise, seconds: number, review?: TranslationReview) {
    if (!exercise.lesson) return;
    const { kind, skill, cardId } = exercise.target ?? { kind: "translation", skill: "" };
    const outcome = !review ? "shown" : !review.correct ? "missed"
      : exercise.task.word && !review.usedWord ? "alternative" : "hit";
    await savePractice(this.deps.db, { id: exercise.id, userId: user.id, kind, skill, cardId,
      outcome, seconds, reviewedAt: this.deps.now() });
  }

  private async quota(user: Player): Promise<Reply | undefined> {
    const { db, now } = this.deps;
    const quota = await checkAndCount(db, { kind: "app_translate", userId: user.id, timeZone: user.timezone, now: now() });
    if (!quota.allowed) return fail(429, quota.refusal);
  }

  private keep(userId: number, session: Session) {
    clearTimeout(session.timeout);
    session.timeout = setTimeout(() => this.sessions.delete(userId), TTL).unref();
  }
}
