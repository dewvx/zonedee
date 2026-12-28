import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { SeriesMarker, Time } from 'lightweight-charts';
import {
  PRACTICE,
  PRACTICE_REASONS,
  atr,
  calcPosition,
  keyLevels,
  type Candle,
  type LessonId,
  type PracticeDecision,
  type PracticeSummary,
  type Timeframe,
} from '@zonedee/core';
import {
  fetchLearnStates,
  fetchPracticeRound,
  fetchPracticeSummary,
  submitPractice,
  updateJournal,
  type JournalEntry,
  type PracticeRound,
} from '../api';
import { snapTime, toChartTime } from '../chartTime';
import { CandleChart, type ChartPriceLine } from '../components/CandleChart';
import { Icon } from '../components/Icon';
import type { OverlayItem } from '../components/OverlayPrimitive';
import { DECISION_TH, PracticeOutcome } from '../components/PracticeEntry';
import { Empty, Field, Note, Section, SidePanel, Stat } from '../components/ui';
import { fmtPct, fmtR, formatThaiTime } from '../format';
import { TONE } from '../learn/LessonChart';
import { LESSONS } from '../learn/lessons';

interface Settings {
  symbol: string;
  tf: Timeframe;
  balance: number;
  levels: boolean;
}
const KEY = 'zonedee:practice';
const DEFAULT: Settings = { symbol: 'XAUUSD', tf: PRACTICE.defaultTf, balance: PRACTICE.balance, levels: false };
function loadSettings(): Settings {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Settings>;
    return {
      symbol: PRACTICE.symbols.includes(s.symbol ?? '') ? s.symbol! : DEFAULT.symbol,
      tf: PRACTICE.timeframes.includes(s.tf as Timeframe) ? s.tf! : DEFAULT.tf,
      balance: typeof s.balance === 'number' && s.balance > 0 ? s.balance : DEFAULT.balance,
      levels: s.levels === true,
    };
  } catch {
    return DEFAULT;
  }
}

/** บทที่ใช้ตรงๆ ใน 4 ขั้น */
const BASICS: LessonId[] = ['candle', 'trend', 'zones', 'r', 'size'];
const lessonTitle = (id: LessonId) => LESSONS.find((l) => l.id === id)?.title ?? id;
const NO_EMA: { period: number; color: string }[] = [];
/** ที่ว่างด้านขวาให้ราคาเดินต่อ */
const ROOM = 25;
const SKIP_BARS = 24;

type Phase = 'idle' | 'loading' | 'plan' | 'saving' | 'reveal' | 'done';

export default function PracticeView({ modeSwitch, onOpenLesson, onOpenJournal }: { modeSwitch: ReactNode; onOpenLesson: (lesson: LessonId) => void; onOpenJournal: () => void }) {
  const [settings, setSettings] = useState<Settings>(loadSettings);
  const change = (patch: Partial<Settings>) => setSettings((s) => ({ ...s, ...patch }));
  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(settings));
    } catch {
      /* ไม่เป็นไร */
    }
  }, [settings]);

  const [phase, setPhase] = useState<Phase>('idle');
  const [error, setError] = useState<string | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  const [q, setQ] = useState<PracticeRound | null>(null);
  const [decision, setDecision] = useState<PracticeDecision | null>(null);
  const [reasons, setReasons] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const [sl, setSl] = useState<number | null>(null);
  const [tp, setTp] = useState<number | null>(null);
  const [picking, setPicking] = useState<'sl' | 'tp'>('sl');
  const [future, setFuture] = useState<Candle[]>([]);
  const [shown, setShown] = useState(0);
  const [entry, setEntry] = useState<JournalEntry | null>(null);
  const [lesson, setLesson] = useState('');
  const [summary, setSummary] = useState<PracticeSummary | null>(null);
  const [missing, setMissing] = useState<LessonId[]>([]);

  useEffect(() => {
    fetchPracticeSummary().then(setSummary).catch((e: Error) => setError(e.message));
    fetchLearnStates()
      .then((s) => setMissing(BASICS.filter((id) => s.find((x) => x.lesson === id)?.state === 'new')))
      .catch(() => undefined);
  }, []);

  const start = async () => {
    // บทเรียนของข้อก่อนที่ยังไม่ได้กดบันทึก
    if (entry && lesson !== entry.lesson) await updateJournal(entry.id, { lesson }).catch(() => undefined);
    setPhase('loading');
    setError(null);
    setHint(null);
    try {
      const r = await fetchPracticeRound(settings.symbol, settings.tf);
      setQ(r);
      setDecision(null);
      setReasons([]);
      setNote('');
      setSl(null);
      setTp(null);
      setPicking('sl');
      setFuture([]);
      setShown(0);
      setEntry(null);
      setLesson('');
      setPhase('plan');
    } catch (e) {
      setError((e as Error).message);
      setPhase(q ? 'done' : 'idle');
    }
  };

  const planning = phase === 'plan';
  const digits = q?.digits ?? 2;
  const point = 10 ** -digits;
  const f = (v: number) => v.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
  const last = q?.candles.at(-1);
  const price = last?.close ?? 0;
  const a = useMemo(() => (q ? (atr(q.candles, PRACTICE.atrPeriod).at(-1) ?? null) : null), [q]);
  const trading = decision === 'long' || decision === 'short';
  const up = decision === 'long' ? 1 : -1;
  const slOk = sl !== null && trading && up * (price - sl) > 0;
  const tpOk = tp !== null && trading && up * (tp - price) > 0;
  const reasonOk = reasons.length > 0 && (!reasons.includes('other') || note.trim() !== '');
  const ready = decision !== null && reasonOk && (decision === 'skip' || (slOk && tpOk));
  const step = !decision ? 1 : !reasonOk ? 2 : decision === 'skip' ? 2 : !slOk ? 3 : 4;

  const size = useMemo(
    () => (q && slOk ? calcPosition({ spec: q.spec, balance: settings.balance, riskPct: PRACTICE.riskPct, entry: price, sl: sl!, spreadPoints: q.spreadPoints }) : null),
    [q, slOk, sl, price, settings.balance],
  );

  const choose = (d: PracticeDecision) => {
    if (!planning || d === decision) return;
    setDecision(d);
    setReasons([]);
    setSl(null);
    setTp(null);
    setPicking('sl');
    setHint(null);
  };
  const place = useCallback(
    (which: 'sl' | 'tp', v: number) => {
      const p = Number(v.toFixed(digits));
      const good = which === 'sl' ? up * (price - p) > 0 : up * (p - price) > 0;
      if (!good) {
        const above = (which === 'tp') === (up === 1);
        setHint(`${up === 1 ? 'ซื้อ' : 'ขาย'}แล้ว${which === 'sl' ? 'จุดผิดทาง' : 'เป้า'}ต้องอยู่${above ? 'เหนือ' : 'ใต้'}ราคาเข้า`);
        return;
      }
      setHint(null);
      if (which === 'sl') {
        setSl(p);
        setPicking('tp');
      } else setTp(p);
    },
    [digits, price, up],
  );
  const canPlace = planning && trading && reasonOk;
  const onChartClick = (p: number) => canPlace && place(picking, p);
  const onLineDrag = (id: string, p: number) => {
    if (!canPlace || (id !== 'sl' && id !== 'tp')) return;
    const v = Number(p.toFixed(digits));
    if (id === 'sl' && up * (price - v) > 0) setSl(v);
    if (id === 'tp' && up * (v - price) > 0) setTp(v);
  };

  const submit = async () => {
    if (!q || !ready || !decision) return;
    setPhase('saving');
    setError(null);
    try {
      const r = await submitPractice({ id: q.id, decision, reasons, note, sl, tp, balance: settings.balance });
      setEntry(r.entry);
      setFuture(r.future);
      setSummary(r.summary);
      setPhase('reveal');
    } catch (e) {
      setError((e as Error).message);
      setPhase('plan');
    }
  };

  // ── เฉลย: ราคาเดินจนจบไม้ ─────────────────────────────────────────────
  const exitAt = useMemo(() => (entry?.exitTime != null ? future.findIndex((c) => c.time >= entry.exitTime!) : -1), [entry, future]);
  const goal = Math.min(future.length, exitAt < 0 ? SKIP_BARS : exitAt + 12);
  useEffect(() => {
    if (phase !== 'reveal') return;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setShown(goal);
      return;
    }
    const by = Math.max(1, Math.round(goal / 60));
    const id = setInterval(() => setShown((s) => Math.min(goal, s + by)), 45);
    return () => clearInterval(id);
  }, [phase, goal]);
  useEffect(() => {
    if (phase === 'reveal' && shown >= goal) setPhase('done');
  }, [phase, shown, goal]);

  const candles = useMemo(() => (q ? [...q.candles, ...future.slice(0, shown)] : []), [q, future, shown]);
  const n = q?.candles.length ?? 0;
  // ไม้ที่ถือยาวจนล้นจอ → จบแล้วซูมให้เห็นทั้งไม้
  const wide = phase === 'done' && goal > ROOM;
  const focus = useMemo(() => (wide ? { from: n - 60, to: n + goal + 8 } : { from: n - PRACTICE.viewBars, to: n + ROOM }), [wide, n, goal]);

  const overlays = useMemo<OverlayItem[]>(() => {
    if (!q) return [];
    const out: OverlayItem[] = [{ kind: 'vline', start: toChartTime(q.candles.at(-1)!.time), end: null, stroke: '#8792a6', dashed: true, label: 'หยุดตรงนี้' }];
    const lv = settings.levels ? keyLevels(q.candles) : null;
    const from = toChartTime(q.candles[Math.max(0, q.candles.length - PRACTICE.viewBars)]!.time);
    for (const [list, tone, label] of [[lv?.supports, TONE.bull, 'แนวรับ'], [lv?.resistances, TONE.bear, 'แนวต้าน']] as const)
      for (const l of list ?? []) out.push({ kind: 'box', start: from, end: null, top: l.top, bottom: l.bottom, fill: tone.fill, stroke: tone.line, label, labelColor: tone.line, labelPos: 'left' });
    return out;
  }, [q, settings.levels]);

  const lines = useMemo<ChartPriceLine[]>(() => {
    if (!q || !trading) return [];
    const out: ChartPriceLine[] = [{ id: 'entry', price: entry?.entryPrice ?? price, color: TONE.info.line, title: decision === 'long' ? 'ซื้อ' : 'ขาย' }];
    if (sl !== null) out.push({ id: 'sl', price: sl, color: TONE.bear.line, title: 'ผิดทาง', draggable: planning });
    if (tp !== null) out.push({ id: 'tp', price: tp, color: TONE.bull.line, title: 'เป้า', draggable: planning });
    return out;
  }, [q, trading, decision, entry, price, sl, tp, planning]);
  const fitPrices = useMemo(() => lines.map((l) => l.price), [lines]);

  const markers = useMemo<SeriesMarker<Time>[]>(() => {
    const r = entry?.practice?.r;
    if (phase !== 'done' || !entry?.exitTime || r == null) return [];
    return [{ time: toChartTime(snapTime(candles, entry.exitTime)), position: (r > 0) === (decision === 'long') ? 'aboveBar' : 'belowBar', shape: 'circle', color: r > 0 ? TONE.bull.line : TONE.bear.line, text: fmtR(r) }];
  }, [phase, entry, candles, decision]);

  const saveLesson = async () => {
    if (!entry) return;
    try {
      setEntry(await updateJournal(entry.id, { lesson }));
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const spreadShare = q && slOk ? (q.spreadPoints * point) / (Math.abs(price - sl!) + q.spreadPoints * point) : 0;
  const slAtr = a && slOk ? Math.abs(price - sl!) / a : null;
  const list = PRACTICE_REASONS[decision === 'skip' ? 'skip' : 'enter'];
  const busy = phase === 'loading' || phase === 'saving' || phase === 'reveal';

  return (
    <div className="flex h-full min-w-0">
      <SidePanel
        width="w-80"
        footer={
          phase === 'plan' || phase === 'saving' ? (
            <>
              <button className="btn btn-primary w-full" disabled={!ready || busy} onClick={() => void submit()}>
                {phase === 'saving' ? 'กำลังคิดผล…' : decision === 'skip' ? 'ยืนยันว่าไม่เทรด' : 'ยืนยันไม้'}
              </button>
              <p className="text-xs text-faint">ยืนยันแล้วแก้ไม่ได้ ราคาจะเดินต่อให้ดู</p>
            </>
          ) : (
            <button className="btn btn-primary w-full" disabled={busy} onClick={() => void start()}>
              <Icon name="play" size={14} />
              {phase === 'loading' ? 'กำลังหาจุด…' : phase === 'reveal' ? 'ราคากำลังเดิน…' : phase === 'done' ? 'ข้อต่อไป' : 'เริ่มฝึก'}
            </button>
          )
        }
      >
        <div className="space-y-3">
          <div>
            <h1 className="text-[15px] font-semibold leading-tight text-fg">Replay</h1>
            <p className="mt-1 text-xs leading-relaxed text-muted">หยุดกราฟไว้ในอดีต คิดทีละขั้น แล้วดูว่าราคาไปทางไหน ไม่ใช้เงินจริง</p>
          </div>
          {modeSwitch}
        </div>
        {error && <Note kind="bad">{error}</Note>}

        {(phase === 'idle' || phase === 'loading') && (
          <>
            {missing.length > 0 && (
              <div className="note note-warn block! leading-relaxed">
                แนะนำให้เรียนบทเหล่านี้ก่อน เพราะทั้ง 4 ขั้นใช้ตรงๆ
                <span className="mt-1.5 flex flex-wrap gap-1.5">
                  {missing.map((id) => (
                    <button key={id} className="chip" onClick={() => onOpenLesson(id)}>
                      {lessonTitle(id)}
                    </button>
                  ))}
                </span>
              </div>
            )}
            <Section title="ฝึกกับอะไร">
              <div className="grid grid-cols-2 gap-3">
                <Field label="ตัวที่เทรด">
                  <select className="field" value={settings.symbol} onChange={(e) => change({ symbol: e.target.value })}>
                    {PRACTICE.symbols.map((s) => (
                      <option key={s}>{s}</option>
                    ))}
                  </select>
                </Field>
                <Field label="กรอบเวลา">
                  <select className="field" value={settings.tf} onChange={(e) => change({ tf: e.target.value as Timeframe })}>
                    {PRACTICE.timeframes.map((t) => (
                      <option key={t}>{t}</option>
                    ))}
                  </select>
                </Field>
              </div>
              <Field label="ทุนฝึก (ดอลลาร์)">
                <input
                  type="number"
                  min={1}
                  className="field tabular-nums"
                  value={settings.balance}
                  onChange={(e) => e.target.valueAsNumber > 0 && change({ balance: e.target.valueAsNumber })}
                />
              </Field>
              <p className="text-xs leading-relaxed text-faint">ใส่ทุนที่คิดจะใช้จริง จะได้เห็นว่าเปิดไม้ได้ใหญ่แค่ไหนถ้าเสี่ยง {PRACTICE.riskPct}% ต่อไม้</p>
            </Section>
          </>
        )}

        {q && (phase === 'plan' || phase === 'saving') && (
          <ol className="space-y-5" aria-label={`ขั้น ${step} จาก 4`}>
            <Step n={1} title="ตัดสินใจ" active={step === 1}>
              <div className="grid grid-cols-3 gap-1.5">
                {(['long', 'short', 'skip'] as const).map((d) => (
                  <button key={d} className={`btn justify-center ${decision === d ? 'btn-primary' : ''}`} aria-pressed={decision === d} onClick={() => choose(d)}>
                    {DECISION_TH[d]}
                  </button>
                ))}
              </div>
              {!decision && <p className="text-xs text-faint">อ่านไม่ออกก็เลือก "ไม่เทรด" ได้เสมอ</p>}
            </Step>
            {decision && (
              <Step n={2} title={decision === 'skip' ? 'ทำไมถึงไม่เทรด' : 'เข้าเพราะอะไร'} active={step === 2}>
                <div className="flex flex-wrap gap-1.5">
                  {list.map((r) => (
                    <button key={r.id} className="chip" aria-pressed={reasons.includes(r.id)} onClick={() => setReasons((x) => (x.includes(r.id) ? x.filter((y) => y !== r.id) : [...x, r.id]))}>
                      {r.label}
                    </button>
                  ))}
                </div>
                <textarea rows={2} className="field" aria-label="เหตุผลเพิ่มเติม" placeholder={reasons.includes('other') ? 'พิมพ์เหตุผลสั้นๆ' : 'เพิ่มเติม (ไม่บังคับ)'} value={note} onChange={(e) => setNote(e.target.value)} />
                {list.some((r) => reasons.includes(r.id) && r.lesson) && (
                  <p className="flex flex-wrap gap-x-3 gap-y-1 text-xs">
                    {list
                      .filter((r) => reasons.includes(r.id) && r.lesson)
                      .map((r) => (
                        <button key={r.id} className="text-accent hover:underline" onClick={() => onOpenLesson(r.lesson!)}>
                          ทบทวนบท {lessonTitle(r.lesson!)}
                        </button>
                      ))}
                  </p>
                )}
              </Step>
            )}
            {trading && reasonOk && (
              <Step n={3} title="ผิดตรงไหน (SL)" active={step === 3}>
                <PriceInput label="จุดผิดทาง" value={sl} digits={digits} active={picking === 'sl'} onPick={() => setPicking('sl')} onChange={(v) => (v === null ? setSl(null) : place('sl', v))} />
                <p className="text-xs leading-relaxed text-muted">
                  {slOk ? (
                    <>
                      {slAtr !== null && `ห่าง ${slAtr.toFixed(1)} เท่าของการแกว่งปกติ (ATR)`}
                      {slAtr !== null && slAtr < PRACTICE.narrowSlAtr && <span className="text-warn"> แคบมาก โดนได้ง่ายแม้คิดถูกทาง</span>}
                      {` · spread กิน ${fmtPct(spreadShare)} ของระยะ`}
                      {spreadShare > PRACTICE.highCost && <span className="text-warn"> สูงไป</span>}
                    </>
                  ) : (
                    `คลิกบนกราฟตรงราคาที่ถ้าไปถึง แปลว่าคุณคิดผิด (${decision === 'long' ? 'ใต้' : 'เหนือ'} ${f(price)})`
                  )}
                </p>
              </Step>
            )}
            {trading && slOk && (
              <Step n={4} title="เป้า (TP)" active={step === 4}>
                <PriceInput label="เป้า" value={tp} digits={digits} active={picking === 'tp'} onPick={() => setPicking('tp')} onChange={(v) => (v === null ? setTp(null) : place('tp', v))} />
                <p className="text-xs leading-relaxed text-muted">
                  {tpOk ? `ถ้าถึงเป้าได้ ${(Math.abs(tp! - price) / Math.abs(price - sl!)).toFixed(1)} ส่วน ถ้าผิดเสีย 1 ส่วน` : 'คลิกบนกราฟตรงราคาที่หวังว่าจะไปถึง'}
                </p>
                {size?.valid && (
                  <p className="rounded-lg border border-line bg-field px-3 py-2 text-xs leading-relaxed text-fg-2">
                    {size.lots > 0 ? (
                      <>
                        ทุน ${settings.balance.toLocaleString('en-US')} เสี่ยง {PRACTICE.riskPct}% เปิดได้ <span className="font-medium text-fg">{size.lots} lot</span> ถ้าผิดเสียราว ${size.actualRisk.toFixed(0)}
                      </>
                    ) : (
                      <span className="text-warn">
                        ทุน ${settings.balance.toLocaleString('en-US')} เปิดไม้เล็กสุดก็เสี่ยงเกิน {PRACTICE.riskPct}% แล้ว ของจริงต้องข้ามไม้นี้ (ต้องมีราว ${Math.ceil((size.minLotRisk * 100) / PRACTICE.riskPct).toLocaleString('en-US')}) แต่ฝึกต่อได้
                      </span>
                    )}
                  </p>
                )}
              </Step>
            )}
            {hint && <Note kind="warn">{hint}</Note>}
          </ol>
        )}

        {phase === 'done' && entry?.practice && (
          <div className="space-y-4">
            <PracticeOutcome practice={entry.practice} />
            <label className="block">
              <span className="label">ได้เรียนอะไร (ไม่บังคับ)</span>
              <textarea rows={2} className="field" value={lesson} onChange={(e) => setLesson(e.target.value)} />
            </label>
            {lesson !== entry.lesson && (
              <button className="btn btn-sm" onClick={() => void saveLesson()}>
                บันทึก
              </button>
            )}
          </div>
        )}

        {summary && !planning && phase !== 'saving' && phase !== 'reveal' && <Score s={summary} onOpenJournal={onOpenJournal} />}
      </SidePanel>

      <main className="relative flex min-w-0 flex-1 flex-col">
        <div className="flex min-h-14 flex-wrap items-center gap-x-3 gap-y-1 border-b border-line bg-panel px-5 py-2">
          {q && last ? (
            <>
              <span className="text-[15px] font-semibold text-fg">
                {q.symbol} <span className="font-normal text-muted">{q.tf}</span>
              </span>
              <span className="text-xs tabular-nums text-muted">
                หยุดที่ {f(price)} · {formatThaiTime(last.time)}
              </span>
              <button className="chip ml-auto" aria-pressed={settings.levels} onClick={() => change({ levels: !settings.levels })}>
                แนวรับแนวต้าน
              </button>
            </>
          ) : (
            <span className="text-[13px] text-muted">เลือกตัวที่จะฝึกแล้วกด "เริ่มฝึก"</span>
          )}
        </div>
        <div className={`relative min-h-0 flex-1 ${canPlace ? 'cursor-crosshair' : ''}`}>
          {q ? (
            <CandleChart
              candles={candles}
              digits={digits}
              emas={NO_EMA}
              resetKey={`${q.id}:${wide}`}
              overlays={overlays}
              markers={markers}
              priceLines={lines}
              fitPrices={fitPrices}
              focus={focus}
              appendOnly
              lastPrice={false}
              onChartClick={onChartClick}
              onLineDrag={onLineDrag}
            />
          ) : (
            <Empty icon="replay" title="ฝึกตัดสินใจทีละไม้">
              แอปสุ่มจุดในอดีตให้ คุณบอกว่าเข้าเพราะอะไร ผิดตรงไหน และหวังเท่าไร แล้วราคาจะเดินต่อให้ดู ผลหักต้นทุนจริงและเก็บใน Journal แยกจากไม้จริง
            </Empty>
          )}
        </div>
      </main>
    </div>
  );
}

function Step({ n, title, active, children }: { n: number; title: string; active: boolean; children: ReactNode }) {
  return (
    <li className="space-y-2" aria-current={active ? 'step' : undefined}>
      <h2 className="flex items-center gap-2 text-[13px] font-semibold text-fg">
        <span className={`flex h-5 w-5 items-center justify-center rounded-full text-[11px] tabular-nums ${active ? 'bg-accent text-on-accent' : 'bg-hover text-muted'}`}>{n}</span>
        {title}
      </h2>
      {children}
    </li>
  );
}

/** ช่องราคา: คลิกบนกราฟหรือพิมพ์แล้วกด Enter */
function PriceInput({ label, value, digits, active, onPick, onChange }: { label: string; value: number | null; digits: number; active: boolean; onPick: () => void; onChange: (v: number | null) => void }) {
  const [text, setText] = useState('');
  useEffect(() => setText(value === null ? '' : value.toFixed(digits)), [value, digits]);
  const commit = () => {
    const v = text.trim() === '' ? null : Number(text.replace(/,/g, ''));
    if (v === value) return;
    if (v !== null && !Number.isFinite(v)) return setText(value === null ? '' : value.toFixed(digits));
    onChange(v);
  };
  return (
    <input
      className={`field tabular-nums ${active ? 'border-accent!' : ''}`}
      inputMode="decimal"
      aria-label={label}
      placeholder="คลิกบนกราฟ หรือพิมพ์ราคา"
      value={text}
      onFocus={onPick}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === 'Enter' && commit()}
    />
  );
}

function Score({ s, onOpenJournal }: { s: PracticeSummary; onOpenJournal: () => void }) {
  if (s.count === 0 && s.skipped === 0) return null;
  const lo = s.avgR !== null && s.margin !== null ? s.avgR - s.margin : null;
  const hi = s.avgR !== null && s.margin !== null ? s.avgR + s.margin : null;
  const same = lo !== null && hi !== null && s.coinR !== null && s.coinR >= lo && s.coinR <= hi;
  return (
    <Section title="ผลรวมที่ฝึกมา">
      <div className="grid grid-cols-2 gap-3">
        <Stat label="ไม้ / ไม่เทรด" value={`${s.count} / ${s.skipped}`} />
        <Stat label="เฉลี่ยต่อไม้" value={s.avgR === null ? '-' : fmtR(s.avgR)} sub={s.avgCostR === null ? undefined : `ต้นทุน ${s.avgCostR.toFixed(2)}R`} />
        {s.stage !== 'few' && <Stat label="ถ้าโยนเหรียญ" value={s.coinR === null ? '-' : fmtR(s.coinR)} sub="จุดเดียวกัน ระยะเท่ากัน" />}
        {s.stage !== 'few' && <Stat label="ชนะ" value={fmtPct(s.wins / s.count)} />}
      </div>
      <p className="text-xs leading-relaxed text-muted">
        {s.stage === 'few' && `ยังน้อย (${s.count} จาก ${PRACTICE.someTrades} ไม้) ตอนนี้ดูแค่ว่าทำครบทุกขั้นไหม`}
        {s.stage === 'some' && `เริ่มเห็นนิสัย แต่ยังบอกฝีมือไม่ได้ ต้องราว ${PRACTICE.enoughTrades} ไม้`}
        {s.stage === 'enough' && lo !== null && hi !== null && `ค่าเฉลี่ยจริงน่าจะอยู่ระหว่าง ${fmtR(lo)} ถึง ${fmtR(hi)} ${same ? 'ยังไม่ต่างจากการโยนเหรียญชัดเจน' : 'ต่างจากการโยนเหรียญแล้ว'}`}
      </p>
      <button className="btn btn-sm w-full" onClick={onOpenJournal}>
        <Icon name="journal" size={14} />
        ดูไม้ฝึกใน Journal
      </button>
    </Section>
  );
}
