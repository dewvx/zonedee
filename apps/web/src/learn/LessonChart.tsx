import { useMemo } from 'react';
import type { SeriesMarker, Time } from 'lightweight-charts';
import type { LearnDraw, LearnQuestion } from '@zonedee/core';
import { toChartTime } from '../chartTime';
import { CandleChart, type ChartCurve, type ChartPane } from '../components/CandleChart';
import type { OverlayItem } from '../components/OverlayPrimitive';

/** สีเดียวกับชั้นบนหน้ากราฟ (overlays.ts) */
export const TONE = {
  bull: { line: '#20a874', fill: 'rgba(32, 168, 116, 0.14)' },
  bear: { line: '#e5485f', fill: 'rgba(229, 72, 95, 0.14)' },
  info: { line: '#4c84f0', fill: 'rgba(76, 132, 240, 0.12)' },
  warn: { line: '#d99a1e', fill: 'rgba(217, 154, 30, 0.14)' },
} as const;

interface Props {
  chart: NonNullable<LearnQuestion['chart']>;
  /** วาดเพิ่ม (เฉลย) */
  extra?: LearnDraw[];
  /** แสดงถึงแท่งนี้เท่านั้น (ไม่รวม) — ใช้ตอนให้ราคาเดิน */
  shown?: number;
  resetKey: string;
  /** คลิกบนกราฟ → ราคาและลำดับแท่ง */
  onPick?: (price: number, index: number) => void;
  /** จุดที่ผู้ใช้คลิก */
  picked?: { price: number; index: number } | null;
}

/** กราฟของบทเรียน: แท่งเทียน + สิ่งที่วาดจากโจทย์ (index → เวลาแท่ง) */
export function LessonChart({ chart, extra = [], shown, resetKey, onPick, picked }: Props) {
  const total = chart.candles.length;
  const visible = shown ?? total;
  const candles = useMemo(() => chart.candles.slice(0, visible), [chart, visible]);

  const { overlays, markers, curves, pane } = useMemo(() => {
    const at = (i: number) => toChartTime(chart.candles[Math.min(i, visible - 1)]!.time);
    const overlays: OverlayItem[] = [];
    const marks: { index: number; m: SeriesMarker<Time> }[] = [];
    const curves: ChartCurve[] = [];
    let pane: ChartPane | null = null;
    for (const d of [...chart.draw, ...extra]) {
      const c = TONE[d.tone];
      if (d.kind === 'curve') {
        curves.push({ values: d.values.slice(0, visible), color: c.line, title: d.label });
        continue;
      }
      if (d.kind === 'pane') {
        pane = { values: d.values.slice(0, visible), color: c.line, title: d.label, levels: d.levels, min: d.min, max: d.max };
        continue;
      }
      if (d.kind === 'mark') {
        if (d.index >= visible) continue;
        const above = d.side === 'above';
        marks.push({ index: d.index, m: { time: at(d.index), position: above ? 'aboveBar' : 'belowBar', shape: above ? 'arrowDown' : 'arrowUp', color: c.line, text: d.label } });
        continue;
      }
      if (d.from >= visible) continue;
      const common = { start: at(d.from), end: d.to === null ? null : at(d.to), stroke: c.line, label: d.label || undefined, labelColor: c.line };
      if (d.kind === 'line') overlays.push({ ...common, kind: 'line', price: d.price, lineWidth: 2, dashed: true });
      else overlays.push({ ...common, kind: 'box', top: d.top, bottom: d.bottom, fill: c.fill, labelPos: 'left' });
    }
    if (picked) marks.push({ index: picked.index, m: { time: at(picked.index), position: 'atPriceMiddle', price: picked.price, shape: 'circle', color: TONE.warn.line, text: 'คุณคลิก' } });
    return { overlays, markers: marks.sort((a, b) => a.index - b.index).map((x) => x.m), curves, pane };
  }, [chart, extra, visible, picked]);

  const focus = useMemo(() => ({ from: -2, to: total + Math.max(3, total * 0.07) }), [total]);
  return (
    <CandleChart
      candles={candles}
      digits={chart.digits}
      emas={NO_EMA}
      resetKey={resetKey}
      overlays={overlays}
      markers={markers}
      curves={curves}
      pane={pane}
      focus={focus}
      appendOnly={shown !== undefined}
      onChartClick={
        onPick &&
        ((p, time) => {
          const i = chart.candles.findIndex((c) => c.time === time);
          onPick(p, i < 0 ? visible - 1 : i);
        })
      }
    />
  );
}
const NO_EMA: { period: number; color: string }[] = [];

export function Facts({ facts }: { facts: LearnQuestion['facts'] }) {
  return (
    <dl className="rounded-lg border border-line bg-field px-4 py-2">
      {facts.map((f) => (
        <div key={f.label} className="flex justify-between gap-4 border-b border-line py-2 text-[13px] last:border-0">
          <dt className="text-muted">{f.label}</dt>
          <dd className="font-medium tabular-nums text-fg">{f.value}</dd>
        </div>
      ))}
    </dl>
  );
}
