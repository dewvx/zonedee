import { useCallback, useEffect, useState } from 'react';
import type { LessonId, Timeframe } from '@zonedee/core';
import {
  fetchWeekly,
  fetchWeeklyDetail,
  generateWeekly,
  sendWeeklyDiscord,
  setWeeklyAuto,
  type WeeklyDetail,
  type WeeklyOutcome,
  type WeeklyOverview,
  type WeeklyScenario,
  type WeeklySymbolPlan,
} from '../api';
import { Icon } from '../components/Icon';
import { Empty, Note, PageHeader, Stat } from '../components/ui';
import { fmtPct, formatThaiDate, formatThaiTime } from '../format';
import { termLesson } from '../learn/terms';

const OUTCOME: Record<WeeklyOutcome, { label: string; cls: string }> = {
  hit: { label: 'ถึงเป้า', cls: 'bg-ok/12 text-ok' },
  failed: { label: 'ผิดทาง', cls: 'bg-bad/12 text-bad' },
  unfinished: { label: 'ยังไม่จบ', cls: 'bg-warn/12 text-warn' },
  'not-triggered': { label: 'ไม่เกิดเงื่อนไข', cls: 'bg-hover text-muted' },
  void: { label: 'ไม่นับ (วิ่งเลยเป้าไปแล้ว)', cls: 'bg-hover text-muted' },
  incomplete: { label: 'ข้อมูลไม่ครบ', cls: 'bg-hover text-muted' },
};

const price = (v: number, digits: number) => v.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });

/** จันทร์–ศุกร์ของสัปดาห์ ISO เช่น 28 ธ.ค. – 1 ม.ค. */
function weekRange(week: string): string {
  const [y, w] = week.split('-W').map(Number) as [number, number];
  const jan4 = Date.UTC(y, 0, 4);
  const monday = jan4 - ((new Date(jan4).getUTCDay() + 6) % 7) * 86_400_000 + (w - 1) * 7 * 86_400_000;
  return `${formatThaiDate(monday)} – ${formatThaiDate(monday + 4 * 86_400_000)}`;
}

interface Props {
  onOpenChart: (symbol: string, tf: Timeframe) => void;
  onOpenLesson: (lesson: LessonId) => void;
}

export default function WeeklyView({ onOpenChart, onOpenLesson }: Props) {
  const [info, setInfo] = useState<WeeklyOverview | null>(null);
  const [week, setWeek] = useState<string | null>(null);
  const [detail, setDetail] = useState<WeeklyDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      setInfo(await fetchWeekly());
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  const busy = info?.step != null;
  // ถามถี่ขึ้นตอนกำลังทำงาน (agy ใช้เวลาหลายนาที)
  useEffect(() => {
    void reload();
    const id = setInterval(() => void reload(), busy ? 2_000 : 30_000);
    return () => clearInterval(id);
  }, [reload, busy]);

  const current = week ?? info?.weeks.find((w) => w.week === info.target)?.week ?? info?.weeks[0]?.week ?? info?.target ?? null;
  useEffect(() => {
    if (!current) return;
    let live = true;
    fetchWeeklyDetail(current)
      .then((d) => live && setDetail(d))
      .catch((e: Error) => {
        if (!live) return;
        setDetail(null);
        setError(e.message);
      });
    return () => {
      live = false;
    };
  }, [current, busy]);

  const run = async (fn: () => Promise<unknown>, done?: string) => {
    setError(null);
    setOk(null);
    try {
      await fn();
      if (done) setOk(done);
    } catch (e) {
      setError((e as Error).message);
    }
    await reload();
  };

  const plan = detail?.week === current ? detail.plan : null;
  const review = detail?.week === current ? detail.review : null;
  const status = detail?.week === current ? detail.status : null;
  const canGenerate = detail?.week === current && detail.canGenerate;
  const missing = Object.entries(status?.skipped ?? {});
  const weeks = info ? [...(info.weeks.some((w) => w.week === info.target) ? [] : [{ week: info.target, plan: false, review: false, broken: null }]), ...info.weeks] : [];
  const broken = weeks.find((w) => w.week === current)?.broken;

  return (
    <div className="flex h-full min-w-0 flex-col">
      <PageHeader title="แผนสัปดาห์" subtitle="AI อ่านกราฟให้สัปดาห์ละครั้ง แล้วแอปตรวจย้อนหลังว่าถูกหรือผิด">
        {info && (
          <label className="flex items-center gap-2 text-xs text-muted" title="ทำแผนเองทุกเสาร์ 08:00 (หรือตอนเปิดแอปครั้งถัดไป)">
            ทำเองทุกสัปดาห์
            <button
              role="switch"
              aria-checked={info.auto}
              aria-label="ทำเองทุกสัปดาห์"
              className="switch"
              onClick={() => void run(() => setWeeklyAuto(!info.auto))}
            />
          </label>
        )}
        {plan && info && info.discord !== 'off' && (
          <button
            className="btn btn-sm"
            disabled={busy}
            onClick={() => void run(() => sendWeeklyDiscord(current!, review ? 'review' : 'plan'), 'ส่งเข้า Discord แล้ว')}
          >
            <Icon name="external" size={14} />
            ส่ง{review ? 'ผลตรวจ' : 'แผน'}เข้า Discord อีกครั้ง
          </button>
        )}
        {canGenerate && (
          <button className="btn btn-primary btn-sm" disabled={busy} onClick={() => void run(generateWeekly)}>
            <Icon name="sparkles" size={14} />
            {busy ? 'กำลังทำ…' : plan ? 'เติมตัวที่ขาด' : 'สร้างแผน'}
          </button>
        )}
      </PageHeader>

      <div className="flex min-h-0 flex-1">
        <aside className="w-56 shrink-0 overflow-y-auto border-r border-line bg-panel p-2">
          {weeks.map((w) => (
            <button
              key={w.week}
              onClick={() => {
                setWeek(w.week);
                setError(null);
                setOk(null);
              }}
              aria-current={w.week === current}
              className={`mb-0.5 block w-full rounded-lg px-3 py-2.5 text-left transition-colors hover:bg-hover ${w.week === current ? 'bg-hover' : ''}`}
            >
              <span className="flex items-center gap-2 font-medium text-fg">
                {w.week}
                <span className={`badge ml-auto ${w.broken ? 'bg-bad/12 text-bad' : w.review ? 'bg-ok/12 text-ok' : w.plan ? 'bg-accent/15 text-accent' : 'bg-hover text-faint'}`}>
                  {w.broken ? 'ไฟล์เสีย' : w.review ? 'ตรวจแล้ว' : w.plan ? 'มีแผน' : 'ยังไม่มี'}
                </span>
              </span>
              <span className="block text-xs text-faint">{weekRange(w.week)}</span>
            </button>
          ))}
        </aside>

        <main className="min-w-0 flex-1 overflow-y-auto p-6">
          <div className="mx-auto max-w-3xl space-y-4">
            {info && <Note kind="warn">{info.disclaimer}</Note>}
            {info?.step && <Note kind="ok">{info.step}… ใช้เวลาหลายนาที เปลี่ยนไปหน้าอื่นก่อนได้</Note>}
            {(error ?? info?.lastError ?? broken) && (
              <Note kind="bad" onClose={error ? () => setError(null) : undefined}>
                {error ?? info?.lastError ?? broken}
              </Note>
            )}
            {ok && (
              <Note kind="ok" onClose={() => setOk(null)}>
                {ok}
              </Note>
            )}
            {info?.discord === 'invalid' && <Note kind="bad">DISCORD_WEBHOOK_URL ใน .env ผิดรูปแบบ จึงยังส่ง Discord ไม่ได้</Note>}

            {info && <Score info={info} />}

            {review && plan && (
              <section className="card space-y-3 p-5">
                <h2 className="text-[15px] font-semibold text-fg">ผลสัปดาห์นี้</h2>
                {review.lesson && <p className="text-[13px] leading-relaxed text-fg-2">{review.lesson}</p>}
                {review.results.length === 0 ? (
                  <p className="text-[13px] text-muted">แผนสัปดาห์นี้ไม่มีเงื่อนไขให้ตรวจ</p>
                ) : (
                  <ul className="space-y-2">
                    {review.results.map((r, k) => (
                      <li key={k} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px]">
                        <span className="w-20 font-medium text-fg">{r.symbol}</span>
                        <span className="text-muted">{r.scenario.direction === 'up' ? 'ฝั่งขึ้น' : 'ฝั่งลง'}</span>
                        <span className={`badge ${OUTCOME[r.outcome].cls}`}>{OUTCOME[r.outcome].label}</span>
                        {r.guess !== null && <span className="text-xs text-faint">ถ้าเดา มีโอกาสถึงเป้า {fmtPct(r.guess)}</span>}
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}

            {plan ? (
              <>
                <section className="card p-5">
                  <div className="mb-2 flex flex-wrap items-baseline gap-x-3">
                    <h2 className="text-[15px] font-semibold text-fg">ภาพรวม</h2>
                    <span className="text-xs text-faint">
                      สร้างเมื่อ {formatThaiTime(plan.createdAt)}
                      {plan.late && ' · สร้างช้า'}
                    </span>
                  </div>
                  <p className="text-[13px] leading-relaxed text-fg-2">{plan.overview ?? 'ภาพรวมของ AI ตรวจไม่ผ่าน จึงไม่แสดง ดูแผนแต่ละตัวด้านล่างได้'}</p>
                </section>
                {plan.symbols.map((s) => (
                  <SymbolCard key={s.symbol} plan={s} onOpenChart={onOpenChart} />
                ))}
              </>
            ) : (
              info && !broken && (
                <Empty icon="calendar" title={`ยังไม่มีแผนของ ${current ?? ''}`}>
                  {canGenerate
                    ? 'กด "สร้างแผน" ด้านบน แอปจะอัปเดตราคาแล้วให้ AI เขียน · ทองกับ forex ต้องเปิด MT5 ไว้ถึงจะได้ราคาใหม่'
                    : 'สัปดาห์นี้สร้างแผนไม่ได้แล้ว'}
                </Empty>
              )
            )}

            {missing.length > 0 && (
              <section className="card p-5">
                <h2 className="mb-2 text-[13px] font-semibold text-fg">ตัวที่ยังไม่มีแผน</h2>
                <ul className="space-y-1 text-xs leading-relaxed text-muted">
                  {missing.map(([s, why]) => (
                    <li key={s}>
                      <span className="font-medium text-fg-2">{s}</span> — {why}
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {plan && plan.terms.length > 0 && <Terms terms={plan.terms} onOpenLesson={onOpenLesson} />}
          </div>
        </main>
      </div>
    </div>
  );
}

function Score({ info }: { info: WeeklyOverview }) {
  const s = info.score;
  return (
    <section className="card grid grid-cols-3 gap-4 p-5">
      <Stat label="AI ถึงเป้า" value={s.hitRate === null ? '-' : fmtPct(s.hitRate)} sub="จากข้อที่เกิดเงื่อนไข" />
      <Stat label="ถ้าเดา" value={s.guessRate === null ? '-' : fmtPct(s.guessRate)} sub="สุ่มจุดเริ่มในอดีต กฎเดียวกัน" />
      <Stat label="นับไปแล้ว" value={`${s.counted} ข้อ`} sub={s.enough ? 'พอเริ่มเทียบได้' : `ข้อมูลยังน้อย (ต้อง ${info.minCounted} ข้อ)`} />
    </section>
  );
}

function SymbolCard({ plan: s, onOpenChart }: { plan: WeeklySymbolPlan; onOpenChart: (symbol: string, tf: Timeframe) => void }) {
  return (
    <section className="card p-5">
      <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1">
        <h2 className="text-[15px] font-semibold text-fg">{s.symbol}</h2>
        <span className="text-xs tabular-nums text-muted">
          ปิด {price(s.close, s.digits)} ({s.asOf})
        </span>
        {s.added && <span className="badge bg-hover text-muted">เพิ่มทีหลัง {formatThaiTime(s.createdAt, false)}</span>}
        <button className="btn btn-sm ml-auto" onClick={() => onOpenChart(s.symbol, 'D1')}>
          <Icon name="chart" size={14} />
          เปิดกราฟ
        </button>
      </div>
      <dl className="space-y-3 text-[13px] leading-relaxed">
        <Row title="กราฟบอกอะไร">{s.reading}</Row>
        <Row title="ดูจากอะไร">{s.why}</Row>
        <div>
          <dt className="mb-1.5 text-xs font-medium text-muted">ถ้าเกิดแบบนี้</dt>
          <dd className="grid gap-2 sm:grid-cols-2">
            {s.scenarios.map((x, k) => (
              <Scenario key={k} s={x} digits={s.digits} />
            ))}
            {s.scenarios.length === 0 && <span className="text-muted">ภาพยังไม่ชัด สัปดาห์นี้ไม่มีเงื่อนไขให้ติดตาม</span>}
          </dd>
        </div>
        <Row title="ต้องระวัง">{s.risk}</Row>
      </dl>
    </section>
  );
}

function Row({ title, children }: { title: string; children: string }) {
  return (
    <div>
      <dt className="text-xs font-medium text-muted">{title}</dt>
      <dd className="text-fg-2">{children}</dd>
    </div>
  );
}

function Scenario({ s, digits }: { s: WeeklyScenario; digits: number }) {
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

function Terms({ terms, onOpenLesson }: { terms: { word: string; meaning: string }[]; onOpenLesson: (lesson: LessonId) => void }) {
  const [open, setOpen] = useState<string | null>(null);
  const cur = terms.find((t) => t.word === open);
  const lesson = cur ? termLesson(cur.word) : null;
  return (
    <section className="card p-5">
      <h2 className="mb-2 text-[13px] font-semibold text-fg">ศัพท์ในแผนนี้ — กดดูความหมาย</h2>
      <div className="flex flex-wrap gap-1.5">
        {terms.map((t) => (
          <button key={t.word} className="chip" aria-pressed={t.word === open} onClick={() => setOpen(t.word === open ? null : t.word)}>
            {t.word}
          </button>
        ))}
      </div>
      {cur && <p className="mt-3 text-[13px] leading-relaxed text-fg-2">{cur.meaning}</p>}
      {lesson && (
        <button className="btn btn-sm mt-3" onClick={() => onOpenLesson(lesson)}>
          <Icon name="learn" size={14} />
          เรียนเรื่องนี้
        </button>
      )}
    </section>
  );
}
