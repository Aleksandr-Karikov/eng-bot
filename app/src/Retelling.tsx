import { Button, Text, Title } from "@telegram-apps/telegram-ui";
import { IconMic } from "./icons";
import { useEffect, useRef, useState } from "react";

const seconds = [60, 45, 30];

export function Retelling({ phrase, onBack }: { phrase: string; onBack: () => void }) {
  const [round, setRound] = useState(0);
  const [left, setLeft] = useState<number>();
  const [waiting, setWaiting] = useState(false);
  const [isRecording, setRecording] = useState(false);
  const [failed, setFailed] = useState(false);
  const [clips, setClips] = useState<{ round: number; url: string }[]>([]);
  const recording = useRef<MediaRecorder>();
  const urls = useRef<string[]>([]);
  const active = useRef(true);
  const requestId = useRef(0);
  const timer = useRef<number>();
  const ready = round < seconds.length;

  useEffect(() => {
    const recorded = urls.current;
    active.current = true;
    const hide = () => {
      if (!document.hidden) return;
      requestId.current++;
      setWaiting(false);
      if (recording.current) {
        stopRecording();
        setRecording(false);
        window.clearInterval(timer.current);
        setLeft(undefined);
        setRound(n => n + 1);
      }
    };
    document.addEventListener("visibilitychange", hide);
    return () => {
      document.removeEventListener("visibilitychange", hide);
      active.current = false;
      window.clearInterval(timer.current);
      stopRecording();
      recorded.forEach(url => URL.revokeObjectURL(url));
    };
  }, []);

  function stopRecording() {
    const recorder = recording.current;
    if (recorder && recorder.state !== "inactive") recorder.stop();
    recorder?.stream.getTracks().forEach(track => track.stop());
    recording.current = undefined;
  }

  function finish() {
    window.clearInterval(timer.current);
    stopRecording();
    setRecording(false);
    setLeft(undefined);
    setRound(round + 1);
  }

  async function start(record: boolean) {
    const id = ++requestId.current;
    setWaiting(record);
    if (record) {
      let stream: MediaStream | undefined;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (!active.current || id !== requestId.current) {
          stream.getTracks().forEach(track => track.stop());
          return;
        }
        const recorder = new MediaRecorder(stream);
        const chunks: Blob[] = [];
        recorder.ondataavailable = ({ data }) => { if (data.size) chunks.push(data); };
        recorder.onstop = () => {
          if (!active.current || !chunks.length) return;
          const url = URL.createObjectURL(new Blob(chunks, { type: recorder.mimeType }));
          urls.current.push(url);
          setClips(old => [...old, { round, url }]);
        };
        recorder.onerror = () => { stopRecording(); setRecording(false); setFailed(true); };
        recorder.start();
        recording.current = recorder;
        setRecording(true);
      } catch {
        stream?.getTracks().forEach(track => track.stop());
        if (active.current && id === requestId.current) setFailed(true);
        return;
      } finally {
        if (active.current && id === requestId.current) setWaiting(false);
      }
    }
    const end = Date.now() + seconds[round] * 1000;
    setLeft(seconds[round]);
    timer.current = window.setInterval(() => {
      const remaining = Math.ceil((end - Date.now()) / 1000);
      if (remaining <= 0) finish();
      else setLeft(remaining);
    }, 250);
  }

  const canRecord = !failed && typeof MediaRecorder !== "undefined" && typeof navigator.mediaDevices?.getUserMedia === "function";
  const duration = seconds[round];
  const remaining = left ?? duration;
  return (
    <div className="screen preview word-guess translate-screen">
      <Title Component="h1" level="2" weight="2">Пересказ вслух</Title>
      <section className="word-guess-target speaking-round" aria-label="Пересказ вслух">
        <span className="practice-caption" role="status">{ready ? `Попытка ${round + 1} из 3` : "Все три попытки завершены"}</span>
        {ready && <div className="score-ring speaking-timer" role="timer" aria-label={`Осталось секунд: ${remaining}`}>
          <svg viewBox="0 0 84 84" aria-hidden="true">
            <circle cx="42" cy="42" r="37" opacity=".14" />
            <circle cx="42" cy="42" r="37" pathLength={duration} strokeDasharray={`${remaining} ${duration}`} />
          </svg>
          <strong>{Math.floor(remaining / 60)}:{String(remaining % 60).padStart(2, "0")}</strong>
        </div>}
        {ready && <strong lang="en" className="word-guess-phrase">{phrase}…</strong>}
        <Text>{[
          "Расскажи о планах на выходные. Что может пойти не так? Попробуй использовать фразу из урока.",
          "Расскажи то же короче. Свяжи мысли с помощью first, then, in the end.",
          "Ещё раз, только главное. Начни с The plan is… и добавь If that changes…",
          "Сравни первую и последнюю попытки. Где было меньше пауз?",
        ][round]}</Text>
      </section>
      {ready && left === undefined && <div className="actions">
        <Button size="l" stretched onClick={() => void start(false)}>{waiting ? "Начать без записи" : "Запустить таймер"}</Button>
        {canRecord && (
          <Button size="m" stretched mode="bezeled" loading={waiting} disabled={waiting} onClick={() => void start(true)}>
            <span className="btn-label"><IconMic size={18} />Записать с таймером</span>
          </Button>
        )}
        {failed && <Text role="status">Запись недоступна. Можно говорить по таймеру.</Text>}
      </div>}
      {left !== undefined && <Button size="l" stretched onClick={finish}>{isRecording ? "Остановить запись" : "Завершить попытку"}</Button>}
      {left === undefined && clips.map(clip => (
        <div className="practice-example" key={clip.url}>
          <span className="practice-caption">Запись · попытка {clip.round + 1}</span>
          <audio aria-label={`Запись попытки ${clip.round + 1}`} controls src={clip.url} />
        </div>
      ))}
      {(clips.length > 0 || isRecording || (ready && canRecord)) &&
        <span className="practice-caption">Записи хранятся только на устройстве до выхода из пересказа.</span>}
      <Button size="m" stretched mode={ready ? "plain" : "filled"} onClick={onBack}>К итогам</Button>
    </div>
  );
}
