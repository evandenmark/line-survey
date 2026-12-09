// Makes the placeholder clips and the two test surveys.
// The clips are synthetic system voices reading placeholder text. Nothing here comes from a show.
//
//   node tools/make_placeholders.mjs
//
// Needs macOS `say` and `ffmpeg`.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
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
rmSync(work, { recursive: true, force: true });
// Clips no survey uses any more are removed.
for (const file of readdirSync(clipsDir)) {
  if (file.endsWith(".mp3") && !clips[file.slice(0, -4)]) rmSync(join(clipsDir, file));
}

console.log(`${Object.keys(clips).length} clips in docs/clips, ${SLOTS} slots, ${assignments[1].length} clips per slot`);
