export interface Discord {
  /** off = ไม่ได้ใส่ลิงก์ · invalid = ลิงก์ผิดรูปแบบ · ready = พร้อม */
  readonly state: 'off' | 'invalid' | 'ready';
  send(messages: readonly string[]): Promise<void>;
}

const VALID = /^https:\/\/discord\.com\/api\/webhooks\/\d+\/[\w-]+$/;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * ส่งข้อความเข้าห้อง Discord ผ่าน webhook (ทางเดียว)
 * ลิงก์ webhook เป็นความลับ — ใครมีก็โพสต์ได้ จึงห้ามใส่ใน error หรือ log
 */
export function createDiscord(url: string | undefined, fetchFn: typeof fetch = fetch): Discord {
  const link = url?.trim() ?? '';
  const state = !link ? 'off' : VALID.test(link) ? 'ready' : 'invalid';

  const post = async (content: string): Promise<Response> => {
    try {
      return await fetchFn(link, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        // ปิด mention ทุกแบบ (@everyone ฯลฯ)
        body: JSON.stringify({ content, allowed_mentions: { parse: [] } }),
        redirect: 'error',
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      throw new Error('ต่อ Discord ไม่ได้ — เช็กอินเทอร์เน็ตแล้วลองใหม่');
    }
  };

  return {
    state,
    async send(messages) {
      if (state === 'off') throw new Error('ยังไม่ได้ใส่ DISCORD_WEBHOOK_URL ใน .env');
      if (state === 'invalid') throw new Error('DISCORD_WEBHOOK_URL ผิดรูปแบบ — ต้องขึ้นต้นด้วย https://discord.com/api/webhooks/');
      for (const [k, content] of messages.entries()) {
        let res = await post(content);
        if (res.status === 429) {
          const sec = Number(res.headers.get('retry-after') ?? 1);
          await wait(Math.min(Number.isFinite(sec) ? sec : 1, 30) * 1000);
          res = await post(content);
        }
        if (!res.ok) {
          const hint = res.status === 401 || res.status === 404 ? ' — webhook ถูกลบหรือลิงก์ผิด' : res.status === 429 ? ' — ส่งถี่เกินไป' : '';
          throw new Error(`Discord ตอบ ${res.status}${hint}${k > 0 ? ` (ส่งไปแล้ว ${k} จาก ${messages.length} ข้อความ)` : ''}`);
        }
      }
    },
  };
}
