import type { Deps } from "../bot/context";
import type { TranslationReview, TranslationTask } from "../llm/tutor";
import { revealsDialogueWord } from "../services/dialogue";
import type { DialogueTarget } from "../services/personal-practice";
import { getDueItemByCard } from "../services/review";

export type Conversation = { target: DialogueTarget; line: string; task: TranslationTask };

export async function conversation({ db, tutor }: Pick<Deps, "db" | "tutor">, userId: number, target: DialogueTarget): Promise<Conversation | undefined> {
  if (target.cardId) {
    const item = await getDueItemByCard(db, userId, target.cardId);
    if (!item) return;
    const { term, translation, explanation } = item.word;
    target = { ...target, term, translation, explanation };
  }
  const { term, translation, explanation } = target;
  const scene = target.scene ?? await tutor.dialogueScene?.({ term, translation, explanation, focus: target.kind === "week"
      ? "Сцена на работе или в поездке. Ученик не видит выражение. Не давай его перевод."
      : "Бытовая ситуация с другом. Ученик не видит выражение. Не давай его перевод." });
  if (!scene || revealsDialogueWord(scene.situation + " " + scene.line, term)
    || (!target.scene && translation && scene.situation.toLowerCase().includes(translation.toLowerCase()))) return;
  return { target, line: scene.line, task: { ru: scene.situation, en: term, word: term, topic: "" } };
}

export async function reviewConversation(tutor: Deps["tutor"], dialog: Conversation, answer: string): Promise<TranslationReview> {
  const { term, translation, explanation } = dialog.target;
  const { usesWord, appropriate, fixes, verdict, natural, corrected } = await tutor.reviewSentence({
    term, translation, explanation, answer, dialogue: { line: dialog.line, situation: dialog.task.ru },
  });
  return { fixes, verdict, natural, corrected, usedWord: usesWord,
    correct: (appropriate ?? usesWord) && !fixes.some(f => !f.slip) };
}
