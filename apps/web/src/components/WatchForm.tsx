import { useState, type ReactNode } from 'react';
import type { Currency, WatchInput, WatchRow } from '../api';
import { money, other, roundCost, toUsd, usd } from '../money';
import { Icon } from './Icon';
import { Field } from './ui';

export function NumInput({ value, onChange, placeholder, label }: { value: number | null; onChange: (v: number | null) => void; placeholder?: string; label?: string }) {
  return (
    <input
      type="number"
      min={0}
      step="any"
      placeholder={placeholder}
      aria-label={label}
      value={value ?? ''}
      onChange={(e) => onChange(e.target.value === '' ? null : e.target.valueAsNumber)}
      className="field tabular-nums"
    />
  );
}

export function Choice<T extends string>({ label, value, options, onChange }: { label: string; value: T | null; options: readonly (readonly [T, string])[]; onChange: (v: T) => void }) {
  return (
    <div className="seg flex text-xs" role="group" aria-label={label}>
      {options.map(([id, text]) => (
        <button key={id} type="button" className="flex-1 whitespace-nowrap" aria-pressed={value === id} onClick={() => onChange(id)}>
          {text}
        </button>
      ))}
    </div>
  );
}
const CURRENCY = [
  ['THB', 'บาท'],
  ['USD', 'ดอลลาร์'],
] as const;

interface Props {
  /** ไม่ส่ง = เพิ่มหุ้นใหม่ */
  row?: WatchRow;
  /** 1 ดอลลาร์ = กี่บาท */
  rate: number | null;
  busy: boolean;
  onSave: (input: WatchInput) => Promise<boolean>;
  onCancel?: () => void;
}

/** ฟอร์มเพิ่ม/แก้หุ้น — กรอกเป็นบาทหรือเป็นยอดรวมได้ แต่บันทึกต้นทุนเป็นดอลลาร์ต่อหุ้นเสมอ และบอกค่าที่จะบันทึกก่อน */
export function WatchForm({ row, rate, busy, onSave, onCancel }: Props) {
  const [symbol, setSymbol] = useState('');
  const [shares, setShares] = useState<number | null>(row?.shares ?? null);
  const [cost, setCost] = useState<number | null>(row?.avgCost ?? null);
  const [costKind, setCostKind] = useState<'share' | 'total'>(row?.avgCost != null ? 'share' : 'total');
  const [costCur, setCostCur] = useState<Currency>(row?.avgCost != null ? 'USD' : 'THB');
  const [dca, setDca] = useState<number | null>(row?.dcaMonthly ?? null);
  const [dcaCur, setDcaCur] = useState<Currency | null>(row?.dcaMonthly != null ? row.dcaCurrency : 'THB');
  const [target, setTarget] = useState<number | null>(row?.targetPct ?? null);
  const [note, setNote] = useState(row?.note ?? '');

  const costUsd = cost === null ? null : toUsd(cost, costCur, rate);
  const perShare = costUsd === null ? null : costKind === 'share' ? costUsd : shares ? costUsd / shares : null;
  const untouched = row !== undefined && cost === row.avgCost && costKind === 'share' && costCur === 'USD';
  const costHint: ReactNode =
    cost === null
      ? 'ดูจากหน้าหุ้นที่ถือในแอป Dime'
      : costUsd === null
        ? 'ยังไม่มีอัตราแลกเงิน ใส่ด้านล่างของหน้าก่อน หรือกรอกเป็นดอลลาร์'
        : perShare === null
          ? 'ใส่จำนวนหุ้นก่อน แอปจะหารให้'
          : untouched
            ? null
            : `บันทึกเป็น ${usd(perShare)} ต่อหุ้น${costCur === 'THB' ? ' (แปลงด้วยอัตราวันนี้ ถ้ารู้ยอดดอลลาร์จะตรงกว่า)' : ''}`;
  const costBad = cost !== null && perShare === null;
  const dcaBad = dca !== null && dcaCur === null;

  const save = async () => {
    const ok = await onSave({
      ...(row ? {} : { symbol }),
      shares,
      avgCost: untouched ? row.avgCost : perShare === null ? null : roundCost(perShare),
      dcaMonthly: dca,
      dcaCurrency: dca === null ? null : dcaCur,
      targetPct: target,
      note,
    });
    if (ok && !row) {
      setSymbol('');
      for (const f of [setShares, setCost, setDca, setTarget]) f(null);
      setNote('');
    }
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
      className="card space-y-4 p-5"
      aria-label={row ? `แก้ ${row.symbol}` : 'เพิ่มหุ้น'}
    >
      {row && <h2 className="text-[13px] font-semibold text-fg">แก้ {row.symbol}</h2>}
      <div className="grid grid-cols-1 items-start gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="space-y-3">
          {!row && (
            <Field label="ticker (เช่น VOO, NVDA)">
              <input value={symbol} onChange={(e) => setSymbol(e.target.value.toUpperCase())} className="field" />
            </Field>
          )}
          <Field label="จำนวนหุ้นที่ถือ">
            <NumInput value={shares} onChange={setShares} placeholder="ไม่ใส่ = แค่ติดตาม" />
          </Field>
        </div>
        <div className="space-y-2">
          <Field label="ต้นทุน">
            <NumInput value={cost} onChange={setCost} />
          </Field>
          <Choice label="ต้นทุนนี้คือ" value={costKind} onChange={setCostKind} options={[['total', 'ลงไปทั้งหมด'], ['share', 'เฉลี่ยต่อหุ้น']]} />
          <Choice label="หน่วยของต้นทุน" value={costCur} onChange={setCostCur} options={CURRENCY} />
          {costHint && <p className={`text-xs leading-relaxed ${costBad ? 'text-warn' : 'text-muted'}`}>{costHint}</p>}
        </div>
        <div className="space-y-2">
          <Field label="ซื้อเพิ่มเดือนละ (DCA)">
            <NumInput value={dca} onChange={setDca} />
          </Field>
          <Choice label="หน่วยของยอดต่อเดือน" value={dcaCur} onChange={setDcaCur} options={CURRENCY} />
          {dcaBad ? <p className="text-xs text-warn">เลือกก่อนว่าเป็นบาทหรือดอลลาร์</p> : dca !== null && other(dca, dcaCur!, rate) && <p className="text-xs text-muted">{money(dca, dcaCur!)} ≈ {other(dca, dcaCur!, rate)}</p>}
        </div>
        <div className="space-y-3">
          <Field label="เป้า % ในพอร์ต">
            <NumInput value={target} onChange={setTarget} placeholder="เช่น 40" />
          </Field>
          <Field label="โน้ต">
            <input value={note} onChange={(e) => setNote(e.target.value)} className="field" />
          </Field>
        </div>
      </div>
      <div className="flex justify-end gap-2">
        {onCancel && (
          <button type="button" className="btn btn-ghost" onClick={onCancel}>
            ยกเลิก
          </button>
        )}
        <button type="submit" disabled={busy || (!row && !symbol) || costBad || dcaBad} className="btn btn-primary">
          {!row && <Icon name="plus" size={14} />}
          {busy ? 'กำลังบันทึก…' : row ? 'บันทึก' : 'เพิ่มหุ้น'}
        </button>
      </div>
    </form>
  );
}
