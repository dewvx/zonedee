import type { Currency, WatchInput, WatchRow } from '../api';
import { roundCost, usd } from '../money';

const KIND = { total: 'ตัวเลขที่กรอกเหมือนเงินที่ลงไปทั้งหมด', decimal: 'จุดทศนิยมน่าจะเลื่อน' } as const;
const SHORT = { total: 'ถ้ากรอกยอดรวม', decimal: 'ถ้าจุดทศนิยมเลื่อน' } as const;
const p = (v: number) => usd(v).replace(/\.00$/, '');

/** สิ่งที่ต้องให้เจ้าของพอร์ตตรวจ — แอปเสนอค่า แต่ไม่แก้ให้เอง */
export function WatchIssues({ rows, busy, onFix, onEdit }: { rows: WatchRow[]; busy: boolean; onFix: (id: number, patch: WatchInput) => void; onEdit: (id: number) => void }) {
  const costs = rows.filter((r) => r.costIssue);
  const units = rows.filter((r) => r.dcaMonthly !== null && r.dcaCurrency === null);
  if (costs.length + units.length === 0) return null;
  return (
    <section className="card divide-y divide-line" aria-label="ตัวเลขที่ต้องตรวจ">
      <h2 className="px-5 py-3 text-[13px] font-semibold text-warn">ช่วยตรวจตัวเลขเหล่านี้ก่อน กำไรและยอดซื้อถึงจะถูก</h2>
      {costs.map((r) => {
        const i = r.costIssue!;
        return (
          <div key={`c${r.id}`} className="space-y-2 px-5 py-3.5">
            <p className="text-[13px] leading-relaxed text-fg-2">
              <span className="font-semibold text-fg">{r.symbol}</span> ต้นทุนเฉลี่ย {usd(r.avgCost)} ต่อหุ้น อยู่นอกช่วงราคา {i.years === 5 ? '5 ปีล่าสุด' : '1 ปีก่อนวันที่กรอก'} ({p(i.low)}–{p(i.high)})
              {i.suggestions.length === 0 && ' แอปเดาไม่ได้ว่าควรเป็นเท่าไร ลองดูในแอป Dime แล้วกรอกใหม่'}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              {i.suggestions.map((s) => (
                // เดาได้ค่าเดียวถึงเน้นปุ่ม ถ้าเป็นได้หลายแบบให้เลือกเอง
                <button key={`${s.kind}${s.perShare}`} className={`btn btn-sm ${i.suggestions.length === 1 ? 'btn-primary' : ''}`} disabled={busy} onClick={() => onFix(r.id, { avgCost: roundCost(s.perShare) })}>
                  แก้เป็น {usd(s.perShare)} ต่อหุ้น{i.suggestions.length > 1 && ` (${SHORT[s.kind]})`}
                </button>
              ))}
              <button className="btn btn-sm" disabled={busy} onClick={() => onEdit(r.id)}>
                กรอกใหม่
              </button>
              <button className="btn btn-sm btn-ghost" disabled={busy} onClick={() => onFix(r.id, { costConfirmed: r.avgCost })}>
                ถูกแล้ว
              </button>
              {i.suggestions.length === 1 && <span className="text-xs text-muted">{KIND[i.suggestions[0]!.kind]}</span>}
            </div>
          </div>
        );
      })}
      {units.map((r) => (
        <div key={`u${r.id}`} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-5 py-3.5">
          <p className="text-[13px] text-fg-2">
            <span className="font-semibold text-fg">{r.symbol}</span> ซื้อเพิ่มเดือนละ {r.dcaMonthly!.toLocaleString('en-US')} นี้เป็นบาทหรือดอลลาร์
          </p>
          {(
            [
              ['THB', 'บาท'],
              ['USD', 'ดอลลาร์'],
            ] as [Currency, string][]
          ).map(([c, label]) => (
            <button key={c} className="btn btn-sm" disabled={busy} onClick={() => onFix(r.id, { dcaCurrency: c })}>
              {label}
            </button>
          ))}
        </div>
      ))}
    </section>
  );
}
