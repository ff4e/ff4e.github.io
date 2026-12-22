/** Put the counts of `test/undo-repeat-scan.test.ts` (out/undo-repeat-scan/) into catalog.json. */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const file = new URL('./catalog.json', import.meta.url);
const out = new URL('../../out/undo-repeat-scan/', import.meta.url);
const catalog = JSON.parse(readFileSync(file, 'utf8'));
let rooms = 0;
for (const [room, conversations] of Object.entries(catalog.rooms)) {
  const scan = new URL(`${room}.json`, out);
  if (!existsSync(scan)) continue;
  rooms++;
  const { counts } = JSON.parse(readFileSync(scan, 'utf8'));
  for (const c of conversations) Object.assign(c, counts[c.id] ?? { undone: 0, back: 0, repeats: 0 });
}
writeFileSync(file, `${JSON.stringify(catalog, null, 1)}\n`);
console.log(`counts of ${rooms} rooms written to tools/lines-studio/catalog.json`);
