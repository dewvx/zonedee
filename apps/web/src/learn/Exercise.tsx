import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { checkAnswer, type LessonId } from '@zonedee/core';
import { fetchLearnQuestion, recordLearnAnswer, type LearnQuestionResponse, type LessonState } from '../api';
import { Icon } from '../components/Icon';
import { Note } from '../components/ui';
import { formatThaiDate } from '../format';
import { Facts, LessonChart } from './LessonChart';

type Pick = { price: number; index: number };

interface Props {
  lesson: LessonId;
  /** เปลี่ยนค่า = ขอข้อใหม่ */
  round: number;
  onStates: (s: LessonState[]) => void;
  onAnswered?: (correct: boolean | null) => void;
  onNext: () => void;
  nextLabel: string;
}

const UNCLEAR = 'unclear';

/** โจทย์ 1 ข้อ: แสดง → ตอบ → เฉลยบนกราฟ → เก็บผล */
export function Exercise({ lesson, round, onStates, onAnswered, onNext, nextLabel }: Props) {
  const [q, setQ] = useState<LearnQuestionResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  const [value, setValue] = useState('');
  const [choice, setChoice] = useState<string | null>(null);
  const [picked, setPicked] = useState<Pick | null>(null);
  /** null = ยังไม่ตอบ */
  const [result, setResult] = useState<boolean | typeof UNCLEAR | null>(null);
  const [shown, setShown] = useState<number | undefined>(undefined);
  const [playing, setPlaying] = useState(false);
  const sent = useRef(false); // กันกดซ้ำเร็วๆ แล้วบันทึกสองครั้ง
  const key = `${lesson}:${round}`;

  useEffect(() => {
    let live = true;
    setQ(null);
    setError(null);
    setHint(null);
    setValue('');
    setChoice(null);
    setPicked(null);
    setResult(null);
    setPlaying(false);
    sent.current = false;
    fetchLearnQuestion(lesson)
      .then((r) => {
        if (!live) return;
        setShown(r.chart?.playFrom);
        setQ(r);
      })
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [lesson, round]);

  // ราคาเดินทีละแท่ง (บทอ่านแผนสัปดาห์)
  const total = q?.chart?.candles.length ?? 0;
  useEffect(() => {
    if (!playing) return;
    const from = q?.chart?.playFrom ?? 0;
    const ms = Math.max(45, Math.min(500, 6000 / Math.max(1, total - from)));
    const id = setInterval(() => setShown((s) => Math.min(total, (s ?? from) + 1)), ms);
    return () => clearInterval(id);
  }, [playing, q, total]);
  const played = shown === undefined || shown >= total;
  useEffect(() => {
    if (played) setPlaying(false);
  }, [played]);

  const finish = useCallback(
    (r: boolean | typeof UNCLEAR) => {
      if (sent.current || !q) return;
      sent.current = true;
      setResult(r);
      setHint(null);
      const correct = r === UNCLEAR ? null : r;
      const last = q.chart?.candles.at(-1);
      const detail = [q.variant, q.symbol, q.tf, last && new Date(last.time).toISOString().slice(0, 16)].filter(Boolean).join(' ');
      recordLearnAnswer({ lesson, correct, detail })
        .then(onStates)
        .catch((e: Error) => setError(`บันทึกผลไม่ได้: ${e.message}`));
      onAnswered?.(correct);
    },
    [q, lesson, onStates, onAnswered],
  );
  const submit = (v: string | number, invalid: string) => {
    if (!q || result !== null) return;
    const r = checkAnswer(q, v);
    if (r === null) setHint(invalid);
    else finish(r);
  };

  if (error && !q)
    return (
      <Note kind="bad">
        {error}
        <button className="btn btn-sm ml-3" onClick={onNext}>
          ลองข้อใหม่
        </button>
      </Note>
    );
  if (!q) return <p className="py-20 text-center text-[13px] text-muted">กำลังหาโจทย์จากกราฟจริง…</p>;

  const a = q.answer;
  const done = result !== null;
  const last = q.chart?.candles.at(-1);
  const clickable = a.kind === 'bar' || a.kind === 'price';
  const onPick = (price: number, index: number) => {
    if (done) return;
    if (a.kind === 'bar') {
      if (index < a.from || index > a.to) return setHint('คลิกเฉพาะแท่งในกรอบที่ระบายสี');
      setPicked({ price: q.chart!.candles[index]!.close, index });
      submit(index, '');
    } else {
      setPicked({ price, index });
      submit(price, '');
    }
  };
  const onNumber = (e: FormEvent) => {
    e.preventDefault();
    const text = value.replace(/,/g, '').replace(/[−–]/g, '-').trim();
    submit(text === '' ? Number.NaN : Number(text), 'ใส่เป็นตัวเลข เช่น 0.25 หรือ -1.5');
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-baseline gap-x-3 text-xs text-faint">
        <span>{[q.symbol, q.tf].filter(Boolean).join(' · ')}</span>
        {last && <span>ข้อมูลถึง {formatThaiDate(last.time)}</span>}
        {q.sample && <span className="badge bg-warn/12 text-warn">กราฟจำลอง — ยังไม่มีราคาจริงในเครื่อง</span>}
      </div>
      <h3 className="text-[15px] font-semibold leading-relaxed text-fg">{q.prompt}</h3>
      {q.chart && (
        <div className="h-[22rem] overflow-hidden rounded-lg border border-line">
          <LessonChart
            chart={q.chart}
            extra={done ? q.solution : undefined}
            shown={shown}
            resetKey={key}
            onPick={clickable ? onPick : undefined}
            picked={picked}
          />
        </div>
      )}
      {q.facts.length > 0 && <Facts facts={q.facts} />}

      {!done && !played && (
        <button className="btn btn-primary" onClick={() => setPlaying((p) => !p)}>
          <Icon name="play" size={14} />
          {playing ? 'หยุด' : 'เล่นราคาทั้งสัปดาห์'}
        </button>
      )}
      {played && a.kind === 'choice' && (
        <div className="flex flex-wrap gap-2">
          {a.options.map((o) => {
            const tone = !done ? '' : o.id === a.correct ? 'border-ok! text-ok!' : o.id === choice ? 'border-bad! text-bad!' : '';
            return (
              <button
                key={o.id}
                className={`btn ${tone}`}
                disabled={done && !tone}
                onClick={() => {
                  if (done) return;
                  setChoice(o.id);
                  submit(o.id, '');
                }}
              >
                {o.label}
              </button>
            );
          })}
        </div>
      )}
      {a.kind === 'number' && (
        <form onSubmit={onNumber} className="flex items-end gap-2">
          <label className="block w-40">
            <span className="label">คำตอบ ({a.unit})</span>
            <input className="field tabular-nums" inputMode="decimal" value={value} disabled={done} onChange={(e) => (setValue(e.target.value), setHint(null))} />
          </label>
          {!done && (
            <button className="btn btn-primary" type="submit">
              ตอบ
            </button>
          )}
        </form>
      )}

      <div aria-live="polite">
        {hint && <Note kind="warn">{hint}</Note>}
        {done && (
          <div className={`note ${result === true ? 'note-ok' : 'note-warn'} items-start! leading-relaxed`}>
            <span>
              <strong>{result === true ? 'ถูกต้อง ' : result === UNCLEAR ? 'ไม่นับข้อนี้ ' : 'ยังไม่ใช่ '}</strong>
              {result !== true && a.kind === 'number' && `คำตอบคือ ${a.shown} ${a.unit} · `}
              {result !== true && a.kind === 'choice' && `คำตอบคือ ${a.options.find((o) => o.id === a.correct)?.label} · `}
              {q.explain}
            </span>
          </div>
        )}
        {error && <Note kind="bad">{error}</Note>}
      </div>
      <div className="flex items-center justify-between pt-1">
        {done ? (
          <button className="btn btn-primary" onClick={onNext}>
            {nextLabel}
          </button>
        ) : (
          <span className="text-xs text-faint">{clickable ? 'คลิกบนกราฟเพื่อตอบ' : 'ตอบผิดไม่หักคะแนน'}</span>
        )}
        {!done && (
          <button className="btn btn-sm btn-ghost" onClick={() => finish(UNCLEAR)} title="ดูเฉลย และไม่นับข้อนี้">
            โจทย์นี้ไม่ชัด
          </button>
        )}
      </div>
    </div>
  );
}
