// Compares one person's labels with a second set of labels (a model's), reports how often they agree,
// and writes the page on which the person settles the differences.
//
//   node tools/compare_labels.mjs <label set> <name> <other-labels.json> [--remote]
//
// other-labels.json is { "<item id>": { "<question key>": "<value>" } }.
// The page is written to surveys/<label set>-conflicts.json; run `npm run deploy` to put it up.

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { compare, conflictSet } from "./conflicts.mjs";
import { query, root, surveyId, surveyFile } from "./d1.mjs";

const id = surveyId(process.argv[2]);
const who = (process.argv[3] || "").trim().toLowerCase().replace(/'/g, "");
const otherFile = process.argv[4];
const remote = process.argv.includes("--remote");
if (!who || !otherFile) throw new Error("usage: compare_labels.mjs <label set> <name> <other-labels.json> [--remote]");

const set = JSON.parse(readFileSync(surveyFile(id), "utf8"));
const theirs = JSON.parse(readFileSync(otherFile, "utf8"));
const rows = query(
  `SELECT item, question, value FROM labels WHERE label_set = '${id}' AND name_key = '${who}'
      AND id IN (SELECT MAX(id) FROM labels WHERE label_set = '${id}' AND name_key = '${who}' GROUP BY item, question)`,
  { remote },
);
const mine = {};
for (const r of rows) (mine[r.item] ||= {})[r.question] = r.value;

const { perQuestion, conflicts } = compare(set, mine, theirs);
console.log(`${id}: ${who}'s labels against ${otherFile}`);
for (const q of set.questions) {
  const s = perQuestion[q.key];
  console.log(`  ${q.key.padEnd(12)} ${s.agree} of ${s.n} agree (${(100 * s.observed).toFixed(0)}%), kappa ${s.kappa.toFixed(2)}`);
}
const page = conflictSet(set, conflicts, 20261208);
// The page that settles differences sits beside the set it came from, so a private set's page is private too.
const pageFile = join(dirname(surveyFile(id)), `${page.id}.json`);
writeFileSync(pageFile, JSON.stringify(page, null, 2) + "\n");
console.log(`  ${conflicts.length} differences written to ${pageFile}`);
