// Tests a survey in parts through the answer service's web API, with dummy listeners: test5, then test6, then test7.
// Start the service first (npm run api), with the test surveys empty (node tools/reset_test.mjs).
//
//   node tools/parts_test.mjs                     the local service
//   node tools/parts_test.mjs https://...         a deployed service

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
const enter = (survey, name) => call("/api/enter", { survey, name });
const send = (survey, name, item, extra) =>
  call("/api/answer", { survey, name, pos: item.pos, clip: item.clip, plays: 3, ms_shown: 9000, ms_after_end: 1200, ...extra });

let step = 0;
const done = (what) => console.log(`  ok ${++step}. ${what}`);

let r = await call("/api/surveys");
assert.ok(r.data.surveys.some((s) => s.id === "test5"));
assert.ok(!r.data.surveys.some((s) => s.id === "test6" || s.id === "test7"));
done("only the first part of a survey in parts is listed");

r = await call("/api/survey?s=test5");
assert.equal(r.data.then, "test6");
assert.equal(r.data.section, "Part 1");
assert.equal(r.data.first, true);
assert.equal(r.data.autoplay, true);
assert.equal(r.data.answers.find((a) => a.key === "delivery").more.answers.length, 3);
done("the first part names the part after it, its own name, and the answer that asks one more thing");

// ---------- a reserved slot ----------

r = await enter("test5", "Dummy Other");
assert.equal(r.status, 200, JSON.stringify(r.data));
const other = r.data.items;
r = await enter("test5", "Dummy Third");
const third = r.data.items;
r = await enter("test5", "Dummy Fourth");
assert.equal(r.data.error, "full");
done("two listeners take slots 2 and 3, and a third is told the survey is full while slot 1 is kept");

r = await enter("test5", "dummy  KEEPER");
assert.equal(r.status, 200, JSON.stringify(r.data));
const keeper = r.data.items;
assert.notDeepEqual(keeper.map((i) => i.clip), other.map((i) => i.clip));
assert.notDeepEqual(keeper.map((i) => i.clip), third.map((i) => i.clip));
done("the named listener gets the slot kept for them");

// ---------- parts in order ----------

r = await enter("test6", "Dummy Other");
assert.equal(r.status, 409);
assert.equal(r.data.error, "not_yet");
assert.equal(r.data.go, "test5");
r = await enter("test7", "Dummy Stranger");
assert.equal(r.data.error, "not_yet");
assert.equal(r.data.go, "test6");
done("a later part does not open before the part before it is finished, and says which part to go to");

// ---------- one more thing ----------

r = await send("test5", "Dummy Other", other[0], { answer: "delivery" });
assert.equal(r.status, 400);
r = await send("test5", "Dummy Other", other[0], { answer: "delivery", detail: { more: "loud" } });
assert.equal(r.status, 400);
done("the answer that asks one more thing is refused without it, or with something that is not one of its buttons");

r = await send("test5", "Dummy Other", other[0], { answer: "delivery", detail: { more: "flat", junk: "x".repeat(50) } });
assert.equal(r.status, 200, JSON.stringify(r.data));
r = await send("test5", "Dummy Other", other[1], { answer: "right" });
assert.equal(r.status, 200, JSON.stringify(r.data));
r = await send("test5", "Dummy Other", other[2], { answer: "delivery", detail: { more: "stress" } });
assert.equal(r.status, 200, JSON.stringify(r.data));
assert.equal(r.data.next, 3);
done("it is saved with what was tapped, and a plain answer is saved as before");

// ---------- the same slot in every part ----------

r = await enter("test6", "Dummy Other");
assert.equal(r.status, 200, JSON.stringify(r.data));
assert.equal(r.data.mode, "pick");
assert.equal(r.data.items.length, 2);
const otherPick = r.data.items;
for (const item of keeper) {
  r = await send("test5", "Dummy Keeper", item, { answer: "glitch" });
  assert.equal(r.status, 200, JSON.stringify(r.data));
}
r = await enter("test6", "Dummy Keeper");
assert.equal(r.status, 200, JSON.stringify(r.data));
assert.equal(r.data.items.length, 0);
assert.equal(r.data.total, 0);
assert.equal(r.data.then, "test7");
done("the second part opens once the first is finished; the listener in slot 1 has nothing to do in it");

r = await enter("test7", "Dummy Keeper");
assert.equal(r.status, 200, JSON.stringify(r.data));
const keeperLast = r.data.items;
assert.equal(keeperLast.length, 2);
assert.equal(r.data.then, null);
done("a part with nothing to do counts as finished, and the last part names no part after it");

for (const item of otherPick) {
  r = await send("test6", "Dummy Other", item, { answer: "none", detail: { plays: [1, 1, 1] } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
}
r = await enter("test7", "Dummy Other");
assert.equal(r.status, 200, JSON.stringify(r.data));
assert.notDeepEqual(r.data.items.map((i) => i.clip), keeperLast.map((i) => i.clip));
for (const item of third) {
  r = await send("test5", "Dummy Third", item, { answer: "right" });
  assert.equal(r.status, 200, JSON.stringify(r.data));
}
r = await enter("test6", "Dummy Third");
assert.notDeepEqual(r.data.items.map((i) => i.clip), otherPick.map((i) => i.clip));
done("each listener keeps their own slot's clips in every part");

console.log(`\nAll ${step} checks passed against ${API}`);
