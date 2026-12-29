import { useState } from 'react';
import type { Timeframe } from '@zonedee/core';
import JudgeView from './JudgeView';
import StrategyTest from './StrategyTest';

type Mode = 'strategy' | 'judge';
const KEY = 'zonedee:backtest-mode';
const load = (): Mode => {
  try {
    return localStorage.getItem(KEY) === 'judge' ? 'judge' : 'strategy';
  } catch {
    return 'strategy';
  }
};

/** หน้า Backtest: ทดสอบท่ากับอดีต หรือให้ AI ตรวจไม้บนกระดาษ */
export default function BacktestView({ onOpenChart }: { onOpenChart?: (symbol: string, tf: Timeframe) => void }) {
  const [mode, setMode] = useState<Mode>(load);
  const change = (m: Mode) => {
    setMode(m);
    try {
      localStorage.setItem(KEY, m);
    } catch {
      /* ไม่เป็นไร */
    }
  };
  const modeSwitch = (
    <div className="seg flex w-full" role="group" aria-label="โหมดของหน้า Backtest">
      <button type="button" className="flex-1" aria-pressed={mode === 'strategy'} onClick={() => change('strategy')}>
        ทดสอบท่า
      </button>
      <button type="button" className="flex-1" aria-pressed={mode === 'judge'} onClick={() => change('judge')}>
        AI ตรวจไม้
      </button>
    </div>
  );
  return mode === 'strategy' ? <StrategyTest modeSwitch={modeSwitch} onOpenChart={onOpenChart} /> : <JudgeView modeSwitch={modeSwitch} />;
}
