// Writes one survey's answers to a CSV file and checks them against the survey's plan.
//
//   node tools/export.mjs test1            answers stored on this computer (local testing)
//   node tools/export.mjs test1 --remote   answers stored on Cloudflare
//
// The check fails (exit code 1) if any stored answer disagrees with the plan: a clip a listener
// should not have heard, a wrong version, a clip answered twice, or a gap in a listener's order.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { query, root, surveyId, surveyFile } from "./d1.mjs";

const id = surveyId(process.argv[2]);
const remote = process.argv.includes("--remote");
const survey = JSON.parse(readFileSync(surveyFile(id), "utf8"));

const listeners = query(`SELECT name_key, name, slot, created_at FROM listeners WHERE survey = '${id}' ORDER BY slot`, { remote });
const rows = query(
  `SELECT a.id, l.name, a.name_key, a.slot, a.pos, a.clip, a.line, a.version, a.kind, a.answer, a.plays,
          a.ms_shown, a.ms_after_end, a.undone, a.undone_at, a.client_at, a.server_at, a.detail
     FROM answers a JOIN listeners l ON l.survey = a.survey AND l.name_key = a.name_key
    WHERE a.survey = '${id}' ORDER BY a.slot, a.pos, a.id`,
  { remote },
);

const mode = survey.mode || "rate";
// On a "pick the best" survey the answer is a position (1, 2, 3). `picked` is the version that sat there.
for (const r of rows) {
  const order = (survey.clips[r.clip] || {}).order;
  if (mode === "pick") r.picked = order && /^\d+$/.test(r.answer) ? order[Number(r.answer) - 1] || "" : r.answer;
}
// An answer that asks one more thing: `more` is what was tapped there.
const asksMore = new Map(survey.answers.filter((a) => a.more).map((a) => [a.key, new Set(a.more.answers.map((m) => m.key))]));
for (const r of rows) {
  if (!asksMore.size) break;
  let more = "";
  try { more = (JSON.parse(r.detail || "{}") || {}).more || ""; } catch { /* left empty, and the check below reports it */ }
  r.more = more;
}
const columns = ["id", "name", "slot", "pos", "clip", "line", "version", "kind", "answer", ...(mode === "pick" ? ["picked"] : []), ...(asksMore.size ? ["more"] : []), "plays",
  "ms_shown", "ms_after_end", "undone", "undone_at", "client_at", "server_at", "detail"];
const cell = (v) => (v == null ? "" : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
const csv = [columns.join(","), ...rows.map((r) => columns.map((c) => cell(r[c])).join(","))].join("\n") + "\n";
mkdirSync(join(root, "exports"), { recursive: true });
const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
const file = join(root, "exports", `${id}-${remote ? "remote" : "local"}-${stamp}.csv`);
writeFileSync(file, csv);

// ---------- check against the plan ----------

const problems = [];
const answerKeys = new Set(survey.answers.map((a) => a.key));
// A stored answer is one of the buttons; on a "set it yourself" survey it is a gap a whole number of steps from the start.
function answerFits(r) {
  if (mode !== "adjust") return answerKeys.has(r.answer);
  const { step, min, max } = survey.adjust;
  const gap = Number(r.answer);
  const steps = (gap - survey.clips[r.clip].start) / step;
  return /^-?\d+\.\d{2}$/.test(r.answer) && gap >= min - 1e-9 && gap <= max + 1e-9 && Math.abs(steps - Math.round(steps)) < 1e-6;
}
const bySlot = new Map();
for (const l of listeners) {
  if (bySlot.has(l.slot)) problems.push(`slot ${l.slot} is held by two listeners`);
  if (!survey.assignments[String(l.slot)]) problems.push(`${l.name} holds slot ${l.slot}, which the survey doesn't have`);
  bySlot.set(l.slot, l);
}
// The plan itself: no listener is given the same line twice.
for (const [slot, order] of Object.entries(survey.assignments)) {
  const lines = order.map((clip) => survey.clips[clip].line);
  const repeated = lines.filter((line, i) => lines.indexOf(line) !== i);
  if (repeated.length) problems.push(`the plan gives slot ${slot} a line twice: ${[...new Set(repeated)].join(", ")}`);
}
const counted = new Map(); // name_key -> rows that count, by pos
for (const r of rows) {
  const who = `${r.name} (slot ${r.slot})`;
  const order = survey.assignments[String(r.slot)] || [];
  const planned = survey.clips[order[r.pos]];
  if (order[r.pos] !== r.clip) problems.push(`${who}: position ${r.pos} should be clip ${order[r.pos]}, stored ${r.clip}`);
  else if (planned.line !== r.line || planned.version !== r.version || planned.kind !== r.kind) {
    problems.push(`${who}: position ${r.pos} stored as ${r.line}/${r.version}/${r.kind}, plan says ${planned.line}/${planned.version}/${planned.kind}`);
  }
  if (order[r.pos] === r.clip && !answerFits(r)) problems.push(`${who}: position ${r.pos} has an answer that isn't a button: ${r.answer}`);
  if (asksMore.has(r.answer) ? !asksMore.get(r.answer).has(r.more) : asksMore.size && r.more) problems.push(`${who}: position ${r.pos} answered ${r.answer} with "${r.more}" after it`);
  if (r.undone) continue;
  const mine = counted.get(r.name_key) || new Map();
  if (mine.has(r.pos)) problems.push(`${who}: position ${r.pos} is answered twice`);
  mine.set(r.pos, r);
  counted.set(r.name_key, mine);
}
for (const l of listeners) {
  const mine = counted.get(l.name_key) || new Map();
  for (let pos = 0; pos < mine.size; pos++) {
    if (!mine.has(pos)) problems.push(`${l.name} (slot ${l.slot}): position ${pos} is missing but a later one is answered`);
  }
}

// ---------- summary ----------

console.log(`${id}, ${remote ? "Cloudflare" : "this computer"}: ${rows.length} rows written to ${file}`);
console.log("\nListeners");
for (const l of listeners) {
  const mine = counted.get(l.name_key) || new Map();
  const total = (survey.assignments[String(l.slot)] || []).length;
  const undone = rows.filter((r) => r.name_key === l.name_key && r.undone).length;
  console.log(`  slot ${l.slot}  ${l.name.padEnd(16)} ${String(mine.size).padStart(3)} of ${total} answered${undone ? `, ${undone} taken back` : ""}`);
}
console.log("\nAnswers that count, by line and version (study clips)");
const tally = new Map();
for (const mine of counted.values()) {
  for (const r of mine.values()) {
    if (r.kind !== "study") continue;
    // Pick the best is counted by exchange and by the version picked, whatever position it was heard in.
    const key = mode === "pick" ? r.line : `${r.line}  ${r.version}`;
    const t = tally.get(key) || {};
    const what = mode === "pick" ? r.picked : r.answer;
    t[what] = (t[what] || 0) + 1;
    tally.set(key, t);
  }
}
for (const key of [...tally.keys()].sort()) {
  console.log(`  ${key.padEnd(18)} ${Object.entries(tally.get(key)).map(([a, n]) => `${a} ${n}`).join(", ")}`);
}
if (problems.length) {
  console.log(`\nCHECK FAILED: ${problems.length} problem(s)`);
  for (const p of problems) console.log(`  - ${p}`);
  process.exit(1);
}
console.log("\nCheck passed: every stored answer matches the plan.");
