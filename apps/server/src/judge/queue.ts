import type { Agy } from '../weekly/agy';

interface Job {
  priority: number;
  run: () => Promise<void>;
}

/** คิวกลางของ agy: ทำทีละงาน เลขน้อยได้ก่อน เท่ากันตามลำดับมา (โควต้าและเครื่องใช้ร่วมกัน) */
export function createAgyQueue() {
  const jobs: Job[] = [];
  let busy = false;

  async function pump(): Promise<void> {
    if (busy) return;
    busy = true;
    while (jobs.length > 0) {
      const top = Math.min(...jobs.map((j) => j.priority));
      const [job] = jobs.splice(jobs.findIndex((j) => j.priority === top), 1);
      await job!.run();
    }
    busy = false;
  }

  return {
    wrap: (agy: Agy, priority: number): Agy => ({
      run: (prompt, schema) =>
        new Promise((resolve, reject) => {
          jobs.push({ priority, run: () => agy.run(prompt, schema).then(resolve, reject) });
          void pump();
        }),
    }),
  };
}
