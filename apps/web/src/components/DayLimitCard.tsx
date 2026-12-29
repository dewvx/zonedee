import { useEffect, useMemo, useState } from 'react';
import { dayLimitStatus, type DayLimit } from '@zonedee/core';
import type { JournalEntry } from '../api';
import { fmtR, formatThaiTime } from '../format';
import { loadDayLimit, saveDayLimit } from '../settings';
import { Note } from './ui';

/** วันนี้เข้าไปกี่ไม้ เสียไปเท่าไร และควรหยุดหรือยัง (docs/rules.md D27) — เตือนอย่างเดียว */
export function DayLimitCard({ entries }: { entries: readonly JournalEntry[] }) {
  const [limit, setLimit] = useState<DayLimit>(loadDayLimit);
  const [editing, setEditing] = useState(false);
  // เปิดหน้าค้างข้ามวันแล้วต้องเริ่มนับใหม่เอง
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);
  const s = useMemo(() => dayLimitStatus(entries, limit, Math.max(now, Date.now())), [entries, limit, now]);
  const update = (patch: Partial<DayLimit>) => {
    const next = { ...limit, ...patch };
    setLimit(next);
    saveDayLimit(next);
  };
  const field = (key: keyof DayLimit, label: string, step: number) => (
    <label className="block flex-1">
      <span className="label">{label}</span>
      <input
        type="number"
        min={0}
        max={100}
        step={step}
        value={limit[key]}
        onChange={(e) => Number.isFinite(e.target.valueAsNumber) && update({ [key]: Math.min(100, Math.max(0, e.target.valueAsNumber)) })}
        className="field tabular-nums"
      />
    </label>
  );
  const why = [s.lossHit && `ขาดทุนถึง ${limit.maxLossR}R แล้ว`, s.tradesHit && `เข้าครบ ${limit.maxTrades} ไม้แล้ว`].filter(Boolean).join(' และ');

  return (
    <div className="space-y-2">
      <div className="flex items-baseline gap-2 text-xs">
        <span className="font-medium text-fg-2">วันนี้</span>
        <span className="tabular-nums text-muted" title={`นับตั้งแต่ ${formatThaiTime(s.dayStart, false)} (ตลาดนิวยอร์กปิด) วันใหม่จึงเริ่มตี 4 หรือตี 5 ไม่ใช่เที่ยงคืน`}>
          {s.trades}
          {limit.maxTrades > 0 && `/${limit.maxTrades}`} ไม้ ·{' '}
          <span className={s.netR < 0 ? 'text-bear' : s.netR > 0 ? 'text-bull' : ''}>{fmtR(s.netR, 1)}</span>
          {limit.maxLossR > 0 && ` (หยุดที่ −${limit.maxLossR}R)`}
        </span>
        <button type="button" className="ml-auto text-accent hover:underline" aria-expanded={editing} onClick={() => setEditing(!editing)}>
          {editing ? 'เสร็จ' : 'ตั้งลิมิต'}
        </button>
      </div>
      {editing && (
        <div className="flex gap-3" title="ใส่ 0 = ปิดข้อนั้น">
          {field('maxLossR', 'ขาดทุนไม่เกิน (R)', 0.5)}
          {field('maxTrades', 'เข้าไม่เกิน (ไม้)', 1)}
        </div>
      )}
      {why && (
        <Note kind={s.lossHit ? 'bad' : 'warn'}>
          วันนี้{why} — พักก่อน พรุ่งนี้ค่อยดูใหม่
        </Note>
      )}
      {s.unknownR > 0 && <p className="text-xs text-warn">มี {s.unknownR} ไม้ที่ปิดแล้วแต่ไม่มี R (ใส่ราคาเข้า SL และราคาออกให้ครบ) ยอดนี้จึงอาจขาดไป</p>}
    </div>
  );
}
