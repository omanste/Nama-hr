// A guide's content changed: give it a new version, today's date (Muscat), a line at the top of "What's new" (the last
// six are kept) and the hash of its content. The portal shows the new version (no notification is sent).
//   npm run guide:bump <staff|manager|hr|pantry|recruitment> "What changed, in English | ما الذي تغيّر، بالعربية"
//   npm run guide:bump all            (only refresh the hashes, e.g. after a wording fix that needs no new version)
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { contentHash, GUIDE_IDS } from "../server/guides.mjs";

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "../server/guides");
const [id, line] = process.argv.slice(2);
const file = (g) => path.join(DIR, `${g}.json`);
const save = (g) => fs.writeFileSync(file(g.id), JSON.stringify(g, null, 1) + "\n");
const load = (g) => JSON.parse(fs.readFileSync(file(g), "utf8"));
if (id === "all") {
  for (const g of GUIDE_IDS.map(load)) { g.hash = contentHash(g); save(g); console.log(g.id, g.version, g.hash); }
  process.exit(0);
}
if (!GUIDE_IDS.includes(id) || !line || !line.includes(" | ")) {
  console.error('usage: npm run guide:bump <staff|manager|hr|pantry|recruitment> "English | عربي"   (or: npm run guide:bump all)');
  process.exit(1);
}
const g = load(id);
const [en, ar] = line.split(" | ").map((s) => s.trim());
const [maj, min] = String(g.version || "1.0").split(".").map(Number);
g.version = `${maj}.${(min || 0) + 1}`;
g.updated = new Date(Date.now() + 4 * 3600e3).toISOString().slice(0, 10);
g.whatsNew = [{ ar, en }, ...(g.whatsNew || [])].slice(0, 6);
g.hash = contentHash(g);
save(g);
console.log(`${id} → v${g.version} (${g.updated})`);
