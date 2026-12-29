import { useEffect, useMemo, useRef, useState } from 'react';
import { ColorType, LineSeries, LineStyle, createChart, type IChartApi, type ISeriesApi, type UTCTimestamp } from 'lightweight-charts';
import { DCA_CONFIG, type DcaExample, type DcaSummary } from '@zonedee/core';
import { fetchDca, fetchSymbols, type Currency, type DcaResponse, type SymbolSummary, type WatchRow } from '../api';
import { toChartTime } from '../chartTime';
import { formatThaiDate } from '../format';
import { money } from '../money';
import { CHART_PALETTE, FONT, useTheme } from '../theme';
import { Note } from './ui';
import { Choice, NumInput } from './WatchForm';

type ExampleKey = 'median' | 'worst' | 'latest';

const CURRENCY_OPTIONS = [
  ['THB', 'บาท'],
  ['USD', 'ดอลลาร์'],
] as const;

const EXAMPLE_OPTIONS: readonly (readonly [ExampleKey, string])[] = [
  ['median', 'กลางๆ'],
  ['worst', 'แย่ที่สุด'],
  ['latest', 'ล่าสุด'],
];

const signedPct = (v: number | null) => {
  if (v === null) return '-';
  const p = v * 100;
  return `${p > 0 ? '+' : p < 0 ? '−' : ''}${Math.abs(p).toFixed(p !== 0 && Math.abs(p) < 10 ? 1 : 0)}%`;
};

const toneCls = (v: number | null) => (v === null ? 'text-faint' : v > 0 ? 'text-bull' : v < 0 ? 'text-bear' : 'text-fg');

const perHundred = (rate: number | null) => (rate === null ? '-' : `${Math.round(rate * 100)} ใน 100`);

/** กราฟเปรียบเทียบ "เงินที่ใส่ไป" กับ "มูลค่าพอร์ต" ของหนึ่งรอบที่เลือก */
function DcaChart({ example, amount, currency }: { example: DcaExample; amount: number; currency: Currency }) {
  const boxRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const putRef = useRef<ISeriesApi<'Line'> | null>(null);
  const valRef = useRef<ISeriesApi<'Line'> | null>(null);
  const pal = CHART_PALETTE[useTheme()];

  useEffect(() => {
    const chart = createChart(boxRef.current!, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: 'transparent' },
        textColor: pal.text,
        fontSize: 11,
        fontFamily: FONT,
        attributionLogo: false,
      },
      grid: { vertLines: { visible: false }, horzLines: { color: pal.grid } },
      rightPriceScale: { borderVisible: false },
      timeScale: { borderVisible: false, timeVisible: false, fixLeftEdge: true, fixRightEdge: true },
      handleScale: { mouseWheel: false },
    });
    putRef.current = chart.addSeries(LineSeries, {
      color: pal.crosshair,
      lineWidth: 2,
      lineStyle: LineStyle.Dashed,
      priceLineVisible: false,
      lastValueVisible: false,
    });
    valRef.current = chart.addSeries(LineSeries, {
      color: pal.ema[0],
      lineWidth: 2,
      priceLineVisible: false,
      lastValueVisible: false,
    });
    chartRef.current = chart;
    return () => chart.remove();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- สีอัปเดตใน effect ด้านล่าง
  }, []);

  useEffect(() => {
    chartRef.current?.applyOptions({ layout: { textColor: pal.text }, grid: { horzLines: { color: pal.grid } } });
    putRef.current?.applyOptions({ color: pal.crosshair });
    valRef.current?.applyOptions({ color: pal.ema[0] });
  }, [pal]);

  useEffect(() => {
    const scale = amount > 0 ? amount : 1;
    let lastT = -Infinity;
    const putData: { time: UTCTimestamp; value: number }[] = [];
    const valData: { time: UTCTimestamp; value: number }[] = [];
    for (const p of example.points) {
      let t = toChartTime(p.time) as number;
      if (t <= lastT) t = lastT + 1;
      lastT = t;
      putData.push({ time: t as UTCTimestamp, value: p.put * scale });
      valData.push({ time: t as UTCTimestamp, value: p.value * scale });
    }
    const precision = scale < 10 ? 2 : 0;
    const minMove = scale < 10 ? 0.01 : 1;
    putRef.current?.applyOptions({ priceFormat: { type: 'price', precision, minMove } });
    valRef.current?.applyOptions({ priceFormat: { type: 'price', precision, minMove } });
    putRef.current?.setData(putData);
    valRef.current?.setData(valData);
    const raf = requestAnimationFrame(() => chartRef.current?.timeScale().fitContent());
    return () => cancelAnimationFrame(raf);
  }, [example, amount, currency]);

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block h-0.5 w-4 rounded" style={{ background: pal.ema[0] }} />
          มูลค่าพอร์ต
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block h-0 w-4 border-t-2 border-dashed" style={{ borderColor: pal.crosshair }} />
          เงินที่ใส่ไป
        </span>
        <span className="ml-auto text-[11px] text-faint">
          {currency === 'THB' ? 'หน่วย: บาท' : 'หน่วย: ดอลลาร์'} · วันสุดท้ายหักค่าธรรมเนียมขายแล้ว
        </span>
      </div>
      <div ref={boxRef} className="h-56 w-full" />
    </div>
  );
}

/** การ์ดส่วน B: ลองซื้อสะสมย้อนหลัง (DCA) เทียบกับ SPY */
export function DcaCard({ rows }: { rows: WatchRow[] }) {
  const [symbols, setSymbols] = useState<SymbolSummary[]>([]);
  const [picked, setPicked] = useState<string>('');
  const [monthly, setMonthly] = useState<number | null>(500);
  const [currency, setCurrency] = useState<Currency>('THB');
  const [years, setYears] = useState<number>(DCA_CONFIG.years);
  const [exampleKey, setExampleKey] = useState<ExampleKey>('median');
  const [data, setData] = useState<DcaResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetchSymbols()
      .then(setSymbols)
      .catch(() => undefined);
  }, []);

  const watchSymbols = useMemo(() => rows.map((r) => r.symbol), [rows]);
  const otherStocks = useMemo(() => {
    const inWatch = new Set(watchSymbols);
    return symbols.filter((s) => s.market === 'us-stock' && s.coverage.D1 && !inWatch.has(s.symbol));
  }, [symbols, watchSymbols]);

  const activeSymbol = useMemo(() => {
    if (picked) return picked;
    if (watchSymbols.length > 0) return watchSymbols[0]!;
    if (otherStocks.some((s) => s.symbol === 'NVDA')) return 'NVDA';
    return otherStocks[0]?.symbol ?? '';
  }, [picked, watchSymbols, otherStocks]);

  useEffect(() => {
    if (!activeSymbol) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetchDca(activeSymbol, years)
      .then((res) => {
        if (!cancelled) setData(res);
      })
      .catch((e: Error) => {
        if (!cancelled) {
          setData(null);
          setError(e.message);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeSymbol, years]);

  const amt = monthly !== null && monthly > 0 ? monthly : 0;
  const r = data?.result ?? null;
  const b = data?.benchmark && data.benchmark.count > 0 ? data.benchmark : null;
  const showBench = b !== null;
  const example = r?.examples ? r.examples[exampleKey] : null;
  const fmtMoney = (v: number) => money(v, currency);

  const renderEndCell = (s: DcaSummary, kind: 'median' | 'worst', last = false) => {
    const ret = kind === 'median' ? s.medianReturn : s.worstReturn;
    const put = s.buys * amt;
    const end = ret === null ? null : put * (1 + ret);
    return (
      <td className={`${last ? 'pr-2 ' : ''}text-right align-top tabular-nums`}>
        <div className={`font-semibold ${toneCls(ret)}`}>{signedPct(ret)}</div>
        {amt > 0 && end !== null && (
          <div className="whitespace-nowrap text-[11px] text-faint">
            ใส่ {fmtMoney(put)} → {kind === 'median' ? 'จบ' : 'เหลือ'} {fmtMoney(end)}
          </div>
        )}
      </td>
    );
  };

  const renderDdCell = (s: DcaSummary, last = false) => {
    const dd = s.worstDrawdown;
    const pad = last ? 'pr-2 ' : '';
    if (dd === null) return <td className={`${pad}text-right text-faint`}>-</td>;
    if (dd >= 0) {
      return (
        <td className={`${pad}text-right align-top tabular-nums`}>
          <div className="font-semibold text-bull">ไม่เคยติดลบ</div>
        </td>
      );
    }
    return (
      <td className={`${pad}text-right align-top tabular-nums`}>
        <div className="font-semibold text-bear">{signedPct(dd)}</div>
        {amt > 0 && s.worstDrawdownBuys !== null && s.worstDrawdownValue !== null && (
          <div className="whitespace-nowrap text-[11px] text-faint">
            ใส่ไป {fmtMoney(s.worstDrawdownBuys * amt)} เคยเหลือ {fmtMoney(s.worstDrawdownValue * amt)}
          </div>
        )}
      </td>
    );
  };

  return (
    <section className="card" aria-label="ลองซื้อสะสมย้อนหลัง">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3 border-b border-line px-5 py-3.5">
        <div className="mr-auto">
          <h2 className="text-[13px] font-semibold text-fg">ลองซื้อสะสมย้อนหลัง</h2>
          <p className="text-xs text-muted">
            DCA = ซื้อด้วยเงินเท่ากันทุกเดือน ไม่ต้องเดาจังหวะ · ดูผลจริงในอดีตก่อนใช้เงินตัวเอง
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
          <select
            aria-label="เลือกหุ้นลองซื้อสะสมย้อนหลัง"
            value={activeSymbol}
            onChange={(e) => setPicked(e.target.value)}
            className="field w-32 font-semibold"
          >
            {watchSymbols.length > 0 && (
              <optgroup label="ในรายการลงทุน">
                {watchSymbols.map((s) => (
                  <option key={`w-${s}`} value={s}>
                    {s}
                  </option>
                ))}
              </optgroup>
            )}
            {otherStocks.length > 0 && (
              <optgroup label="หุ้นอื่นในแอป">
                {otherStocks.map((s) => (
                  <option key={`o-${s.symbol}`} value={s.symbol}>
                    {s.symbol}
                  </option>
                ))}
              </optgroup>
            )}
          </select>

          <span className="ml-1">เดือนละ</span>
          <span className="w-24">
            <NumInput label="เงินซื้อสะสมต่อเดือน" value={monthly} onChange={setMonthly} placeholder="500" />
          </span>
          <Choice label="หน่วยเงินซื้อสะสม" value={currency} options={CURRENCY_OPTIONS} onChange={setCurrency} />

          <span className="ml-1">ถือ</span>
          <div className="seg" role="group" aria-label="ระยะเวลาที่ถือ">
            {DCA_CONFIG.yearOptions.map((y) => (
              <button key={y} type="button" aria-pressed={years === y} onClick={() => setYears(y)}>
                {y} ปี
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="space-y-4 p-5">
        {error && <Note kind="bad">{error}</Note>}

        {!activeSymbol && !error && (
          <p className="text-[13px] text-muted">ยังไม่มีหุ้นที่มีราคา D1 ในแอป — เพิ่มหุ้นด้านบนแล้วกดอัปเดตราคาก่อน</p>
        )}

        {loading && !r && <p className="text-[13px] text-muted">กำลังคำนวณย้อนหลัง…</p>}

        {r && r.count === 0 && (
          <Note kind="warn">
            {data?.symbol ?? activeSymbol} มีข้อมูลราคาไม่พอสำหรับลองถือ {r.years} ปี
            {r.firstTime !== null && r.lastTime !== null
              ? ` (ที่มี: ${formatThaiDate(r.firstTime)} – ${formatThaiDate(r.lastTime)})`
              : ''}{' '}
            — ลองเลือกระยะเวลาที่สั้นลง
          </Note>
        )}

        {r && r.count > 0 && (
          <>
            {!r.enough && (
              <Note kind="warn">
                มีเดือนเริ่มแค่ {r.count} แบบ (น้อยกว่า {r.minStarts} แบบ) ข้อมูลยังน้อยและยังสรุปไม่ได้
              </Note>
            )}

            <div className={`overflow-x-auto transition-opacity ${loading ? 'opacity-60' : ''}`}>
              <table className="table">
                <thead>
                  <tr>
                    <th className="pl-2">
                      ลองเริ่มมาแล้ว {r.count.toLocaleString('en-US')} เดือน
                      <span className="ml-1.5 font-normal text-faint">
                        (ซื้อ {r.buys} ครั้ง · ถือ {r.years} ปี)
                      </span>
                    </th>
                    <th className={`${showBench ? '' : 'pr-2 '}text-right font-semibold text-fg`}>{data?.symbol ?? activeSymbol}</th>
                    {showBench && (
                      <th className="pr-2 text-right">
                        SPY (เทียบ)
                        {b.count !== r.count && (
                          <span className="ml-1 font-normal text-faint">· {b.count} เดือน</span>
                        )}
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td className="pl-2 text-fg-2">
                      จบแล้ว ผลกลางๆ
                      <span className="ml-1.5 text-[11px] text-faint">(Median = ค่าตรงกลาง)</span>
                    </td>
                    {renderEndCell(r, 'median', !showBench)}
                    {showBench && renderEndCell(b, 'median', true)}
                  </tr>
                  <tr>
                    <td className="pl-2 text-fg-2">จบแล้ว แย่ที่สุด</td>
                    {renderEndCell(r, 'worst', !showBench)}
                    {showBench && renderEndCell(b, 'worst', true)}
                  </tr>
                  <tr>
                    <td className="pl-2 text-fg-2">จบแล้วขาดทุน</td>
                    <td className={`${showBench ? '' : 'pr-2 '}text-right align-top tabular-nums`}>
                      <div className={`font-semibold ${r.lossCount > 0 ? 'text-bear' : 'text-bull'}`}>
                        {perHundred(r.lossRate)}
                      </div>
                      <div className="text-[11px] text-faint">
                        {r.lossCount} จาก {r.count} เดือน
                      </div>
                    </td>
                    {showBench && (
                      <td className="pr-2 text-right align-top tabular-nums">
                        <div className={`font-semibold ${b.lossCount > 0 ? 'text-bear' : 'text-bull'}`}>
                          {perHundred(b.lossRate)}
                        </div>
                        <div className="text-[11px] text-faint">
                          {b.lossCount} จาก {b.count} เดือน
                        </div>
                      </td>
                    )}
                  </tr>
                  <tr>
                    <td className="pl-2 text-fg-2">
                      ระหว่างทาง เคยติดลบแย่สุด
                      <span className="ml-1.5 text-[11px] text-faint">(Drawdown หลังซื้อครบ 6 ครั้ง)</span>
                    </td>
                    {renderDdCell(r, !showBench)}
                    {showBench && renderDdCell(b, true)}
                  </tr>
                </tbody>
              </table>
            </div>

            {example && (
              <div className="space-y-3 rounded-lg border border-line bg-bg/50 p-4">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                  <div className="mr-auto text-xs text-muted">
                    <span className="font-semibold text-fg">
                      กราฟตัวอย่างครั้งที่{exampleKey === 'median' ? 'กลางๆ' : exampleKey === 'worst' ? 'แย่ที่สุด' : 'ล่าสุด'}
                    </span>
                    {' · '}
                    {formatThaiDate(example.startTime)} – {formatThaiDate(example.endTime)}
                    {amt > 0 && (
                      <span className="ml-2 tabular-nums">
                        ใส่ไป {fmtMoney(example.buys * amt)} → จบ {fmtMoney(example.endValue * amt)} (
                        <span className={toneCls(example.endReturn)}>{signedPct(example.endReturn)}</span>)
                      </span>
                    )}
                    {amt > 0 && example.worstDrawdown < 0 && (
                      <span className="ml-2 tabular-nums text-faint">
                        · ระหว่างทางจากที่ใส่ {fmtMoney(example.worstDrawdownBuys * amt)} เคยเหลือ{' '}
                        {fmtMoney(example.worstDrawdownValue * amt)}
                      </span>
                    )}
                  </div>
                  <div className="seg" role="group" aria-label="เลือกตัวอย่างกราฟ">
                    {EXAMPLE_OPTIONS.map(([id, label]) => (
                      <button key={id} type="button" aria-pressed={exampleKey === id} onClick={() => setExampleKey(id)}>
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
                <DcaChart example={example} amount={amt} currency={currency} />
              </div>
            )}

            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-t border-line pt-3 text-[13px] text-fg-2">
              <p>
                ถ้าหยุดซื้อเมื่อราคาร่วง {r.stopBuyDropPct}%:{' '}
                <span className="font-semibold tabular-nums text-fg">
                  ดีกว่าซื้อต่อ {perHundred(r.stopBuyBetterRate)} ครั้ง
                </span>
                <span className="ml-1.5 text-xs tabular-nums text-faint">
                  ({r.stopBuyBetterCount} จาก {r.count} เดือน)
                </span>
              </p>
              <p className="text-xs text-muted">
                งดซื้อเดือนที่ราคาต่ำกว่า {100 - r.stopBuyDropPct}% ของจุดสูงสุดนับจากวันเริ่ม แล้วเก็บเงินไว้เป็นเงินสด
              </p>
            </div>
          </>
        )}

        <p className="border-t border-line pt-3 text-xs leading-relaxed text-faint">
          นี่คืออดีตของหุ้นที่รอดมาแล้ว ไม่ได้บอกว่าต่อไปจะเป็นแบบนี้ · คิดค่าธรรมเนียม Dime ชุดเดียวกับหน้าฝึกหุ้น
          ไม่รวมปันผล ภาษี และค่าเงินที่เปลี่ยนไป
        </p>
      </div>
    </section>
  );
}
