import type { RecallChallenge, RecallSummary } from "../../src/services/recall-records";

const forms = new Intl.PluralRules("ru");
export function days(n: number) {
  const form = forms.select(n);
  return `${n} ${form === "one" ? "день" : form === "few" ? "дня" : "дней"}`;
}

export function RecallPrompt({ challenge }: { challenge: RecallChallenge }) {
  return (
    <div className="recall-prompt">
      <strong>Вспомнишь спустя {days(challenge.days)}?</strong>
      {challenge.previous > 0 && <span>Рекорд · {days(challenge.previous)}</span>}
    </div>
  );
}

export function RecallResults({ summary }: { summary: RecallSummary }) {
  return (
    <section className="recall-results" aria-label="Личные рекорды на повторении">
      {summary.today > 0 && (
        <>
          <h2>Рекорды сегодня · {summary.today}</h2>
          {summary.highlights.map(({ term, days: gap, previous }, i) => (
            <div className="recall-word" key={i}>
              <span lang="en">{term}</span>
              <strong>{previous > 0 && <span>{previous} → </span>}{days(gap)}</strong>
            </div>
          ))}
        </>
      )}
      <h2>Вспомнил после перерыва</h2>
      <div className="recall-milestones">
        {summary.milestones.map(({ days: gap, total, added }) => (
          <div key={gap}>
            <span>от {gap} {gap === 1 ? "дня" : "дней"}</span>
            <strong>{total.toLocaleString("ru-RU")}</strong>
            {added > 0 && <b>+{added} сегодня</b>}
          </div>
        ))}
      </div>
      <p>Карточки за всё время. Если вспомнил через 30 дней, карточка входит во все три группы.</p>
    </section>
  );
}
