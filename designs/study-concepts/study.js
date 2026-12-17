const $ = selector => document.querySelector(selector);
const icons = {
  cards: '<path d="M7 6V3h14v14h-3M3 7h14v14H3zM7 12h6m-6 4h3"/>',
  arrow: '<path d="M4 12h16m-7-7 7 7-7 7"/>',
  back: '<path d="M20 12H4m7-7-7 7 7 7"/>',
  next: '<path d="m9 6 6 6-6 6"/>',
  speak: '<path d="M3 9h4l5-5v16l-5-5H3zM16 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14"/>',
  fire: '<path d="M12 22c-8 0-10-9-5-14 0 3 2 4 2 4 1-3 5-6 2-10 5 1 10 8 9 13-1 5-4 7-8 7Z"/><path d="M13 14c1 2 3 3 2 6a4 4 0 0 1-6-2z"/>',
  chart: '<path d="M4 20v-6h3v6zM11 20V4h3v16zM18 20V9h3v11z"/>',
  chat: '<path d="M5 18q-3-1-3-6V9q0-6 6-6h8q6 0 6 6v3q0 6-6 6H10l-5 4zm3-7h.1m3.9 0h.1m3.9 0h.1"/>',
  home: '<path d="M3 10 12 3l9 7v11h-7v-7h-4v7H3z"/>',
  moon: '<path d="M21 13A9 9 0 0 1 11 3a9 9 0 1 0 10 10Z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1"/>',
  mixed:'<circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 0 0 18Z" fill="currentColor"/>',
  undo: '<path d="M3 11a9 9 0 1 1 2 7M3 4v7h7"/>',
  expand:'<path d="M14 4h6v6M4 14v6h6M20 4l-6 6M4 20l6-6"/>',
  close:'<path d="m6 6 12 12M6 18 18 6"/>',
  tick:'<path d="m4 12 5 5L20 6"/>',
  eye: '<path d="M2 12Q12-3 22 12 12 27 2 12Z"/><circle cx="12" cy="12" r="3"/>',
  bolt: '<path d="M14 2 4 14h7l-1 8 10-13h-7Z"/>',
  briefcase: '<rect x="2" y="7" width="20" height="14" rx="3"/><path d="M8 7V3h8v4M2 12h20m-10-1v3"/>',
  star: '<path d="m12 2 2.6 7.4L22 12l-7.4 2.6L12 22l-2.6-7.4L2 12l7.4-2.6Z"/>',
};
const icon = (name, size=20) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name]}</svg>`;
const words = [
  ["deadline","/ˈded.laɪn/","крайний срок","We have to meet the deadline.","Нам нужно уложиться в срок.","12 дней"],
  ["postpone","/pəʊstˈpəʊn/","отложить","Can we postpone the meeting?","Можем отложить встречу?","4 дня"],
  ["on time","/ɒn taɪm/","вовремя","I’ll send the report on time.","Я отправлю отчёт вовремя.","8 дней"],
];
const concepts = [
  { title:"Фокус", label:"Сразу к слову", start:"card" },
  { title:"Ритм", label:"От цели к занятию", start:"home" },
  { title:"Сюжет", label:"Ответить в диалоге", start:"story" },
];
const steps = { start:"Старт", card:"Карточка", reveal:"Ответ", translate:"Перевод", result:"Итоги", progress:"Прогресс" };
const themes = ["Авторские","Светлая","Тёмная"];
let theme=0, selected=1, expanded=false;
const fresh = index => ({ index, page:concepts[index].start, ratings:[], draft:"", grade:"", showRu:false, tiles:[], typing:false, flipped:false });
let states = concepts.map((_,i)=>fresh(i));
const button = (action,html,cls="",label="") => `<button data-action="${action}" class="${cls}" ${label ? `aria-label="${label}" title="${label}"` : ""}>${html}</button>`;
const primary = (action,title,symbol="arrow") => button(action,title+icon(symbol),"primary");
const round = (action,symbol,label) => button(action,icon(symbol),"round",label);
const panelHeader = (name,left,right="") => `<div class="top">${left}<strong>${name}</strong><div>${right}</div></div>`;
const streak = `<span class="streak">${icon("fire",17)}12 дней</span>`;
const row = (action,name,sub,symbol) => button(action,`<i>${icon(symbol,22)}</i><span>${name}<small>${sub}</small></span>${icon("next",17)}`,"row");
function footer(s,active) {
  const links = s.index===1 ? [["home","Сегодня","home"],["card","Слова","cards"],["translate","Перевод","chat"],["progress","Прогресс","chart"]]
    : [["card","Слова","cards"],[s.index===2?"story":"translate",s.index===2?"Ситуации":"Перевод","chat"],["progress","Прогресс","chart"]];
  return `<nav class="tabs" aria-label="Разделы">${links.map(([action,title,glyph])=>button(action,icon(glyph,21)+title,active===action?"active":"")).join("")}</nav>`;
}

function home(s) {
  const remaining=words.length-s.ratings.length;
  return `<div class="content daily">
    <div class="headline"><h1>Сегодня</h1>${streak}</div>
    ${dial(10-remaining)}
    <div class="center">
      ${remaining?`<p>До цели ещё ${remaining===1?"одно слово":remaining===2?"два слова":"три слова"}</p>${primary("card",s.ratings.length?"Продолжить":"Повторить за минуту")}`
       : `<p>Все слова на сегодня пройдены</p>${primary("result","Итоги занятия")}`}
    </div>
    ${row("translate","Перевод",s.grade?"Открыть разбор":"Рабочая переписка · 1 фраза","chat")}
    </div>${footer(s,"home")}`;
}
function story(s) {
  return `<div class="poster">${city(s.index)}
      <span class="scene-label">${icon("briefcase",17)} На работе</span></div>
    <div class="content scene">
      <small class="eyebrow">Рабочая переписка</small>
      <h1>Сроки поджимают</h1>
      <div class="quote"><b>М</b><div><small>Майя · коллега</small><span lang="en">Can you send it by five?</span></div></div>
      <p>Скажи, что не успеваешь в срок.</p>
      ${primary("translate",s.grade?"Открыть разбор":"Ответить по-английски")}
    </div>${footer(s,"story")}`;
}
function card(s) {
  const n=s.ratings.length, [word,phonetic,meaning,example,translation,gap]=words[n];
  const open=s.page==="reveal";
  const progress=`<span class="counter">${8+n} <em>/ 10</em></span>`;
  const back=s.index===0?icon("cards",21):round("start","back","К началу");
  const sound = "speechSynthesis" in window ? round("play","speak","Послушать слово") : "";
  const head = s.index===0 ? `<div class="headline reader"><b>${back}Повторение</b>${progress}</div>` : panelHeader("Повторение",back,progress);
  const title=`<h1 lang="en">${word}</h1>`;
  const wordArt=cueArt(n,s.index);
  return `<div class="content learning ${open?"revealed":""}">
    ${head}<div class="segments" aria-hidden="true">${repeat(10,i=>`<i class="${i<n+7?"past":i===n+7?"now":""}"></i>`)}</div>
    <div class="word">
      ${!open && s.index===0 ? wordArt : ""}
      ${!open && s.index===2 ? `<div class="cutout">${city(s.index)}</div>` : ""}
      ${!open && s.index===1 ? `<div class="kicker">${icon("bolt",16)} После паузы в ${gap}</div>` : ""}
      ${title}
      <div class="phonetic">${phonetic} ${sound}</div>
      ${open ? `<h2>${meaning}</h2><div class="example">
          ${s.index===2?'<div class="who">Майя · на работе</div>':""}
          <span lang="en">${example}</span>
          ${s.showRu?`<p>${translation}</p>`:""}
          ${button("example",s.showRu?"Скрыть перевод":"Перевести пример","textlink")}
        </div>`:s.index===1?"":`<p>Видел ${gap} назад</p>`}
    </div>
    ${open?`<div class="pair">${button("miss","Забыл","secondary")}${primary("know","Помню","tick")}</div>`
      : primary("reveal","Показать ответ","eye")}
    ${n ? button("undo","Отменить прошлый ответ","textlink"):""}
    </div>${footer(s,"card")}`;
}

const reference = "I won’t meet the deadline.";
const normalize = str => str.toLowerCase().replaceAll("’","'").replace(/[.!?]+$/,"").trim().replace(/\s+/g," ");
function matches(text) {
  return /^(i (won't|will not|can't|cannot|won't be able to|will not be able to) (meet|make) (the|this) deadline|i('m| am) going to miss (the|this) deadline|i('ll| will) miss (the|this) deadline|i (won't|will not|can't) (make it|finish|be done) (on|in) time)$/.test(normalize(text));
}

const chunks = ["deadline", "do", "the", "meet", "I", "won’t", "in"];
function puzzle(s) {
  const tile = (i, chosen) => button(chosen ? "remove-"+i : "add-"+i, chunks[i], "tile");
  return `<div class="puzzle">
    <div class="picked" aria-live="polite" lang="en">${s.tiles.length ?
      s.tiles.map(i=>tile(i,true)).join("") : '<span lang="ru">Выбери слова по порядку</span>'}</div>
    <div class="bank" lang="en">${chunks.map((_,i)=>s.tiles.includes(i) ?
      `<span aria-hidden="true" class="tile used">${chunks[i]}</span>` : tile(i,false)).join("")}</div>
    ${button("typing","Ввести с клавиатуры","textlink")}
  </div>`;
}

function translation(s) {
  const isScene=s.index===2, done=Boolean(s.grade), right=s.grade==="match";
  const assemble=s.index===1 && !s.typing;
  const leave=s.index===0 ? "card":"start";
  return `<div class="content talking">
    ${panelHeader(isScene?"Диалог":"Перевод",round(leave,"back","Назад"),`<span class="level">Ур. 2/4</span>`)}
    <div class="exchange">
      ${isScene?`<div class="cutout">${city(s.index)}</div><div class="who">Майя</div><div class="bubble" lang="en">Can you send it by five?</div>`:`<div class="eyebrow">На английский</div>`}
      ${isScene?'<div class="intent">Твой ответ</div>':""}<h1>Я не успеваю в срок.</h1>
      ${done? `${s.grade!=="hint"?'<div class="bubble mine" lang="en"></div>':""}
        <section class="feedback"><b>${right?icon("tick")+" Можно так сказать":s.grade==="hint"?"Пример ответа":"Сверь с примером"}</b>
          ${right && normalize(s.draft)===normalize(reference)?"":`<p lang="en">${reference}</p>`}
          <small><span lang="en">Meet a deadline</span> — уложиться в срок.</small>
        </section>
        ${right&&isScene?'<div class="who">Майя</div><div class="bubble" lang="en">Thanks for letting me know. Is tomorrow better?</div>':""}`:assemble ? puzzle(s) :
        `<textarea spellcheck="false" maxlength="160" placeholder="Ответ по-английски" aria-label="Ответ по-английски" lang="en"></textarea>
        ${s.index===1?button("assemble","Собрать из слов","textlink"):""}`}
    </div>
    ${done ? primary(s.ratings.length===3?"result":"card",s.ratings.length===3?"К итогам":"К словам")+
       button("again","Попробовать ещё раз","textlink") :
       primary("check","Сверить перевод","tick")+button("hint","Показать вариант","textlink")}
    </div>`;
}

function result(s) {
  const score=s.ratings.filter(Boolean).length;
  const missed=words.filter((_,i)=>s.ratings[i]===false).map(w=>w[0]);
  const all=s.ratings.length===3;
  return `<div class="content finish">
    ${panelHeader("Итоги",round(s.index===1?"home":"progress","back",s.index===1?"Сегодня":"Прогресс"),round("undo","undo","Отменить последний ответ"))}
    <div class="outcome">
      ${s.index===1?dial(7+s.ratings.length):s.index===2?`<div class="cutout">${city(s.index)}</div>`:cueArt(2,s.index)}
      <h1>${all?"Цель достигнута":"Промежуточный итог"}</h1>
      <p>Вспомнил ${score} из ${s.ratings.length} в этой серии</p>
      ${missed.length?`<div class="feedback"><small>Стоит повторить</small><b lang="en">${missed.join(" · ")}</b></div>`:""}
      ${s.grade==="match"?'<div class="phrase">Получилось сказать<br><strong lang="en" class="said"></strong></div>':""}
    </div>
    ${!all?primary("card","Продолжить"):!s.grade?primary("translate","Попробовать в переводе"):primary("progress","Мой прогресс")}
    ${button("reset","Пройти демо заново","textlink")}</div>`;
}
function progress(s) {
  const daily=7+s.ratings.length, data=[8,10,6,9,10,7,daily];
  const total=data.reduce((a,b)=>a+b,0);
  const recent = words.filter((_,i)=>s.ratings[i]).map(([term,,meaning,,,gap])=>({term,meaning,gap}));
  recent.push({term:"eventually",meaning:"в конце концов",gap:"11 дней"},
    {term:"hold on",meaning:"подожди",gap:"6 дней"});
  recent.sort((a,b)=>parseInt(b.gap)-parseInt(a.gap));
  const rows = (items) => items.map(w=>`<div><span lang="en">${w.term}</span><small>${w.gap}</small></div>`).join("");
  const focus = `<div class="journal">
      <small class="eyebrow">Самая долгая пауза</small>
      <h2 lang="en">${recent[0].term}</h2>
      <p>${recent[0].meaning}</p>
      <small>Вспомнил спустя ${recent[0].gap}</small>
    </div>
    <div class="records"><b>Тоже вспомнил</b>${rows(recent.slice(1,4))}</div>`;
  const rhythm = `<div class="week">
    <small class="eyebrow">За семь дней</small>
    <h2>${total} <span>повторов</span></h2>
    <div class="bars">${data.map((v,i)=>`<div class="${i===6?"today":""}"><small>${v}</small><i style="height:${v*9}px"></i><small>${["Пт","Сб","Вс","Пн","Вт","Ср","Чт"][i]}</small></div>`).join("")}</div></div>
    <div class="records"><b>Вспомнил после паузы</b>${rows(recent.slice(0,3))}</div>`;
  const scenes = `<div class="memories">
    <div class="cutout">${city(s.index)}</div>
    <small class="eyebrow">${s.grade==="match"?"Получилось сказать":"В прошлый раз"}</small>
    ${s.grade==="match"?'<h2 lang="en" class="said"></h2><p>Предупредить о срыве срока</p>':
      '<h2 lang="en">«I’ll send it on time.»</h2><p>Пообещать сдать работу вовремя</p>'}
  </div>
  <div class="records"><b>Вспомнил после паузы</b>${rows(recent.slice(0,2))}</div>`;
  return `<div class="content stats">
    <div class="headline"><h1>Прогресс</h1>${streak}</div>
    ${[focus,rhythm,scenes][s.index]}
    ${primary(s.ratings.length===3?"result":"card",s.ratings.length===3?"Итоги занятия":"Продолжить занятие")}
  </div>${footer(s,"progress")}`;
}

const pages = {card, reveal:card, home, story, translate:translation, result, progress};
const stage = $("#gallery");
stage.innerHTML=concepts.map((c,i)=>`<section class="choice c${i}" data-index="${i}" aria-label="${c.title}">
  <div class="label"><small>0${i+1}</small><strong>${c.title}</strong><span>${c.label}</span>
    ${round("expand","expand","Развернуть "+c.title)}</div>
  <div class="screen" role="region" aria-label="Занятие · ${c.title}"></div></section>`).join("");
const screens=[...document.querySelectorAll(".screen")];
$("#jump").innerHTML=Object.entries(steps).map(([id,name])=>button(id,name)).join("");
$("#mobile").innerHTML=concepts.map((c,i)=>button(i,c.title)).join("");
$("#reset").innerHTML=icon("undo",19);
function highlight(selector,value) {
  document.querySelectorAll(selector+" button").forEach(el=>el.setAttribute("aria-pressed",String(el.dataset.action===String(value))));
}
function layout(){
  stage.classList.toggle("single",expanded);
  screens.forEach((screen,i)=>{
    const choice=screen.closest(".choice");
    choice.classList.toggle("selected",selected===i);
    const expand=choice.querySelector(".label button");
    expand.innerHTML=icon(expanded?"close":"expand",17);
    expand.title=expanded?"Все варианты":"Развернуть "+concepts[i].title;
    expand.setAttribute("aria-label",expand.title);
    screen.dataset.theme=theme===0?(i===1?"dark":"light"):theme===2?"dark":"light";
  });
  $("#theme").innerHTML=icon(["mixed","sun","moon"][theme],19)+`<span>${themes[theme]}</span>`;
  $("#theme").title=themes[theme]+". Переключить тему";
  highlight("#mobile",selected);
}
function display(s) {
  const view=screens[s.index];
  view.innerHTML=pages[s.page](s);
  const submit=view.querySelector('[data-action="check"]');
  if(submit) submit.disabled=!s.draft.trim();
  const input=view.querySelector("textarea");
  if(input) {
    input.value=s.draft;
    input.oninput=()=>{s.draft=input.value;submit.disabled=!s.draft.trim();};
    input.onkeydown=e=>{
      if(e.key==="Enter"&&!e.shiftKey&&!e.isComposing){e.preventDefault();submit.click();}
    };
  }
  const said=view.querySelector(".said");
  if(said) said.textContent="«"+s.draft+"»";
  const mine=view.querySelector(".mine");
  if(mine) mine.textContent=s.draft;
  view.scrollTop=0;
}
function demo(step) {
  states=concepts.map((c,i)=>{
    const s=fresh(i);
    if(step!=="start") s.page=step;
    s.flipped=step==="reveal";
    if(step==="result"||step==="progress") {
      s.ratings=[true,false,true];
      s.draft=reference;
      s.grade="match";
      s.tiles=[4,5,3,2,0];
    }
    display(s);
    return s;
  });
  highlight("#jump",step);
}
function perform(s,action) {
  if(action.startsWith("add-")||action.startsWith("remove-")) {
    const [operation,i]=action.split("-");
    s.tiles=operation==="add" ? s.tiles.concat(Number(i)) : s.tiles.filter(j=>j!==Number(i));
    s.draft=s.tiles.map(j=>chunks[j]).join(" ");
    display(s);
    return;
  }
  switch(action) {
    case "typing":s.typing=true;s.draft=s.typedDraft??s.draft;break;
    case "assemble":
      s.typedDraft=s.draft;
      s.typing=false;
      s.draft=s.tiles.map(i=>chunks[i]).join(" ");break;
    case "reveal":s.flipped=true;s.page="reveal";break;
    case "expand":
      expanded=!expanded; selected=s.index; layout();return;
    case "play": {
      const phrase=new SpeechSynthesisUtterance(words[s.ratings.length][0]);
      phrase.lang="en-GB";phrase.rate=.86;
      speechSynthesis.cancel();speechSynthesis.speak(phrase);
      return;
    }
    case "know":case "miss":
      s.ratings.push(action==="know");s.flipped=false;s.showRu=false;
      s.page=s.ratings.length===words.length?"result":"card";break;
    case "undo":s.ratings.pop();s.flipped=true;s.page="reveal";s.showRu=false;break;
    case "example":s.showRu=!s.showRu;break;
    case "start":s.page=concepts[s.index].start;break;
    case "hint":s.grade="hint";break;
    case "again":s.grade="";break;
    case "check":s.grade=matches(s.draft)?"match":"compare";break;
    case "reset":s=states[s.index]=fresh(s.index);break;
    case "card":s.page=s.ratings.length===3?"result":s.flipped?"reveal":"card";break;
    default:s.page=action;
  }
  display(s);
  highlight("#jump",null);
  if(action==="typing") screens[s.index].querySelector("textarea").focus();
}
stage.onclick=e=>{
  const target=e.target.closest("[data-action]");
  if(!target) return;
  perform(states[Number(target.closest(".choice").dataset.index)],target.dataset.action);
};
$("#theme").onclick=()=>{theme=(theme+1)%3;layout();};
$("#reset").onclick=()=>{expanded=false;layout();demo("start");};
$("#jump").onclick=e=>{if(e.target.dataset.action)demo(e.target.dataset.action);};
$("#mobile").onclick=e=>{
  if(e.target.dataset.action){selected=Number(e.target.dataset.action);layout();}
};
document.addEventListener("keydown",e=>{
  if(e.key==="Escape"&&expanded){expanded=false;layout();}
});
layout();
demo("start");
