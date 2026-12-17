import type { TranslationTask } from "../llm/tutor";

type Example = [word: string, ru: string, en: string];
type Contrast = { title: string; tip: string; examples: [Example, Example][] };

export const contrasts: Contrast[] = [
  {
    title: "borrow / lend", tip: "Borrow — берёшь на время, lend — даёшь на время.",
    examples: [
      [["borrow", "Можно мне на минуту взять твою ручку?", "Can I borrow your pen for a minute?"],
        ["lend", "Одолжишь мне свой велосипед?", "Could you lend me your bike?"]],
      [["borrow", "Я взял эту книгу у сестры на время.", "I borrowed this book from my sister."],
        ["lend", "Я часто даю друзьям свою машину на выходные.", "I often lend my car to friends for the weekend."]],
    ],
  },
  {
    title: "since / for", tip: "Since указывает на начало, for — на длительность.",
    examples: [
      [["since", "Я работаю здесь с мая.", "I've worked here since May."],
        ["for", "Мы знакомы уже пять лет.", "We've known each other for five years."]],
      [["since", "Дождь идёт с утра.", "It's been raining since this morning."],
        ["for", "Я жду уже полчаса.", "I've been waiting for half an hour."]],
    ],
  },
  {
    title: "say / tell", tip: "Say выделяет сказанное. После tell обычно сразу называем слушателя.",
    examples: [
      [["say", "Что он только что сказал?", "What did he just say?"],
        ["tell", "Расскажи мне правду.", "Tell me the truth."]],
      [["say", "Что мне сказать на встрече?", "What should I say at the meeting?"],
        ["tell", "Не говори им об этом.", "Don't tell them about it."]],
    ],
  },
  {
    title: "make / do", tip: "Запомни целиком два сочетания с make и do из этой пары.",
    examples: [
      [["make", "Мне нужно принять решение.", "I need to make a decision."],
        ["do", "Ты можешь помыть посуду?", "Can you do the dishes?"]],
      [["make", "Все совершают ошибки.", "Everyone makes mistakes."],
        ["do", "Я обычно делаю домашнюю работу вечером.", "I usually do my homework in the evening."]],
    ],
  },
];

export function contrastTask(pair: Contrast, round: number, second: boolean): TranslationTask {
  const examples = pair.examples[round % pair.examples.length];
  const [word, ru, en] = examples[(round + Number(second)) % 2];
  return { word, ru, en, topic: "" };
}
