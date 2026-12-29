"""
ดึงแท่งเทียนจาก MetaTrader 5 (เช่นบัญชี XM) แล้วพิมพ์ออกมาเป็น JSON ทีละบรรทัด (เวลา UTC)
zonedee เรียกสคริปต์นี้เองตอน `npm run fetch` ถ้าตั้ง FOREX_SOURCE = 'mt5'

ใช้เอง:
  python tools/mt5/mt5_export.py --list GOLD
  python tools/mt5/mt5_export.py --info GOLD
  python tools/mt5/mt5_export.py --symbol GOLD --timeframe M1 --from 2026-10-01T00:00:00Z --to 2026-10-02T00:00:00Z

ต้องมี: Windows + MT5 desktop ที่ login ค้างไว้ + `pip install MetaTrader5`

เรื่องเวลา: MT5 เก็บเวลาแท่งเป็น "เวลาเซิร์ฟเวอร์" ของโบรก ไม่ใช่ UTC
XM ใช้ GMT+2 หน้าหนาว / GMT+3 หน้าร้อน เปลี่ยนตามวันของ "ยุโรป" (ไม่ใช่อเมริกา)
และคู่เงินก่อน 22 มิ.ย. 2014 เก็บด้วย GMT+1 / GMT+2 (ทองไม่มีช่วงนี้) — วัดจากข่าว 08:30 นิวยอร์ก ดู tools/mt5/README.md
สคริปต์นี้แปลงกลับเป็น UTC ให้ (เปลี่ยนได้ด้วย --offset <ชั่วโมง> ถ้าโบรกใช้แบบอื่น)
"""

from __future__ import annotations

import argparse
import json
import sys
from datetime import datetime, timedelta, timezone

try:
    sys.stdout.reconfigure(encoding="utf-8")  # type: ignore[attr-defined]
    sys.stderr.reconfigure(encoding="utf-8")  # type: ignore[attr-defined]
except Exception:
    pass


def fail(msg: str, code: int = 1) -> None:
    print(msg, file=sys.stderr)
    sys.exit(code)


try:
    import MetaTrader5 as mt5  # type: ignore
except ImportError:
    fail("ยังไม่ได้ติดตั้งแพ็กเกจ MetaTrader5 — รัน: pip install MetaTrader5", 2)


TIMEFRAMES = {
    "M1": "TIMEFRAME_M1",
    "M5": "TIMEFRAME_M5",
    "M10": "TIMEFRAME_M10",
    "M15": "TIMEFRAME_M15",
    "M30": "TIMEFRAME_M30",
    "H1": "TIMEFRAME_H1",
    "H2": "TIMEFRAME_H2",
    "H4": "TIMEFRAME_H4",
    "D1": "TIMEFRAME_D1",
    "W1": "TIMEFRAME_W1",
}


# ประวัติคู่เงินใน MT5 ของ XM ก่อนวันนี้เก็บด้วยเวลา server ที่ช้ากว่าปัจจุบัน 1 ชม.
LEGACY_UNTIL = datetime(2014, 6, 22, tzinfo=timezone.utc)


def _last_sunday(year: int, month: int) -> datetime:
    """อาทิตย์สุดท้ายของเดือนที่มี 31 วัน (มี.ค. / ต.ค.)"""
    d = datetime(year, month, 31, tzinfo=timezone.utc)
    return d - timedelta(days=(d.weekday() + 1) % 7)


def eu_dst_active(utc: datetime) -> bool:
    """เวลาฤดูร้อนยุโรป: อาทิตย์สุดท้ายของ มี.ค. 01:00 UTC ถึงอาทิตย์สุดท้ายของ ต.ค. 01:00 UTC"""
    hour = timedelta(hours=1)
    return _last_sunday(utc.year, 3) + hour <= utc < _last_sunday(utc.year, 10) + hour


def server_offset_hours(utc: datetime, symbol: str) -> int:
    """เวลา server ของ XM เร็วกว่า UTC กี่ชั่วโมง ณ เวลานั้น"""
    is_gold = symbol.upper().startswith(("GOLD", "XAU"))
    winter = 1 if utc < LEGACY_UNTIL and not is_gold else 2
    return winter + (1 if eu_dst_active(utc) else 0)


def server_to_utc_seconds(server_ts: int, fixed_offset: float | None, symbol: str) -> int:
    if fixed_offset is not None:
        return int(server_ts - fixed_offset * 3600)
    # เดา UTC ด้วย +2 ก่อน แล้วค่อยดูว่าช่วงนั้นใช้ออฟเซ็ตไหน (จุดเปลี่ยนทุกจุดอยู่วันอาทิตย์ที่ตลาดปิด จึงเดาคลาดไม่ได้)
    approx = datetime.fromtimestamp(server_ts - 2 * 3600, tz=timezone.utc)
    return server_ts - server_offset_hours(approx, symbol) * 3600


def utc_to_server(dt: datetime, fixed_offset: float | None, symbol: str) -> datetime:
    off = fixed_offset if fixed_offset is not None else server_offset_hours(dt, symbol)
    return dt + timedelta(hours=off)


def parse_time(s: str) -> datetime:
    dt = datetime.fromisoformat(s.replace("Z", "+00:00"))
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def connect() -> None:
    if not mt5.initialize():
        err = mt5.last_error()
        fail(
            f"เชื่อมต่อ MT5 ไม่ได้ ({err}) — เปิดโปรแกรม MT5 และ login บัญชี XM ไว้ก่อน "
            "(ถ้าลง MT5 หลายตัว ปิดตัวอื่นให้เหลือตัวของ XM)",
            3,
        )


def list_symbols(pattern: str) -> None:
    connect()
    found = mt5.symbols_get(f"*{pattern}*") or []
    if not found:
        fail(f"ไม่เจอ symbol ที่มีคำว่า '{pattern}'", 4)
    for s in found:
        print(f"{s.name}\t{s.description}")
    mt5.shutdown()


def info(symbol: str) -> None:
    """สเปกสัญญา + ข้อมูลบัญชี เป็น JSON บรรทัดเดียว (ใช้ในเครื่องคิด lot)"""
    connect()
    if not mt5.symbol_select(symbol, True):
        fail(f"ไม่เจอ symbol '{symbol}' ใน MT5 (แก้ชื่อใน apps/server/src/symbols.ts)", 4)
    s = mt5.symbol_info(symbol)
    a = mt5.account_info()
    if s is None:
        fail(f"อ่านข้อมูล symbol ไม่ได้ ({mt5.last_error()})", 6)
    account_currency = a.currency if a else "USD"
    swap_mode_raw = getattr(s, "swap_mode", 1)
    swap_mode = "points"
    if swap_mode_raw == 0:
        swap_mode = "disabled"
    elif swap_mode_raw in (2, 3, 4):
        swap_mode = "money"
    elif swap_mode_raw in (5, 6):
        swap_mode = "percent"

    print(
        json.dumps(
            {
                "symbol": s.name,
                "contractSize": float(s.trade_contract_size),
                "tickSize": float(s.trade_tick_size),
                "tickValue": float(s.trade_tick_value),
                "volumeMin": float(s.volume_min),
                "volumeStep": float(s.volume_step),
                "volumeMax": float(s.volume_max),
                "digits": int(s.digits),
                "currencyBase": s.currency_base,
                "currencyProfit": s.currency_profit,
                "spreadPoints": int(getattr(s, "spread", 0) or 0),
                "accountCurrency": account_currency,
                "leverage": int(a.leverage) if a else None,
                "balance": float(a.balance) if a else None,
                "swapLong": float(getattr(s, "swap_long", 0.0) or 0.0),
                "swapShort": float(getattr(s, "swap_short", 0.0) or 0.0),
                "swapMode": swap_mode,
                "swap3Day": int(getattr(s, "swap_rollover3days", 3) or 3),
            },
            ensure_ascii=False,
        )
    )
    mt5.shutdown()


def export(symbol: str, tf: str, start: datetime, end: datetime, fixed_offset: float | None) -> None:
    if tf not in TIMEFRAMES:
        fail(f"timeframe ไม่รองรับ: {tf}", 5)
    connect()
    if not mt5.symbol_select(symbol, True):
        base = symbol.rstrip("#.m")[:6]
        names = [s.name for s in (mt5.symbols_get(f"*{base}*") or [])][:10]
        hint = f" — ชื่อที่ใกล้เคียง: {', '.join(names)}" if names else ""
        fail(f"ไม่เจอ symbol '{symbol}' ใน MT5{hint} (แก้ชื่อใน apps/server/src/symbols.ts)", 4)

    rates = mt5.copy_rates_range(
        symbol,
        getattr(mt5, TIMEFRAMES[tf]),
        utc_to_server(start, fixed_offset, symbol),
        utc_to_server(end, fixed_offset, symbol),
    )
    if rates is None:
        fail(f"MT5 ไม่ส่งข้อมูลกลับมา ({mt5.last_error()})", 6)

    start_ms = int(start.timestamp() * 1000)
    end_ms = int(end.timestamp() * 1000)
    out = sys.stdout
    for r in rates:
        t_ms = server_to_utc_seconds(int(r["time"]), fixed_offset, symbol) * 1000
        if t_ms < start_ms or t_ms >= end_ms:
            continue
        out.write(
            json.dumps(
                {
                    "t": t_ms,
                    "o": float(r["open"]),
                    "h": float(r["high"]),
                    "l": float(r["low"]),
                    "c": float(r["close"]),
                    "v": float(r["tick_volume"]),
                },
                separators=(",", ":"),
            )
            + "\n"
        )
    mt5.shutdown()


def main() -> None:
    p = argparse.ArgumentParser(description="ดึงแท่งเทียนจาก MT5 เป็น JSON lines (UTC)")
    p.add_argument("--list", metavar="PATTERN", help="แสดงชื่อ symbol ที่มีคำนี้ เช่น GOLD")
    p.add_argument("--info", metavar="SYMBOL", help="สเปกสัญญา + leverage + ยอดเงิน เป็น JSON")
    p.add_argument("--symbol")
    p.add_argument("--timeframe", default="M1")
    p.add_argument("--from", dest="start")
    p.add_argument("--to", dest="end")
    p.add_argument("--offset", type=float, default=None, help="ออฟเซ็ตเวลาเซิร์ฟเวอร์คงที่ (ชั่วโมง) แทนกฎของ XM")
    a = p.parse_args()

    if a.list:
        list_symbols(a.list)
        return
    if a.info:
        info(a.info)
        return
    if not (a.symbol and a.start and a.end):
        fail("ต้องระบุ --symbol --from --to (หรือใช้ --list)", 1)
    export(a.symbol, a.timeframe.upper(), parse_time(a.start), parse_time(a.end), a.offset)


if __name__ == "__main__":
    main()
