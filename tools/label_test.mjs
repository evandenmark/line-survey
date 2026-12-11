// Tests the labelling routes of the answer service with a dummy labeller on the test label sets.
// Start the service first (npm run api) with the test data empty (node tools/reset_test.mjs).
//
//   node tools/label_test.mjs [https://deployed-service] [https://page-origin]

import assert from "node:assert/strict";

const API = process.argv[2] || "http://localhost:8787";
const ORIGIN = process.argv[3] || "http://localhost:8788";

async function call(path, body) {
  const res = await fetch(API + path, {
    method: body ? "POST" : "GET",
    headers: { ...(body ? { "content-type": "application/json" } : {}), origin: ORIGIN },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, data: await res.json() };
}
const enter = (set, name = "Dummy One") => call("/api/label/enter", { set, name });
const save = (set, item, answers, note, name = "Dummy One") => call("/api/label/save", { set, name, item, answers, note });

let step = 0;
const done = (what) => console.log(`  ok ${++step}. ${what}`);

let r = await call("/api/labelsets");
assert.deepEqual(r.data.sets.map((s) => s.id).sort(), ["labels-test-conflicts", "labels-test-mood", "labels-test-type"]);
r = await call("/api/surveys");
assert.deepEqual(r.data.surveys.map((s) => s.id).sort(), ["test1", "test2", "test3", "test4", "test5"]);
done("the three test label sets are listed, apart from the listening surveys");

r = await call("/api/labelset?s=nope");
assert.equal(r.status, 404);
done("an unknown label set is refused");

r = await enter("labels-test-type");
assert.equal(r.status, 200, JSON.stringify(r.data));
assert.equal(r.data.items.length, 8);
assert.deepEqual(r.data.labels, {});
assert.equal(r.data.items[0].lines.at(-1).focus, true);
done("a new labeller gets 8 exchanges and no labels yet");

r = await save("labels-test-type", "j01", { type: "banana" });
assert.equal(r.status, 400);
r = await save("labels-test-type", "j99", { type: "quick" });
assert.equal(r.status, 400);
r = await save("labels-test-type", "j01", {});
assert.equal(r.status, 400);
done("a label that isn't a button, an unknown line, and an empty answer are refused");

r = await save("labels-test-type", "j01", { type: "quick" });
assert.equal(r.status, 200, JSON.stringify(r.data));
r = await save("labels-test-type", "j02", { type: "comeback" }, "  a note   with spaces ");
assert.equal(r.status, 200);
r = await enter("labels-test-type", " dummy  ONE ");
assert.deepEqual(r.data.labels, { j01: { type: "quick" }, j02: { type: "comeback" } });
assert.deepEqual(r.data.notes, { j02: "a note with spaces" });
done("two labels and a note are saved and come back under the same name, typed loosely");

r = await save("labels-test-type", "j01", { type: "weighty" });
r = await enter("labels-test-type");
assert.equal(r.data.labels.j01.type, "weighty");
done("a changed label replaces the earlier one");

r = await enter("labels-test-type", "Dummy Two");
assert.deepEqual(r.data.labels, {});
done("a second name has its own labels");

r = await save("labels-test-mood", "j01", { kind: "argument" });
assert.equal(r.status, 400);
r = await save("labels-test-mood", "j01", { kind: "argument", strength: "strong" });
assert.equal(r.status, 200, JSON.stringify(r.data));
r = await enter("labels-test-mood");
assert.deepEqual(r.data.labels.j01, { kind: "argument", strength: "strong" });
done("a mood label needs both answers, and both are saved together");

r = await enter("labels-test-conflicts");
const first = r.data.items[0];
const offered = first.options.settled.map((o) => o.key);
assert.equal(offered.length, 3);
assert.equal(offered[2], "__neither");
r = await save("labels-test-conflicts", first.id, { settled: "cutsin" });
assert.equal(r.status, offered.includes("cutsin") ? 200 : 400);
r = await save("labels-test-conflicts", first.id, { settled: offered[0] });
assert.equal(r.status, 200, JSON.stringify(r.data));
done("a difference offers its two labels and Neither, and accepts only those");

console.log(`\nAll ${step} labelling checks passed against ${API}`);
