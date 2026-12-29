import { useSyncExternalStore } from 'react';

/**
 * ธีมมืด / สว่าง — สีจริงอยู่ใน index.css (CSS variables ใต้ [data-theme])
 * ไฟล์นี้เก็บค่าที่เลือก (localStorage) + สีที่กราฟ canvas ต้องใช้ (canvas อ่าน CSS ไม่ได้)
 */
export type Theme = 'dark' | 'light';

const KEY = 'zonedee:theme';
const listeners = new Set<() => void>();

function initial(): Theme {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved === 'dark' || saved === 'light') return saved;
  } catch {
    /* ไม่มี storage ก็ไม่เป็นไร */
  }
  return typeof matchMedia !== 'undefined' && matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}

let current: Theme = initial();
if (typeof document !== 'undefined') document.documentElement.dataset.theme = current;

export function setTheme(t: Theme) {
  current = t;
  document.documentElement.dataset.theme = t;
  try {
    localStorage.setItem(KEY, t);
  } catch {
    /* ไม่เป็นไร */
  }
  listeners.forEach((l) => l());
}

export function useTheme(): Theme {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => current,
  );
}

/** สีที่ใช้วาดบน canvas ของ Lightweight Charts — ต้องตรงกับ index.css */
export interface ChartPalette {
  bg: string;
  grid: string;
  text: string;
  border: string;
  crosshair: string;
  bull: string;
  bear: string;
  bullOpen: string;
  bearOpen: string;
  /** พื้นหลังป้ายบนกราฟ (โปร่งนิดหน่อย) */
  labelBg: string;
  ema: [string, string];
}

export const FONT = "'IBM Plex Sans Thai', 'Leelawadee UI', system-ui, sans-serif";

export const CHART_PALETTE: Record<Theme, ChartPalette> = {
  dark: {
    bg: '#0B0C12',
    grid: '#141620',
    text: '#8A90A2',
    border: '#1B1E29',
    crosshair: '#5B6275',
    bull: '#2DD49A',
    bear: '#FB7185',
    bullOpen: 'rgba(45, 212, 154, 0.42)',
    bearOpen: 'rgba(251, 113, 133, 0.42)',
    labelBg: 'rgba(11, 12, 18, 0.86)',
    ema: ['#A5B4FC', '#FBBF24'],
  },
  light: {
    bg: '#FFFFFF',
    grid: '#EFF2F7',
    text: '#64748B',
    border: '#E2E8F0',
    crosshair: '#94A3B8',
    bull: '#059669',
    bear: '#E11D48',
    bullOpen: 'rgba(5, 150, 105, 0.35)',
    bearOpen: 'rgba(225, 29, 72, 0.35)',
    labelBg: 'rgba(255, 255, 255, 0.88)',
    ema: ['#4F46E5', '#D97706'],
  },
};
