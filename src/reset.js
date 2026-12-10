// Smaže data aplikace i simulátoru. Při dalším startu vzniknou nová ukázková data.
import { rmSync } from 'node:fs';
import path from 'node:path';
const data = path.resolve(process.env.DATA_DIR || path.join(import.meta.dirname, '..', 'data'));
for (const s of ['reklamace.db', 'simulator.db'].flatMap((s) => [s, s + '-wal', s + '-shm'])) rmSync(path.join(data, s), { force: true });
rmSync(path.join(data, 'soubory'), { recursive: true, force: true });
console.log('Data smazána. Spusťte aplikaci znovu: npm start');
