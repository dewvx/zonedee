import { useCallback, useEffect, useRef, useState } from 'react';
import { LEARN, type LessonId } from '@zonedee/core';
import {
  fetchLearnDaily,
  fetchLearnQuestion,
  fetchLearnStates,
  fetchWeekly,
  fetchWeeklyDetail,
  type LearnQuestionResponse,
  type LessonState,
  type TodayResponse,
  type WeeklySymbolPlan,
} from '../api';
import { Icon } from '../components/Icon';
import { Note } from '../components/ui';
import { Exercise } from '../learn/Exercise';
import { Facts, LessonChart } from '../learn/LessonChart';
import { TodayPanel } from '../learn/TodayPanel';
import { StreakLab } from '../learn/StreakLab';
import { LESSONS, PARTS, type LessonExample } from '../learn/lessons';

export interface LearnNav {
  lesson: LessonId;
  id: number;
}
type Mode = { kind: 'today' } | { kind: 'read'; step: number } | { kind: 'practice' } | { kind: 'daily'; queue: LessonId[]; at: number; correct: number; counted: number };

const STATE = {
  new: { label: '', cls: '' },
  learning: { label: 'กำลังฝึก', cls: 'bg-accent/15 text-accent' },
  ready: { label: 'พร้อม', cls: 'bg-ok/12 text-ok' },
  review: { label: 'ควรทบทวน', cls: 'bg-warn/12 text-warn' },
} as const;

interface Props {
  nav: LearnNav | null;
  /** null = ยังโหลดไม่เสร็จ หรือ server ไม่ตอบ */
  today: TodayResponse | null;
  /** ผลเรียนเปลี่ยน → ขอสถานะวันนี้ใหม่ */
  onProgress: () => void;
  onOpenReplay: () => void;
  onOpenWeekly: () => void;
}

export default function LearnView({ nav, today, onProgress, onOpenReplay, onOpenWeekly }: Props) {
  const [states, setLocalStates] = useState<LessonState[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [current, setCurrent] = useState<LessonId>(nav?.lesson ?? 'candle');
  const [mode, setMode] = useState<Mode>(nav ? { kind: 'read', step: 0 } : { kind: 'today' });
  const [round, setRound] = useState(0);
  const mainRef = useRef<HTMLElement>(null);
  /** หลังตอบ: สถานะบทและของวันนี้เปลี่ยนพร้อมกัน */
  const setStates = (s: LessonState[]) => {
    setLocalStates(s);
    onProgress();
  };

  useEffect(() => {
    fetchLearnStates()
      .then((s) => {
        setLocalStates(s);
        // เปิดมาเจอบทแรกที่ยังไม่พร้อม
        if (!nav) setCurrent(s.find((x) => x.state !== 'ready')?.lesson ?? 'candle');
      })
      .catch((e: Error) => setError(e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- ใช้ nav ตอนเปิดหน้าเท่านั้น
  }, []);
  const open = useCallback((id: LessonId, m: Mode = { kind: 'read', step: 0 }) => {
    setCurrent(id);
    setMode(m);
    setRound((r) => r + 1);
    mainRef.current?.scrollTo(0, 0);
  }, []);
  useEffect(() => {
    if (nav) open(nav.lesson);
  }, [nav, open]);

  const startDaily = () => {
    setError(null);
    fetchLearnDaily()
      .then((queue) => open(queue[0]!, { kind: 'daily', queue, at: 0, correct: 0, counted: 0 }))
      .catch((e: Error) => setError(e.message));
  };

  const lesson = LESSONS.find((l) => l.id === current)!;
  const next = LESSONS[LESSONS.indexOf(lesson) + 1];
  const stateOf = (id: LessonId) => states.find((s) => s.lesson === id);
  const st = stateOf(current);
  const ready = states.filter((s) => s.state === 'ready').length;
  const isOpen = (id: LessonId) => (mode.kind === 'read' || mode.kind === 'practice') && id === current;
  const dailyDone = mode.kind === 'daily' && mode.at >= mode.queue.length;

  return (
    <div className="flex h-full min-w-0">
      <aside className="flex w-64 shrink-0 flex-col border-r border-line bg-panel/85 backdrop-blur-md">
        <div className="space-y-3 border-b border-line px-5 py-4">
          <div>
            <h1 className="text-[15px] font-semibold leading-tight text-fg">เรียนรู้</h1>
            <p className="text-xs text-muted">พร้อมแล้ว {ready} จาก {LESSONS.length} บท</p>
          </div>
          <button
            className={`btn w-full ${mode.kind === 'today' ? 'btn-primary' : ''}`}
            aria-current={mode.kind === 'today' ? 'page' : undefined}
            onClick={() => {
              setMode({ kind: 'today' });
              mainRef.current?.scrollTo(0, 0);
            }}
          >
            <Icon name="calendar" size={14} />
            วันนี้
            {today && mode.kind !== 'today' && today.today.questions > 0 && <span className="tabular-nums text-muted">· โจทย์ {today.today.questions} ข้อ</span>}
          </button>
          <button className="btn btn-sm w-full" onClick={startDaily}>
            <Icon name="sparkles" size={14} />
            ทบทวน {LEARN.dailyCount} ข้อ
          </button>
        </div>
        <nav className="min-h-0 flex-1 overflow-y-auto p-2">
          {([1, 2, 3, 4, 5] as const).map((p) => (
            <div key={p} className="mb-3">
              <h2 className="px-3 py-1.5 text-xs font-medium text-muted">
                {p} · {PARTS[p]}
              </h2>
              {LESSONS.filter((l) => l.part === p).map((l) => {
                const s = stateOf(l.id);
                const b = STATE[s?.state ?? 'new'];
                return (
                  <button
                    key={l.id}
                    onClick={() => open(l.id)}
                    aria-current={isOpen(l.id) ? 'true' : undefined}
                    className={`list-item mb-0.5 flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-[13px] ${isOpen(l.id) ? 'text-fg' : 'text-fg-2'}`}
                  >
                    <span className="min-w-0 flex-1 truncate">
                      <span className="mr-1.5 tabular-nums text-faint">{LESSONS.indexOf(l) + 1}</span>
                      {l.title}
                    </span>
                    {b.label && <span className={`badge ${b.cls}`}>{b.label}</span>}
                  </button>
                );
              })}
            </div>
          ))}
        </nav>
        <div className="border-t border-line px-5 py-3">
          <button className="btn btn-sm w-full" onClick={onOpenReplay}>
            <Icon name="replay" size={14} />
            ฝึกตัดสินใจทีละไม้
          </button>
          <p className="mt-2 text-[11px] leading-relaxed text-faint">วางจุดผิดทางก่อน ดูผลรวมหลายสิบไม้ และใช้บัญชี demo ก่อนเงินจริง</p>
        </div>
      </aside>

      <main ref={mainRef} className="min-w-0 flex-1 overflow-y-auto p-6">
        <div className="mx-auto max-w-3xl space-y-5">
          {error && (
            <Note kind="bad" onClose={() => setError(null)}>
              {error}
            </Note>
          )}
          {mode.kind === 'today' ? (
            today ? (
              <TodayPanel
                today={today}
                onLesson={(id) => open(id, (stateOf(id)?.count ?? 0) > 0 ? { kind: 'practice' } : { kind: 'read', step: 0 })}
                onReview={startDaily}
                onPractice={onOpenReplay}
                onWeekly={onOpenWeekly}
              />
            ) : (
              <p className="text-[13px] text-muted">กำลังโหลด… ถ้ารอนาน เลือกบทเรียนทางซ้ายได้เลย</p>
            )
          ) : mode.kind === 'daily' ? (
            <>
              <header>
                <h2 className="text-lg font-semibold text-fg">ทบทวน</h2>
                <p className="text-[13px] text-muted">{dailyDone ? 'ครบแล้ว' : `ข้อ ${mode.at + 1} จาก ${mode.queue.length} · ${lesson.title}`}</p>
              </header>
              {dailyDone ? (
                <section className="card space-y-3 p-6">
                  <p className="text-[15px] font-semibold text-fg">
                    ถูก {mode.correct} จาก {mode.counted} ข้อ
                  </p>
                  <p className="text-[13px] text-muted">พรุ่งนี้แอปจะเลือกบทที่ผิดบ่อยหรือไม่ได้ฝึกนานมาให้อีก</p>
                  <div className="flex gap-2">
                    <button className="btn btn-primary" onClick={startDaily}>
                      อีก {LEARN.dailyCount} ข้อ
                    </button>
                    <button className="btn" onClick={() => setMode({ kind: 'today' })}>
                      กลับไปหน้าวันนี้
                    </button>
                  </div>
                </section>
              ) : (
                <section className="card p-5">
                  <Exercise
                    lesson={current}
                    round={round}
                    onStates={setStates}
                    onAnswered={(c) => c !== null && setMode({ ...mode, correct: mode.correct + (c ? 1 : 0), counted: mode.counted + 1 })}
                    onNext={() => {
                      const at = mode.at + 1;
                      if (at < mode.queue.length) open(mode.queue[at]!, { ...mode, at });
                      else setMode({ ...mode, at });
                    }}
                    nextLabel={mode.at + 1 < mode.queue.length ? 'ข้อต่อไป' : 'ดูผล'}
                  />
                </section>
              )}
            </>
          ) : (
            <>
              <header className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <div>
                  <h2 className="text-lg font-semibold text-fg">
                    {LESSONS.indexOf(lesson) + 1}. {lesson.title}
                  </h2>
                  <p className="text-[13px] text-muted">{lesson.summary}</p>
                </div>
                <div className="seg ml-auto" role="group" aria-label="อ่านหรือฝึก">
                  <button aria-pressed={mode.kind === 'read'} onClick={() => setMode({ kind: 'read', step: 0 })}>
                    อ่าน
                  </button>
                  <button aria-pressed={mode.kind === 'practice'} onClick={() => setMode({ kind: 'practice' })}>
                    ฝึก
                  </button>
                </div>
              </header>

              {mode.kind === 'read' ? (
                <Reader
                  key={current}
                  lesson={lesson}
                  step={mode.step}
                  onStep={(step) => setMode({ kind: 'read', step })}
                  onPractice={() => setMode({ kind: 'practice' })}
                  onOpenWeekly={onOpenWeekly}
                />
              ) : (
                <section className="card space-y-4 p-5">
                  {current !== 'streak' && st && (
                    <p className="text-xs text-muted">
                      {st.count === 0
                        ? `ทำ ${LEARN.readyCount} ข้อ ถูกอย่างน้อย ${LEARN.readyCorrect} = พร้อม`
                        : `${st.recentCount} ข้อล่าสุดถูก ${st.recentCorrect} · ${st.state === 'ready' ? 'พร้อมแล้ว' : `ต้องถูก ${LEARN.readyCorrect} จาก ${LEARN.readyCount} ข้อล่าสุด`}`}
                    </p>
                  )}
                  {current === 'streak' ? (
                    <StreakLab state={st} onStates={setStates} />
                  ) : (
                    <Exercise lesson={current} round={round} onStates={setStates} onNext={() => setRound((r) => r + 1)} nextLabel="ข้อต่อไป" />
                  )}
                </section>
              )}
              {st?.state === 'ready' && (
                <Note kind="ok">
                  บทนี้พร้อมแล้ว หมายถึงอ่านออก ไม่ได้แปลว่าเทรดแล้วกำไร
                  {next && (
                    <button className="btn btn-sm ml-3" onClick={() => open(next.id)}>
                      บทต่อไป: {next.title}
                    </button>
                  )}
                </Note>
              )}
            </>
          )}
        </div>
      </main>
    </div>
  );
}

function Reader({ lesson, step, onStep, onPractice, onOpenWeekly }: { lesson: (typeof LESSONS)[number]; step: number; onStep: (n: number) => void; onPractice: () => void; onOpenWeekly: () => void }) {
  const s = lesson.steps[step]!;
  const last = step === lesson.steps.length - 1;
  return (
    <section className="card p-5">
      <div className="mb-4 flex gap-1" aria-hidden="true">
        {lesson.steps.map((_, k) => (
          <span key={k} className={`h-1 flex-1 rounded-full ${k <= step ? 'bg-accent' : 'bg-line'}`} />
        ))}
      </div>
      <h3 className="text-[15px] font-semibold text-fg">{s.title}</h3>
      <p className="mt-1.5 text-[14px] leading-relaxed text-fg-2">{s.text}</p>
      {s.points && (
        <ol className="mt-2 list-decimal space-y-1 pl-5 text-[13px] leading-relaxed text-fg-2">
          {s.points.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ol>
      )}
      {s.example && <Example key={`${lesson.id}${step}`} example={s.example} />}
      {s.latestPlan && <LatestPlan onOpenWeekly={onOpenWeekly} />}
      <div className="mt-5 flex items-center justify-between">
        <button className="btn" disabled={step === 0} onClick={() => onStep(step - 1)}>
          ก่อนหน้า
        </button>
        <span className="text-xs tabular-nums text-faint">
          {step + 1} / {lesson.steps.length}
        </span>
        <button className="btn btn-primary" onClick={() => (last ? onPractice() : onStep(step + 1))}>
          {last ? (lesson.id === 'streak' ? 'ลองตัวจำลอง' : 'เริ่มฝึก') : 'ถัดไป'}
        </button>
      </div>
    </section>
  );
}

/** ตัวอย่างที่เฉลยแล้ว */
function Example({ example }: { example: LessonExample }) {
  const [q, setQ] = useState<LearnQuestionResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    fetchLearnQuestion(example.lesson, example.variant, example.seed)
      .then((r) => live && setQ(r))
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [example]);
  if (error) return <p className="mt-4 text-xs text-muted">แสดงตัวอย่างไม่ได้: {error}</p>;
  return (
    <figure className="mt-4">
      {!q ? (
        <div className="h-72 rounded-lg border border-line bg-field" />
      ) : q.chart ? (
        <div className="h-72 overflow-hidden rounded-lg border border-line">
          <LessonChart chart={q.chart} extra={q.solution} resetKey={`${example.variant}${example.seed}`} />
        </div>
      ) : (
        <Facts facts={q.facts} />
      )}
      {q && (
        <figcaption className="mt-2 text-xs leading-relaxed text-muted">
          <span className="font-medium text-fg-2">ตัวอย่าง{q.sample ? ' (กราฟจำลอง)' : q.chart ? `จริง ${q.symbol} ${q.tf}` : ''}: </span>
          {q.explain}
        </figcaption>
      )}
    </figure>
  );
}

/** เงื่อนไขแรกจากแผนสัปดาห์ล่าสุด */
function LatestPlan({ onOpenWeekly }: { onOpenWeekly: () => void }) {
  const [plan, setPlan] = useState<{ week: string; s: WeeklySymbolPlan } | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    (async () => {
      const week = (await fetchWeekly()).weeks.find((w) => w.plan)?.week;
      const s = week ? (await fetchWeeklyDetail(week)).plan?.symbols.find((x) => x.scenarios.length > 0) : undefined;
      if (live) setPlan(week && s ? { week, s } : null);
    })().catch(() => live && setPlan(null));
    return () => {
      live = false;
    };
  }, []);
  if (plan === undefined) return <div className="mt-4 h-40 rounded-lg border border-line bg-field" />;
  if (plan === null)
    return (
      <div className="mt-4 space-y-2">
        <Note kind="warn">ยังไม่มีแผนที่มีเงื่อนไขในเครื่อง ดูตัวอย่างนี้ไปก่อน แล้วสร้างแผนได้ที่เมนู "แผน"</Note>
        <Example example={FALLBACK} />
      </div>
    );
  const { s } = plan;
  const x = s.scenarios[0]!;
  const f = (v: number) => v.toLocaleString('en-US', { minimumFractionDigits: s.digits, maximumFractionDigits: s.digits });
  return (
    <div className="mt-4 space-y-3">
      <p className="rounded-lg border border-line bg-field p-3 text-[13px] leading-relaxed text-fg-2">
        <span className="font-medium text-fg">
          {s.symbol} · {plan.week}:{' '}
        </span>
        {x.text}
      </p>
      <Facts
        facts={[
          { label: 'เริ่มนับเมื่อปิดผ่าน', value: f(x.trigger) },
          { label: 'เป้า (แตะก็พอ)', value: f(x.target) },
          { label: 'ผิดเมื่อปิดผ่าน', value: f(x.invalidation) },
        ]}
      />
      <button className="btn btn-sm" onClick={onOpenWeekly}>
        <Icon name="calendar" size={14} />
        เปิดหน้าแผน
      </button>
    </div>
  );
}
const FALLBACK: LessonExample = { lesson: 'plan', variant: 'hit', seed: 22 };
