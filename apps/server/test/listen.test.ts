import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import { listen } from './listen';

describe('listen (ตัวช่วยของเทสต์)', () => {
  it.each([0, 6000, 10080])('เริ่มจากพอร์ต %i แล้ว fetch ต่อได้เสมอ', async (first) => {
    const server = await listen((_req, res) => res.end('ok'), first);
    try {
      const { port } = server.address() as AddressInfo;
      expect(await (await fetch(`http://127.0.0.1:${port}`)).text()).toBe('ok');
    } finally {
      await new Promise((r) => server.close(r));
    }
  });
});
