import { useEffect, useMemo, useState } from 'react';
import type { SeriesMarker, Time } from 'lightweight-charts';
import { TIMEFRAME_MS, type Candle, type Timeframe } from '@zonedee/core';
import { fetchCandles } from '../api';
import { snapTime, toChartTime } from '../chartTime';
import { fmtR, formatThaiTime } from '../format';
import { CandleChart } from './CandleChart';
import { Icon } from './Icon';
import type { OverlayItem } from './OverlayPrimitive';
import { CHART_PALETTE, useTheme } from '../theme';

/** เทรดที่จะดู (ใช้ทั้งเทรดจาก backtest และ journal) */
export interface PreviewTrade {
  direction: 'long' | 'short';
  entryTime: number;
  exitTime: number | null;
  entry: number;
  sl: number;
  tp: number;
  exit: number | null;
  r: number | null;
  title: string;
  subtitle?: string;
}

interface Props {
  symbol: string;
  tf: Timeframe;
  digits: number;
  trade: PreviewTrade;
  /** แท่งวันแบบตัด 17:00 นิวยอร์ก (ไม้ฝึก D1 ลงเวลาเป็น 00:00 UTC ของวันซื้อขาย) */
  nyDays?: boolean;
  onClose: () => void;
  onPrev?: () => void;
  onNext?: () => void;
}

const NY_SHIFT = 3 * 3_600_000;
const BARS_AFTER = 60;
const BARS_TOTAL = 400;

/** หน้าต่างดูเทรดบนกราฟจริง: กล่องกำไร/ขาดทุน + จุดเข้า/ออก */
export function TradePreview({ symbol, tf, digits, trade: input, nyDays = false, onClose, onPrev, onNext }: Props) {
  const pal = CHART_PALETTE[useTheme()];
  const ny = nyDays && tf === 'D1';
  // แท่ง ny-close เริ่ม 21:00–22:00 UTC ของวันก่อน → เลื่อนเวลาให้ตรงแท่ง
  const trade = useMemo<PreviewTrade>(
    () => (ny ? { ...input, entryTime: input.entryTime - NY_SHIFT, exitTime: input.exitTime === null ? null : input.exitTime - NY_SHIFT } : input),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- เทรดเดิมเมื่อเวลาเข้าออกเดิม
    [ny, input.entryTime, input.exitTime, input.entry, input.sl, input.tp],
  );
  const tfMs = TIMEFRAME_MS[tf];
  const endTime = trade.exitTime ?? trade.entryTime;
  const key = `${symbol}:${tf}:${trade.entryTime}`;
  // แท่งผูกกับ key ของเทรดที่โหลดมา (กันกราฟซูมผิดเทรดตอนกด ‹ ›)
  const [loaded, setLoaded] = useState<{ key: string; candles: Candle[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const candles = loaded?.key === key ? loaded.candles : [];

  useEffect(() => {
    let cancelled = false;
    setError(null);
    fetchCandles(symbol, tf, BARS_TOTAL, endTime + BARS_AFTER * tfMs, ny ? 'ny-close' : undefined)
      .then((r) => !cancelled && setLoaded({ key, candles: r.candles }))
      .catch((e: Error) => !cancelled && setError(e.message));
    return () => {
      cancelled = true;
    };
  }, [symbol, tf, endTime, tfMs, key, ny]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowLeft') onPrev?.();
      if (e.key === 'ArrowRight') onNext?.();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, onPrev, onNext]);

  const view = useMemo(() => {
    if (candles.length === 0) return null;
    const start = toChartTime(snapTime(candles, trade.entryTime));
    // ยังไม่ปิด → ลากกล่องไปขอบขวา · เข้า-ออกแท่งเดียวกัน → กว้างอย่างน้อย 1 แท่งให้มองเห็น
    const exitIdx0 = candles.findIndex((c) => c.time >= endTime);
    const entryIdx0 = candles.findIndex((c) => c.time >= trade.entryTime);
    const endBar = candles[Math.min(candles.length - 1, Math.max(exitIdx0 < 0 ? candles.length - 1 : exitIdx0, entryIdx0 + 1))];
    const end = trade.exitTime === null ? null : toChartTime(endBar ? endBar.time : endTime);
    const exitMarkTime = toChartTime(snapTime(candles, endTime));
    const overlays: OverlayItem[] = [
      {
        kind: 'box', start, end,
        top: Math.max(trade.entry, trade.tp), bottom: Math.min(trade.entry, trade.tp),
        fill: 'rgba(34, 197, 94, 0.18)', stroke: 'rgba(34, 197, 94, 0.5)',
      },
      {
        kind: 'box', start, end,
        top: Math.max(trade.entry, trade.sl), bottom: Math.min(trade.entry, trade.sl),
        fill: 'rgba(239, 68, 68, 0.18)', stroke: 'rgba(239, 68, 68, 0.5)',
      },
    ];
    const long = trade.direction === 'long';
    const markers: SeriesMarker<Time>[] = [
      {
        time: start,
        position: long ? 'belowBar' : 'aboveBar',
        shape: long ? 'arrowUp' : 'arrowDown',
        color: long ? '#20a874' : '#e5485f',
        text: long ? 'BUY' : 'SELL',
      },
    ];
    if (trade.exitTime !== null && trade.exit !== null) {
      markers.push({
        time: exitMarkTime,
        position: long ? 'aboveBar' : 'belowBar',
        shape: 'circle',
        color: (trade.r ?? 0) >= 0 ? '#20a874' : '#e5485f',
        text: trade.r !== null ? fmtR(trade.r) : 'ปิด',
      });
    }
    markers.sort((a, b) => (a.time as number) - (b.time as number));
    const entryIdx = candles.findIndex((c) => c.time >= trade.entryTime);
    const exitIdx = candles.findIndex((c) => c.time >= endTime);
    const from = Math.max(0, (entryIdx < 0 ? candles.length : entryIdx) - 50);
    const to = (exitIdx < 0 ? candles.length - 1 : exitIdx) + 25;
    return { overlays, markers, focus: { from, to } };
  }, [candles, trade, endTime]);

  const fmt = (v: number) => v.toFixed(digits);
  const priceLines = [
    { id: 'entry', price: trade.entry, color: pal.text, title: `Entry ${fmt(trade.entry)}` },
    { id: 'sl', price: trade.sl, color: pal.bear, title: `SL ${fmt(trade.sl)}` },
    { id: 'tp', price: trade.tp, color: pal.bull, title: `TP ${fmt(trade.tp)}` },
  ];

  return (
    <div className="modal-backdrop fixed inset-0 z-50 flex items-center justify-center p-6" onClick={onClose}>
      <div
        className="modal-panel flex h-[80vh] w-full max-w-5xl flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 border-b border-line px-5 py-3">
          <span className={`text-sm font-semibold ${trade.direction === 'long' ? 'text-bull' : 'text-bear'}`}>
            {trade.direction === 'long' ? 'BUY' : 'SELL'}
          </span>
          <span className="text-sm text-fg">{trade.title}</span>
          <span className="truncate text-xs text-muted">
            {formatThaiTime(input.entryTime)}
            {trade.subtitle ? ` · ${trade.subtitle}` : ''}
          </span>
          <div className="ml-auto flex items-center gap-1">
            {onPrev && (
              <button onClick={onPrev} className="btn btn-sm btn-ghost" title="เทรดก่อนหน้า (←)">
                <Icon name="left" size={16} />
              </button>
            )}
            {onNext && (
              <button onClick={onNext} className="btn btn-sm btn-ghost" title="เทรดถัดไป (→)">
                <Icon name="right" size={16} />
              </button>
            )}
            <button onClick={onClose} className="btn btn-sm btn-ghost" aria-label="ปิด">
              <Icon name="close" size={16} />
            </button>
          </div>
        </div>
        <div className="relative min-h-0 flex-1">
          {error ? (
            <div className="p-4 text-sm text-bad">โหลดกราฟไม่ได้: {error}</div>
          ) : (
            <CandleChart
              candles={candles}
              digits={digits}
              emas={[]}
              resetKey={loaded?.key === key ? key : ''}
              overlays={view?.overlays}
              markers={view?.markers}
              priceLines={priceLines}
              focus={view?.focus}
            />
          )}
        </div>
      </div>
    </div>
  );
}
