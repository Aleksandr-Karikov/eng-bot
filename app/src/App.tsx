import { getMe, reportTimezone, type Me } from "./api";
import { setStudyLanguage } from "./language";

import { settingsButton } from "@telegram-apps/sdk-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { StudyTabs, Today, tabs, type Tab } from "./Today";
import { BossScreen } from "./Boss";
import { Grammar } from "./Grammar";
import { Learn } from "./Learn";
import { ProgressScreen } from "./Progress";
import { Sets } from "./Sets";
import { SettingsScreen } from "./Settings";
import { Words } from "./Words";
import { WordGuessScreen } from "./WordGuess";
import { TranslateScreen, type TranslationSession } from "./Translate";
import { DailyTasksScreen } from "./DailyTasks";
import { Assessment } from "./Assessment";
import { IconAssessment, IconBook, IconBox, IconChat, IconClose, IconGrammar, IconMenu, IconSettings, IconShield, IconTasks } from "./icons";
import { haptic, PageVisible } from "./telegram";

type Page = Tab | "words" | "learning" | "settings" | "sets" | "boss" | "grammar" | "word-guess" | "daily-tasks" | "assessment";

/** Страницу можно открыть сразу: …/app/?tab=words. */
function startPage(): Page {
  const asked = new URLSearchParams(window.location.search).get("tab");
  if (asked === "reviews") return "learn";
  const pages: Page[] = ["learn", "words", "learning", "settings", "progress", "sets", "boss", "grammar", "word-guess", "translate", "daily-tasks", "assessment"];
  return pages.find((p) => p === asked) ?? "today";
}

/**
 * Основные занятия доступны в нижней навигации. Дополнительные разделы открываются из меню,
 * настройки ещё и из штатного меню Telegram (⋮ → «Настройки»); назад — нативной кнопкой «Назад».
 */
export function App() {
  const [page, setPage] = useState<Page>(startPage);
  const tab = page === "today" || page === "learn" || page === "translate" || page === "progress" ? page : undefined;
  const [returnTab, setReturnTab] = useState<Tab>("today");
  const [pending] = useState(() => new Set<Promise<unknown>>());
  const [limitsBack, setLimitsBack] = useState<"learn" | "learning">();
  const [visitedCards, setVisitedCards] = useState(false);
  const translationRef = useRef<TranslationSession>({});
  const [dailyVisit, setDailyVisit] = useState(0);
  const [backToTasks, setBackToTasks] = useState(false);
  /** Набор, который надо открыть сразу: заполняет пустой `/learn`, когда у человека нет слов. */
  const [startSetId, setStartSetId] = useState<number>();
  const open = useCallback((next: Page, returnFromLimits?: "learn" | "learning") => {
    haptic.select();
    if (tab) setReturnTab(tab);
    if (page === "learn") setVisitedCards(true);
    setLimitsBack(returnFromLimits);
    setPage(next);
  }, [page, tab]);
  /** `setId` — открыть конкретный набор, а не список: так кнопка новичка ведёт прямо в A1. */
  const openSets = useCallback((setId?: number) => {
    setStartSetId(setId);
    open("sets");
  }, [open]);
  const openFromMenu = useCallback((next: Page) => {
    if (next === page) return;
    setBackToTasks(false);
    if (next === "sets") setStartSetId(undefined);
    open(next);
  }, [open, page]);
  const back = useCallback(() => {
    setPage(backToTasks ? "daily-tasks" : tab ? "today" : returnTab);
    setBackToTasks(false);
  }, [backToTasks, tab, returnTab]);
  const [bossOn, setBossOn] = useState(false);
  const onMe = useCallback((me: Me) => {
    setStudyLanguage(me.language);
    setBossOn(Boolean(me.boss));
  }, []);
  const study = () => {
    setDailyVisit(value => value + 1);
    openFromMenu("learn");
  };
  useLayoutEffect(() => {
    window.scrollTo(0, 0);
  }, [page]);
  useEffect(() => {
    if (page === "today") return;
    let active = true;
    void reportTimezone();
    void getMe().then(me => { if (active) onMe(me); }).catch(() => {});
    return () => { active = false; };
  }, [page, onMe]);

  useEffect(() => {
    let off: (() => void) | undefined;
    try {
      settingsButton.mount();
      settingsButton.show();
      off = settingsButton.onClick(() => openFromMenu("settings"));
    } catch {
      // нет в этой версии Telegram или открыто вне Telegram
    }
    return () => off?.();
  }, [openFromMenu]);

  const menu = <CornerMenu key={page} current={page} onPick={openFromMenu} items={[
    ...(!tab ? tabs.map(([id, label, Icon]) => ({ page: id, label, icon: <Icon size={16} /> })) : []),
    { page: "words", icon: <IconBook size={16} />, label: "Слова" },
    { page: "sets", icon: <IconBox size={16} />, label: "Наборы" },
    { page: "grammar", icon: <IconGrammar size={16} />, label: "Грамматика" },
    { page: "word-guess", icon: <IconChat size={16} />, label: "Объясни слово" },
    { page: "assessment", icon: <IconAssessment size={16} />, label: "Диагностика английского" },
    { page: "daily-tasks", icon: <IconTasks size={16} />, label: "Задания на день" },
    ...(bossOn ? [{ page: "boss" as const, icon: <IconShield size={16} />, label: "Босс недели" }] : []),
    { page: "settings", icon: <IconSettings size={16} />, label: "Настройки" },
  ]} />;

  return (
    <div className={tab ? "app-shell rhythm" : "app-shell"} data-tab={tab}>
      {page !== "learn" && <div className="floating-menu">{menu}</div>}
      {page === "today" && <Today pending={pending} onMe={onMe} onStudy={study} onSets={openSets} onOpen={openFromMenu} />}
      {(page === "words" || page === "learning") && <Words initialFilter={page === "learning" ? "learning" : "all"}
        onExit={back} onSets={() => openSets()} onSettings={() => open("settings", "learning")} />}
      {page === "settings" && <SettingsScreen limitsFirst={limitsBack !== undefined} onExit={() => setPage(limitsBack ?? returnTab)} />}
      {page === "progress" && <ProgressScreen onExit={back} />}
      {page === "sets" && <Sets onExit={back} startSetId={startSetId} />}
      {page === "boss" && <BossScreen onExit={back} />}
      {page === "grammar" && <Grammar onExit={back} />}
      {page === "word-guess" && <WordGuessScreen onExit={back} />}
      {page === "translate" && <TranslateScreen sessionRef={translationRef} onExit={back} />}
      <Assessment visible={page === "assessment"} onExit={back} />
      {page === "daily-tasks" && <DailyTasksScreen onExit={back} onOpen={(task) => {
        if (task === "cards") setDailyVisit(value => value + 1);
        setBackToTasks(task !== "cards");
        open(task === "cards" ? "learn" : task === "explain" ? "word-guess" : task);
      }} />}
      {(page === "learn" || visitedCards) && <PageVisible.Provider value={page === "learn"}>
        <div className="learn-page" hidden={page !== "learn"}>
          <Learn pending={pending} onToday={() => openFromMenu("today")} dailyVisit={dailyVisit}
            visible={page === "learn"}
            onSets={openSets}
            onSettings={() => open("settings", "learn")}
            onBoss={() => open("boss")}
            onLearning={() => open("learning")}
            onDaily={() => open("daily-tasks")}
            corner={page === "learn" ? menu : null}
          />
        </div>
      </PageVisible.Provider>}
      {tab && <StudyTabs page={tab} onPick={openFromMenu} />}
    </div>
  );
}

function CornerMenu({ items, current, onPick }: {
  items: Array<{ page: Page; icon: ReactNode; label: string }>; current: Page; onPick: (page: Page) => void;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const close = () => {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  };
  return (
    <div className="corner-menu" onKeyDown={(event) => { if (open && event.key === "Escape") close(); }}>
      <button ref={trigger} type="button" className="corner-button" aria-label="Меню" aria-expanded={open}
        aria-controls={open ? "section-menu" : undefined} onClick={(event) => {
          event.currentTarget.focus({ preventScroll: true });
          setOpen((v) => !v);
        }}>
        {open ? <IconClose size={18} /> : <IconMenu size={18} />}
      </button>
      {open && (
        <>
          {/* Тап мимо меню закрывает его — иначе оно висит над карточкой. */}
          <div className="corner-scrim" onClick={close} />
          <nav id="section-menu" className="corner-list" aria-label="Разделы приложения">
            {items.map((item) => (
              <button key={item.page} type="button" className="corner-item" aria-current={item.page === current ? "page" : undefined}
                onClick={() => { close(); onPick(item.page); }}>
                <span className="corner-item-icon" aria-hidden="true">{item.icon}</span>
                {item.label}
              </button>
            ))}
          </nav>
        </>
      )}
    </div>
  );
}
