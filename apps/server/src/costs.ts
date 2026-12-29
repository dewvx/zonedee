import type { BacktestOptions, ContractSpec, Timeframe } from '@zonedee/core';
import { TYPICAL_SPREAD_POINTS } from './backtest';
import { staticContract } from './contract';
import type { SymbolConfig } from './symbols';

/** ต้นทุนแบบ D20: spread ทั่วไปและ swap มาตรฐานของ XM — ใช้ร่วมกันทั้งโหมดฝึกและ AI ตรวจไม้ */
export function tradeCosts(cfg: SymbolConfig, tf: Timeframe, price: number): { spec: ContractSpec; spreadPoints: number; opts: BacktestOptions } {
  const { spec } = staticContract(cfg, price);
  const point = 10 ** -cfg.digits;
  const spreadPoints = TYPICAL_SPREAD_POINTS[cfg.symbol] ?? 0;
  const opts: BacktestOptions = {
    tf,
    spread: spreadPoints * point,
    swap:
      spec.swapLong !== undefined && spec.swapShort !== undefined
        ? { swapLong: spec.swapLong, swapShort: spec.swapShort, swapMode: spec.swapMode ?? 'points', swap3Day: spec.swap3Day ?? 3, digits: cfg.digits, point }
        : undefined,
  };
  return { spec, spreadPoints, opts };
}
