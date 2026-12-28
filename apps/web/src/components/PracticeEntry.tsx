import { useEffect, useState } from 'react';
import { PRACTICE, PRACTICE_REASONS, practiceMarket, type LessonId, type PracticeDecision, type PracticeMarket, type PracticeRecord } from '@zonedee/core';
import type { JournalEntry } from '../api';
import { fmtR, formatThaiTime } from '../format';
import { Icon } from './Icon';

const TREND_TH = { up: 'ขาขึ้น', down: 'ขาลง', side: 'ไม่มีทิศ' } as const;
const EXIT_TH = { tp: 'ถึงเป้า', sl: 'โดนจุดผิดทาง', time: 'หมดเวลา', eod: 'ครบเวลาที่ให้ถือแล้วยังไม่จบ' } as const;

const DECISION_TH = { long: 'ซื้อ', short: 'ขาย', skip: 'ไม่เทรด' } as const;
export const decisionText = (d: PracticeDecision, market: PracticeMarket) => (d === 'skip' && market === 'stock' ? 'ไม่ซื้อ' : DECISION_TH[d]);

/** ขายได้แย่กว่าจุดผิดทาง เพราะราคาเปิดกระโดดข้าม (ก่อนหักต้นทุนเสียเกิน 1R) */
const GAP_R = -1.02;

function trendText(p: PracticeRecord): string {
  const t = p.facts?.trend ?? null;
  if (t === null) return 'ยอดและก้นตอนนั้นยังไม่ชัดว่าเป็นทิศไหน';
  if (t === 'side') return 'ตอนนั้นยอดและก้นไม่มีทิศ';
  return `ตอนนั้นยอดและก้นเป็น${TREND_TH[t]} ไม้นี้${(t === 'up') === (p.decision === 'long') ? 'ไปทางเดียวกัน' : 'สวนทาง'}`;
}

/** ผลและข้อเท็จจริงของไม้ฝึก — เล่าอย่างเดียว ไม่ตัดสินว่าถูกหรือผิด */
export function PracticeOutcome({ practice: p }: { practice: PracticeRecord }) {
  if (p.decision === 'skip') return <p className="text-[13px] text-fg-2">ข้อนี้คุณเลือก{decisionText('skip', practiceMarket(p))} แอปเก็บเหตุผลไว้ให้ และไม่นับเป็นไม้</p>;
  if (p.r === null) return <p className="text-[13px] text-fg-2">ราคาเปิดแท่งถัดไปกระโดดข้ามเส้นที่วางไว้ จึงไม่ได้เข้า และไม่นับเป็นไม้</p>;
  const slAtr = p.facts?.slAtr ?? null;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className={`text-2xl font-semibold tabular-nums ${p.r > 0 ? 'text-bull' : 'text-bear'}`}>{fmtR(p.r)}</span>
        <span className="text-[13px] text-fg-2">{p.exitReason && EXIT_TH[p.exitReason]}</span>
        <span className="text-xs text-muted">หักต้นทุนแล้ว{p.costR !== null && ` (ต้นทุน ${p.costR.toFixed(2)}R)`}</span>
      </div>
      <ul className="list-disc space-y-1 pl-4 text-[13px] leading-relaxed text-fg-2">
        <li>{trendText(p)}</li>
        {p.exitReason === 'sl' && p.r + (p.costR ?? 0) < GAP_R && <li>ราคาเปิดกระโดดข้ามจุดผิดทาง จึงขายได้แย่กว่าที่วางไว้และเสียเกิน 1R ของจริงก็เกิดแบบนี้ได้</li>}
        {slAtr !== null && (
          <li>
            จุดผิดทางห่าง {slAtr.toFixed(1)} เท่าของการแกว่งปกติ (ATR)
            {slAtr < PRACTICE.narrowSlAtr && ' แคบแบบนี้โดนได้ง่ายแม้คิดถูกทาง'}
          </li>
        )}
        {p.facts && <li>ถ้าถึงเป้าได้ {p.facts.reward.toFixed(1)} ส่วน ถ้าผิดเสีย 1 ส่วน</li>}
      </ul>
      <p className="text-xs text-faint">ไม้เดียวบอกไม่ได้ว่าตัดสินใจดีหรือไม่ ดูผลรวมหลายสิบไม้</p>
    </div>
  );
}

/** รายละเอียดไม้ฝึกในหน้า Journal — ราคาและผลแก้ไม่ได้ แก้ได้แค่บทเรียน */
export function PracticeEntry({
  entry,
  digits,
  onSave,
  onDelete,
  onPreview,
  onOpenLesson,
  onDirty,
}: {
  entry: JournalEntry;
  digits: number;
  onSave: (lesson: string) => Promise<void>;
  onDelete: () => void;
  onPreview: (() => void) | null;
  onOpenLesson?: (lesson: LessonId) => void;
  onDirty: (dirty: boolean) => void;
}) {
  const [lesson, setLesson] = useState(entry.lesson);
  const [saving, setSaving] = useState(false);
  useEffect(() => setLesson(entry.lesson), [entry.id, entry.lesson]);
  const p = entry.practice!;
  const f = (v: number | null) => (v === null ? '-' : v.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits }));
  const reasons = PRACTICE_REASONS[p.decision === 'skip' ? 'skip' : 'enter'].filter((r) => p.reasons.includes(r.id));
  const note = entry.setup.split('\n').slice(1).join('\n');
  const dirty = lesson !== entry.lesson;
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-lg font-semibold text-fg">
          {entry.symbol} {entry.tf} — {decisionText(p.decision, practiceMarket(p))}
        </h2>
        <span className="badge bg-accent/15 text-accent">ไม้ฝึก</span>
        <span className="text-xs text-faint">ฝึกเมื่อ {formatThaiTime(entry.createdAt)}</span>
        <div className="ml-auto flex gap-2">
          {onPreview && (
            <button onClick={onPreview} className="btn btn-sm">
              <Icon name="chart" size={14} />
              ดูบนกราฟ
            </button>
          )}
          <button onClick={onDelete} className="btn btn-sm btn-danger">
            ลบ
          </button>
        </div>
      </div>
      <section className="card p-5">
        <PracticeOutcome practice={p} />
      </section>
      <section className="card space-y-3 p-5">
        <h3 className="text-[13px] font-semibold text-fg">ตอนนั้นคิดอะไร</h3>
        <div className="flex flex-wrap gap-1.5">
          {reasons.map((r) =>
            r.lesson && onOpenLesson ? (
              <button key={r.id} className="chip" onClick={() => onOpenLesson(r.lesson!)} title="เปิดบทเรียน">
                {r.label}
                <Icon name="learn" size={12} />
              </button>
            ) : (
              <span key={r.id} className="chip">
                {r.label}
              </span>
            ),
          )}
        </div>
        {note && <p className="whitespace-pre-wrap text-[13px] leading-relaxed text-fg-2">{note}</p>}
        {p.decision !== 'skip' && (
          <dl className="grid grid-cols-2 gap-x-6 gap-y-2 text-[13px] sm:grid-cols-4">
            {(
              [
                ['เข้าจริง', f(entry.entryPrice)],
                ['ผิดทาง (SL)', f(entry.sl)],
                ['เป้า (TP)', f(entry.tp)],
                ['ออก', f(entry.exitPrice)],
              ] as const
            ).map(([label, v]) => (
              <div key={label}>
                <dt className="text-xs text-muted">{label}</dt>
                <dd className="font-medium tabular-nums text-fg">{v}</dd>
              </div>
            ))}
          </dl>
        )}
      </section>
      <section className="card p-5">
        <label className="block">
          <span className="label">ได้เรียนอะไรจากข้อนี้</span>
          <textarea
            rows={3}
            className="field"
            value={lesson}
            onChange={(e) => {
              setLesson(e.target.value);
              onDirty(e.target.value !== entry.lesson);
            }}
          />
        </label>
        <button
          className="btn btn-primary btn-sm mt-3"
          disabled={!dirty || saving}
          onClick={() => {
            setSaving(true);
            void onSave(lesson).finally(() => setSaving(false));
          }}
        >
          {saving ? 'กำลังบันทึก…' : dirty ? 'บันทึก' : 'บันทึกแล้ว'}
        </button>
      </section>
    </div>
  );
}
