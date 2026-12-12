// Writes three small test surveys that together are one survey in parts: test5, then test6, then test7.
// They reuse the placeholder clips of test2, test4 and test1, so run `npm run placeholders` first if those change.
//
//   node tools/make_parts_test.mjs
//
// What they exercise:
//   test5  one answer asks one more thing when tapped (`more`); slot 1 is kept for the name "Dummy Keeper"
//   test6  a later part (`after`, `slots_from`); the listener in slot 1 has nothing to do in it
//   test7  the last part

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (id) => JSON.parse(readFileSync(join(root, "surveys", `${id}.json`), "utf8"));
const intro = "A test of the survey site. The clips are two computer voices reading placeholder lines.";

// The first `count` clips of slot `from` of another test survey, for each of three slots here.
function take(source, count) {
  const clips = {};
  const assignments = {};
  for (const slot of ["1", "2", "3"]) {
    assignments[slot] = source.assignments[slot].slice(0, count);
    for (const id of assignments[slot]) clips[id] = source.clips[id];
  }
  return { clips, assignments };
}

const said = read("test2");
const five = {
  id: "test5",
  title: "Test survey 5 (three parts in a row)",
  intro,
  section: "Part 1",
  autoplay: true,
  instructions: ["Part 1 of a test in three parts. Judge the way the highlighted line was said.", "One answer, **Wrong: Delivery**, asks one more thing when you tap it."],
  task: "Judge the way the highlighted line was said.",
  question: "The way the highlighted line was said:",
  answers: [
    { key: "right", label: "About Right", help: "The line is said the way this moment calls for." },
    { key: "emotion", label: "Wrong: Emotion", help: "The feeling doesn't fit what is happening in the scene. For example, cheerful in a tense moment." },
    {
      key: "delivery", label: "Wrong: Delivery", help: "The feeling fits, but the way it is said is off: too flat, overdone, or the stress on the wrong word.",
      more: { question: "What is off?", answers: [{ key: "flat", label: "Too flat" }, { key: "much", label: "Too much" }, { key: "stress", label: "Wrong word stressed" }] },
    },
    { key: "inconsistent", label: "Wrong: Inconsistent", help: "The line doesn't continue from the lines before it, whether the same character's or another's: the feeling jumps, or it sounds as if it was produced separately (a different level or sound)." },
    { key: "glitch", label: "Glitch", help: "A technical fault: a garbled or cut-off word, a stray noise, a robotic sound." },
  ],
  open: true,
  slots: 3,
  reserved: { 1: ["dummy keeper"] },
  then: "test6",
  ...take(said, 3),
};

const pick = read("test4");
const six = {
  ...Object.fromEntries(Object.entries(pick).filter(([k]) => !["clips", "assignments"].includes(k))),
  id: "test6",
  title: "Pick the best timing",
  section: "Part 2",
  after: "test5",
  slots_from: "test5",
  then: "test7",
  ...take(pick, 2),
};
six.assignments["1"] = []; // the listener in slot 1 skips this part

const timing = read("test1");
const seven = {
  ...Object.fromEntries(Object.entries(timing).filter(([k]) => !["clips", "assignments"].includes(k))),
  id: "test7",
  title: "Timing",
  section: "Part 3",
  after: "test6",
  slots_from: "test5",
  ...take(timing, 2),
};

for (const survey of [five, six, seven]) {
  writeFileSync(join(root, "surveys", `${survey.id}.json`), JSON.stringify(survey, null, 1) + "\n");
  console.log(`${survey.id}: ${Object.keys(survey.clips).length} clips`);
}
