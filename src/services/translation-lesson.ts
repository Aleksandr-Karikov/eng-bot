import type { TranslationReview, TranslationTask } from "../llm/tutor";

const LENGTH = 6;
type Pair = { ru: string; en: string };
type Pattern = {
  title: string; phrase: string; tip: string; examples: Pair[];
  guided: Pair; check: Pair;
};

// Оба задания заранее известны только серверу. Проверка допускает и другие верные переводы.
const patterns: Pattern[] = [
  {
    title: "Предупредить, что планы могут измениться", phrase: "I might",
    tip: "Когда ещё не уверен, скажи I might и добавь глагол без to.",
    examples: [
      { en: "I might be late.", ru: "Могу опоздать." },
      { en: "I might stay home.", ru: "Возможно, останусь дома." },
    ],
    guided: { ru: "Могу опоздать минут на десять.", en: "I might be ten minutes late." },
    check: { ru: "Возможно, я поеду туда завтра.", en: "I might go there tomorrow." },
  },
  {
    title: "Сказать, что чуть не случилось", phrase: "I almost",
    tip: "После I almost поставь глагол в прошедшем времени. До действия оставался один шаг.",
    examples: [
      { en: "I almost forgot.", ru: "Я чуть не забыл." },
      { en: "I almost fell.", ru: "Я чуть не упал." },
    ],
    guided: { ru: "Я чуть не забыл ключи.", en: "I almost forgot my keys." },
    check: { ru: "Вчера я чуть не опоздал на поезд.", en: "I almost missed my train yesterday." },
  },
  {
    title: "Сказать, что как раз собирался что-то сделать", phrase: "I was about to",
    tip: "После I was about to назови действие, которое собирался начать вот-вот.",
    examples: [
      { en: "I was about to leave.", ru: "Я как раз собирался уходить." },
      { en: "I was about to ask.", ru: "Я как раз хотел спросить." },
    ],
    guided: { ru: "Я как раз собирался тебе позвонить.", en: "I was about to call you." },
    check: { ru: "Я уже собирался лечь спать, когда ты написал.", en: "I was about to go to bed when you texted." },
  },
  {
    title: "Предупредить, что не получится", phrase: "I won’t be able to",
    tip: "После I won’t be able to добавь действие. Так можно заранее предупредить о проблеме.",
    examples: [
      { en: "I won’t be able to come.", ru: "Я не смогу прийти." },
      { en: "I won’t be able to meet the deadline.", ru: "Я не успею в срок." },
    ],
    guided: { ru: "Я не смогу закончить отчёт к пятнице.", en: "I won’t be able to finish the report by Friday." },
    check: { ru: "Завтра я не смогу забрать тебя из аэропорта.", en: "I won’t be able to pick you up from the airport tomorrow." },
  },
  {
    title: "Узнать цену", phrase: "How much is",
    tip: "Если спрашиваешь о цене одной вещи или услуги, после How much is назови её.",
    examples: [
      { en: "How much is this?", ru: "Сколько это стоит?" },
      { en: "How much is delivery?", ru: "Сколько стоит доставка?" },
    ],
    guided: { ru: "Сколько стоит этот рюкзак?", en: "How much is this backpack?" },
    check: { ru: "Сколько стоит билет до центра города?", en: "How much is a ticket to the city centre?" },
  },
  {
    title: "Вежливо попросить об услуге", phrase: "Could you",
    tip: "Начни просьбу с Could you и добавь глагол без to.",
    examples: [
      { en: "Could you help me?", ru: "Не мог бы ты мне помочь?" },
      { en: "Could you repeat that?", ru: "Не могли бы вы повторить?" },
    ],
    guided: { ru: "Не мог бы ты прислать мне ссылку?", en: "Could you send me the link?" },
    check: { ru: "Не могли бы вы говорить немного медленнее?", en: "Could you speak a little more slowly?" },
  },
  {
    title: "Предложить изменить планы", phrase: "Can we",
    tip: "Скажи Can we и предложи, что можно сделать вместе.",
    examples: [
      { en: "Can we talk later?", ru: "Можем поговорить позже?" },
      { en: "Can we reschedule?", ru: "Можем перенести встречу?" },
    ],
    guided: { ru: "Можем перенести звонок на завтра?", en: "Can we move the call to tomorrow?" },
    check: { ru: "Можем по дороге заехать в аптеку?", en: "Can we stop by the pharmacy on the way?" },
  },
  {
    title: "Сказать, что ты не против", phrase: "I don’t mind",
    tip: "Если после I don’t mind идёт действие, добавь к глаголу окончание -ing.",
    examples: [
      { en: "I don’t mind waiting.", ru: "Я не против подождать." },
      { en: "I don’t mind walking.", ru: "Я не против пройтись пешком." },
    ],
    guided: { ru: "Я не против подождать ещё пять минут.", en: "I don’t mind waiting another five minutes." },
    check: { ru: "Я не против поработать в субботу.", en: "I don’t mind working on Saturday." },
  },
  {
    title: "Объяснить, чего не успел сделать", phrase: "I didn’t have time to",
    tip: "После I didn’t have time to назови действие, на которое не хватило времени.",
    examples: [
      { en: "I didn’t have time to eat.", ru: "Я не успел поесть." },
      { en: "I didn’t have time to reply.", ru: "Я не успел ответить." },
    ],
    guided: { ru: "Я не успел прочитать твоё сообщение.", en: "I didn’t have time to read your message." },
    check: { ru: "Я не успел купить билеты после работы.", en: "I didn’t have time to buy tickets after work." },
  },
  {
    title: "Предложить идею", phrase: "How about",
    tip: "После How about можно назвать предмет или предложить действие с окончанием -ing.",
    examples: [
      { en: "How about coffee?", ru: "Как насчёт кофе?" },
      { en: "How about going for a walk?", ru: "Как насчёт того, чтобы прогуляться?" },
    ],
    guided: { ru: "Как насчёт встречи после работы?", en: "How about meeting after work?" },
    check: { ru: "Может, закажем пиццу на ужин?", en: "How about ordering pizza for dinner?" },
  },
];

type Fix = { id: number; wrong: string; right: string };
type Check = "skipped" | "missed" | "applied" | "alternative";
export class TranslationLesson {
  private readonly pattern: Pattern;
  private completed = 0;
  private correct = 0;
  private skipped = 0;
  private check?: Check;
  private readonly fixes = new Map<number, { wrong: string; right: string; applied: boolean }>();

  constructor(readonly index: number) {
    this.pattern = patterns[index];
  }

  static start(previous: number | undefined, random: () => number) {
    return new TranslationLesson(previous === undefined ? Math.floor(random() * patterns.length) : (previous + 1) % patterns.length);
  }

  get done() { return this.completed === LENGTH; }

  step() {
    const { title, phrase, tip, examples } = this.pattern;
    return {
      number: this.completed + 1, total: LENGTH,
      intro: this.completed === 0 ? { title, phrase, tip, examples } : undefined,
    };
  }

  task(quickDue: boolean): TranslationTask | undefined {
    const { guided, check, phrase } = this.pattern;
    // После двух других заданий уступаем место срочному повтору, но оставляем проверку в уроке.
    const ready = !this.check && this.completed >= 3 && (!quickDue || this.completed === LENGTH - 1);
    const pair = this.completed === 0 ? guided : ready ? check : undefined;
    if (pair) return { ...pair, word: phrase, topic: "" };
  }

  get reservedSource() { return this.pattern.check.ru; }

  finish(task: TranslationTask, review: TranslationReview | undefined, saved: Fix[], practice?: Fix & { applied: boolean }) {
    if (task.ru === this.pattern.check.ru && task.word === this.pattern.phrase) {
      this.check = !review ? "skipped" : !review.correct ? "missed"
        : review.usedWord === true ? "applied" : "alternative";
    }
    this.completed++;
    if (!review) this.skipped++;
    if (review?.correct) this.correct++;
    if (practice) this.fixes.set(practice.id, practice);
    for (const fix of saved) this.fixes.set(fix.id, { ...fix, applied: false });
    if (!this.done || !this.check) return;
    const { title, phrase } = this.pattern;
    const fixes = [...this.fixes.values()];
    return {
      title, phrase, correct: this.correct, skipped: this.skipped,
      check: this.check,
      fixes: fixes.map(({ wrong, right, applied }) => ({ wrong, right, applied })),
    };
  }
}
