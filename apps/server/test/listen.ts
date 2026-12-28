import { createServer, type RequestListener, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * พอร์ตที่ fetch ไม่ยอมต่อ ("bad port" ตามสเปก Fetch) เฉพาะช่วงที่ระบบสุ่มให้ได้ (≥ 1024)
 * Windows บางเครื่องสุ่มพอร์ตเริ่มที่ 1024 listen(0) จึงได้พอร์ตพวกนี้เป็นบางครั้ง แล้วเทสต์ล้มทั้งที่โค้ดไม่ผิด
 */
const BLOCKED = new Set([1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669, 6679, 6697, 10080]);

/** เปิด server ของเทสต์บนพอร์ตว่างที่ fetch ต่อได้ · first = พอร์ตที่ลองก่อน (ใช้ในเทสต์ของตัวนี้เอง) */
export async function listen(app: RequestListener, first = 0): Promise<Server> {
  for (let port = first; ; port = 0) {
    const server = createServer(app);
    const error = await new Promise<Error | null>((r) => {
      server.once('error', r);
      server.listen(port, () => r(null));
    });
    if (error && port === 0) throw error;
    if (error) continue;
    if (!BLOCKED.has((server.address() as AddressInfo).port)) return server;
    await new Promise((r) => server.close(r));
  }
}
