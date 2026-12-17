import { Button, Text } from "@telegram-apps/telegram-ui";
import { useEffect, useRef, useState } from "react";

const seconds = [60, 45, 30];

export function Retelling({ phrase }: { phrase: string }) {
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

  return (
    <section className="word-guess-target lesson-intro" aria-label="Пересказ вслух">
      <Text weight="2">Пересказ вслух · {ready ? `${round + 1} из 3` : "готово"}</Text>
      <Text>{[
        "Расскажи о своих планах на выходные. Что может пойти не так? Попробуй вставить фразу из урока.",
        "Расскажи то же короче. Свяжи мысли с помощью first, then, in the end.",
        "Ещё раз, только главное. Начни с The plan is… и добавь If that changes…",
        "Вспомни первую и последнюю попытки. Где теперь меньше пауз?",
      ][round]}</Text>
      {ready && <Text lang="en" className="hint">{phrase}…</Text>}
      {ready && left === undefined && <>
        <Button size="m" onClick={() => void start(false)}>{waiting ? "Без записи" : "Таймер"} · {seconds[round]} с</Button>
        {!failed && typeof MediaRecorder !== "undefined" && navigator.mediaDevices && <>
          <Button size="m" mode="bezeled" loading={waiting} disabled={waiting} onClick={() => void start(true)}>Записать с таймером</Button>
          <Text className="hint">Записи доступны только здесь, пока открыт итог занятия. На сервер они не отправляются.</Text>
        </>}
        {failed && <Text role="status">Запись недоступна. Можно говорить по таймеру.</Text>}
      </>}
      {left !== undefined && <Button size="l" onClick={finish}>{isRecording ? "Остановить запись" : "Закончить"} · {left} с</Button>}
      {clips.map(clip => <audio key={clip.url} aria-label={`Попытка ${clip.round + 1}`} controls src={clip.url} />)}
    </section>
  );
}
