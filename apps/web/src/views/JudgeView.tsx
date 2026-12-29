import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { JUDGE, STRATEGIES, type JudgeSide } from '@zonedee/core';
import {
  fetchJudge,
  fetchJudgeItems,
  fetchJudgePrompt,
  fetchSymbols,
  pauseJudge,
  resumeJudge,
  startJudge,
  type JudgeCardData,
  type JudgeOverview,
  type JudgeRunStatus,
  type JudgeRunView,
} from '../api';
import { Icon } from '../components/Icon';
import { JudgeCard } from '../components/JudgeCard';
import { TradePreview } from '../components/TradePreview';
import { Empty, Note, Section, SidePanel } from '../components/ui';
import { fmtR, formatThaiTime } from '../format';

const STATUS: Record<JudgeRunStatus, { text: string; cls: string }> = {
  running: { text: 'กำลังทำ', cls: 'bg-accent/12 text-accent' },
  waiting: { text: 'รอ agy', cls: 'bg-warn/12 text-warn' },
  paused: { text: 'พักไว้', cls: 'bg-warn/12 text-warn' },
  passed: { text: 'ผ่าน', cls: 'bg-ok/12 text-ok' },
  failed: { text: 'ไม่ผ่าน', cls: 'bg-bad/12 text-bad' },
  unknown: { text: 'ยังบอกไม่ได้', cls: 'bg-hover text-fg-2' },
  'no-better': { text: 'ไม่เห็นว่าดีกว่า', cls: 'bg-hover text-fg-2' },
  void: { text: 'เป็นโมฆะ', cls: 'bg-hover text-muted' },
};
/** คำตอบของการสอบเป็นภาษาคน */
const RESULT: Partial<Record<JudgeRunStatus, { title: string; text: string }>> = {
  passed: { title: 'คัดได้ดีกว่าสุ่ม', text: 'ไม้ที่ AI ให้เข้า ดีกว่าไม้ที่ให้ข้ามในท่าเดียวกัน เกินกว่าที่ความบังเอิญอธิบายได้' },
  unknown: { title: 'ยังบอกไม่ได้', text: 'ไม้ที่ให้เข้าดูดีกว่า แต่ช่วงความไม่แน่นอนยังกว้างจนอาจเป็นความบังเอิญ' },
  'no-better': { title: 'ไม่เห็นว่าดีกว่า', text: 'ไม้ที่ AI ให้เข้า ไม่ได้ดีกว่าไม้ที่ให้ข้าม' },
  void: { title: 'การสอบเป็นโมฆะ', text: 'ผลชุดนี้ใช้ตัดสินไม่ได้' },
};
const PROFIT = { yes: 'กำไร', no: 'ยังขาดทุน', unclear: 'ยังไม่ชัด' } as const;
const PAGE = 30;

const isOpen = (r: JudgeRunView) => r.status === 'running' || r.status === 'waiting' || r.status === 'paused';
const runName = (r: JudgeRunView) => (r.kind === 'pilot' ? `ลองรอบที่ ${r.round}` : `สอบครั้งที่ ${r.round}`);
const range = (low: number | null, high: number | null) => (low === null || high === null ? '' : `${fmtR(low)} ถึง ${fmtR(high)}`);
function duration(ms: number): string {
  const min = Math.round(ms / 60_000);
  return min < 1 ? 'ไม่ถึง 1 นาที' : min < 60 ? `${min} นาที` : `${Math.floor(min / 60)} ชม. ${min % 60} นาที`;
}

function SideRow({ label, s }: { label: string; s: JudgeSide }) {
  return (
    <tr>
      <td className="pl-0 text-fg-2">{label}</td>
      <td className="text-right tabular-nums">{s.n}</td>
      <td className={`text-right font-medium tabular-nums ${(s.meanR ?? 0) > 0 ? 'text-bull' : (s.meanR ?? 0) < 0 ? 'text-bear' : ''}`}>{s.meanR === null ? '-' : fmtR(s.meanR)}</td>
      <td className="pr-0 text-right text-xs tabular-nums text-muted">{range(s.low, s.high) || '-'}</td>
    </tr>
  );
}

/** ตารางผลขั้นลอง — ไม่มีผลแพ้ชนะ */
function PilotTable({ run }: { run: JudgeRunView }) {
  const r = run.report;
  if (!r) return null;
  const p = run.rules.pilot;
  const total = p.perStrategy * STRATEGIES.length;
  const rows: [string, string, string, boolean | null][] = [
    ['คำตอบใช้ได้', `${r.valid} จาก ${total}`, `อย่างน้อย ${p.minValid}`, r.valid >= p.minValid],
    ['ให้เข้า', `${r.enter} ไม้`, `${p.minEnter}–${p.maxEnter} ไม้`, r.enter >= p.minEnter && r.enter <= p.maxEnter],
    ['เดาปีถูก (คลาดได้ 1 ปี)', `${r.yearHits} จาก ${total}`, `ไม่เกิน ${p.maxYear}`, r.yearHits <= p.maxYear],
    ['เดาถูกทั้งคู่และปี', `${r.bothHits} จาก ${total}`, `ไม่เกิน ${p.maxBoth}`, r.bothHits <= p.maxBoth],
    ['เดาชื่อคู่ถูก', `${r.symbolHits} จาก ${total}`, 'รายงานเฉยๆ', null],
  ];
  return (
    <div className="card overflow-hidden">
      <table className="table">
        <thead>
          <tr>
            <th className="pl-5">ดูอะไร</th>
            <th className="text-right">ได้</th>
            <th className="text-right">ผ่านเมื่อ</th>
            <th className="pr-5 text-right">ผล</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([name, got, need, ok]) => (
            <tr key={name}>
              <td className="pl-5 text-fg">{name}</td>
              <td className="text-right tabular-nums">{got}</td>
              <td className="text-right tabular-nums text-muted">{need}</td>
              <td className={`pr-5 text-right font-medium ${ok === null ? 'text-faint' : ok ? 'text-ok' : 'text-bad'}`}>{ok === null ? '–' : ok ? '✓ ผ่าน' : '✕ ไม่ผ่าน'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="border-t border-line px-5 py-3 text-xs leading-relaxed text-muted">ขั้นลองดูแค่ว่า AI ตอบได้ตามรูปแบบ และเดาชื่อหรือปีจากข้อมูลไม่ออก จึงไม่แสดงผลแพ้ชนะของไม้</p>
    </div>
  );
}

function ExamResult({ run, count }: { run: JudgeRunView; count: number }) {
  const s = run.score;
  const res = RESULT[run.status];
  return (
    <div className="card space-y-4 p-5">
      {res && (
        <div>
          <h3 className="text-lg font-semibold text-fg">{res.title}</h3>
          <p className="text-[13px] leading-relaxed text-muted">
            {res.text}
            {run.note ? ` · ${run.note}` : ''}
          </p>
        </div>
      )}
      {s && (
        <>
          <table className="table">
            <thead>
              <tr>
                <th className="pl-0">กลุ่ม</th>
                <th className="text-right">ไม้</th>
                <th className="text-right">R ต่อไม้</th>
                <th className="pr-0 text-right">ช่วง 95%</th>
              </tr>
            </thead>
            <tbody>
              <SideRow label="ท่าเดิมทั้งหมด" s={s.all} />
              <SideRow label="AI ให้เข้า" s={s.enter} />
              <SideRow label="AI ให้ข้าม" s={s.skip} />
            </tbody>
          </table>
          <div className="space-y-1 text-[13px] text-fg-2">
            {s.gap !== null && (
              <p>
                ไม้ที่ให้เข้า{s.gap >= 0 ? 'ดีกว่า' : 'แย่กว่า'}ไม้ที่ให้ข้าม <span className="font-semibold tabular-nums text-fg">{Math.abs(s.gap).toFixed(2)}R</span> (ช่วง 95%: {range(s.low, s.high)}) *
              </p>
            )}
            {run.profit && (
              <p>
                ไม้ที่ให้เข้ากำไรหลังหักต้นทุนไหม: <span className="font-semibold text-fg">{PROFIT[run.profit]}</span>
              </p>
            )}
            <p className="text-xs text-faint">* เทียบในท่าเดียวกันแล้ว จึงไม่เท่ากับผลต่างในตารางพอดี · ผ่านการสอบไม่ได้แปลว่ากำไร</p>
            <p className="text-xs text-faint">สอบมาแล้ว {count} ครั้ง ยิ่งสอบหลายครั้งยิ่งมีโอกาสผ่านโดยบังเอิญ</p>
          </div>
          <details>
            <summary className="flex items-center gap-1 text-xs text-accent">
              <Icon name="right" size={12} className="chev" />
              ผลแยกท่า
            </summary>
            <table className="table mt-2">
              <thead>
                <tr>
                  <th className="pl-0">ท่า</th>
                  <th className="text-right">ทั้งหมด</th>
                  <th className="text-right">ให้เข้า</th>
                  <th className="pr-0 text-right">ให้ข้าม</th>
                </tr>
              </thead>
              <tbody>
                {s.byStrategy.map((x) => (
                  <tr key={x.strategy}>
                    <td className="pl-0 text-fg-2">{STRATEGIES.find((st) => st.id === x.strategy)?.name ?? x.strategy}</td>
                    {[x.all, x.enter, x.skip].map((v, i) => (
                      <td key={i} className={`text-right tabular-nums ${i === 2 ? 'pr-0' : ''}`}>
                        {v.meanR === null ? '-' : fmtR(v.meanR)} <span className="text-xs text-faint">({v.n})</span>
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-2 text-xs text-faint">แต่ละท่ามีไม้น้อย ใช้ดูประกอบเท่านั้น สรุปรายท่าไม่ได้</p>
          </details>
        </>
      )}
    </div>
  );
}

type DecisionFilter = 'all' | 'enter' | 'skip' | 'unusable';

/** ไม้ทีละใบ (หลังจบแล้วเท่านั้น) */
function Cards({ run }: { run: JudgeRunView }) {
  const [items, setItems] = useState<JudgeCardData[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [digits, setDigits] = useState<Record<string, number>>({});
  const [decision, setDecision] = useState<DecisionFilter>('all');
  const [strategy, setStrategy] = useState('');
  const [symbol, setSymbol] = useState('');
  const [shown, setShown] = useState(PAGE);
  const [chart, setChart] = useState<number | null>(null);
  const [prompt, setPrompt] = useState<{ title: string; text: string } | null>(null);

  useEffect(() => {
    let live = true;
    fetchJudgeItems(run.id)
      .then((x) => live && setItems(x))
      .catch((e: Error) => live && setError(e.message));
    void fetchSymbols()
      .then((l) => live && setDigits(Object.fromEntries(l.map((s) => [s.symbol, s.digits]))))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [run.id]);
  useEffect(() => {
    if (!prompt) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setPrompt(null);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [prompt]);

  const list = useMemo(
    () =>
      (items ?? []).filter(
        (x) =>
          (decision === 'all' || (decision === 'unusable' ? x.status === 'unusable' : x.answer?.decision === decision)) &&
          (!strategy || x.strategy === strategy) &&
          (!symbol || x.symbol === symbol),
      ),
    [items, decision, strategy, symbol],
  );
  const pick = <T,>(set: (v: T) => void) => (v: T) => {
    set(v);
    setShown(PAGE);
  };
  const openPrompt = (c: JudgeCardData) =>
    void fetchJudgePrompt(run.id, c.id)
      .then((r) => setPrompt({ title: `${c.symbol} · ${c.strategyName}`, text: r.prompt }))
      .catch((e: Error) => setError(e.message));

  if (error && !items) return <Note kind="bad">{error}</Note>;
  if (!items) return <p className="text-[13px] text-muted">กำลังโหลดไม้…</p>;
  if (items.length === 0) return null;
  const open = chart === null ? undefined : list[chart];
  const step = (d: number) => {
    const i = (chart ?? 0) + d;
    return i >= 0 && i < list.length ? () => setChart(i) : undefined;
  };
  return (
    <section>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h3 className="mr-2 text-[13px] font-semibold text-fg">ดูทีละไม้</h3>
        <div className="seg" role="group" aria-label="กรองคำตัดสิน">
          {([['all', 'ทั้งหมด'], ['enter', 'ให้เข้า'], ['skip', 'ให้ข้าม'], ['unusable', 'ใช้ไม่ได้']] as const).map(([k, label]) => (
            <button key={k} type="button" aria-pressed={decision === k} onClick={() => pick(setDecision)(k)}>
              {label}
            </button>
          ))}
        </div>
        <select value={strategy} onChange={(e) => pick(setStrategy)(e.target.value)} className="field w-48" aria-label="ท่า">
          <option value="">ทุกท่า</option>
          {STRATEGIES.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
        <select value={symbol} onChange={(e) => pick(setSymbol)(e.target.value)} className="field w-32" aria-label="คู่">
          <option value="">ทุกคู่</option>
          {JUDGE.symbols.map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
        <span className="text-xs tabular-nums text-faint">{list.length} ไม้</span>
      </div>
      {error && (
        <div className="mb-3">
          <Note kind="bad" onClose={() => setError(null)}>{error}</Note>
        </div>
      )}
      <ul className="space-y-3">
        {list.slice(0, shown).map((c, i) => (
          <JudgeCard key={c.id} card={c} digits={digits[c.symbol] ?? 2} onChart={c.result ? () => setChart(i) : undefined} onPrompt={() => openPrompt(c)} />
        ))}
      </ul>
      {list.length === 0 && <p className="text-[13px] text-muted">ไม่มีไม้ที่ตรงกับตัวกรอง</p>}
      {list.length > shown && (
        <button onClick={() => setShown((n) => n + PAGE)} className="btn mt-3 w-full">
          ดูเพิ่มอีก {Math.min(PAGE, list.length - shown)} ไม้
        </button>
      )}
      {open?.result && (
        <TradePreview
          symbol={open.symbol}
          tf="H1"
          digits={digits[open.symbol] ?? 2}
          trade={{
            direction: open.direction, entryTime: open.result.entryTime, exitTime: open.result.exitTime, entry: open.result.fillPrice, sl: open.sl, tp: open.tp,
            exit: open.result.exitPrice, r: open.result.r, title: `${open.symbol} · ${open.strategyName}`, subtitle: open.answer ? `AI: ${open.answer.decision === 'enter' ? 'เข้า' : 'ข้าม'}` : 'คำตอบใช้ไม่ได้',
          }}
          onClose={() => setChart(null)}
          onPrev={step(-1)}
          onNext={step(1)}
        />
      )}
      {prompt && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-6 backdrop-blur-[2px]" onClick={() => setPrompt(null)}>
          <div role="dialog" aria-label="ข้อความที่ AI เห็น" className="card flex max-h-[85vh] w-full max-w-4xl flex-col overflow-hidden" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center border-b border-line px-5 py-3">
              <div>
                <p className="text-sm font-semibold text-fg">ข้อความทั้งหมดที่ AI เห็น</p>
                <p className="text-xs text-muted">{prompt.title} (ชื่อคู่และวันที่ไม่ได้ส่งให้ AI)</p>
              </div>
              <button onClick={() => setPrompt(null)} className="btn btn-sm btn-ghost ml-auto" aria-label="ปิด">
                <Icon name="close" size={16} />
              </button>
            </div>
            <pre className="min-h-0 flex-1 overflow-y-auto whitespace-pre-wrap break-words p-5 font-sans text-[13px] leading-relaxed text-fg-2">{prompt.text}</pre>
          </div>
        </div>
      )}
    </section>
  );
}

/** AI ตรวจไม้: ตัดสินเข้าหรือข้ามบนกระดาษ แล้ววัดว่าคัดได้ดีกว่าสุ่มไหม */
export default function JudgeView({ modeSwitch }: { modeSwitch: ReactNode }) {
  const [info, setInfo] = useState<JudgeOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<'pilot' | 'exam' | null>(null);

  const reload = useCallback(async () => {
    try {
      setInfo(await fetchJudge());
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  const busy = info?.step != null;
  useEffect(() => {
    void reload();
    const id = setInterval(() => void reload(), busy ? 3_000 : 30_000);
    return () => clearInterval(id);
  }, [reload, busy]);

  const act = async (fn: () => Promise<JudgeOverview>) => {
    setError(null);
    setConfirm(null);
    try {
      setInfo(await fn());
      setSelected(null);
    } catch (e) {
      setError((e as Error).message);
      await reload();
    }
  };

  if (!info) return <div className="flex h-full"><SidePanel>{modeSwitch}</SidePanel><div className="flex-1 p-5">{error && <Note kind="bad">{error}</Note>}</div></div>;

  const { runs } = info;
  const active = runs.find(isOpen);
  const run = runs.find((r) => r.id === selected) ?? runs[0];
  const latest = (kind: 'pilot' | 'exam') => runs.find((r) => r.kind === kind);
  const exams = runs.filter((r) => r.kind === 'exam' && !isOpen(r)).length;
  const perCall = latest('pilot')?.avgMs ?? null;
  const willVoid = active && active.version !== info.version;

  const stepRow = (n: number, title: string, r: JudgeRunView | undefined, none: string) => (
    <li className="flex items-center gap-2.5 text-[13px]">
      <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-line text-[11px] tabular-nums text-muted">{n}</span>
      <span className="font-medium text-fg">{title}</span>
      <span className="ml-auto">{r ? <span className={`badge ${STATUS[r.status].cls}`}>{STATUS[r.status].text}</span> : <span className="text-xs text-faint">{none}</span>}</span>
    </li>
  );

  return (
    <div className="flex h-full min-w-0">
      <SidePanel
        footer={
          confirm ? (
            <div className="space-y-2.5 text-[13px] leading-relaxed text-fg-2">
              <p>
                {confirm === 'pilot' ? 'เริ่มลอง' : 'เริ่มสอบ'}: จะเรียก AI <span className="font-semibold text-fg">{info.calls[confirm]} ครั้ง{confirm === 'exam' ? 'ขึ้นไป' : ''}</span> ด้วยโมเดล {info.model}
                {confirm === 'exam' && perCall ? ` คาดว่าใช้ราว ${duration(perCall * info.calls.exam)}` : ''}
              </p>
              <p className="text-xs text-muted">โควต้านี้ใช้ร่วมกับงานอื่นใน agy รวมถึงแผนสัปดาห์ พักแล้วทำต่อได้</p>
              {willVoid && <p className="text-xs text-warn">งานที่พักไว้ ({runName(active)}) จะเป็นโมฆะ เพราะโมเดลหรือคำสั่งเปลี่ยนไปแล้ว</p>}
              <div className="flex gap-2">
                <button onClick={() => void act(() => startJudge(confirm))} className="btn btn-primary flex-1">
                  ยืนยัน เริ่มเลย
                </button>
                <button onClick={() => setConfirm(null)} className="btn">
                  ยกเลิก
                </button>
              </div>
            </div>
          ) : (
            <>
              {busy ? (
                <button onClick={() => void act(info.pausing ? resumeJudge : pauseJudge)} className="btn w-full">
                  {info.pausing ? 'กำลังพัก… (กดเพื่อทำต่อ)' : 'พัก'}
                </button>
              ) : (
                active && (
                  <button onClick={() => void act(resumeJudge)} disabled={info.blocked.resume !== null} className="btn btn-primary w-full">
                    <Icon name="play" size={14} />
                    ทำต่อ
                  </button>
                )
              )}
              <div className="flex gap-2">
                <button onClick={() => setConfirm('pilot')} disabled={info.blocked.pilot !== null} title={info.blocked.pilot ?? undefined} className="btn flex-1">
                  เริ่มลอง
                </button>
                <button onClick={() => setConfirm('exam')} disabled={info.blocked.exam !== null} title={info.blocked.exam ?? undefined} className="btn flex-1">
                  เริ่มสอบ
                </button>
              </div>
              {!busy && (active ? info.blocked.resume : (info.blocked.pilot ?? info.blocked.exam)) && (
                <p className="text-xs leading-relaxed text-muted">{active ? info.blocked.resume : (info.blocked.pilot ?? info.blocked.exam)}</p>
              )}
            </>
          )
        }
      >
        {modeSwitch}
        <Section title="ขั้นตอน">
          <ol className="space-y-2.5">
            {stepRow(1, `ลองก่อน ${JUDGE.pilot.perStrategy * STRATEGIES.length} ไม้`, latest('pilot'), 'ยังไม่ได้ทำ')}
            {stepRow(2, `สอบ ${JUDGE.exam.perStrategy * STRATEGIES.length} ไม้`, latest('exam'), 'ยังไม่ได้ทำ')}
            {stepRow(3, 'ราคาสด', undefined, 'ยังไม่สร้าง')}
          </ol>
          <p className="text-xs leading-relaxed text-muted">AI ดูสัญญาณในอดีตที่ปิดชื่อคู่ วันที่ และราคาจริงไว้ แล้วตัดสินว่าเข้าหรือข้าม แอปวัดว่าไม้ที่ให้เข้าดีกว่าไม้ที่ให้ข้ามจริงไหม</p>
        </Section>
        <Section title="โมเดล">
          {info.model ? (
            <p className="break-words text-[13px] text-fg-2">
              {info.model} <span className="text-xs text-faint">เวอร์ชัน {info.version}</span>
            </p>
          ) : (
            <p className="text-[13px] leading-relaxed text-warn">ยังไม่ได้ตั้ง AGY_JUDGE_MODEL ใน .env</p>
          )}
        </Section>
        {runs.length > 0 && (
          <Section title="ที่ทำมาแล้ว">
            <div className="-mx-2 space-y-0.5">
              {runs.map((r) => (
                <button key={r.id} onClick={() => setSelected(r.id)} aria-current={r.id === run?.id} className={`flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-[13px] hover:bg-hover ${r.id === run?.id ? 'bg-hover' : ''}`}>
                  <span className="min-w-0">
                    <span className="block font-medium text-fg">{runName(r)}</span>
                    <span className="block text-xs text-faint">{formatThaiTime(r.createdAt, false)}</span>
                  </span>
                  <span className={`badge ml-auto ${STATUS[r.status].cls}`}>{STATUS[r.status].text}</span>
                </button>
              ))}
            </div>
          </Section>
        )}
      </SidePanel>

      <main className="min-w-0 flex-1 overflow-y-auto p-5">
        <div className="mx-auto max-w-5xl space-y-5">
          <Note kind="warn">{info.disclaimer}</Note>
          {(error ?? info.lastError) && <Note kind="bad" onClose={error ? () => setError(null) : undefined}>{error ?? info.lastError}</Note>}
          {busy && !(active && active.status !== 'paused') && (
            <div className="card p-5 text-[13px] text-fg-2">
              <p className="font-medium text-fg">{info.step}…</p>
              <p className="mt-1 text-xs text-muted">หาไม้จากราคาหลายปีใช้เวลาราว 2 นาที ยังไม่เรียก AI ในช่วงนี้</p>
            </div>
          )}
          {!run && !busy && (
            <Empty icon="sparkles" title="ให้ AI ตรวจไม้ แล้ววัดผลจริง">
              เริ่มจาก "ลองก่อน" เพื่อดูเวลา โควต้า และเช็กว่า AI เดาชื่อคู่กับปีไม่ออก ผ่านแล้วจึงสอบได้ ถึงผลจะเป็น "ไม่ดีกว่า" ก็ถือว่าได้คำตอบ
            </Empty>
          )}
          {run && (
            <>
              <div>
                <h2 className="flex items-center gap-2 text-lg font-semibold text-fg">
                  {runName(run)} <span className={`badge ${STATUS[run.status].cls}`}>{STATUS[run.status].text}</span>
                </h2>
                <p className="mt-0.5 text-xs text-faint">
                  เริ่ม {formatThaiTime(run.createdAt)}
                  {run.finishedAt ? ` · จบ ${formatThaiTime(run.finishedAt)}` : ''} · {run.model} · เวอร์ชัน {run.version}
                  {run.agyVersions.length ? ` · agy ${run.agyVersions.join(', ')}` : ''}
                </p>
              </div>
              {run.note && !(run.kind === 'exam' && !isOpen(run)) && <Note kind={run.status === 'failed' ? 'bad' : 'warn'}>{run.note}</Note>}
              {isOpen(run) ? (
                <div className="card p-5">
                  <div className="flex items-baseline justify-between text-[13px]">
                    <span className="text-fg-2">{run.kind === 'pilot' ? 'เรียก AI แล้ว' : 'ไม้ที่ใช้ได้แล้ว'}</span>
                    <span className="font-semibold tabular-nums text-fg">
                      {run.progress.done} จาก {run.progress.total}
                    </span>
                  </div>
                  <div className="mt-2 h-2 overflow-hidden rounded-full bg-hover" role="progressbar" aria-valuemin={0} aria-valuemax={run.progress.total} aria-valuenow={run.progress.done} aria-label="ความคืบหน้า">
                    <div className="h-full rounded-full bg-accent" style={{ width: `${(run.progress.done / run.progress.total) * 100}%` }} />
                  </div>
                  <p className="mt-3 text-xs leading-relaxed text-muted">
                    ใช้ไม่ได้ {run.progress.unusable} ไม้
                    {run.avgMs ? ` · เฉลี่ยครั้งละ ${Math.round(run.avgMs / 1000)} วินาที · เหลือราว ${duration(run.avgMs * (run.progress.total - run.progress.done))}` : ''}
                    {run.kind === 'exam' ? ' · คะแนนจะแสดงเมื่อจบเท่านั้น' : ''}
                  </p>
                </div>
              ) : run.kind === 'pilot' ? (
                <>
                  <PilotTable run={run} />
                  <div className="card grid gap-4 p-5 text-[13px] sm:grid-cols-3">
                    <div>
                      <p className="text-xs text-muted">เวลาเฉลี่ยต่อครั้ง</p>
                      <p className="font-semibold tabular-nums text-fg">{run.avgMs ? `${Math.round(run.avgMs / 1000)} วินาที` : '-'}</p>
                      {run.avgMs && <p className="text-xs text-faint">สอบเต็มราว {duration(run.avgMs * info.calls.exam)}</p>}
                    </div>
                    {([['โควต้าก่อนลอง', run.usageBefore], ['โควต้าหลังลอง', run.usageAfter]] as const).map(([label, text]) => (
                      <div key={label} className="min-w-0">
                        <p className="text-xs text-muted">{label}</p>
                        <pre className="whitespace-pre-wrap break-words font-sans text-xs leading-relaxed text-fg-2">{text ?? 'อ่านไม่ได้'}</pre>
                      </div>
                    ))}
                  </div>
                </>
              ) : (
                <ExamResult run={run} count={exams} />
              )}
              {!isOpen(run) && <Cards key={run.id} run={run} />}
            </>
          )}
        </div>
      </main>
    </div>
  );
}
