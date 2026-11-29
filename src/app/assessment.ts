import type { Deps } from "../bot/context";
import type { User } from "../db/schema";
import type { AssessmentFeedback } from "../llm/tutor";
import { checkAndCount } from "../services/limits";

const LEVELS = ["A1", "A2", "B1", "B2", "C1"] as const;
const SKILLS = ["Грамматика", "Лексика", "Чтение", "Аудирование"] as const;
type Question = {
  id: string; skill: typeof SKILLS[number]; level: typeof LEVELS[number]; topic: string;
  prompt: string; options: string[]; correct: number; passage?: string; audio?: string;
};

const BANK: Question[] = [
  { id: "g1", skill: "Грамматика", level: "A1", topic: "Глагол be", prompt: "My parents ___ at home.", options: ["is", "am", "be", "are"], correct: 3 },
  { id: "g2", skill: "Грамматика", level: "A2", topic: "Past Simple", prompt: "We ___ the keys under the sofa yesterday.", options: ["found", "find", "have found", "were find"], correct: 0 },
  { id: "g3", skill: "Грамматика", level: "B1", topic: "Present Perfect", prompt: "I still live here. I ___ in this flat since 2021.", options: ["lived", "live", "have lived", "had lived"], correct: 2 },
  { id: "g4", skill: "Грамматика", level: "B2", topic: "Нереальное прошедшее", prompt: "If Maya had checked the address, she ___ to the wrong office last Friday.", options: ["won't go", "wouldn't have gone", "wouldn't go", "hadn't gone"], correct: 1 },
  { id: "g5", skill: "Грамматика", level: "C1", topic: "Инверсия", prompt: "Only after I read the reply ___ what went wrong.", options: ["I realised", "had I realise", "did I realise", "I did realised"], correct: 2 },
  { id: "v1", skill: "Лексика", level: "A1", topic: "Повседневные слова", prompt: "Какое слово подходит? Please close the ___; it is cold outside.", options: ["cup", "window", "floor", "garden"], correct: 1 },
  { id: "v2", skill: "Лексика", level: "A2", topic: "Сочетания с глаголами", prompt: "Can I ___ your umbrella? I'll give it back tomorrow.", options: ["borrow", "lend", "keep", "bring"], correct: 0 },
  { id: "v3", skill: "Лексика", level: "B1", topic: "Фразовые глаголы", prompt: "The lights went off. We had to ___ the meeting until tomorrow.", options: ["take up", "put off", "give away", "turn down"], correct: 1 },
  { id: "v4", skill: "Лексика", level: "B2", topic: "Сочетаемость", prompt: "Her experience at the clinic helped her ___ a reliable estimate of demand.", options: ["do", "commit", "make", "perform"], correct: 2 },
  { id: "v5", skill: "Лексика", level: "C1", topic: "Оттенки значения", prompt: "By covering their rent, the emergency payments will ___ some of the pressure on these families.", options: ["exacerbate", "alleviate", "evade", "dissolve"], correct: 1 },
  { id: "r1", skill: "Чтение", level: "A1", topic: "Информация в объявлении", passage: "The shop is open from Monday to Saturday. It closes at six. On Saturday it closes at four.", prompt: "Когда магазин закрывается в субботу?", options: ["В четыре", "В шесть", "В понедельник", "Он не работает"], correct: 0 },
  { id: "r2", skill: "Чтение", level: "A2", topic: "Изменение планов в сообщении", passage: "Hi, Eva! I finish work too late to catch the 5:20 train. I'll take the next one. Don't wait for me at the station. Let's meet at the café.", prompt: "Где автор предлагает встретиться?", options: ["На работе", "На вокзале", "В поезде в 5:20", "В кафе"], correct: 3 },
  { id: "r3", skill: "Чтение", level: "B1", topic: "Причина и следствие", passage: "The library extended its opening hours, hoping more students would come after class. Weekend visits rose immediately. Evening visits changed very little, mainly because the last bus still left before the library closed.", prompt: "Почему вечерних посещений почти не прибавилось?", options: ["Библиотека закрывалась слишком рано", "Транспорт по вечерам не изменился", "На выходных отменили автобус", "Студентам запретили приходить после занятий"], correct: 1 },
  { id: "r4", skill: "Чтение", level: "B2", topic: "Вывод из нескольких фактов", passage: "The new ticket machines shortened the queues on average. However, staff spent more time helping visitors who could not read the screens. The museum decided to keep one staffed window open, even though machines were cheaper to operate.", prompt: "Почему музей оставил кассу с сотрудником?", options: ["Очереди стали длиннее для всех", "Автоматы сломались", "Касса помогала части посетителей получить доступ к билетам", "Сотрудники обходились дешевле автоматов"], correct: 2 },
  { id: "r5", skill: "Чтение", level: "C1", topic: "Оговорка в аргументе", passage: "The trial was widely described as a success. That verdict is defensible if success means doing less harm than the previous system. It is harder to defend if the criterion is giving people a reliable way to appeal. The trial improved the process, but the underlying decision still deserved scrutiny.", prompt: "Какова позиция автора?", options: ["Успех зависит от критерия, а проблему апелляции ещё предстоит решить", "Испытание ничего не улучшило", "Надёжную апелляцию уже обеспечили", "Автор поддерживает систему без оговорок"], correct: 0 },
  { id: "l1", skill: "Аудирование", level: "A1", topic: "Время и место", audio: "Hello, Sam. It's Anna. Let's meet in the park at three, not at two. See you later.", prompt: "Когда Анна предлагает встретиться?", options: ["В два", "В три", "В пять", "Завтра утром"], correct: 1 },
  { id: "l2", skill: "Аудирование", level: "A2", topic: "Инструкции", audio: "Good morning. The pool is open today, but the main door is locked. Walk past the car park and use the door next to the café.", prompt: "Как попасть в бассейн?", options: ["Через главную дверь", "Через парковку", "Только на следующий день", "Через вход рядом с кафе"], correct: 3 },
  { id: "l3", skill: "Аудирование", level: "B1", topic: "Перенос и его причина", audio: "We've moved the workshop to Thursday. I know Wednesday worked better for some of you, but the tutor can't travel that day. The room and the start time stay the same.", prompt: "Почему перенесли занятие?", options: ["Преподаватель не может приехать в среду", "Нужно поменять аудиторию", "Участники просили начать раньше", "В четверг свободно больше мест"], correct: 0 },
  { id: "l4", skill: "Аудирование", level: "B2", topic: "Отношение говорящего", audio: "I can see why the team wants to replace the old booking system. What worries me is doing it right before the busiest week of the year. I'd rather test it with a smaller group first.", prompt: "Что предлагает говорящий?", options: ["Оставить старую систему навсегда", "Ввести новую систему сразу для всех", "Сначала испытать её на небольшой группе", "Сменить команду разработчиков"], correct: 2 },
  { id: "l5", skill: "Аудирование", level: "C1", topic: "Скрытое условие согласия", audio: "I'd be happy to endorse the proposal, provided the savings are actually passed on to customers. Last time, the committee approved a similar change without making that commitment explicit. That's the mistake we should avoid repeating.", prompt: "При каком условии говорящий поддержит предложение?", options: ["Если комитет откажется от экономии", "Если выгоду от экономии получат клиенты", "Если предложение повторит прошлое решение", "Если клиенты заранее одобрят повышение цен"], correct: 1 },
];

const WRITING = [
  { id: "w1", prompt: "Напиши хозяину квартиры сообщение на английском. Ты приезжаешь позже, чем планировал. Объясни почему, назови новое время и спроси, как получить ключи. Ориентир — 35–60 слов." },
  { id: "w2", prompt: "На работе предлагают отменить все регулярные встречи. Напиши коллеге, с чем ты согласен, какой вид встреч стоит оставить и почему. Приведи пример. Ориентир — 70–110 слов на английском." },
];

export function assessmentItems() {
  return {
    questions: BANK.map(({ id, skill, prompt, options, passage, audio }) => ({ id, skill, prompt, options, passage, listening: Boolean(audio) })),
    writing: WRITING,
  };
}

export function assessmentAudioScript(id: string) {
  return BANK.find((item) => item.id === id)?.audio;
}

function objectiveScore(answers: Array<number | null>) {
  const checked = BANK.map((item, i) => {
    const selected = answers[i];
    return { ...item, selected, passed: selected === item.correct };
  });
  const skills = SKILLS.map((name) => {
    const items = checked.filter(({ skill }) => skill === name);
    return { name, correct: items.filter(({ passed }) => passed).length, total: items.length };
  });
  let band: typeof LEVELS[number] | null = null;
  for (const level of LEVELS) {
    if (checked.filter((item) => item.level === level && item.passed).length < 3) break;
    band = level;
  }
  const focus = checked.filter(({ passed }) => !passed).map(({ id, skill, topic, prompt, options, selected, correct }) => ({
    id, skill, topic, prompt, answer: selected === null ? null : options[selected], expected: options[correct],
  }));
  return { skills, band, focus };
}

export type AssessmentResult = ReturnType<typeof objectiveScore> & {
  writing: AssessmentFeedback | null;
  writingError?: string;
};

export async function assessEnglish(deps: Deps, user: User, body: Record<string, unknown>): Promise<AssessmentResult | undefined> {
  const { answers, writing } = body;
  if (!Array.isArray(answers) || answers.length !== BANK.length
    || !answers.every((answer: unknown, i): answer is number | null => answer === null
      || typeof answer === "number" && Number.isInteger(answer) && answer >= 0 && answer < BANK[i].options.length)
    || !Array.isArray(writing) || writing.length !== WRITING.length || !writing.every((answer) => typeof answer === "string" && answer.length <= 1600)) return;
  const score = objectiveScore(answers);
  const samples = WRITING.map(({ prompt }, i) => ({ prompt, answer: (writing[i] as string).trim() })).filter(({ answer }) => answer);
  if (!samples.length) return { ...score, writing: null };
  if (!deps.tutor.assessmentFeedback) return { ...score, writing: null, writingError: "Разбор письма пока недоступен." };
  const quota = await checkAndCount(deps.db, { userId: user.id, timeZone: user.timezone, now: deps.now(), kind: "check" });
  if (!quota.allowed) return { ...score, writing: null, writingError: quota.refusal };
  try {
    const feedback = await deps.tutor.assessmentFeedback({ ...score, samples });
    const examples = feedback.examples.filter(({ quote }) => samples.some(({ answer }) => answer.includes(quote)));
    return { ...score, writing: { ...feedback, examples } };
  } catch {
    console.error("Assessment feedback failed");
    return { ...score, writing: null, writingError: "ИИ не закончил разбор. Можно повторить его." };
  }
}
