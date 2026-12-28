import type { ScoreSummary } from '@zonedee/core';
import { DISCLAIMER, WEEKLY } from './config';
import { OUTCOME_TH } from './prompt';
import type { PlanScenario, SymbolPlan, WeeklyPlan, WeeklyReview } from './types';

const thai = (t: number) =>
  new Date(t).toLocaleString('th-TH', { timeZone: 'Asia/Bangkok', day: 'numeric', month: 'short', year: '2-digit', hour: '2-digit', minute: '2-digit' });
const price = (v: number, digits: number) => v.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
const pct = (v: number | null) => (v === null ? '-' : `${Math.round(v * 100)}%`);
const arrow = (s: PlanScenario) => (s.direction === 'up' ? '🔼' : '🔽');
const levels = (s: PlanScenario, d: number) =>
  `ปิดผ่าน ${price(s.trigger, d)} → เป้า ${price(s.target, d)} · ผิดเมื่อปิดผ่าน ${price(s.invalidation, d)}`;

export function scoreLine(s: ScoreSummary): string {
  if (s.counted === 0) return 'คะแนนสะสม: ยังไม่มีข้อที่นับได้';
  return `คะแนนสะสม: ถึงเป้า ${pct(s.hitRate)} · ถ้าเดา ${pct(s.guessRate)} (${s.counted} ข้อ)${s.enough ? '' : ' — ข้อมูลยังน้อย อย่าเพิ่งเชื่อ'}`;
}

export function renderPlanMd(p: WeeklyPlan, skipped: Record<string, string>): string {
  const lines = [`# แผนสัปดาห์ ${p.week}`, '', `> ${DISCLAIMER}`, '', `สร้างเมื่อ ${thai(p.createdAt)}${p.late ? ' (สร้างช้า)' : ''}`, ''];
  if (p.overview) lines.push('## ภาพรวม', p.overview, `_เขียนจาก: ${p.overviewSymbols.join(', ')}_`, '');
  for (const s of p.symbols) {
    lines.push(`## ${s.symbol}${s.added ? ` (เพิ่มทีหลัง ${thai(s.createdAt)})` : ''}`, `ราคาปิด ${price(s.close, s.digits)} ณ ${s.asOf}`, '');
    lines.push(`**กราฟบอกอะไร:** ${s.reading}`, '', `**ดูจากอะไร:** ${s.why}`, '', `**ต้องระวัง:** ${s.risk}`, '');
    for (const x of s.scenarios) lines.push(`- ${arrow(x)} ${x.text}  `, `  ${levels(x, s.digits)}`);
    if (s.scenarios.length === 0) lines.push('- ภาพยังไม่ชัด สัปดาห์นี้ไม่มีเงื่อนไขให้ติดตาม');
    lines.push('');
  }
  const missing = Object.entries(skipped);
  if (missing.length) lines.push('## ตัวที่ยังไม่มีแผน', ...missing.map(([s, why]) => `- ${s}: ${why}`), '');
  if (p.terms.length) lines.push('## ศัพท์', ...p.terms.map((t) => `- **${t.word}**: ${t.meaning}`), '');
  return lines.join('\n');
}

export function renderReviewMd(r: WeeklyReview, plan: WeeklyPlan, total: ScoreSummary): string {
  const lines = [`# ผลสัปดาห์ ${r.week}`, '', `> ${DISCLAIMER}`, '', scoreLine(total), ''];
  if (r.lesson) lines.push('## สัปดาห์นี้สอนอะไร', r.lesson, '');
  lines.push('## ผลแต่ละข้อ');
  for (const x of r.results) {
    const d = plan.symbols.find((s) => s.symbol === x.symbol)?.digits ?? 2;
    lines.push(`- **${x.symbol}** ${arrow(x.scenario)} ${levels(x.scenario, d)} → **${OUTCOME_TH[x.outcome]}**${x.guess === null ? '' : ` (ถ้าเดา ${pct(x.guess)})`}`);
  }
  if (r.results.length === 0) lines.push('- แผนสัปดาห์นี้ไม่มีเงื่อนไขให้ตรวจ');
  return [...lines, ''].join('\n');
}

/** แบ่งเป็นข้อความไม่เกิน max ตัวอักษร ตัดที่ช่วงบล็อกก่อน ถ้าบล็อกยาวเกินค่อยตัดในบล็อก */
export function splitMessages(blocks: readonly string[], max = WEEKLY.discordMax): string[] {
  const out: string[] = [];
  let cur = '';
  for (let b of blocks) {
    while (b.length > max) {
      if (cur) out.push(cur);
      cur = '';
      const nl = b.lastIndexOf('\n', max);
      const at = nl > max / 2 ? nl : max;
      out.push(b.slice(0, at));
      b = b.slice(at).trimStart();
    }
    if (!b) continue;
    if (cur && cur.length + 2 + b.length > max) {
      out.push(cur);
      cur = b;
    } else cur = cur ? `${cur}\n\n${b}` : b;
  }
  if (cur) out.push(cur);
  return out;
}

const symbolBlock = (s: SymbolPlan) =>
  [
    `**${s.symbol}** · ปิด ${price(s.close, s.digits)}${s.added ? ' · เพิ่มทีหลัง' : ''}`,
    s.reading,
    ...s.scenarios.map((x) => `${arrow(x)} ${levels(x, s.digits)}`),
    `⚠️ ${s.risk}`,
  ].join('\n');

export function discordPlan(p: WeeklyPlan, symbols: readonly SymbolPlan[], skipped: Record<string, string>): string[] {
  const first = symbols.some((s) => !s.added);
  const missing = Object.keys(skipped);
  return splitMessages([
    `📅 **${first ? 'แผน' : 'เพิ่มในแผน'}สัปดาห์ ${p.week}**\n_${DISCLAIMER}_`,
    ...(first && p.overview ? [p.overview] : []),
    ...symbols.map(symbolBlock),
    ...(first && missing.length ? [`ยังไม่มีแผนของ: ${missing.join(', ')}`] : []),
  ]);
}

export function discordReview(r: WeeklyReview, plan: WeeklyPlan, total: ScoreSummary): string[] {
  const digits = (s: string) => plan.symbols.find((x) => x.symbol === s)?.digits ?? 2;
  return splitMessages([
    `📝 **ผลสัปดาห์ ${r.week}**\n_${DISCLAIMER}_`,
    scoreLine(total),
    ...(r.results.length
      ? r.results.map((x) => `**${x.symbol}** ${arrow(x.scenario)} ${levels(x.scenario, digits(x.symbol))}\n→ ${OUTCOME_TH[x.outcome]}`)
      : ['แผนสัปดาห์นี้ไม่มีเงื่อนไขให้ตรวจ']),
    ...(r.lesson ? [r.lesson] : []),
  ]);
}
