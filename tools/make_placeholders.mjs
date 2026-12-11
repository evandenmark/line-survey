// Makes the placeholder clips and the four test surveys.
// The clips are synthetic system voices reading placeholder text. Nothing here comes from a show.
//
//   node tools/make_placeholders.mjs
//
// Needs macOS `say` and `ffmpeg`.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const clipsDir = join(root, "docs", "clips");
const surveysDir = join(root, "surveys");
const work = mkdtempSync(join(tmpdir(), "placeholders-"));

const VOICE_A = "Samantha";
const VOICE_B = "Daniel";
const SLOTS = 3;

// Each line exists in three versions, which differ only in the gap between the two voices.
const VERSIONS = [
  { name: "gap_-0.30", gap: -0.3 },
  { name: "gap_0.30", gap: 0.3 },
  { name: "gap_1.20", gap: 1.2 },
];
// Every clip is four lines: two of scene context, then line A, then line B, the one being judged.
// The two voices take turns. Only the gap before line B changes between versions.
const CONTEXT_GAP = 0.3;
const LINES = [1, 2, 3, 4, 5, 6].map((n) => ({
  line: `L${n}`,
  context: [`Placeholder exchange ${n}. First line of context.`, "Second line of context."],
  a: "This is line A.",
  b: `And this is line B, the reply in exchange ${n}.`,
  setup: `Placeholder exchange ${n}. Two test voices, nothing from a show.`,
}));
// One exchange opens its scene: there is no context to play, so the screen says the scene starts here
// and the set-up sentence carries what the listener needs to know.
Object.assign(LINES[5], {
  context: [],
  opens: true,
  setup: "Placeholder exchange 6. Written set-up: this is where the test scene begins, so there are no earlier lines to hear.",
});
const PRACTICE = {
  line: "P1",
  context: ["This is a practice clip. First line of context.", "Second line of context."],
  a: "This is line A.",
  b: "And this is line B, the practice reply.",
  setup: "Practice clip. Two test voices, nothing from a show.",
  version: { name: "gap_0.30", gap: 0.3 },
};
const CATCH = {
  line: "C1",
  context: ["This clip has a very long wait. First line of context.", "Second line of context."],
  a: "This is line A.",
  b: "And here, after a long wait, is line B.",
  setup: "Placeholder exchange 7. Two test voices, nothing from a show.",
  version: { name: "gap_3.00", gap: 3.0 },
};

function run(cmd, args) {
  return execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

// Speak one sentence and trim the silence at both ends, so the gap we set is the gap that is heard.
function speak(voice, text, name) {
  const raw = join(work, `${name}.aiff`);
  const out = join(work, `${name}.wav`);
  run("say", ["-v", voice, "-o", raw, text]);
  const trim = "silenceremove=start_periods=1:start_threshold=-50dB:start_silence=0";
  run("ffmpeg", ["-y", "-v", "error", "-i", raw, "-af", `${trim},areverse,${trim},areverse`, "-ar", "44100", "-ac", "1", out]);
  const seconds = Number(run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", out]).trim());
  return { path: out, seconds };
}

function clipId(line, version, opens) {
  return createHash("sha256").update(`${line}|${version}|placeholder, four lines${opens ? ", scene start" : ""}`).digest("hex").slice(0, 10);
}

// Mix the four lines. Each starts a fixed gap after the one before ends, except the last,
// which starts `gap` seconds after line A ends (negative = overlap).
function mix(parts, gap, id) {
  const starts = [0];
  for (let i = 1; i < parts.length; i++) {
    const wait = i === parts.length - 1 ? gap : CONTEXT_GAP;
    starts.push(Math.max(0, starts[i - 1] + parts[i - 1].seconds + wait));
  }
  const out = join(clipsDir, `${id}.mp3`);
  const delayed = parts.map((_, i) => `[${i}]adelay=${Math.round(starts[i] * 1000)}[p${i}]`).join(";");
  const names = parts.map((_, i) => `[p${i}]`).join("");
  run("ffmpeg", [
    "-y", "-v", "error", ...parts.flatMap((p) => ["-i", p.path]),
    "-filter_complex", `${delayed};${names}amix=inputs=${parts.length}:normalize=0:duration=longest`,
    "-ar", "44100", "-ac", "1", "-b:a", "96k", out,
  ]);
}

// A small seeded shuffle, so the surveys come out the same on every run.
function shuffled(list, seed) {
  let state = seed >>> 0;
  const next = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
  const out = list.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

mkdirSync(clipsDir, { recursive: true });
mkdirSync(surveysDir, { recursive: true });

const clips = {};

// A clip that already exists is left alone, so rerunning this to change the surveys' text doesn't touch the audio.
function addClip(item, version, kind) {
  const id = clipId(item.line, version.name, item.opens);
  const texts = [...item.context, item.a, item.b];
  if (!existsSync(join(clipsDir, `${id}.mp3`))) {
    const parts = texts.map((text, i) => speak(i % 2 ? VOICE_B : VOICE_A, text, `${item.line}-${i}`));
    mix(parts, version.gap, id);
  }
  // The script as the listener sees it. The last line is the one being judged.
  const lines = texts.map((text, i) => ({ speaker: i % 2 ? "Voice two" : "Voice one", text }));
  clips[id] = { file: `clips/${id}.mp3`, line: item.line, version: version.name, kind, setup: item.setup, lines, ...(item.opens ? { opens: true } : {}) };
  return id;
}

const byLine = {};
for (const item of LINES) {
  byLine[item.line] = VERSIONS.map((v) => addClip(item, v, "study"));
}
const practiceId = addClip(PRACTICE, PRACTICE.version, "practice");
const catchId = addClip(CATCH, CATCH.version, "catch");

// Each slot hears every line once, in one version. The version rotates across slots,
// so across the three slots every line is heard in every version.
const assignments = {};
for (let slot = 1; slot <= SLOTS; slot++) {
  const study = LINES.map((item, i) => byLine[item.line][(i + slot) % VERSIONS.length]);
  const order = shuffled(study, 1000 + slot);
  order.splice(3, 0, catchId);
  assignments[slot] = [practiceId, ...order];
}

const base = { open: true, slots: SLOTS, clips, assignments };
const test1 = {
  id: "test1",
  title: "Test survey 1 (timing)",
  intro: "A test of the survey site. The clips are two computer voices reading placeholder lines.",
  instructions: [
    "This is the first in a series of tests on audio delivery.",
    "In this test we are trying to understand how quickly the next voice should come in. Sometimes a line should jump right on the one before it; sometimes there needs to be a beat. It often depends on the context of the scene and the style in which the lines are said. Are we having a heated argument? A thoughtful debate? A sad conversation?",
    "You will listen to four lines of a Whispers episode, with the script on screen: two lines of context, then an exchange of two lines. Your job is to judge whether the final line, the highlighted one, came in too early, about right, or too late after the line before it. Does it need to be snappier, or should there be a moment of silence to carry the emotional tone?",
  ],
  task: "Judge the highlighted line: did it come in too early, about right, or too late?",
  question: "The highlighted line came in:",
  answers: [
    { key: "early", label: "Too early" },
    { key: "right", label: "About right" },
    { key: "late", label: "Too late" },
  ],
  ...base,
};
const test2 = {
  id: "test2",
  title: "Test survey 2 (delivery)",
  intro: "A test of the survey site. The clips are two computer voices reading placeholder lines.",
  instructions: [
    "This is the second in a series of tests on audio delivery. (Draft wording, to be replaced.)",
    "In this test we are trying to understand how a line should be said. You will listen to four lines of a Whispers episode, with the script on screen: two lines of context, then an exchange of two lines. Your job is to judge the way the final line, the highlighted one, was said: does it fit the scene and the lines before it?",
  ],
  task: "Judge the way the highlighted line was said.",
  question: "The way the highlighted line was said:",
  answers: [
    // The explanations are a draft for Evan to edit.
    { key: "right", label: "About right", help: "The line is said the way this moment calls for." },
    { key: "flat", label: "Too flat", help: "The right feeling, but not enough of it: underplayed, or read without much life." },
    { key: "much", label: "Too much", help: "The right feeling, but overdone: bigger or more intense than this moment calls for." },
    { key: "emotion", label: "Wrong emotion for the scene", help: "The feeling doesn't fit what is happening. For example, cheerful in a tense moment." },
    { key: "emphasis", label: "Wrong word emphasised", help: "The stress lands on a word that changes or muddles what the line means." },
    { key: "inconsistent", label: "Character is emotionally inconsistent", help: "The character's feeling doesn't follow from how they sounded on their own earlier line, and nothing in the script explains the change." },
    { key: "glitch", label: "Glitch", help: "A technical fault: a garbled or cut-off word, a stray noise, a robotic sound." },
  ],
  ...base,
};
writeFileSync(join(surveysDir, "test1.json"), JSON.stringify(test1, null, 2) + "\n");
writeFileSync(join(surveysDir, "test2.json"), JSON.stringify(test2, null, 2) + "\n");

// ---------- test survey 3: the listener sets the timing ----------
//
// A clip is three recordings: the context (ending in the pause before line A), line A and line B.
// The page puts them together, so the gap can be moved. They are FLAC, which has no padding at either end.

const ADJUST = { step: 0.15, min: -0.9, max: 2.1, fade: 0.4 };
const STARTS = [-0.3, 1.2];

function flac(input, filters, id) {
  run("ffmpeg", ["-y", "-v", "error", ...input, ...filters, "-ar", "44100", "-ac", "1", "-c:a", "flac", join(clipsDir, `${id}.flac`)]);
}
function partId(line, part) {
  return createHash("sha256").update(`${line}|${part}|placeholder part`).digest("hex").slice(0, 10);
}

const SET_LINES = [1, 2, 3, 4].map((n) => ({
  line: `S${n}`,
  context: [`Set it yourself, exchange ${n}. First line of context.`, "Second line of context."],
  a: `This is line A of exchange ${n}.`,
  b: "And this is line B, the one you move.",
  setup: `Placeholder exchange ${n}. Two test voices, nothing from a show.`,
}));
Object.assign(SET_LINES[3], {
  context: [],
  opens: true,
  setup: "Placeholder exchange 4. Written set-up: this is where the test scene begins, so there are no earlier lines to hear.",
});
const SET_PRACTICE = {
  line: "SP1",
  context: ["This is a practice clip. First line of context.", "Second line of context."],
  a: "This is line A.",
  b: "And this is line B, the one you move.",
  setup: "Practice clip. Two test voices, nothing from a show.",
};

const setClips = {};
function addSetClip(item, start, kind) {
  const texts = [...item.context, item.a, item.b];
  const ids = { context: item.context.length ? partId(item.line, "context") : null, a: partId(item.line, "a"), b: partId(item.line, "b") };
  if (!existsSync(join(clipsDir, `${ids.b}.flac`))) {
    const spoken = texts.map((text, i) => speak(i % 2 ? VOICE_B : VOICE_A, text, `${item.line}-${i}`));
    const [a, b] = spoken.slice(-2);
    flac(["-i", a.path], [], ids.a);
    flac(["-i", b.path], [], ids.b);
    if (ids.context) {
      // The context lines, each followed by the fixed pause, the last pause being the one before line A.
      const context = spoken.slice(0, -2);
      const padded = context.map((_, i) => `[${i}]apad=pad_dur=${CONTEXT_GAP}[c${i}]`).join(";");
      flac(context.flatMap((p) => ["-i", p.path]), ["-filter_complex", `${padded};${context.map((_, i) => `[c${i}]`).join("")}concat=n=${context.length}:v=0:a=1`], ids.context);
    }
  }
  const id = createHash("sha256").update(`${item.line}|start_${start.toFixed(2)}|placeholder set`).digest("hex").slice(0, 10);
  const lines = texts.map((text, i) => ({ speaker: i % 2 ? "Voice two" : "Voice one", text }));
  setClips[id] = {
    parts: { context: ids.context && `clips/${ids.context}.flac`, a: `clips/${ids.a}.flac`, b: `clips/${ids.b}.flac` },
    start, line: item.line, version: `start_${start.toFixed(2)}`, kind, setup: item.setup, lines, ...(item.opens ? { opens: true } : {}),
  };
  return id;
}
const setByLine = Object.fromEntries(SET_LINES.map((item) => [item.line, STARTS.map((start) => addSetClip(item, start, "study"))]));
const setPractice = addSetClip(SET_PRACTICE, STARTS[0], "practice");
const setAssignments = {};
for (let slot = 1; slot <= SLOTS; slot++) {
  // Each slot sets every exchange once. The start alternates, so each exchange is set from both sides.
  const study = SET_LINES.map((item, i) => setByLine[item.line][(i + slot) % STARTS.length]);
  setAssignments[slot] = [setPractice, ...shuffled(study, 3000 + slot)];
}
const test3 = {
  id: "test3",
  title: "Test survey 3 (set the timing)",
  intro: "A test of the survey site. The clips are two computer voices reading placeholder lines.",
  mode: "adjust",
  adjust: ADJUST,
  instructions: [
    // Draft wording, for Evan to edit.
    "Set the timing yourself. Same job, different tool.",
    "Play the clip. If the highlighted line comes in too late, tap Earlier. If it comes in too early, tap Later. Each tap moves it a little and plays the last two lines again. Keep going until it sounds right, then tap Sounds right.",
    "A line can come in over the end of the one before it and cut the speaker off, if that is what the moment wants. There is no number to aim for. Trust your ear.",
  ],
  steps: ["Tap Play and listen to the end.", "Tap Earlier or Later until the highlighted line comes in at the right moment.", "Tap Sounds right. The next clip comes up."],
  task: "Move the highlighted line until it comes in at the right moment.",
  question: "Move the highlighted line until it sounds right:",
  judge: "Move this line",
  answers: [],
  open: true,
  slots: SLOTS,
  clips: setClips,
  assignments: setAssignments,
};
writeFileSync(join(surveysDir, "test3.json"), JSON.stringify(test3, null, 2) + "\n");

// ---------- test survey 4: pick the best of three timings ----------
//
// Each exchange is line A and line B only, mixed at three timings. A clip is one exchange with its three
// recordings in one of the six possible orders; the listener sees them as 1, 2 and 3.

const TIMINGS = [
  { name: "wait", gap: 0.3 },
  { name: "at0", gap: 0 },
  { name: "in03", gap: -0.3 },
];
const ORDERS = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];

// Line A then line B. When B starts before A has ended, A carries on under it and fades to silence.
function mixPair(a, b, gap, id) {
  const bStarts = a.seconds + gap;
  const fadeA = gap < 0 ? `afade=t=out:st=${bStarts.toFixed(3)}:d=${ADJUST.fade},` : "";
  run("ffmpeg", [
    "-y", "-v", "error", "-i", a.path, "-i", b.path,
    "-filter_complex", `[0]${fadeA}anull[a];[1]adelay=${Math.round(bStarts * 1000)}[b];[a][b]amix=inputs=2:normalize=0:duration=longest`,
    "-ar", "44100", "-ac", "1", "-b:a", "96k", join(clipsDir, `${id}.mp3`),
  ]);
}

const PICK_LINES = [1, 2, 3, 4].map((n) => ({
  line: `K${n}`,
  context: [`Pick the best, exchange ${n}. This line is shown but not played.`, "Nor is this one."],
  a: `This is line A of exchange ${n}, and it runs on a little.`,
  b: "And this is line B.",
  setup: `Placeholder exchange ${n}. Two test voices, nothing from a show.`,
}));
const PICK_PRACTICE = {
  line: "KP1",
  context: ["This is a practice exchange. This line is shown but not played.", "Nor is this one."],
  a: "This is line A, and it runs on a little.",
  b: "And this is line B.",
  setup: "Practice. Two test voices, nothing from a show.",
};

const pickClips = {};
function addPickClips(item, kind) {
  // A recording's name says nothing about its timing.
  const files = TIMINGS.map((t) => createHash("sha256").update(`${item.line}|${t.name}|placeholder pick`).digest("hex").slice(0, 10));
  if (!files.every((f) => existsSync(join(clipsDir, `${f}.mp3`)))) {
    const a = speak(VOICE_A, item.a, `${item.line}-a`);
    const b = speak(VOICE_B, item.b, `${item.line}-b`);
    TIMINGS.forEach((t, i) => mixPair(a, b, t.gap, files[i]));
  }
  const lines = [
    ...item.context.map((text, i) => ({ speaker: i % 2 ? "Voice two" : "Voice one", text, unplayed: true })),
    { speaker: "Voice one", text: item.a },
    { speaker: "Voice two", text: item.b },
  ];
  return ORDERS.map((order) => {
    const names = order.map((i) => TIMINGS[i].name);
    const id = createHash("sha256").update(`${item.line}|${names.join(">")}|placeholder pick order`).digest("hex").slice(0, 10);
    pickClips[id] = {
      files: order.map((i) => `clips/${files[i]}.mp3`), order: names,
      line: item.line, version: names.join(">"), kind, setup: item.setup, lines,
    };
    return id;
  });
}
const pickByLine = Object.fromEntries(PICK_LINES.map((item) => [item.line, addPickClips(item, "study")]));
const pickPractice = addPickClips(PICK_PRACTICE, "practice");
// Only the practice order that is used stays in the survey.
for (const id of pickPractice.slice(1)) delete pickClips[id];
const pickAssignments = {};
for (let slot = 1; slot <= SLOTS; slot++) {
  // The order of the three timings is drawn for each slot and each exchange.
  const study = PICK_LINES.map((item, i) => shuffled(pickByLine[item.line], 4000 + 10 * slot + i)[0]);
  pickAssignments[slot] = [pickPractice[0], ...shuffled(study, 5000 + slot)];
}
for (const id of Object.keys(pickClips)) {
  if (!Object.values(pickAssignments).some((order) => order.includes(id))) delete pickClips[id];
}
const test4 = {
  id: "test4",
  title: "Test survey 4 (pick the best timing)",
  intro: "A test of the survey site. The clips are two computer voices reading placeholder lines.",
  mode: "pick",
  noun: "exchanges",
  instructions: [
    // Draft wording, for Evan to edit.
    "Pick the best timing.",
    "You will hear the same two lines three times. The only thing that changes is when the second line comes in. Play all three, as often as you like, and tap the number of the one that sounds best. If you cannot hear a difference, tap No difference.",
  ],
  steps: ["Play 1, 2 and 3, each to the end. Play any of them again if you like.", "Tap the one that sounds best, or No difference. The next exchange comes up."],
  task: "Pick the timing of the highlighted line that sounds best.",
  question: "Which timing of the highlighted line sounds best?",
  judge: "Listen for when this line comes in",
  answers: [
    { key: "1", label: "1 is best" },
    { key: "2", label: "2 is best" },
    { key: "3", label: "3 is best" },
    { key: "none", label: "No difference" },
  ],
  open: true,
  slots: SLOTS,
  clips: pickClips,
  assignments: pickAssignments,
};
writeFileSync(join(surveysDir, "test4.json"), JSON.stringify(test4, null, 2) + "\n");

rmSync(work, { recursive: true, force: true });
// Recordings that no survey mentions any more are removed. Every survey file is read, the private ones too,
// so this never touches a real survey's recordings.
const mentioned = new Set();
for (const dir of [surveysDir, join(surveysDir, "private")]) {
  if (!existsSync(dir)) continue;
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".json"))) {
    for (const m of readFileSync(join(dir, file), "utf8").matchAll(/clips\/([\w.-]+)/g)) mentioned.add(m[1]);
  }
}
for (const file of readdirSync(clipsDir)) {
  if (!mentioned.has(file)) rmSync(join(clipsDir, file));
}

console.log(`${readdirSync(clipsDir).length} recordings in docs/clips; ${SLOTS} slots; ${assignments[1].length}, ${setAssignments[1].length} and ${pickAssignments[1].length} items per slot in tests 1-2, 3 and 4`);
