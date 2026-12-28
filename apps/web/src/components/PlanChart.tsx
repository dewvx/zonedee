import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { LessonId } from '@zonedee/core';
import { fetchWeeklyChart, triggerFetch, type WeeklyChart, type WeeklyChartScenario, type WeeklyScenario, type WeeklySymbolPlan } from '../api';
import { toChartTime } from '../chartTime';
import { formatThaiDate, formatThaiTime } from '../format';
import { TONE } from '../learn/LessonChart';
import { CandleChart, type ChartPriceLine } from './CandleChart';
import { Icon } from './Icon';
import type { OverlayItem } from './OverlayPrimitive';
import { Note } from './ui';
import { OUTCOME, price } from './weeklyLabels';

const STATE: Record<WeeklyChartScenario['state'], { label: string; cls: string }> = {
  ...OUTCOME,
  'no-data': { label: 'รอแท่งแรกหลังสร้างแผน', cls: 'bg-hover text-muted' },
  waiting: { label: 'ยังไม่เริ่มนับ', cls: 'bg-hover text-muted' },
  running: { label: 'เริ่มนับแล้ว ยังไม่จบ', cls: 'bg-accent/15 text-accent' },
  'pending-review': { label: 'รอผลตรวจ', cls: 'bg-warn/12 text-warn' },
};

type Layer = 'sma' | 'levels' | 'structure';
const LAYERS: Record<Layer, { label: string; hint: string; lesson?: LessonId }> = {
  sma: { label: 'เส้นเฉลี่ย 50/200', hint: 'ราคาเฉลี่ยย้อนหลัง 50 และ 200 วัน ณ ตอนเขียนแผน ใช้ดูว่าตอนนี้ราคาอยู่สูงหรือต่ำกว่าค่าเฉลี่ย' },
  levels: { label: 'แนวรับแนวต้าน', hint: 'ราคาที่เคยกลับตัวมาก่อน ของจริงเป็นโซน ไม่ใช่เส้นเป๊ะ และแตกได้เสมอ', lesson: 'zones' },
  structure: { label: 'BOS / CHoCH', hint: 'ราคาที่เพิ่งถูกทะลุ BOS = ทะลุไปทางเดิม CHoCH = ทะลุสวนทางเดิม', lesson: 'structure' },
};

/** ที่ว่างด้านขวาสำหรับป้ายชื่อเส้น (แท่ง) */
const LABEL_BARS = 12;
const NO_EMA: { period: number; color: string }[] = [];

/** กราฟแท่งวันของแผน 1 symbol: สามเส้นของเงื่อนไขที่เลือก ที่มาของราคา และสถานะ */
export function PlanChart({ week, plan, onOpenLesson }: { week: string; plan: WeeklySymbolPlan; onOpenLesson: (lesson: LessonId) => void }) {
  const [chart, setChart] = useState<WeeklyChart | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [near, setNear] = useState(false);
  const [side, setSide] = useState(0);
  const [on, setOn] = useState<Record<Layer, boolean>>({ sma: false, levels: false, structure: false });
  const [updating, setUpdating] = useState(false);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);

  // โหลดเมื่อเลื่อนใกล้ถึงการ์ด
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const io = new IntersectionObserver((es) => es.some((e) => e.isIntersecting) && setNear(true), { rootMargin: '400px' });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  const load = useCallback(() => fetchWeeklyChart(week, plan.symbol), [week, plan.symbol]);
  useEffect(() => {
    if (!near) return;
    let live = true;
    load()
      .then((c) => live && setChart(c))
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [near, load]);

  const update = async () => {
    setUpdating(true);
    setUpdateError(null);
    try {
      const r = await triggerFetch(plan.symbol);
      if (r.errors.length > 0) setUpdateError(`อัปเดตได้ไม่ครบ: ${r.errors.join(' · ')}`);
      setChart(await load());
    } catch (e) {
      setUpdateError(`อัปเดตไม่สำเร็จ: ${(e as Error).message}`);
    } finally {
      setUpdating(false);
    }
  };

  const s = plan.scenarios[side];
  const info = chart?.scenarios[side];
  const f = (v: number) => price(v, plan.digits);

  const lines = useMemo<ChartPriceLine[]>(() => {
    const main: ChartPriceLine[] = s
      ? [
          { id: 'trigger', price: s.trigger, color: TONE.info.line, title: 'เริ่มนับ' },
          { id: 'target', price: s.target, color: TONE.bull.line, title: 'เป้า' },
          { id: 'invalidation', price: s.invalidation, color: TONE.bear.line, title: 'ผิดทาง' },
        ]
      : [];
    const l = chart?.layers;
    if (!l) return main;
    const extra: ChartPriceLine[] = [];
    const add = (id: string, v: number | null | undefined, title: string) => {
      // ราคาเดียวกับเส้นหลักไม่วาดซ้ำ (ที่มาบอกไว้ในตารางแล้ว)
      if (v != null && !main.some((m) => m.price === v)) extra.push({ id, price: v, color: '#8792a6', title, dashed: true });
    };
    if (on.sma) {
      add('sma50', l.sma50, 'เฉลี่ย 50');
      add('sma200', l.sma200, 'เฉลี่ย 200');
    }
    if (on.levels) {
      l.supports.forEach((x, k) => add(`s${k}`, x.price, 'แนวรับ'));
      l.resistances.forEach((x, k) => add(`r${k}`, x.price, 'แนวต้าน'));
    }
    if (on.structure && l.structure) add('structure', l.structure.level, `${l.structure.type} ${l.structure.direction === 'up' ? 'ขึ้น' : 'ลง'}`);
    return [...extra, ...main];
  }, [s, chart, on]);
  const fitPrices = useMemo(() => lines.map((l) => l.price), [lines]);

  const candles = chart?.candles;
  const known = chart?.known ?? 0;
  const overlays = useMemo<OverlayItem[]>(() => {
    const bar = candles?.[known - 1];
    return bar ? [{ kind: 'vline', start: toChartTime(bar.time), end: null, stroke: '#8792a6', dashed: true, label: 'สร้างแผน' }] : [];
  }, [candles, known]);
  const count = candles?.length ?? 0;
  // เว้นขวาให้ป้ายชื่อเส้น ไม่ทับแท่งล่าสุด
  const focus = useMemo(() => ({ from: -1, to: count + LABEL_BARS }), [count]);

  // ไม่มีราคา หรือโหลดไม่ได้ → ข้อความเงื่อนไขอย่างเดียว
  if (error || (chart && count === 0))
    return (
      <div className="space-y-2">
        <p className="text-xs text-muted">{error ? `แสดงกราฟไม่ได้: ${error}` : `ยังไม่มีราคาของ ${plan.symbol} ในเครื่อง จึงแสดงกราฟไม่ได้`}</p>
        <div className="grid gap-2 sm:grid-cols-2">
          {plan.scenarios.map((x, k) => (
            <TextScenario key={k} s={x} digits={plan.digits} />
          ))}
        </div>
        {plan.scenarios.length === 0 && <NoScenario />}
      </div>
    );

  const bar = chart?.closeTf === 'D1' ? 'แท่งวัน' : 'แท่ง H1 ';
  const up = s?.direction === 'up';
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {plan.scenarios.length > 0 && (
          <div className="seg" role="group" aria-label={`เลือกเงื่อนไขของ ${plan.symbol}`}>
            {plan.scenarios.map((x, k) => (
              <button key={k} aria-pressed={k === side} onClick={() => setSide(k)}>
                <span className={x.direction === 'up' ? 'text-bull' : 'text-bear'}>{x.direction === 'up' ? '▲' : '▼'}</span> {x.direction === 'up' ? 'ฝั่งขึ้น' : 'ฝั่งลง'}
              </button>
            ))}
          </div>
        )}
        {chart && !chart.ended && (
          <button className="btn btn-sm ml-auto" disabled={updating} onClick={() => void update()}>
            <Icon name="refresh" size={14} className={updating ? 'animate-spin' : ''} />
            {updating ? 'กำลังอัปเดต…' : 'อัปเดตราคา'}
          </button>
        )}
      </div>
      {updateError && (
        <Note kind="warn" onClose={() => setUpdateError(null)}>
          {updateError}
        </Note>
      )}
      {s ? <p className="text-fg-2">{s.text}</p> : <NoScenario />}

      <div ref={boxRef} className="h-80 overflow-hidden rounded-lg border border-line bg-field" role="img" aria-label={`กราฟแท่งวันของ ${plan.symbol}${s ? ` เริ่มนับ ${f(s.trigger)} เป้า ${f(s.target)} ผิดทาง ${f(s.invalidation)}` : ''}`}>
        {chart && (
          <CandleChart
            candles={chart.candles}
            digits={plan.digits}
            emas={NO_EMA}
            resetKey={`${week}:${plan.symbol}`}
            overlays={overlays}
            priceLines={lines}
            fitPrices={fitPrices}
            focus={focus}
            appendOnly
            wheel={false}
            lastPrice={false}
          />
        )}
      </div>

      {chart && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
          {info && (
            <>
              <span className={`badge ${STATE[info.state].cls}`}>{STATE[info.state].label}</span>
              {(info.state === 'hit' || info.state === 'failed' || info.state === 'void') && !info.final && <span>ผลระหว่างทาง ผลจริงออกวันเสาร์</span>}
            </>
          )}
          {chart.last && (
            <span className="tabular-nums">
              {chart.ended ? 'ราคาปิดสัปดาห์' : 'ราคาล่าสุด'} <span className="text-fg-2">{f(chart.last.price)}</span> (
              {chart.closeTf === 'H1' ? formatThaiTime(chart.last.time, false) : formatThaiDate(chart.last.time)})
            </span>
          )}
        </div>
      )}

      {s && (
        <dl className="rounded-lg border border-line text-xs">
          {(
            [
              ['trigger', 'เริ่มนับ', TONE.info.line, `${bar}ต้องปิด${up ? 'สูงกว่า' : 'ต่ำกว่า'}`],
              ['target', 'เป้า', TONE.bull.line, 'แค่ไส้แตะก็ถึง'],
              ['invalidation', 'ผิดทาง', TONE.bear.line, `${bar}ต้องปิด${up ? 'ต่ำกว่า' : 'สูงกว่า'}`],
            ] as const
          ).map(([k, label, color, rule]) => (
            <div key={k} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 border-b border-line px-3 py-2 last:border-0">
              <dt className="flex w-16 shrink-0 items-center gap-1.5 text-muted">
                <span className="h-[3px] w-3 rounded-full" style={{ background: color }} />
                {label}
              </dt>
              <dd className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-0.5">
                <span className="w-20 font-medium tabular-nums text-fg">{f(s[k])}</span>
                <span className="flex-1 text-fg-2">{info?.sources[k]}</span>
                <span className="text-muted">{rule}</span>
              </dd>
            </div>
          ))}
        </dl>
      )}

      {info && (
        <div className="space-y-0.5 text-xs">
          <p className="text-fg-2">
            ถ้าถึงเป้าได้ <span className="font-medium tabular-nums text-fg">{info.reward.toFixed(2)}</span> ส่วน ถ้าผิดเสีย 1 ส่วน
            {info.reward < 1 && <span className="ml-2 font-medium text-warn">ระยะผิดทางไกลกว่าเป้า</span>}
          </p>
          <p className="text-faint">วัดจากระยะบนกราฟ ยังไม่รวมต้นทุน และไม่ได้บอกว่ามีโอกาสถึงเป้าแค่ไหน</p>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-1.5 text-xs">
        {chart?.layers && (
          <>
            <span className="text-muted">ดูเพิ่ม</span>
            {(Object.keys(LAYERS) as Layer[]).map((k) => (
              <button key={k} className="chip" aria-pressed={on[k]} onClick={() => setOn((o) => ({ ...o, [k]: !o[k] }))}>
                {LAYERS[k].label}
              </button>
            ))}
          </>
        )}
        {s && (
          <button className="btn btn-sm btn-ghost ml-auto" onClick={() => onOpenLesson('plan')}>
            <Icon name="learn" size={14} />
            สามเส้นนี้อ่านยังไง
          </button>
        )}
      </div>
      {(Object.keys(LAYERS) as Layer[])
        .filter((k) => on[k])
        .map((k) => (
          <p key={k} className="text-xs leading-relaxed text-muted">
            <span className="font-medium text-fg-2">{LAYERS[k].label}:</span> {LAYERS[k].hint}
            {LAYERS[k].lesson && (
              <button className="ml-2 text-accent hover:underline" onClick={() => onOpenLesson(LAYERS[k].lesson!)}>
                เรียนเรื่องนี้
              </button>
            )}
          </p>
        ))}
    </div>
  );
}

const NoScenario = () => <p className="text-muted">ภาพยังไม่ชัด สัปดาห์นี้ไม่มีเงื่อนไขให้ติดตาม</p>;

function TextScenario({ s, digits }: { s: WeeklyScenario; digits: number }) {
  const up = s.direction === 'up';
  const items = [
    ['เริ่มนับเมื่อปิดผ่าน', s.trigger],
    ['เป้า', s.target],
    ['ผิดเมื่อปิดผ่าน', s.invalidation],
  ] as const;
  return (
    <div className="rounded-lg border border-line p-3">
      <div className={`mb-1 text-xs font-semibold ${up ? 'text-bull' : 'text-bear'}`}>{up ? '▲ ฝั่งขึ้น' : '▼ ฝั่งลง'}</div>
      <p className="mb-2 text-fg-2">{s.text}</p>
      <dl className="space-y-0.5 text-xs">
        {items.map(([label, v]) => (
          <div key={label} className="flex justify-between gap-2">
            <dt className="text-muted">{label}</dt>
            <dd className="tabular-nums text-fg">{price(v, digits)}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
