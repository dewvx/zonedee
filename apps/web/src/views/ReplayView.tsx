import { useState } from 'react';
import type { LessonId } from '@zonedee/core';
import PracticeView from './PracticeView';
import QuickReplay from './QuickReplay';

type Mode = 'steps' | 'quick';
const KEY = 'zonedee:replay-mode';
const load = (): Mode => {
  try {
    return localStorage.getItem(KEY) === 'quick' ? 'quick' : 'steps';
  } catch {
    return 'steps';
  }
};
export const rememberReplayMode = (m: Mode) => {
  try {
    localStorage.setItem(KEY, m);
  } catch {
    /* ไม่เป็นไร */
  }
};

/** หน้า Replay: ฝึกเป็นขั้น (คิดเอง คิดต้นทุน เก็บลง Journal) หรือแบบเร็ว (ของเดิม) */
export default function ReplayView({ onOpenLesson, onOpenJournal }: { onOpenLesson: (lesson: LessonId) => void; onOpenJournal: () => void }) {
  const [mode, setMode] = useState<Mode>(load);
  const change = (m: Mode) => {
    setMode(m);
    rememberReplayMode(m);
  };
  const modeSwitch = (
    <div className="seg flex w-full" role="group" aria-label="โหมดฝึก">
      <button type="button" className="flex-1" aria-pressed={mode === 'steps'} onClick={() => change('steps')}>
        ฝึกเป็นขั้น
      </button>
      <button type="button" className="flex-1" aria-pressed={mode === 'quick'} onClick={() => change('quick')}>
        แบบเร็ว
      </button>
    </div>
  );
  return mode === 'steps' ? <PracticeView modeSwitch={modeSwitch} onOpenLesson={onOpenLesson} onOpenJournal={onOpenJournal} /> : <QuickReplay modeSwitch={modeSwitch} />;
}
