import type { ReactNode } from 'react';
import { TODAY, type LessonId, type TodayItem } from '@zonedee/core';
import type { TodayResponse } from '../api';
import { Icon } from '../components/Icon';
import { Note } from '../components/ui';
import { formatThaiTime } from '../format';
import { LESSONS } from './lessons';
import { itemsOf } from './today';

const title = (id: LessonId) => LESSONS.find((l) => l.id === id)?.title ?? id;
const lessonName = (id: LessonId) => `บท ${LESSONS.findIndex((l) => l.id === id) + 1} ${title(id)}`;
const MARKET = { forex: 'ทอง/ค่าเงิน', stock: 'หุ้น' } as const;

interface Props {
  today: TodayResponse;
  onLesson: (id: LessonId) => void;
  onReview: () => void;
  onPractice: () => void;
  onWeekly: () => void;
}

/** หน้าแรกของเมนูเรียนรู้: วันนี้ทำอะไร และอยู่ตรงไหนของทาง — แนะนำอย่างเดียว ไม่ล็อกอะไร */
export function TodayPanel({ today: t, onLesson, onReview, onPractice, onWeekly }: Props) {
  const items = itemsOf(t);
  const done = items.every((i) => i.done >= i.goal);
  const next = t.basics.next;
  const TASK: Record<TodayItem['id'], { title: string; sub: string; button: string; go: () => void }> = {
    questions: { title: `ทำโจทย์ ${TODAY.questions} ข้อ`, sub: next ? lessonName(next) : '', button: t.today.questions > 0 ? 'ทำต่อ' : 'เริ่ม', go: () => next && onLesson(next) },
    practice: { title: `ฝึกตัดสินใจ ${TODAY.practice} ข้อ`, sub: 'เลือก "ไม่เทรด" ก็นับ', button: 'ไปฝึก', go: onPractice },
    review: { title: `ทบทวน ${TODAY.review} ข้อ`, sub: 'แอปเลือกบทที่ผิดบ่อยหรือไม่ได้ฝึกนาน', button: 'ทบทวน', go: onReview },
    plan: { title: 'อ่านแผนสัปดาห์นี้', sub: 'ดูว่า AI อ่านกราฟว่าอย่างไร ไม่ใช่คำสั่งให้ซื้อขาย', button: 'เปิดแผน', go: onWeekly },
  };
  const { backup: b } = t;

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-lg font-semibold text-fg">วันนี้</h2>
        <p className="text-[13px] text-muted">
          {new Date(`${t.day}T00:00:00Z`).toLocaleDateString('th-TH', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' })}
        </p>
      </header>

      {b?.error && <Note kind="bad">สำรองข้อมูลของคุณไม่สำเร็จ: {b.error}</Note>}
      {b?.warning && <Note kind="warn">{b.warning}</Note>}

      <section className="card divide-y divide-line" aria-label="รายการวันนี้">
        {items.map((i, k) => {
          const task = TASK[i.id];
          const ok = i.done >= i.goal;
          return (
            <div key={i.id} className="flex items-center gap-4 px-5 py-4">
              <span
                className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full ${ok ? 'bg-ok/15 text-ok' : 'border border-line text-transparent'}`}
                aria-label={ok ? 'ครบแล้ว' : 'ยังไม่ครบ'}
              >
                <Icon name="check" size={14} />
              </span>
              <div className="min-w-0 flex-1">
                <p className={`text-[14px] font-medium ${ok ? 'text-muted' : 'text-fg'}`}>{task.title}</p>
                <p className="text-xs text-muted">{task.sub}</p>
                {i.goal > 1 && (
                  <div className="mt-2 flex items-center gap-2">
                    <span className="h-1.5 w-40 max-w-full overflow-hidden rounded-full bg-line">
                      <span className="block h-full rounded-full bg-accent" style={{ width: `${(i.done / i.goal) * 100}%` }} />
                    </span>
                    <span className="text-xs tabular-nums text-muted">
                      {i.done} จาก {i.goal}
                    </span>
                  </div>
                )}
              </div>
              <button className={`btn ${!ok && items.findIndex((x) => x.done < x.goal) === k ? 'btn-primary' : ''}`} onClick={task.go}>
                {ok ? 'ทำอีก' : task.button}
              </button>
            </div>
          );
        })}
        {done && <p className="px-5 py-3 text-[13px] text-ok">ครบแล้ว พอแค่นี้ก็ได้ พรุ่งนี้ค่อยมาใหม่</p>}
      </section>

      <section>
        <h3 className="mb-2.5 text-[13px] font-semibold text-fg">ทางของคุณ</h3>
        <ol className="card divide-y divide-line">
          <Stage n={1} at={t.stage} title="พื้นฐาน" count={`พร้อม ${t.basics.ready} จาก ${t.basics.total} บท`}>
            อ่านกราฟให้ออก และรู้ว่าแต่ละไม้เสียได้เท่าไร
          </Stage>
          <Stage n={2} at={t.stage} title="ฝึกเทรด" count={`${Math.min(t.trades.count, t.trades.goal)} จาก ${t.trades.goal} ไม้${t.trades.count > 0 ? ` (${MARKET[t.trades.market]})` : ''}`}>
            ตัดสินใจบนกราฟในอดีตให้ครบในตลาดเดียวกัน พอเริ่มเห็นนิสัยตัวเอง ยังไม่ได้แปลว่าเก่ง
          </Stage>
          <Stage n={3} at={t.stage} title="บัญชี demo">
            ส่งคำสั่งเองใน MT5 ด้วยเงินปลอม แล้วจดทุกไม้ลง Journal แอปบอกไม่ได้ว่าคุณจะกำไรเมื่อใช้เงินจริง
          </Stage>
        </ol>
        <p className="mt-2.5 text-xs text-muted">ตอนนี้ยังไม่ต้องสนใจ: {t.stage === 3 ? 'Backtest · สแกนหุ้น' : 'Backtest · สแกนหุ้น · แจ้งเตือน'} (เปิดดูได้ แต่ข้ามไปก่อนได้เลย)</p>
      </section>

      <footer className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-line pt-3 text-xs text-muted">
        <span>
          {TODAY.weekDays} วันที่ผ่านมา: โจทย์ {t.week.questions} ข้อ · ฝึกตัดสินใจ {t.week.practice} ข้อ
        </span>
        {t.week.weak && (
          <button className="text-accent hover:underline" onClick={() => onLesson(t.week.weak!)}>
            ผิดบ่อย: {lessonName(t.week.weak)}
          </button>
        )}
        {b && <span className="ml-auto">{b.last ? `สำรองข้อมูลล่าสุด ${formatThaiTime(b.last)}` : 'ยังไม่มีชุดสำรองข้อมูล'}</span>}
      </footer>
    </div>
  );
}

function Stage({ n, at, title, count, children }: { n: 1 | 2 | 3; at: 1 | 2 | 3; title: string; count?: string; children: ReactNode }) {
  const [here, passed] = [n === at, n < at];
  return (
    <li className="flex gap-4 px-5 py-3.5" aria-current={here ? 'step' : undefined}>
      <span
        className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold tabular-nums ${here ? 'bg-accent text-on-accent' : passed ? 'bg-ok/15 text-ok' : 'bg-hover text-muted'}`}
      >
        {passed ? <Icon name="check" size={14} /> : n}
      </span>
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-x-2 text-[14px]">
          <span className={`font-medium ${here ? 'text-fg' : 'text-fg-2'}`}>{title}</span>
          {here && <span className="badge bg-accent/15 text-accent">อยู่ตรงนี้</span>}
          {count && <span className="ml-auto text-xs tabular-nums text-muted">{count}</span>}
        </p>
        <p className="mt-0.5 text-xs leading-relaxed text-muted">{children}</p>
      </div>
    </li>
  );
}
