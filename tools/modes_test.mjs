// Tests the two other kinds of clip through the answer service's web API, with dummy listeners:
// test3 (the listener sets the timing) and test4 (pick the best of three).
// Start the service first (npm run api), with the test surveys empty (node tools/reset_test.mjs).
//
//   node tools/modes_test.mjs                     the local service
//   node tools/modes_test.mjs https://...         a deployed service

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
const send = (survey, name, item, extra) =>
  call("/api/answer", { survey, name, pos: item.pos, clip: item.clip, plays: 3, ms_shown: 9000, ms_after_end: 1200, ...extra });

let step = 0;
const done = (what) => console.log(`  ok ${++step}. ${what}`);

// ---------- the listener sets the timing ----------

let r = await call("/api/survey?s=test3");
assert.equal(r.data.mode, "adjust");
assert.deepEqual(r.data.adjust, { step: 0.15, min: -0.9, max: 2.1, fade: 0.4 });
done("test3 says it is a set-it-yourself survey, with its step, range and fade");

r = await call("/api/enter", { survey: "test3", name: "Dummy Set" });
assert.equal(r.status, 200, JSON.stringify(r.data));
const set = r.data.items;
assert.equal(set.length, 5);
for (const item of set) {
  assert.deepEqual(Object.keys(item).sort(), ["a_tail", "b_head", "clip", "lines", "opens", "parts", "pos", "practice", "setup", "start"]);
  assert.deepEqual(Object.keys(item.parts).sort(), ["a", "b", "context"]);
  assert.ok([-0.3, 1.2].includes(item.start));
  assert.equal(item.parts.context === null, item.opens);
}
assert.equal(set.filter((i) => i.opens).length, 1);
done("a listener gets 5 clips, each as three recordings and a starting gap; the one that opens its scene has no context");

for (const bad of ["0.5", "0.50", "right", "3.00", "-1.05", 0.45]) {
  r = await send("test3", "Dummy Set", set[0], { answer: bad });
  assert.equal(r.status, 400, `${bad} was accepted`);
}
done("a gap off the steps, out of range or not a gap is refused");

r = await send("test3", "Dummy Set", set[0], { answer: (set[0].start + 0.45).toFixed(2), detail: { path: [set[0].start, 0, 0.15], whole: 1 } });
assert.equal(r.status, 200, JSON.stringify(r.data));
assert.equal(r.data.next, 1);
r = await send("test3", "Dummy Set", set[1], { answer: "-0.90" });
assert.equal(r.status, 200, JSON.stringify(r.data));
r = await send("test3", "Dummy Set", set[2], { answer: "2.10" });
assert.equal(r.status, 200, JSON.stringify(r.data));
done("a gap on the steps is saved, and so are both ends of the range");

r = await call("/api/undo", { survey: "test3", name: "Dummy Set" });
assert.equal(r.data.next, 2);
r = await send("test3", "Dummy Set", set[2], { answer: "0.00" });
assert.equal(r.status, 200, JSON.stringify(r.data));
done("a setting can be taken back and set again");

// ---------- pick the best ----------

r = await call("/api/survey?s=test4");
assert.equal(r.data.mode, "pick");
assert.deepEqual(r.data.answers.map((a) => a.key), ["1", "2", "3", "none"]);
done("test4 says it is a pick-the-best survey with four answers");

r = await call("/api/enter", { survey: "test4", name: "Dummy Pick" });
assert.equal(r.status, 200, JSON.stringify(r.data));
const pick = r.data.items;
assert.equal(pick.length, 5);
for (const item of pick) {
  assert.deepEqual(Object.keys(item).sort(), ["clip", "files", "lines", "opens", "pos", "practice", "setup"]);
  assert.equal(item.files.length, 3);
  assert.equal(new Set(item.files).size, 3);
  assert.deepEqual(item.lines.map((l) => Boolean(l.unplayed)), [true, true, false, false]);
}
assert.ok(!JSON.stringify(pick).match(/wait|at0|in03|order|version/));
done("a listener gets 5 exchanges of three recordings each, two lines shown but not played, and nothing about which timing is which");

r = await send("test4", "Dummy Pick", pick[0], { answer: "1", plays: 2 });
assert.equal(r.data.error, "not_played");
done("an answer before all three were played is refused");

r = await send("test4", "Dummy Pick", pick[0], { answer: "4" });
assert.equal(r.status, 400);
r = await send("test4", "Dummy Pick", pick[0], { answer: "2", detail: { plays: [1, 1, 1] } });
assert.equal(r.status, 200, JSON.stringify(r.data));
r = await send("test4", "Dummy Pick", pick[1], { answer: "none", plays: 5, detail: { plays: [2, 2, 1] } });
assert.equal(r.status, 200, JSON.stringify(r.data));
assert.equal(r.data.next, 2);
done("a pick and a 'no difference' are saved");

console.log(`\nAll ${step} checks passed against ${API}`);
