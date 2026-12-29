import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { createApp } from './app';
import { backupPaths, createBackup } from './backup';
import { createAlertEngine } from './alerts/engine';
import { createLineNotifier, lineConfigFromEnv } from './alerts/line';
import { AlertStore } from './alerts/store';
import { createContractProvider } from './contract';
import { FETCHERS } from './fetchers';
import { fetchMt5Info } from './fetchers/mt5';
import { createFetchRunner } from './fetch-runner';
import { JournalStore } from './journal';
import { CandleStore, DEFAULT_DB_PATH } from './store';
import { fetchYahoo, yahooEarnings, yahooFilings, yahooUsdThb, yahooFundamentals, yahooScreener } from './fetchers/yahoo';
import { EarningsCache } from './earnings';
import { FilingsCache } from './filings';
import { FxStore } from './fx';
import { FundamentalsCache } from './fundamentals';
import { NewsCache } from './news';
import { createScanner } from './scanner';
import { UserSymbolStore, createSymbolRegistry } from './user-symbols';
import { WatchlistStore } from './watchlist';
import { usStock } from './symbols';
import { createAgyQueue } from './judge/queue';
import { createJudgeService } from './judge/service';
import { JudgeStore } from './judge/store';
import { createLearnService } from './learn';
import { createPracticeService } from './practice';
import { createTodayService } from './today';
import { agyUsage, agyVersion, createAgy } from './weekly/agy';
import { WEEKLY } from './weekly/config';
import { createDiscord } from './weekly/discord';
import { createWeeklyService } from './weekly/service';

// ค่าลับ (LINE token) อยู่ใน <root>/.env — ไม่ขึ้น git (ดู .env.example)
const ENV_FILE = resolve(import.meta.dirname, '../../../.env');
if (existsSync(ENV_FILE)) process.loadEnvFile(ENV_FILE);

const PORT = Number(process.env.PORT ?? 3001);
const store = new CandleStore();
const runFetch = createFetchRunner(store, FETCHERS);
const userSymbols = new UserSymbolStore(DEFAULT_DB_PATH);
const registry = createSymbolRegistry(userSymbols);
const watchlist = new WatchlistStore(DEFAULT_DB_PATH);
const fx = new FxStore(DEFAULT_DB_PATH, yahooUsdThb);
const scan = createScanner({
  screener: yahooScreener,
  daily: (symbol, from, to) => fetchYahoo(symbol, 'D1', from, to),
  watchlistSymbols: () => watchlist.list().map((w) => w.symbol),
});
const earnings = new EarningsCache(DEFAULT_DB_PATH, (symbols) => yahooEarnings(symbols));
const filings = new FilingsCache(DEFAULT_DB_PATH, yahooFilings);
const fundamentals = new FundamentalsCache(DEFAULT_DB_PATH, (symbols) => yahooFundamentals(symbols));
const news = new NewsCache(DEFAULT_DB_PATH);
const line = createLineNotifier(lineConfigFromEnv());
const alertStore = new AlertStore(DEFAULT_DB_PATH);
const engine = createAlertEngine({
  store,
  alerts: alertStore,
  line,
  runFetch,
  findSymbol: registry.find,
  log: console.log,
  earnings: (symbol) => earnings.ensure(symbol),
});
// agy ใช้โควต้าร่วมกัน จึงเรียกทีละงาน แผนสัปดาห์ได้คิวก่อน AI ตรวจไม้
const agyBin = process.env.AGY_BIN || undefined;
const agyQueue = createAgyQueue();
// แผนรายสัปดาห์: agy เขียน แอปตรวจ เก็บใน <root>/weekly/ (ไม่ขึ้น git)
const findOrStock = (symbol: string) => registry.find(symbol) ?? usStock(symbol, symbol, 20);
const weekly = createWeeklyService({
  store,
  runFetch,
  symbols: () =>
    [...new Set([...WEEKLY.forex, ...watchlist.list().map((w) => w.symbol)])].slice(0, WEEKLY.maxSymbols).map(findOrStock),
  findSymbol: findOrStock,
  earnings: (symbol) => earnings.get(symbol),
  agy: agyQueue.wrap(createAgy({ bin: agyBin, model: process.env.AGY_MODEL || undefined }), 0),
  discord: createDiscord(process.env.DISCORD_WEBHOOK_URL),
  dir: process.env.ZONEDEE_WEEKLY_DIR ?? resolve(import.meta.dirname, '../../../weekly'),
  log: console.log,
});
const journal = new JournalStore(DEFAULT_DB_PATH);
const learn = createLearnService({ store, dbPath: DEFAULT_DB_PATH, symbols: registry.list });
// AI ตรวจไม้: ตัดสินเข้าหรือข้ามบนกระดาษเท่านั้น ไม่ส่งไป LINE, Discord หรือโบรกเกอร์
const judgeModel = process.env.AGY_JUDGE_MODEL || undefined;
const judge = createJudgeService({
  store,
  judge: new JudgeStore(DEFAULT_DB_PATH),
  findSymbol: registry.find,
  agy: agyQueue.wrap(createAgy({ bin: agyBin, model: judgeModel }), 1),
  version: () => agyVersion({ bin: agyBin }),
  usage: () => agyUsage({ bin: agyBin }),
  model: judgeModel,
  log: console.log,
});
const backup = createBackup(backupPaths(), { log: console.log });
const app = createApp({
  store,
  runFetch,
  getContract: createContractProvider(store, fetchMt5Info),
  dbPath: DEFAULT_DB_PATH,
  journal,
  alerts: { store: alertStore, engine, line },
  registry,
  userSymbols,
  watchlist,
  fx,
  scan,
  earnings,
  filings,
  fundamentals,
  news,
  weekly,
  learn,
  practice: createPracticeService({ store, journal, findSymbol: registry.find, listSymbols: registry.list }),
  today: createTodayService({ learn, journal, weekly, backup }),
  judge,
});
engine.start(30_000);
weekly.start();
backup.start();

app.listen(PORT, () => {
  console.log(`[zonedee] server พร้อมที่ http://localhost:${PORT}`);
  console.log(`[zonedee] ฐานข้อมูล: ${DEFAULT_DB_PATH}`);
  const rules = alertStore.rules().filter((r) => r.enabled).length;
  console.log(`[zonedee] แจ้งเตือน: เปิดอยู่ ${rules} กฎ · LINE ${line.configured ? 'พร้อม' : 'ยังไม่ได้ตั้งค่า (.env)'}`);
});
