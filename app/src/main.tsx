import { init, miniApp, swipeBehavior, themeParams, viewport } from "@telegram-apps/sdk-react";
import { AppRoot } from "@telegram-apps/telegram-ui";
import "@telegram-apps/telegram-ui/dist/styles.css";
import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./styles.css";
import "./rhythm.css";

/** Каждый шаг отдельно: вне Telegram (в обычном браузере) часть функций недоступна — приложение всё равно покажет экран. */
function setupTelegram(): void {
  const steps: Array<() => unknown> = [
    () => init(),
    () => miniApp.mountSync(),
    () => themeParams.mountSync(),
    () => themeParams.bindCssVars(),
    // Свайп карточки вниз не должен закрывать приложение.
    () => swipeBehavior.mount(),
    () => swipeBehavior.disableVertical(),
    () => viewport.mount().then(() => viewport.expand()),
    () => miniApp.ready(),
  ];
  for (const step of steps) {
    try {
      void step();
    } catch {
      // нет в этой версии Telegram или открыто вне Telegram
    }
  }
}

/** Тёмная или светлая — как тема Telegram, а не как система телефона (они могут не совпадать). */
function appearance(): "dark" | "light" {
  try {
    if (themeParams.backgroundColor()) return themeParams.isDark() ? "dark" : "light";
  } catch {
    // Вне Telegram используем системную тему.
  }
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function Root() {
  const [theme, setTheme] = useState(appearance);
  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const update = () => setTheme(appearance());
    media.addEventListener("change", update);
    const off = themeParams.isDark.sub(update);
    return () => {
      off();
      media.removeEventListener("change", update);
    };
  }, []);
  return <AppRoot appearance={theme} data-appearance={theme}><App /></AppRoot>;
}

setupTelegram();
createRoot(document.getElementById("root")!).render(
  <StrictMode><Root /></StrictMode>,
);
