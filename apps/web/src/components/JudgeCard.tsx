import { JUDGE_CHECKS } from '@zonedee/core';
import type { JudgeCardData } from '../api';
import { fmtR, formatThaiTime } from '../format';
import { Icon } from './Icon';

/** เครื่องหมายมีคำกำกับเสมอ ไม่ให้พึ่งสีอย่างเดียว */
const VIEW = {
  for: { mark: '✓', text: 'หนุน', cls: 'text-ok' },
  against: { mark: '✕', text: 'ค้าน', cls: 'text-bad' },
  unclear: { mark: '?', text: 'ไม่ชัด', cls: 'text-muted' },
} as const;

interface Props {
  card: JudgeCardData;
  digits: number;
  onChart?: () => void;
  onPrompt: () => void;
}

/** ไม้หนึ่งไม้ที่ AI ตรวจ — ชื่อคู่และราคาจริงแอปใส่ให้ทีหลัง AI ไม่เห็น */
export function JudgeCard({ card: c, digits, onChart, onPrompt }: Props) {
  const a = c.answer;
  const p = (v: number) => v.toFixed(digits);
  return (
    <li className="card p-4">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="font-semibold text-fg">{c.symbol} H1</span>
        <span className="text-[13px] text-fg-2">{c.strategyName}</span>
        <span className={`badge ${c.direction === 'long' ? 'bg-bull/12 text-bull' : 'bg-bear/12 text-bear'}`}>{c.direction === 'long' ? 'ซื้อ' : 'ขาย'}</span>
        <span className="text-xs text-faint">{formatThaiTime(c.time)}</span>
        <span className="ml-auto text-[13px] font-semibold text-fg">
          {a ? (
            <>
              AI: {a.decision === 'enter' ? 'เข้า' : 'ข้าม'} <span className="font-normal text-muted">มั่นใจ {Math.round(a.confidence)}</span>
            </>
          ) : (
            <span className="text-warn">ใช้ไม่ได้ (ไม่นับ)</span>
          )}
        </span>
      </div>
      <div className="mt-1 text-xs tabular-nums text-muted">
        {c.entryType === 'limit' ? 'ตั้งรอที่' : 'เข้าราว'} {p(c.entry)} · SL {p(c.sl)} · เป้า {p(c.tp)}
      </div>

      {a ? (
        <>
          <ul className="mt-3 grid gap-x-6 gap-y-1.5 text-[13px] leading-relaxed lg:grid-cols-2">
            {JUDGE_CHECKS.map((k) => {
              const x = a.checks[k.id];
              const v = VIEW[x.view];
              return (
                <li key={k.id} className="flex gap-2">
                  <span className={`w-14 shrink-0 font-medium ${v.cls}`}>
                    {v.mark} {v.text}
                  </span>
                  <span className="min-w-0 text-fg-2">
                    <span className="font-medium text-fg">{k.label}</span> {x.note}
                  </span>
                </li>
              );
            })}
          </ul>
          <p className="mt-3 text-[13px] leading-relaxed text-fg-2">
            <span className="font-medium text-fg">เหตุผลหลัก</span> {a.mainReason}
          </p>
          <p className="mt-1 text-[13px] leading-relaxed text-fg-2">
            <span className="font-medium text-fg">ข้อค้านที่แรงที่สุด</span> {a.strongestAgainst}
          </p>
        </>
      ) : (
        <ul className="mt-3 space-y-0.5 text-[13px] text-warn">
          {c.errors.map((e) => (
            <li key={e}>{e}</li>
          ))}
        </ul>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-line pt-3 text-[13px]">
        {c.result && (
          <span className="mr-2 text-muted">
            ผลจริง <span className={`font-semibold tabular-nums ${c.result.r > 0 ? 'text-bull' : 'text-bear'}`}>{fmtR(c.result.r)}</span>
          </span>
        )}
        {onChart && (
          <button onClick={onChart} className="btn btn-sm">
            <Icon name="chart" size={14} />
            ดูกราฟ
          </button>
        )}
        <button onClick={onPrompt} className="btn btn-sm btn-ghost">
          AI เห็นอะไร
        </button>
      </div>
    </li>
  );
}
