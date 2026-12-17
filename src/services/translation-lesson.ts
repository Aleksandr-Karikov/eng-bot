import { contrastTask } from "./practice-contrasts";
import type { PracticePlan } from "./personal-practice";
import type { TranslationDifficulty } from "../db/schema";
import type { TranslationReview, TranslationTask } from "../llm/tutor";

const LENGTH = 6;
type Pair = { ru: string; en: string };
type Pattern = {
  title: string; phrase: string; tip: string; examples: Pair[];
  guided: Record<TranslationDifficulty, Pair>; check: Record<TranslationDifficulty, Pair>;
};

// Оба задания заранее известны только серверу. Проверка допускает и другие верные переводы.
export const patterns: Pattern[] = [
  {
    title: "Предупредить, что планы могут измениться", phrase: "I might",
    tip: "Когда ещё не уверен, скажи I might и добавь глагол без to.",
    examples: [
      { en: "I might be late.", ru: "Могу опоздать." },
      { en: "I might stay home.", ru: "Возможно, останусь дома." },
    ],
    guided: {
      1: { ru: "Возможно, я задержусь.", en: "I might stay late." },
      2: { ru: "Могу опоздать минут на десять.", en: "I might be ten minutes late." },
      3: { ru: "Если будет пробка, я могу опоздать на встречу.", en: "I might be late for the meeting if there's traffic." },
      4: { ru: "Я могу пропустить начало встречи, если наш поезд снова задержат без предупреждения.", en: "I might miss the start of the meeting if our train gets delayed again without warning." },
    },
    check: {
      1: { ru: "Может, я приду.", en: "I might come." },
      2: { ru: "Возможно, я поеду туда завтра.", en: "I might go there tomorrow." },
      3: { ru: "Возможно, я поеду туда завтра, если будет время.", en: "I might go there tomorrow if I have time." },
      4: { ru: "Возможно, я всё-таки соглашусь, если они разрешат мне пару дней в неделю работать из дома.", en: "I might take the offer after all if they let me work from home twice a week." },
    },
  },
  {
    title: "Сказать, что чуть не случилось", phrase: "I almost",
    tip: "После I almost поставь глагол в прошедшем времени. До действия оставался один шаг.",
    examples: [
      { en: "I almost forgot.", ru: "Я чуть не забыл." },
      { en: "I almost fell.", ru: "Я чуть не упал." },
    ],
    guided: {
      1: { ru: "Я чуть не упал в воду.", en: "I almost fell into the water." },
      2: { ru: "Я чуть не забыл ключи.", en: "I almost forgot my keys." },
      3: { ru: "Я чуть не оставил ключи на столике в кафе.", en: "I almost left my keys on the table at the café." },
      4: { ru: "Я чуть не отправил клиенту старую версию отчёта, но вовремя заметил дату.", en: "I almost sent the client the old report, but I noticed the date just in time." },
    },
    check: {
      1: { ru: "Я чуть не выиграл.", en: "I almost won." },
      2: { ru: "Вчера я чуть не опоздал на поезд.", en: "I almost missed my train yesterday." },
      3: { ru: "Из-за пробок я чуть не опоздал на последний поезд.", en: "I almost missed the last train because of the traffic." },
      4: { ru: "Я чуть не отказался от этой работы, пока не узнал, что можно работать удалённо.", en: "I almost turned down the job before I found out I could work remotely." },
    },
  },
  {
    title: "Сказать, что как раз собирался что-то сделать", phrase: "I was about to",
    tip: "После I was about to назови действие, которое собирался начать вот-вот.",
    examples: [
      { en: "I was about to leave.", ru: "Я как раз собирался уходить." },
      { en: "I was about to ask.", ru: "Я как раз хотел спросить." },
    ],
    guided: {
      1: { ru: "Я как раз собирался поесть.", en: "I was about to eat." },
      2: { ru: "Я как раз собирался тебе позвонить.", en: "I was about to call you." },
      3: { ru: "Я как раз собирался тебе позвонить, когда ты появился.", en: "I was about to call you when you showed up." },
      4: { ru: "Я как раз собирался перезвонить, но понял, что у тебя уже за полночь.", en: "I was about to call you back when I realised it was past midnight where you were." },
    },
    check: {
      1: { ru: "Я уже собирался платить.", en: "I was about to pay." },
      2: { ru: "Я уже собирался лечь спать, когда ты написал.", en: "I was about to go to bed when you texted." },
      3: { ru: "Я уже собирался сесть в поезд, когда ты написал.", en: "I was about to get on the train when you texted." },
      4: { ru: "Я уже собирался сдаться, когда мне наконец удалось понять, что пошло не так.", en: "I was about to give up when I finally figured out what had gone wrong." },
    },
  },
  {
    title: "Предупредить, что не получится", phrase: "I won’t be able to",
    tip: "После I won’t be able to добавь действие. Так можно заранее предупредить о проблеме.",
    examples: [
      { en: "I won’t be able to come.", ru: "Я не смогу прийти." },
      { en: "I won’t be able to meet the deadline.", ru: "Я не успею в срок." },
    ],
    guided: {
      1: { ru: "Я не смогу помочь.", en: "I won’t be able to help." },
      2: { ru: "Я не смогу закончить отчёт к пятнице.", en: "I won’t be able to finish the report by Friday." },
      3: { ru: "Без этих данных я не смогу закончить отчёт вовремя.", en: "I won’t be able to finish the report on time without that data." },
      4: { ru: "Боюсь, я не смогу уложиться в срок, если мы сегодня не согласуем детали.", en: "I’m afraid I won’t be able to meet the deadline unless we agree on the details today." },
    },
    check: {
      1: { ru: "Я не смогу остаться.", en: "I won’t be able to stay." },
      2: { ru: "Завтра я не смогу забрать тебя из аэропорта.", en: "I won’t be able to pick you up from the airport tomorrow." },
      3: { ru: "Я не смогу тебя забрать, потому что машина в ремонте.", en: "I won’t be able to pick you up because my car’s in the shop." },
      4: { ru: "Даже если встреча закончится пораньше, я не смогу отвезти тебя в аэропорт.", en: "Even if the meeting ends early, I won’t be able to drive you to the airport." },
    },
  },
  {
    title: "Узнать цену", phrase: "How much is",
    tip: "Если спрашиваешь о цене одной вещи или услуги, после How much is назови её.",
    examples: [
      { en: "How much is this?", ru: "Сколько это стоит?" },
      { en: "How much is delivery?", ru: "Сколько стоит доставка?" },
    ],
    guided: {
      1: { ru: "Сколько стоит кофе?", en: "How much is a coffee?" },
      2: { ru: "Сколько стоит этот рюкзак?", en: "How much is this backpack?" },
      3: { ru: "Сколько стоит тот синий рюкзак, что стоит у окна?", en: "How much is that blue backpack by the window?" },
      4: { ru: "Сколько стоит эта куртка с учётом скидки, которую вы обещали постоянным покупателям?", en: "How much is this jacket with the discount you promised regular customers?" },
    },
    check: {
      1: { ru: "Сколько стоит завтрак?", en: "How much is breakfast?" },
      2: { ru: "Сколько стоит билет до центра города?", en: "How much is a ticket to the city centre?" },
      3: { ru: "Сколько стоит билет туда и обратно, если я вернусь завтра?", en: "How much is a return ticket if I come back tomorrow?" },
      4: { ru: "Сколько стоит доставка на следующий день, если я оформлю заказ до полудня?", en: "How much is next-day delivery if I place my order before noon?" },
    },
  },
  {
    title: "Вежливо попросить об услуге", phrase: "Could you",
    tip: "Начни просьбу с Could you и добавь глагол без to.",
    examples: [
      { en: "Could you help me?", ru: "Не мог бы ты мне помочь?" },
      { en: "Could you repeat that?", ru: "Не могли бы вы повторить?" },
    ],
    guided: {
      1: { ru: "Не мог бы ты подождать?", en: "Could you wait?" },
      2: { ru: "Не мог бы ты прислать мне ссылку?", en: "Could you send me the link?" },
      3: { ru: "Не мог бы ты прислать ссылку, когда вернёшься домой?", en: "Could you send me the link when you get home?" },
      4: { ru: "Не мог бы ты на всякий случай прислать мне обновлённую ссылку, если старая уже не работает?", en: "Could you send me the updated link just in case the old one no longer works?" },
    },
    check: {
      1: { ru: "Не могли бы вы сесть?", en: "Could you sit down?" },
      2: { ru: "Не могли бы вы говорить немного медленнее?", en: "Could you speak a little more slowly?" },
      3: { ru: "Не могли бы вы говорить медленнее, чтобы я успевал записывать?", en: "Could you speak more slowly so I can take notes?" },
      4: { ru: "Не могли бы вы уточнить, входит ли завтрак в стоимость номера, который я забронировал?", en: "Could you clarify whether breakfast is included in the price of the room I booked?" },
    },
  },
  {
    title: "Предложить изменить планы", phrase: "Can we",
    tip: "Скажи Can we и предложи, что можно сделать вместе.",
    examples: [
      { en: "Can we talk later?", ru: "Можем поговорить позже?" },
      { en: "Can we reschedule?", ru: "Можем перенести встречу?" },
    ],
    guided: {
      1: { ru: "Можем начать сейчас?", en: "Can we start now?" },
      2: { ru: "Можем перенести звонок на завтра?", en: "Can we move the call to tomorrow?" },
      3: { ru: "Можем перенести звонок на пятницу, когда все будут в офисе?", en: "Can we move the call to Friday when everyone’s in the office?" },
      4: { ru: "Можем отложить обсуждение до тех пор, пока у всех не будет времени прочитать предложение?", en: "Can we put off the discussion until everyone has had a chance to read the proposal?" },
    },
    check: {
      1: { ru: "Можем пойти пешком?", en: "Can we walk?" },
      2: { ru: "Можем по дороге заехать в аптеку?", en: "Can we stop by the pharmacy on the way?" },
      3: { ru: "Можем по дороге заехать в аптеку, пока она ещё открыта?", en: "Can we stop by the pharmacy on the way while it’s still open?" },
      4: { ru: "Можем на обратном пути заехать за посылкой, если это не слишком большой крюк?", en: "Can we pick up the parcel on the way back if it’s not too far out of our way?" },
    },
  },
  {
    title: "Сказать, что ты не против", phrase: "I don’t mind",
    tip: "Если после I don’t mind идёт действие, добавь к глаголу окончание -ing.",
    examples: [
      { en: "I don’t mind waiting.", ru: "Я не против подождать." },
      { en: "I don’t mind walking.", ru: "Я не против пройтись пешком." },
    ],
    guided: {
      1: { ru: "Я не против помочь.", en: "I don’t mind helping." },
      2: { ru: "Я не против подождать ещё пять минут.", en: "I don’t mind waiting another five minutes." },
      3: { ru: "Я не против подождать, пока ты закончишь свой звонок.", en: "I don’t mind waiting until you finish your call." },
      4: { ru: "Я не против немного подождать, если ты точно знаешь, что они скоро будут.", en: "I don’t mind waiting a little longer as long as you’re sure they’ll be here soon." },
    },
    check: {
      1: { ru: "Я не против готовить.", en: "I don’t mind cooking." },
      2: { ru: "Я не против поработать в субботу.", en: "I don’t mind working on Saturday." },
      3: { ru: "Я не против поработать в субботу, если смогу отдохнуть в понедельник.", en: "I don’t mind working on Saturday if I can take Monday off." },
      4: { ru: "Я не против подменить тебя в выходные, если ты предупредишь меня хотя бы за день.", en: "I don’t mind covering for you this weekend as long as you give me a day’s notice." },
    },
  },
  {
    title: "Объяснить, чего не успел сделать", phrase: "I didn’t have time to",
    tip: "После I didn’t have time to назови действие, на которое не хватило времени.",
    examples: [
      { en: "I didn’t have time to eat.", ru: "Я не успел поесть." },
      { en: "I didn’t have time to reply.", ru: "Я не успел ответить." },
    ],
    guided: {
      1: { ru: "Не успел позвонить.", en: "I didn’t have time to call." },
      2: { ru: "Я не успел прочитать твоё сообщение.", en: "I didn’t have time to read your message." },
      3: { ru: "Я не успел прочитать сообщение до начала встречи.", en: "I didn’t have time to read the message before the meeting started." },
      4: { ru: "Я не успел проверить цифры, поэтому не стал отправлять отчёт, пока тебя не было.", en: "I didn’t have time to check the figures, so I held off sending the report while you were away." },
    },
    check: {
      1: { ru: "Я не успел спросить.", en: "I didn’t have time to ask." },
      2: { ru: "Я не успел купить билеты после работы.", en: "I didn’t have time to buy tickets after work." },
      3: { ru: "Я не успел купить билеты, потому что поздно закончил работу.", en: "I didn’t have time to buy tickets because I finished work late." },
      4: { ru: "Я так спешил в аэропорт, что даже не успел попрощаться с ребятами.", en: "I was in such a rush to get to the airport that I didn’t have time to say goodbye to everyone." },
    },
  },
  {
    title: "Предложить идею", phrase: "How about",
    tip: "После How about можно назвать предмет или предложить действие с окончанием -ing.",
    examples: [
      { en: "How about coffee?", ru: "Как насчёт кофе?" },
      { en: "How about going for a walk?", ru: "Как насчёт того, чтобы прогуляться?" },
    ],
    guided: {
      1: { ru: "Как насчёт чая?", en: "How about some tea?" },
      2: { ru: "Как насчёт встречи после работы?", en: "How about meeting after work?" },
      3: { ru: "Может, встретимся после работы в том кафе у вокзала?", en: "How about meeting after work at that café near the station?" },
      4: { ru: "Раз уж мы оба свободны в пятницу, может, встретимся пораньше и всё обсудим?", en: "Since we’re both free on Friday, how about meeting a bit earlier to talk things over?" },
    },
    check: {
      1: { ru: "Как насчёт кино?", en: "How about a movie?" },
      2: { ru: "Может, закажем пиццу на ужин?", en: "How about ordering pizza for dinner?" },
      3: { ru: "Может, закажем пиццу на ужин вместо того, чтобы готовить?", en: "How about ordering pizza for dinner instead of cooking tonight?" },
      4: { ru: "Раз уж дождь вряд ли закончится, может, останемся дома и закажем что-нибудь на ужин?", en: "Since the rain is unlikely to stop, how about staying in and ordering something for dinner?" },
    },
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

  constructor(readonly index: number, readonly plan?: PracticePlan) {
    this.pattern = patterns[index];
  }

  static start(previous: number | undefined, random: () => number) {
    return new TranslationLesson(previous === undefined ? Math.floor(random() * patterns.length) : (previous + 1) % patterns.length);
  }

  private get total() { return this.plan ? 8 : LENGTH; }
  get done() { return this.completed === this.total; }
  get stage() {
    if (!this.plan) return;
    return (["dialogue", "first", "review", "intro", "second", "repeat", "word", "check"] as const)[this.completed];
  }
  get dialogue() {
    if (this.stage === "dialogue") return this.plan?.dialogs[0];
    if (this.stage === "repeat") return this.plan?.dialogs[1];
  }
  get contrast() {
    if (this.stage === "first" || this.stage === "second") return this.plan?.pair;
  }
  get phrase() { return this.pattern.phrase; }
  isCheck(task: TranslationTask) {
    return task.word === this.phrase && this.reservedSources.includes(task.ru);
  }

  step() {
    const { title, phrase, tip, examples } = this.pattern;
    return {
      number: this.completed + 1, total: this.total,
      personal: this.plan ? true : undefined,
      intro: (this.plan ? this.stage === "intro" : this.completed === 0) ? { title, phrase, tip, examples } : undefined,
    };
  }

  task(quickDue: boolean, difficulty: TranslationDifficulty): TranslationTask | undefined {
    const { guided, check, phrase } = this.pattern;
    if (this.plan) {
      if (this.contrast) return contrastTask(this.contrast, this.plan.round, this.stage === "second");
      if (this.stage === "intro" || this.stage === "check") {
        return { ...(this.stage === "intro" ? guided : check)[difficulty], word: phrase, topic: "" };
      }
      return;
    }
    // После двух других заданий уступаем место срочному повтору, но оставляем проверку в уроке.
    const ready = !this.check && this.completed >= 3 && (!quickDue || this.completed === LENGTH - 1);
    const pair = this.completed === 0 ? guided[difficulty] : ready ? check[difficulty] : undefined;
    if (pair) return { ...pair, word: phrase, topic: "" };
  }

  get reservedSources() { return Object.values(this.pattern.check).map(pair => pair.ru); }

  finish(task: TranslationTask, review: TranslationReview | undefined, saved: Fix[], practice?: Fix & { applied: boolean }) {
    if (this.isCheck(task)) {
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
