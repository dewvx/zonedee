import { useMemo, useState } from 'react';
import { LEARN, expectancyR, simulateStreak, streakOdds, type StreakRun } from '@zonedee/core';
import { recordLearnAnswer, type LessonState } from '../api';
import { Note, Stat } from '../components/ui';

const W = 600;
const H = 180;

/** บท 8: ลองปรับโอกาสชนะ กำไร และความเสี่ยงต่อไม้ แล้วดูผล 100 ไม้ — ไม่มีถูกผิด */
export function StreakLab({ state, onStates }: { state?: LessonState; onStates: (s: LessonState[]) => void }) {
  const [winPct, setWin] = useState(40);
  const [rr, setRr] = useState(2);
  const [riskPct, setRisk] = useState(2);
  const [run, setRun] = useState<{ r: StreakRun; key: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const key = `ชนะ ${winPct}% ได้ ${rr}R เสี่ยง ${riskPct}%`;
  const odds = useMemo(() => (run ? streakOdds({ winPct, rr, riskPct }) : null), [run, winPct, rr, riskPct]);
  const exp = expectancyR(winPct, rr);
  const current = run?.key === key ? run.r : null;

  const go = () => {
    setRun({ r: simulateStreak({ winPct, rr, riskPct, seed: Math.floor(Math.random() * 2 ** 31) }), key });
    recordLearnAnswer({ lesson: 'streak', correct: true, detail: key })
      .then(onStates)
      .catch((e: Error) => setError(e.message));
  };

  const max = current ? Math.max(120, ...current.equity) : 1;
  const x = (i: number) => (i / 100) * W;
  const y = (v: number) => H - (v / max) * (H - 10);
  const sliders = [
    ['win', 'โอกาสชนะ', `${winPct}%`, winPct, setWin, 10, 90, 5],
    ['rr', 'ชนะได้กี่ R', `${rr}R`, rr, setRr, 0.2, 5, 0.2],
    ['risk', 'เสี่ยงต่อไม้', `${riskPct}% ของทุน`, riskPct, setRisk, 1, 25, 1],
  ] as const;

  return (
    <div className="space-y-4">
      <p className="text-[13px] leading-relaxed text-muted">
        ลองอย่างน้อย {LEARN.streakRuns} แบบ ({Math.min(state?.count ?? 0, LEARN.streakRuns)}/{LEARN.streakRuns}) แนะนำให้ลองเพิ่มความเสี่ยงต่อไม้โดยไม่แตะค่าอื่น
      </p>
      <div className="grid gap-4 sm:grid-cols-3">
        {sliders.map(([id, label, text, v, set, min, maxV, step]) => (
          <label key={id} className="block text-[13px]">
            <span className="flex justify-between text-muted">
              {label} <span className="font-medium tabular-nums text-fg">{text}</span>
            </span>
            <input type="range" className="mt-1 w-full accent-accent" min={min} max={maxV} step={step} value={v} onChange={(e) => set(Number(e.target.valueAsNumber.toFixed(1)))} />
          </label>
        ))}
      </div>
      <div className="flex items-center gap-3">
        <button className="btn btn-primary" onClick={go}>
          ลอง 100 ไม้
        </button>
        <span className="text-[13px] text-muted">
          เฉลี่ยต่อไม้ก่อนหักต้นทุน{' '}
          <span className={`font-medium tabular-nums ${exp > 0 ? 'text-bull' : 'text-bear'}`}>
            {exp > 0 ? '+' : ''}
            {exp.toFixed(2)}R
          </span>
        </span>
      </div>
      {error && <Note kind="bad">{error}</Note>}
      {current && odds ? (
        <>
          <svg viewBox={`0 0 ${W} ${H}`} className="w-full rounded-lg border border-line bg-field" role="img" aria-label={`เงินจาก 100 เหลือ ${current.final.toFixed(0)} หลัง 100 ไม้`}>
            <line x1={0} x2={W} y1={y(100)} y2={y(100)} stroke="var(--c-muted)" strokeDasharray="4 4" />
            <text x={6} y={y(100) - 5} fontSize={11} fill="var(--c-muted)">
              ทุนเริ่มต้น 100
            </text>
            <polyline fill="none" stroke="var(--c-accent)" strokeWidth={2} points={current.equity.map((v, i) => `${x(i)},${y(v)}`).join(' ')} />
          </svg>
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <Stat label="เงินเหลือ (จาก 100)" value={current.final.toFixed(0)} tone={current.final >= 100 ? 'up' : 'down'} />
            <Stat label="แพ้ติดกันสูงสุด" value={`${current.longestLoss} ไม้`} sub={`ปกติราว ${odds.typicalLongestLoss} ไม้`} />
            <Stat label="เงินเคยลดลงจากจุดสูงสุด" value={`${current.maxDrawdownPct.toFixed(0)}%`} />
            <Stat label="โอกาสเงินเคยหายครึ่งหนึ่ง" value={`${odds.halfLostPct.toFixed(0)}%`} sub="จากการลอง 500 รอบ" />
          </div>
        </>
      ) : (
        <p className="rounded-lg border border-line py-14 text-center text-[13px] text-muted">{run ? 'เปลี่ยนค่าแล้ว กดลองอีกครั้ง' : 'กด "ลอง 100 ไม้" เพื่อดูว่าเงินจะเป็นยังไง'}</p>
      )}
    </div>
  );
}
