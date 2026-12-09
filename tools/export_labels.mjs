// Writes one label set's labels to a CSV file: the newest label for every person, line and question.
//
//   node tools/export_labels.mjs labels-test-type            labels stored on this computer
//   node tools/export_labels.mjs labels-test-type --remote   labels stored on Cloudflare

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { query, root, surveyId } from "./d1.mjs";

const id = surveyId(process.argv[2]);
const remote = process.argv.includes("--remote");
const set = JSON.parse(readFileSync(join(root, "surveys", `${id}.json`), "utf8"));

export function newestLabels(setId, { remote }) {
  return query(
    `SELECT name, name_key, item, question, value, note, server_at,
            (SELECT COUNT(*) FROM labels x WHERE x.label_set = l.label_set AND x.name_key = l.name_key
                AND x.item = l.item AND x.question = l.question) AS times_given
       FROM labels l
      WHERE label_set = '${setId}'
        AND id IN (SELECT MAX(id) FROM labels WHERE label_set = '${setId}' GROUP BY name_key, item, question)
      ORDER BY name_key, item, question`,
    { remote },
  );
}

const rows = newestLabels(id, { remote });
const columns = ["name", "item", "question", "value", "note", "times_given", "server_at"];
const cell = (v) => (v == null ? "" : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
mkdirSync(join(root, "exports"), { recursive: true });
const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
const file = join(root, "exports", `${id}-${remote ? "remote" : "local"}-${stamp}.csv`);
writeFileSync(file, [columns.join(","), ...rows.map((r) => columns.map((c) => cell(r[c])).join(","))].join("\n") + "\n");

const problems = [];
const items = new Map(set.items.map((i) => [i.id, i]));
for (const r of rows) {
  const item = items.get(r.item);
  const question = set.questions.find((q) => q.key === r.question);
  const choices = item && question ? (item.options && item.options[question.key]) || question.options : [];
  if (!choices.some((o) => o.key === r.value)) problems.push(`${r.name}: ${r.item}/${r.question} = ${r.value} is not one of the choices`);
}
console.log(`${id}, ${remote ? "Cloudflare" : "this computer"}: ${rows.length} labels written to ${file}`);
for (const name of [...new Set(rows.map((r) => r.name))]) {
  const mine = rows.filter((r) => r.name === name);
  const full = set.items.filter((i) => set.questions.every((q) => mine.some((r) => r.item === i.id && r.question === q.key))).length;
  const changed = mine.filter((r) => r.times_given > 1).length;
  console.log(`  ${name.padEnd(16)} ${full} of ${set.items.length} lines labelled${changed ? `, ${changed} labels changed at least once` : ""}`);
}
if (problems.length) {
  console.log(`\nCHECK FAILED: ${problems.length} problem(s)`);
  for (const p of problems) console.log(`  - ${p}`);
  process.exit(1);
}
console.log("Check passed: every label is one of the choices offered.");
