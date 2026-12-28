import { createRng } from '../random';

export interface StreakInput {
  /** โอกาสชนะ (%) */
  winPct: number;
  /** ชนะได้กี่ R (แพ้ = −1R) */
  rr: number;
  /** เสี่ยงกี่ % ของเงินที่มีต่อไม้ */
  riskPct: number;
  trades?: number;
  seed: number;
}

export interface StreakRun {
  /** เงินคงเหลือ เริ่มที่ 100 (ยาว trades + 1) */
  equity: number[];
  final: number;
  longestLoss: number;
  maxDrawdownPct: number;
}

/** เฉลี่ยต่อไม้เป็น R ก่อนหักต้นทุน */
export const expectancyR = (winPct: number, rr: number) => (winPct / 100) * rr - (1 - winPct / 100);

/** บท 8: เทรดจำลอง 1 รอบ แต่ละไม้เป็นอิสระต่อกัน เสี่ยงเป็น % ของเงินที่เหลือ */
export function simulateStreak({ winPct, rr, riskPct, trades = 100, seed }: StreakInput): StreakRun {
  const rng = createRng(seed);
  const equity = [100];
  let peak = 100;
  let run = 0;
  let longestLoss = 0;
  let maxDrawdownPct = 0;
  for (let i = 0; i < trades; i++) {
    const win = rng() * 100 < winPct;
    run = win ? 0 : run + 1;
    longestLoss = Math.max(longestLoss, run);
    const next = Math.max(0, equity[i]! * (1 + (win ? rr : -1) * (riskPct / 100)));
    equity.push(next);
    peak = Math.max(peak, next);
    maxDrawdownPct = Math.max(maxDrawdownPct, ((peak - next) / peak) * 100);
  }
  return { equity, final: equity.at(-1)!, longestLoss, maxDrawdownPct };
}

/** ภาพรวมจากหลายรอบ: ปกติแพ้ติดกันกี่ไม้ และโอกาสที่เงินเคยหายไปครึ่งหนึ่ง */
export function streakOdds(input: Omit<StreakInput, 'seed'>, runs = 500) {
  const all = Array.from({ length: runs }, (_, k) => simulateStreak({ ...input, seed: k + 1 }));
  const mid = (v: number[]) => v.sort((a, b) => a - b)[Math.floor(v.length / 2)]!;
  return {
    typicalLongestLoss: mid(all.map((r) => r.longestLoss)),
    medianFinal: mid(all.map((r) => r.final)),
    halfLostPct: (all.filter((r) => r.maxDrawdownPct >= 50).length / runs) * 100,
  };
}
