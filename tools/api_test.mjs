// Tests the answer service end to end through its web API, with dummy listeners on the test surveys.
// Start the service first (npm run api), with test1 empty (node tools/reset_test.mjs).
//
//   node tools/api_test.mjs                     the local service
//   node tools/api_test.mjs https://...         a deployed service (test1 must be empty there too)

import assert from "node:assert/strict";

const API = process.argv[2] || "http://localhost:8787";
const ORIGIN = process.argv[3] || "http://localhost:8788";
const S = "test1";

async function call(path, body, origin = ORIGIN) {
  const res = await fetch(API + path, {
    method: body ? "POST" : "GET",
    headers: { ...(body ? { "content-type": "application/json" } : {}), ...(origin ? { origin } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, data: await res.json(), cors: res.headers.get("access-control-allow-origin") };
}
const enter = (name) => call("/api/enter", { survey: S, name });
const answer = (name, item, extra = {}) =>
  call("/api/answer", { survey: S, name, pos: item.pos, clip: item.clip, answer: "right", plays: 1, ms_shown: 9000, ms_after_end: 1200, ...extra });

let step = 0;
const done = (what) => console.log(`  ok ${++step}. ${what}`);

// Surveys
let r = await call("/api/surveys");
assert.equal(r.status, 200);
assert.deepEqual(r.data.surveys.map((s) => s.id).sort(), ["test1", "test2", "test3", "test4", "test5"]);
done("the test surveys are listed as open, a survey in parts by its first part only");

r = await call("/api/survey?s=nope");
assert.equal(r.status, 404);
done("an unknown survey is refused");

// First listener
r = await enter("Dummy One");
assert.equal(r.status, 200, JSON.stringify(r.data));
const one = r.data;
assert.equal(one.next, 0);
assert.equal(one.total, 8);
assert.equal(one.items.length, 8);
for (const item of one.items) {
  assert.deepEqual(Object.keys(item).sort(), ["clip", "file", "lines", "opens", "pos", "practice", "setup"]);
}
assert.equal(one.items[0].practice, true);
assert.equal(one.items.filter((i) => i.practice).length, 1);
done("a new name gets 8 clips, practice first, and is told nothing about versions");

r = await answer("Dummy One", one.items[0], { plays: 0 });
assert.equal(r.data.error, "not_played");
done("an answer before the clip was played is refused");

r = await answer("Dummy One", one.items[1]);
assert.equal(r.data.error, "out_of_order");
done("skipping ahead is refused");

r = await answer("Dummy One", one.items[0], { answer: "banana" });
assert.equal(r.status, 400);
done("an answer that isn't one of the buttons is refused");

for (const pos of [0, 1, 2]) {
  r = await answer("Dummy One", one.items[pos], { answer: ["early", "right", "late"][pos], plays: pos + 1 });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.next, pos + 1);
  assert.equal(r.data.can_undo, true);
}
done("three answers are saved in order");

r = await answer("Dummy One", one.items[2], { answer: "early" });
assert.equal(r.data.duplicate, true);
assert.equal(r.data.next, 3);
done("the same answer sent twice is saved once");

r = await call("/api/undo", { survey: S, name: "Dummy One" });
assert.equal(r.data.next, 2);
r = await call("/api/undo", { survey: S, name: "Dummy One" });
assert.equal(r.data.error, "undo_used");
done("the last answer can be taken back once, and only the last");

r = await answer("Dummy One", one.items[2], { answer: "right", plays: 0 });
assert.equal(r.status, 200, JSON.stringify(r.data));
assert.equal(r.data.can_undo, false);
done("after taking an answer back, a new answer is accepted without replaying");

// Leave and come back, typing the name differently
r = await enter("  dummy   ONE ");
assert.equal(r.data.next, 3);
assert.equal(r.data.name, "Dummy One");
assert.deepEqual(r.data.items, one.items);
done("the same name, typed loosely, comes back to clip 4 with the same clips");

// Second and third listeners get different slots
r = await enter("Dummy Two");
const two = r.data;
assert.equal(two.next, 0);
assert.notDeepEqual(two.items.map((i) => i.clip), one.items.map((i) => i.clip));
r = await enter("Dummy Three");
assert.equal(r.status, 200);
done("a second and third name each get their own set of clips");

r = await enter("Dummy Four");
assert.equal(r.status, 409);
assert.equal(r.data.error, "full");
done("a fourth name is told the survey is full (three places in the test)");

// Finish
for (const pos of [3, 4, 5, 6, 7]) {
  r = await answer("Dummy One", one.items[pos], { answer: "late" });
  assert.equal(r.data.next, pos + 1);
}
r = await enter("Dummy One");
assert.equal(r.data.next, 8);
done("the first listener finishes all 8, and comes back to the finished state");

r = await answer("Dummy One", { pos: 8, clip: "x" });
assert.equal(r.status, 400);
done("there is nothing to answer after the last clip");

// Who may call
r = await call("/api/surveys", null, "https://somewhere-else.example");
assert.equal(r.cors, null);
r = await call("/api/surveys", null, ORIGIN);
assert.equal(r.cors, ORIGIN);
done("only the survey page's address is allowed to call the service from a browser");

console.log(`\nAll ${step} checks passed against ${API}`);
