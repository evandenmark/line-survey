// Makes the three TEST label sets. The lines are invented placeholders: nothing here comes from a show,
// and the groups of line types are placeholders too.
//
//   node tools/make_label_placeholders.mjs

import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { compare, conflictSet } from "./conflicts.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const write = (set) => writeFileSync(join(root, "surveys", `${set.id}.json`), JSON.stringify(set, null, 2) + "\n");

// Invented exchanges of four lines, as in the surveys: two of context (`before`), line A, and line B, the one labelled.
const EXCHANGES = [
  { before: ["Ben: You're back early.", "Ana: The shed was locked when I left."], a: "Ana: Did you move the ladder?", b: "Ben: No. Why would I move the ladder?" },
  { before: ["Ana: You've gone quiet.", "Ben: She's going to find out anyway."], a: "Ben: I think we should tell her tonight.", b: "Ana: Tonight? Absolutely not." },
  { before: ["Ana: You wanted to see me?", "Caro: Sit down for a second."], a: "Caro: The results came back this morning.", b: "Ana: And?" },
  { before: ["Ben: What are you measuring?", "Ana: I've had an idea about the hallway."], a: "Ana: So I was thinking we could repaint the whole", b: "Ben: We are not repainting anything." },
  { before: ["Caro: Did you check upstairs?", "Ben: His coat is gone. So are the keys."], a: "Ben: He's not coming back, is he.", b: "Caro: No. I don't think he is." },
  { before: ["Ben: Seven to two. That's that.", "Ana: I really thought the vote would go our way."], a: "Caro: Anyway. Who wants lunch?", b: "Ben: I could eat." },
  { before: ["Ben: There she is. Fresh paint and everything.", "Ana: Wait, read me the name on the side again."], a: "Ana: You named the boat after yourself?", b: "Ben: After my grandfather. We share a name." },
  { before: ["Ben: You're not answering my messages.", "Ana: I waited at the station for two hours."], a: "Ben: I'm sorry. I should have called.", b: "Ana: Yes. You should have." },
];
const line = (text, focus) => {
  const [speaker, ...rest] = text.split(": ");
  return { speaker, text: rest.join(": "), ...(focus ? { focus: true } : {}) };
};
const items = EXCHANGES.map((x, i) => ({
  id: `j${String(i + 1).padStart(2, "0")}`,
  setup: `Placeholder exchange ${i + 1}. Invented lines, nothing from a show.`,
  lines: [...x.before.map((t) => line(t)), line(x.a), line(x.b, true)],
}));

const typeSet = {
  kind: "labels",
  id: "labels-test-type",
  title: "Test labelling: type of line",
  labellers: null,
  instructions: [
    "A test of the labelling page. The lines are invented, and the groups below are placeholders for the real ones.",
    "For each exchange, say what kind of line the highlighted one is. One tap saves it and brings up the next. You can go back and change a label at any time.",
  ],
  questions: [
    {
      key: "type",
      label: "What kind of line is the highlighted one?",
      options: [
        { key: "quick", label: "Quick answer" },
        { key: "comeback", label: "Comeback or joke" },
        { key: "cutsin", label: "Cuts in" },
        { key: "weighty", label: "Takes a moment first" },
        { key: "subject", label: "Changes the subject" },
        { key: "none", label: "None of these" },
      ],
    },
  ],
  items,
};

const moodSet = {
  kind: "labels",
  id: "labels-test-mood",
  title: "Test labelling: mood of the moment",
  labellers: null,
  instructions: [
    "A test of the labelling page. The lines are invented.",
    "For each exchange, label the mood of the scene at the moment of the highlighted line: what kind of moment it is, and how strong. Pick the kind that fits best; if two fit, pick the stronger and say so in a note. The item is saved when both are answered.",
    "The kinds, which are a draft for you to edit: Banter is joking around. Bickering is a playful or petty argument. Argument is a real one. Urgent is under pressure. Uneasy is suspense, something is wrong. Sad covers hurt. Warm is tender or sincere. Excited covers celebrating. Thoughtful is calmly working something out. Plain is plain business, passing information.",
  ],
  questions: [
    {
      key: "kind",
      label: "What kind of moment is this?",
      options: [
        { key: "banter", label: "Banter" },
        { key: "bicker", label: "Bickering" },
        { key: "argument", label: "Argument" },
        { key: "urgent", label: "Urgent" },
        { key: "uneasy", label: "Uneasy" },
        { key: "awkward", label: "Awkward" },
        { key: "sad", label: "Sad" },
        { key: "warm", label: "Warm" },
        { key: "excited", label: "Excited" },
        { key: "thoughtful", label: "Thoughtful" },
        { key: "flirt", label: "Flirting" },
        { key: "plain", label: "Plain" },
      ],
    },
    {
      key: "strength",
      label: "How strong is it?",
      options: [
        { key: "mild", label: "Mild" },
        { key: "medium", label: "Medium" },
        { key: "strong", label: "Strong" },
      ],
    },
  ],
  items: items.slice(0, 6),
};

// Two made-up sets of labels that disagree on three lines, to show the page that settles differences.
const mine = { j01: { type: "quick" }, j02: { type: "comeback" }, j03: { type: "quick" }, j04: { type: "cutsin" }, j05: { type: "weighty" }, j06: { type: "subject" }, j07: { type: "quick" }, j08: { type: "weighty" } };
const theirs = { ...mine, j02: { type: "quick" }, j06: { type: "quick" }, j08: { type: "comeback" } };
const conflicts = conflictSet(typeSet, compare(typeSet, mine, theirs).conflicts, 7);
conflicts.id = "labels-test-conflicts";
conflicts.title = "Test labelling: settle the differences";
conflicts.instructions = ["A test of the labelling page. Both sets of labels here are made up.", ...conflicts.instructions];

for (const set of [typeSet, moodSet, conflicts]) write(set);
console.log(`label sets: ${typeSet.items.length} lines to type, ${moodSet.items.length} moments, ${conflicts.items.length} differences`);
