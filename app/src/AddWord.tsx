import { studyLanguage } from "./language";

import { Button, Input, List, Section, Spinner, Text, Textarea, Title } from "@telegram-apps/telegram-ui";
import { useCallback, useEffect, useRef, useState } from "react";
import { addWord, prepareWord, type WordDraft } from "./api";
import { useBottomButtons } from "./bottomButtons";
import { transcription } from "./format";
import { UsefulDot } from "./icons";
import { haptic, notify, useBackButton } from "./telegram";

/**
 * Новое слово: пишешь слово или фразу (можно по-русски — подберётся английское), бот готовит карточку,
 * перевод и объяснение можно поправить, «Добавить» — в комнату, друзьям приходит «знаешь?». Можно добавлять подряд.
 */
export function AddWord({ onExit, initialText = "", context, personal = false, onAdded }: {
  onExit: () => void; initialText?: string; context?: string; personal?: boolean; onAdded?: (term: string) => void;
}) {
  const [text, setText] = useState(initialText);
  const [draft, setDraft] = useState<WordDraft>();
  const [busy, setBusy] = useState(false);
  const [added, setAdded] = useState<string[]>([]);
  const [error, setError] = useState<string>();
  const input = useRef<HTMLInputElement>(null);
  // Назад с карточки — к вводу, с ввода — к списку слов.
  const back = useCallback(() => {
    if (draft) {
      if (!busy) setDraft(undefined);
    } else onExit();
  }, [draft, busy, onExit]);
  useBackButton(back);
  useEffect(() => {
    if (!draft) input.current?.focus();
  }, [draft]);

  const prepare = useCallback(async () => {
    if (busy || !text.trim()) return;
    setBusy(true);
    setError(undefined);
    try {
      setDraft(await prepareWord(text, personal, context));
    } catch (err) {
      haptic.done(false);
      const message = err instanceof Error ? err.message : String(err);
      if (personal) setError(message);
      else notify(message);
    } finally {
      setBusy(false);
    }
  }, [busy, text, personal, context]);

  const save = useCallback(async () => {
    if (busy || !draft?.translation.trim()) return;
    setBusy(true);
    setError(undefined);
    try {
      await addWord(draft, personal, context);
      haptic.done(true);
      if (onAdded) return onAdded(draft.term);
      setAdded((a) => [draft.term, ...a]);
      setDraft(undefined);
      setText("");
    } catch (err) {
      haptic.done(false);
      const message = err instanceof Error ? err.message : String(err);
      if (personal) setError(message);
      else notify(message);
    } finally {
      setBusy(false);
    }
  }, [busy, draft, onAdded, personal, context]);

  const native = useBottomButtons(
    busy ? undefined : draft ? { text: "Добавить", onClick: () => void save() } : { text: "Подготовить карточку", onClick: () => void prepare() },
    !busy && draft ? { text: "Отмена", onClick: () => setDraft(undefined) } : undefined,
  );

  return (
    <List className="word-form">
      {!personal && <h1 className="page-title">Новое слово</h1>}
      {personal && <div className="form-buttons"><Button mode="plain" disabled={Boolean(draft && busy)} onClick={onExit}>К переводу</Button></div>}
      {!draft ? (
        <Section header={personal ? "В личный словарь" : undefined} footer={personal
          ? "Впиши или поправь английское слово или фразу."
          : studyLanguage().code === "en" ? "Слово или фразу, можно с переводом через тире: bank — берег. Можно по-русски — подберу английское." : `Слово или фразу, можно с переводом через тире. Можно по-русски — подберу ${studyLanguage().neut}.`}>
          <Input
            ref={input}
            aria-label="Слово или фраза"
            placeholder="Например: cut to the chase"
            value={text}
            disabled={busy}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && void prepare()}
          />
        </Section>
      ) : (
        <Section header="Проверь и добавь">
          <div className="word-head">
            <Title level="1" weight="2">
              {draft.term} <UsefulDot level={draft.usefulness} />
            </Title>
            {transcription({ transcriptionUk: draft.transcriptionUk ?? "", transcriptionUs: draft.transcriptionUs ?? "" }) && (
              <Text className="hint">{transcription({ transcriptionUk: draft.transcriptionUk ?? "", transcriptionUs: draft.transcriptionUs ?? "" })}</Text>
            )}
          </div>
          <Input header="Перевод" value={draft.translation} onChange={(e) => setDraft({ ...draft, translation: e.target.value })} />
          <Textarea header="Объяснение" value={draft.explanation} onChange={(e) => setDraft({ ...draft, explanation: e.target.value })} />
          {draft.example && (
            <Text className="block draft-extra">
              <b>Пример:</b> <i>{draft.example}</i>
            </Text>
          )}
          {draft.mnemonic && (
            <Text className="block draft-extra">
              <b>Как запомнить:</b> {draft.mnemonic}
            </Text>
          )}
        </Section>
      )}

      {error && <Text role="alert" className="danger draft-extra">{error}</Text>}
      {busy && (
        <div className="center checking">
          <Spinner size="m" />
          <Text className="hint">{draft ? "Добавляю…" : "Готовлю карточку — секунд 5–10…"}</Text>
        </div>
      )}

      {!native && !busy && (
        <div className="row form-buttons">
          {draft && (
            <Button mode="gray" size="l" stretched onClick={() => setDraft(undefined)}>
              Отмена
            </Button>
          )}
          <Button size="l" stretched onClick={() => void (draft ? save() : prepare())}>
            {draft ? "Добавить" : "Подготовить карточку"}
          </Button>
        </div>
      )}

      {added.length > 0 && (
        <Section header="Добавлено сейчас">
          <Text className="block draft-extra">{added.join(", ")}</Text>
        </Section>
      )}
    </List>
  );
}
