// The answer service: gives each listener their clips, in their order, and stores their answers.
//
//   GET  /api/surveys            the open surveys
//   GET  /api/survey?s=<id>      one survey's title, question and answer buttons
//   POST /api/enter              {survey, name}   -> the listener's clips and where they left off
//   POST /api/answer             {survey, name, pos, clip, answer, plays, ...}
//   POST /api/undo               {survey, name}   -> takes back the answer just given
//
// A survey has one of three kinds of clip (its `mode`):
//   rate    one recording, one tap on an answer (the default)
//   adjust  the listener moves the last line earlier or later until it sounds right; the answer is the gap
//   pick    the same exchange in several versions; the answer is the position of the one picked, or "none"
//
// Labelling (one person putting labels on lines, not a listening survey):
//   GET  /api/labelsets          the label sets
//   GET  /api/labelset?s=<id>    one label set's title, instructions and questions
//   POST /api/label/enter        {set, name}      -> the items and the labels already given
//   POST /api/label/save         {set, name, item, answers, note}
//
// A survey can be one part of a longer one. Each part is a survey file of its own, joined by three fields:
//   then        the part that follows this one
//   after       the part that must be finished before this one opens
//   slots_from  the part whose numbered slot a listener keeps here, so one person hears one plan throughout
// `autoplay: true` has the page start each clip by itself a moment after it comes up.
// `reserved` keeps a slot for named people ({"1": ["sam"]}), and `listed: false` keeps a survey out of the list.
// An answer can ask one more thing when it is tapped (`more`: a question and its own answers); what is tapped
// there is stored in the answer's detail.
//
// A listener never learns which version of a line a clip is: that stays here and in the database.

import { SURVEYS, LABEL_SETS } from "./surveys.js";

const MAX_NAME = 40;

export default {
  async fetch(request, env) {
    const cors = corsHeaders(request, env);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    try {
      const { status, body } = await route(request, env);
      return reply(body, status, cors);
    } catch (err) {
      console.error("unhandled", err && err.stack ? err.stack : String(err));
      return reply({ error: "server", message: "Something went wrong saving that. Please try again." }, 500, cors);
    }
  },
};

function reply(body, status, cors) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...cors },
  });
}

function corsHeaders(request, env) {
  const origin = request.headers.get("Origin");
  if (!origin) return {};
  const allowed = (env.ALLOWED_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean);
  const local = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
  if (!allowed.includes(origin) && !(env.ALLOW_LOCAL === "1" && local)) return {};
  return {
    "access-control-allow-origin": origin,
    "access-control-allow-methods": "GET, POST, OPTIONS",
    "access-control-allow-headers": "content-type",
    "access-control-max-age": "86400",
    vary: "Origin",
  };
}

const ok = (body) => ({ status: 200, body });
const fail = (status, error, message, extra = {}) => ({ status, body: { error, message, ...extra } });

async function route(request, env) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "") || "/";

  if (request.method === "GET" && path === "/") return ok({ service: "line-survey" });

  if (request.method === "GET" && path === "/api/surveys") {
    // A later part of a longer survey is reached through its first part; an unlisted survey only by its own link.
    const open = Object.values(SURVEYS).filter((s) => s.open && s.listed !== false && !s.after).map((s) => ({ id: s.id, title: s.title }));
    return ok({ surveys: open });
  }

  if (request.method === "GET" && path === "/api/survey") {
    const survey = openSurvey(url.searchParams.get("s"));
    if (!survey) return fail(404, "no_survey", "That survey isn't open.");
    return ok(describe(survey));
  }

  if (request.method === "POST" && ["/api/enter", "/api/answer", "/api/undo"].includes(path)) {
    let body;
    try {
      body = await request.json();
    } catch {
      return fail(400, "bad_request", "The request wasn't readable.");
    }
    if (!body || typeof body !== "object") return fail(400, "bad_request", "The request wasn't readable.");
    const survey = openSurvey(body.survey);
    if (!survey) return fail(404, "no_survey", "That survey isn't open.");
    const name = tidyName(body.name);
    if (!name) return fail(400, "bad_name", `Type a name of up to ${MAX_NAME} characters.`);
    if (path === "/api/enter") return enter(env, survey, name);
    if (path === "/api/answer") return answer(env, survey, name, body);
    return undo(env, survey, name);
  }

  if (request.method === "GET" && path === "/api/labelsets") {
    // A set marked unlisted is reached only by its own link.
    return ok({ sets: Object.values(LABEL_SETS).filter((s) => s.listed !== false).map((s) => ({ id: s.id, title: s.title })) });
  }

  if (request.method === "GET" && path === "/api/labelset") {
    const set = LABEL_SETS[url.searchParams.get("s")];
    if (!set) return fail(404, "no_set", "That labelling page doesn't exist.");
    return ok(describeSet(set));
  }

  if (request.method === "POST" && ["/api/label/enter", "/api/label/save"].includes(path)) {
    let body;
    try {
      body = await request.json();
    } catch {
      return fail(400, "bad_request", "The request wasn't readable.");
    }
    const set = body && typeof body.set === "string" ? LABEL_SETS[body.set] : null;
    if (!set) return fail(404, "no_set", "That labelling page doesn't exist.");
    const name = tidyName(body.name);
    if (!name) return fail(400, "bad_name", `Type a name of up to ${MAX_NAME} characters.`);
    if (set.labellers && !set.labellers.includes(name.key)) {
      return fail(403, "not_labeller", "This page is for the person doing the labelling.");
    }
    if (path === "/api/label/enter") return labelEnter(env, set, name);
    return labelSave(env, set, name, body);
  }

  return fail(404, "not_found", "Not found.");
}

function openSurvey(id) {
  const survey = typeof id === "string" ? SURVEYS[id] : null;
  return survey && survey.open ? survey : null;
}

function describe(survey) {
  return {
    id: survey.id,
    title: survey.title,
    intro: survey.intro,
    instructions: survey.instructions || [],
    task: survey.task || "",
    question: survey.question,
    answers: survey.answers,
    mode: modeOf(survey),
    steps: survey.steps || null,
    noun: survey.noun || null,
    judge: survey.judge || null,
    section: survey.section || null,
    autoplay: Boolean(survey.autoplay),
    first: !survey.after,
    then: survey.then && openSurvey(survey.then) ? survey.then : null,
    ...(modeOf(survey) === "adjust" ? { adjust: survey.adjust } : {}),
    total: Math.max(...Object.values(survey.assignments).map((order) => order.length)),
  };
}

function modeOf(survey) {
  return survey.mode === "adjust" || survey.mode === "pick" ? survey.mode : "rate";
}

// A gap is stored as text with two decimals. It must be a whole number of steps from the clip's start, inside the range.
function gapAnswer(survey, clip, raw) {
  const { step, min, max } = survey.adjust;
  const gap = typeof raw === "string" && /^-?\d+\.\d{2}$/.test(raw) ? Number(raw) : NaN;
  if (!Number.isFinite(gap) || gap < min - 1e-9 || gap > max + 1e-9) return null;
  const steps = (gap - clip.start) / step;
  return Math.abs(steps - Math.round(steps)) < 1e-6 ? gap.toFixed(2) : null;
}

// The detail a page sends is kept only if it is a small plain object.
function detailText(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const text = JSON.stringify(raw);
  return text.length <= 4000 ? text : null;
}

// "  Evan   D " and "evan d" are the same listener.
function tidyName(raw) {
  if (typeof raw !== "string") return null;
  const shown = raw.normalize("NFKC").replace(/\s+/g, " ").trim();
  if (!shown || shown.length > MAX_NAME) return null;
  return { shown, key: shown.toLowerCase() };
}

async function findListener(env, survey, name) {
  return env.DB.prepare("SELECT name, slot FROM listeners WHERE survey = ?1 AND name_key = ?2")
    .bind(survey.id, name.key)
    .first();
}

// A new name takes the lowest free slot. Two people arriving at once can pick the same slot;
// the database refuses the second, and we pick again.
async function claimSlot(env, survey, name) {
  // A later part of a longer survey: the listener keeps the slot they hold in the part that gives the slots.
  if (survey.slots_from && SURVEYS[survey.slots_from]) {
    const existing = await findListener(env, survey, name);
    if (existing) return existing;
    const first = await claimSlot(env, SURVEYS[survey.slots_from], name);
    if (!first) return null;
    try {
      await env.DB.prepare("INSERT INTO listeners (survey, name_key, name, slot, created_at) VALUES (?1, ?2, ?3, ?4, ?5)")
        .bind(survey.id, name.key, first.name, first.slot, new Date().toISOString())
        .run();
    } catch (err) {
      if (!/UNIQUE|constraint/i.test(String(err && err.message))) throw err;
    }
    return findListener(env, survey, name);
  }
  // A reserved slot goes only to the people it names, and they get no other.
  const reserved = Object.entries(survey.reserved || {});
  const mine = reserved.find(([, names]) => names.includes(name.key));
  for (let attempt = 0; attempt < 4; attempt++) {
    const existing = await findListener(env, survey, name);
    if (existing) return existing;
    const taken = await env.DB.prepare("SELECT slot FROM listeners WHERE survey = ?1").bind(survey.id).all();
    const used = new Set(taken.results.map((r) => r.slot));
    let slot = 0;
    for (let s = 1; s <= survey.slots; s++) {
      const kept = reserved.some(([number]) => Number(number) === s);
      if (mine ? Number(mine[0]) === s && !used.has(s) : !kept && !used.has(s)) {
        slot = s;
        break;
      }
    }
    if (!slot) return null;
    try {
      await env.DB.prepare("INSERT INTO listeners (survey, name_key, name, slot, created_at) VALUES (?1, ?2, ?3, ?4, ?5)")
        .bind(survey.id, name.key, name.shown, slot, new Date().toISOString())
        .run();
      return { name: name.shown, slot };
    } catch (err) {
      if (!/UNIQUE|constraint/i.test(String(err && err.message))) throw err;
    }
  }
  throw new Error("could not claim a slot after 4 tries");
}

// Answers that count, in order. Because answers are given in order, these are positions 0..n-1.
async function countedAnswers(env, survey, name) {
  const rows = await env.DB.prepare(
    "SELECT pos FROM answers WHERE survey = ?1 AND name_key = ?2 AND undone = 0 ORDER BY pos",
  )
    .bind(survey.id, name.key)
    .all();
  return rows.results.map((r) => r.pos);
}

// Has this listener answered every clip of this part? Someone who never entered it has not.
async function finished(env, survey, name) {
  const listener = await findListener(env, survey, name);
  if (!listener) return false;
  const answered = await countedAnswers(env, survey, name);
  return answered.length >= survey.assignments[String(listener.slot)].length;
}

async function enter(env, survey, name) {
  // The parts of a longer survey are done in order.
  const before = survey.after ? openSurvey(survey.after) : null;
  if (before && !(await finished(env, before, name))) {
    return fail(409, "not_yet", "The part before this one isn't finished yet.", { go: before.id });
  }
  const listener = await claimSlot(env, survey, name);
  if (!listener) {
    return fail(
      409,
      "full",
      "All places in this survey are taken. If you started on another device, type your name exactly as you did there.",
    );
  }
  const order = survey.assignments[String(listener.slot)];
  const items = order.map((id, pos) => {
    const clip = survey.clips[id];
    const common = { pos, clip: id, setup: clip.setup, lines: clip.lines, opens: Boolean(clip.opens), practice: clip.kind === "practice" };
    // The page moves the last line itself, so it is told where to start. Nothing on the screen shows it.
    // `a_tail`: line A's recording runs this long after its last sound (a breath, a weak last consonant).
    // `b_head`: line B's first sound is this long after its recording starts. The gap is counted between the two sounds.
    if (modeOf(survey) === "adjust") return { ...common, parts: clip.parts, start: clip.start, a_tail: clip.a_tail || 0, b_head: clip.b_head || 0 };
    // The versions in the order this listener gets them. Which is which stays here.
    if (modeOf(survey) === "pick") return { ...common, files: clip.files };
    return { ...common, file: clip.file };
  });
  const answered = await countedAnswers(env, survey, name);
  return ok({ ...describe(survey), name: listener.name, items, next: answered.length, total: items.length });
}

function smallInt(value, max) {
  return Number.isInteger(value) && value >= 0 && value <= max ? value : null;
}

async function answer(env, survey, name, body) {
  const listener = await findListener(env, survey, name);
  if (!listener) return fail(409, "not_entered", "Enter your name first.");
  const order = survey.assignments[String(listener.slot)];
  const answered = await countedAnswers(env, survey, name);
  const next = answered.length;
  const pos = smallInt(body.pos, order.length - 1);
  if (pos === null) return fail(400, "bad_request", "That clip isn't in this survey.");
  // The same answer sent twice (a retry after a dropped connection) is saved once.
  if (pos < next) return ok({ ok: true, duplicate: true, next, total: order.length, can_undo: false });
  if (pos > next) return fail(409, "out_of_order", "This survey moved on in another window.", { next });
  if (body.clip !== order[pos]) return fail(409, "out_of_order", "This survey moved on in another window.", { next });
  const clip = survey.clips[order[pos]];
  const mode = modeOf(survey);
  const given = mode === "adjust" ? gapAnswer(survey, clip, body.answer) : body.answer;
  const button = mode === "adjust" ? null : survey.answers.find((a) => a.key === given);
  if (mode === "adjust" ? given === null : !button) {
    return fail(400, "bad_request", "That isn't one of the answers.");
  }
  // An answer that asks one more thing is saved only with what was tapped there, and with nothing else.
  let detail = detailText(body.detail);
  if (button && button.more) {
    const more = body.detail && typeof body.detail === "object" ? body.detail.more : null;
    if (!button.more.answers.some((a) => a.key === more)) return fail(400, "bad_request", "Choose one of the buttons that follow that answer.");
    detail = JSON.stringify({ more });
  }

  const undoneBefore = await env.DB.prepare(
    "SELECT 1 AS x FROM answers WHERE survey = ?1 AND name_key = ?2 AND undone = 1 AND pos >= ?3 LIMIT 1",
  )
    .bind(survey.id, name.key, pos)
    .first();
  const plays = smallInt(body.plays, 99);
  // A clip must be played before it is answered, unless this is the second go after an undo.
  if (plays === null || (plays === 0 && !undoneBefore)) return fail(400, "not_played", "Play the clip before answering.");
  // Every version of an exchange must be heard before one is picked.
  if (mode === "pick" && plays < clip.files.length && !undoneBefore) return fail(400, "not_played", "Play every version before answering.");

  try {
    await env.DB.prepare(
      `INSERT INTO answers (survey, name_key, slot, pos, clip, line, version, kind, answer, plays,
                            ms_shown, ms_after_end, client_at, server_at, detail)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)`,
    )
      .bind(
        survey.id,
        name.key,
        listener.slot,
        pos,
        order[pos],
        clip.line,
        clip.version,
        clip.kind,
        given,
        plays,
        smallInt(body.ms_shown, 86_400_000),
        smallInt(body.ms_after_end, 86_400_000),
        typeof body.client_at === "string" ? body.client_at.slice(0, 40) : null,
        new Date().toISOString(),
        detail,
      )
      .run();
  } catch (err) {
    if (!/UNIQUE|constraint/i.test(String(err && err.message))) throw err;
    return ok({ ok: true, duplicate: true, next: next + 1, total: order.length, can_undo: false });
  }
  return ok({ ok: true, next: next + 1, total: order.length, can_undo: !undoneBefore });
}

// Undo is for a mis-tap: it takes back only the answer just given, and only once per clip.
async function undo(env, survey, name) {
  const last = await env.DB.prepare(
    "SELECT id, pos FROM answers WHERE survey = ?1 AND name_key = ?2 AND undone = 0 ORDER BY pos DESC LIMIT 1",
  )
    .bind(survey.id, name.key)
    .first();
  if (!last) return fail(409, "nothing_to_undo", "There is no answer to take back.");
  const used = await env.DB.prepare(
    "SELECT 1 AS x FROM answers WHERE survey = ?1 AND name_key = ?2 AND undone = 1 AND pos >= ?3 LIMIT 1",
  )
    .bind(survey.id, name.key, last.pos)
    .first();
  if (used) return fail(409, "undo_used", "Only the answer you just gave can be taken back, and only once.");
  await env.DB.prepare("UPDATE answers SET undone = 1, undone_at = ?1 WHERE id = ?2")
    .bind(new Date().toISOString(), last.id)
    .run();
  return ok({ ok: true, next: last.pos });
}

// ---------- labelling ----------

function describeSet(set) {
  return {
    id: set.id,
    title: set.title,
    instructions: set.instructions || [],
    questions: set.questions,
    total: set.items.length,
  };
}

// The newest label for every item and question this person has labelled.
async function labelEnter(env, set, name) {
  const rows = await env.DB.prepare(
    `SELECT item, question, value, note FROM labels
      WHERE label_set = ?1 AND name_key = ?2
        AND id IN (SELECT MAX(id) FROM labels WHERE label_set = ?1 AND name_key = ?2 GROUP BY item, question)`,
  )
    .bind(set.id, name.key)
    .all();
  const labels = {};
  const notes = {};
  for (const r of rows.results) {
    (labels[r.item] ||= {})[r.question] = r.value;
    if (r.note) notes[r.item] = r.note;
  }
  return ok({ ...describeSet(set), name: name.shown, items: set.items, labels, notes });
}

// The choices for one question on one item. An item can carry its own choices (the conflict pages do).
function choicesFor(set, item, question) {
  return (item.options && item.options[question.key]) || question.options;
}

// One item is saved whole: an answer to every question, and the note if there is one.
async function labelSave(env, set, name, body) {
  const item = set.items.find((i) => i.id === body.item);
  if (!item) return fail(400, "bad_request", "That item isn't on this page.");
  const answers = body.answers && typeof body.answers === "object" ? body.answers : {};
  // An item can ask only some of the set's questions (`only`: a list of question keys).
  const asked = set.questions.filter((q) => !Array.isArray(item.only) || item.only.includes(q.key));
  for (const question of asked) {
    const value = answers[question.key];
    if (!choicesFor(set, item, question).some((o) => o.key === value)) {
      return fail(400, "bad_request", "Choose one of the buttons for every question.");
    }
  }
  const note = typeof body.note === "string" ? body.note.replace(/\s+/g, " ").trim().slice(0, 500) : "";
  const now = new Date().toISOString();
  const clientAt = typeof body.client_at === "string" ? body.client_at.slice(0, 40) : null;
  const insert = env.DB.prepare(
    `INSERT INTO labels (label_set, name_key, name, item, question, value, note, client_at, server_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)`,
  );
  await env.DB.batch(
    asked.map((q) => insert.bind(set.id, name.key, name.shown, item.id, q.key, answers[q.key], note || null, clientAt, now)),
  );
  return ok({ ok: true });
}
