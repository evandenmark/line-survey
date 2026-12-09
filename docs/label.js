// The labelling page. One exchange at a time: read it, tap a label, the next comes up.
// Labels can be changed at any time; the newest label for a line is the one that counts.

(() => {
  "use strict";

  const API = window.SURVEY_API;
  const NAME_KEY = "line-survey:name";
  const app = document.getElementById("app");
  const statusLine = document.getElementById("status");

  const state = {
    setId: new URLSearchParams(location.search).get("s"),
    set: null,      // title, instructions, questions, total
    name: "",
    items: [],
    labels: {},     // item id -> { question key -> value }, as saved
    notes: {},      // item id -> note, as saved
    screen: null,   // the item on screen: { index, choose, next, back }
    queue: [],      // labels given but not yet confirmed saved, oldest first
    sending: false,
  };
  const KEYS = "1234567890-=";

  // ---------- small helpers ----------

  function el(tag, attrs, ...children) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === false || v == null) continue;
      if (k === "class") node.className = v;
      else if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
      else if (v === true) node.setAttribute(k, "");
      else node.setAttribute(k, v);
    }
    for (const child of children.flat(Infinity)) {
      if (child == null || child === false) continue;
      node.append(child.nodeType ? child : document.createTextNode(String(child)));
    }
    return node;
  }
  const show = (...nodes) => app.replaceChildren(...nodes.flat().filter(Boolean));
  function say(text, bad) {
    statusLine.textContent = text || "";
    statusLine.classList.toggle("bad", Boolean(bad));
  }

  async function call(path, body) {
    let response;
    try {
      response = await fetch(API + path, body
        ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }
        : undefined);
    } catch {
      throw new Error("Can't reach the service. Check your connection and try again.");
    }
    let data = null;
    try { data = await response.json(); } catch { /* handled below */ }
    if (!response.ok || !data) throw new Error((data && data.message) || "Something went wrong. Please try again.");
    return data;
  }

  // Sends the waiting labels one at a time, oldest first. A failure is retried, with a growing wait.
  async function send() {
    if (state.sending) return;
    state.sending = true;
    let wait = 1000;
    while (state.queue.length) {
      try {
        await call("/api/label/save", state.queue[0]);
        state.queue.shift();
        wait = 1000;
        say(state.queue.length > 3 ? `Saving ${state.queue.length} labels…` : "");
      } catch (err) {
        say(`${state.queue.length} label${state.queue.length === 1 ? " is" : "s are"} not saved yet. Trying again. Keep this page open. (${err.message})`, true);
        await new Promise((r) => setTimeout(r, wait));
        wait = Math.min(wait * 2, 15000);
      }
    }
    state.sending = false;
  }
  window.addEventListener("beforeunload", (event) => {
    if (state.queue.length) { event.preventDefault(); event.returnValue = ""; }
  });

  function remembered() { try { return localStorage.getItem(NAME_KEY) || ""; } catch { return ""; } }
  function remember(name) { try { localStorage.setItem(NAME_KEY, name); } catch { /* typed again next time */ } }

  const choicesFor = (item, question) => (item.options && item.options[question.key]) || question.options;
  // An item can ask only some of the set's questions.
  const asked = (item) => state.set.questions.filter((q) => !Array.isArray(item.only) || item.only.includes(q.key));
  const complete = (item, answers) =>
    Boolean(answers) && asked(item).every((q) => choicesFor(item, q).some((o) => o.key === answers[q.key]));
  const labelledCount = () => state.items.filter((item) => complete(item, state.labels[item.id])).length;

  // ---------- screens ----------

  async function start() {
    try {
      if (!state.setId) {
        const { sets } = await call("/api/labelsets");
        document.title = "Labelling";
        return show(
          el("h1", {}, "Labelling"),
          el("p", {}, sets.length ? "Choose a page." : "There is nothing to label at the moment."),
          el("ul", { class: "plain" }, sets.map((s) => el("li", {}, el("a", { href: `?s=${encodeURIComponent(s.id)}` }, s.title)))),
        );
      }
      state.set = await call(`/api/labelset?s=${encodeURIComponent(state.setId)}`);
      showEntry();
    } catch (err) {
      show(el("h1", {}, "Labelling"), el("p", {}, err.message),
        el("button", { class: "primary", type: "button", onclick: () => location.reload() }, "Try again"));
    }
  }

  function showEntry() {
    document.title = state.set.title;
    const input = el("input", { type: "text", id: "name", name: "name", autocomplete: "given-name", maxlength: "40", required: true, value: remembered() });
    const button = el("button", { class: "primary", type: "submit" }, "Start");
    const form = el("form", {
      onsubmit: async (event) => {
        event.preventDefault();
        if (!input.value.trim()) return;
        button.disabled = true;
        say("Finding your labels…");
        try {
          const data = await call("/api/label/enter", { set: state.setId, name: input.value });
          Object.assign(state, { set: data, name: data.name, items: data.items, labels: data.labels, notes: data.notes });
          remember(data.name);
          say("");
          showIntro();
        } catch (err) {
          button.disabled = false;
          say(err.message, true);
        }
      },
    },
      el("label", { for: "name" }, "Your first name"),
      input,
      el("p", { class: "quiet small" }, "Use the same name every time. It is how the page finds the labels you have already given."),
      button,
    );
    show(el("h1", {}, state.set.title), form);
    input.focus();
  }

  function firstUnlabelled() {
    const i = state.items.findIndex((item) => !complete(item, state.labels[item.id]));
    return i === -1 ? state.items.length : i;
  }

  function showIntro() {
    const total = state.items.length;
    const done = labelledCount();
    const go = el("button", { class: "primary", type: "button", onclick: () => showItem(firstUnlabelled()) },
      done === 0 ? "Begin" : done >= total ? "See the summary" : "Continue");
    show(
      el("h1", {}, done ? `Welcome back, ${state.name}` : `Hello, ${state.name}`),
      done ? el("p", {}, `${done} of ${total} labelled.`) : null,
      el("div", { class: "instructions" }, (state.set.instructions || []).map((text) => el("p", {}, text)),
        state.set.questions.filter((q) => q.options.some((o) => o.help)).map((q) => [
          el("p", { class: "meanings-head" }, q.label),
          el("dl", { class: "meanings" }, q.options.filter((o) => o.help).flatMap((o) => [el("dt", {}, o.label), el("dd", {}, o.help)])),
        ])),
      el("p", { class: "quiet small" }, "Keys: the key shown on a button chooses it, and the next line comes up after the last choice. Backspace takes back the last choice. The arrow keys move back and forward."),
      go,
    );
    go.focus();
  }

  function progress(index) {
    const total = state.items.length;
    const done = labelledCount();
    return el("div", { class: "progress" },
      el("div", {
        class: "bar", role: "progressbar", "aria-label": "Progress",
        "aria-valuemin": "0", "aria-valuemax": String(total), "aria-valuenow": String(done),
        "aria-valuetext": `${done} of ${total} labelled`,
      }, el("div", { style: `width:${total ? (100 * done) / total : 0}%` })),
      el("span", { class: "count" }, `${Math.min(index + 1, total)} of ${total}`),
    );
  }

  // The lines of the exchange. The line being labelled is highlighted and says so in words.
  function script(lines, opens) {
    const focus = lines.some((l) => l.focus) ? (l) => l.focus : (l, i) => i === lines.length - 1;
    return el("div", { class: "script full", role: "group", "aria-label": "The exchange" },
      opens ? el("p", { class: "scene-start" }, "The scene starts here.") : null,
      lines.map((line, i) => el("p", { class: focus(line, i) ? "line judged" : "line context" },
        focus(line, i) ? el("span", { class: "tag" }, "Label this line") : null,
        el("span", { class: "who" }, line.speaker + ": "),
        el("span", { class: "said" }, line.text),
      )));
  }

  function gridClass(options) {
    const short = options.every((o) => o.label.length <= 10);
    if (options.length === 3 && short) return "answers three";
    // A long list of one-word labels goes three across, so the exchange stays on screen with it.
    if (options.length > 8 && short) return "answers three dense";
    return options.length > 4 ? "answers many" : "answers";
  }

  function showItem(index) {
    if (index >= state.items.length) return showDone();
    const item = state.items[index];
    const working = { ...(state.labels[item.id] || {}) };
    let noteOpen = Boolean(state.notes[item.id]);
    let saving = false;
    let audio = null;

    const noteInput = el("input", { type: "text", id: "note", maxlength: "500", value: state.notes[item.id] || "", "aria-label": "Note" });
    const noteBox = el("div", { class: "note", hidden: !noteOpen }, el("label", { for: "note", class: "small" }, "Note (optional)"), noteInput);
    const noteButton = el("button", { class: "link", type: "button", onclick: () => {
      noteOpen = true;
      noteBox.hidden = false;
      noteButton.hidden = true;
      noteInput.focus();
      paint();
    } }, "Add a note");
    noteButton.hidden = noteOpen;

    const blocks = asked(item).map((question, qi) => {
      const options = choicesFor(item, question);
      const buttons = options.map((o, oi) =>
        el("button", { type: "button", "data-key": o.key, "aria-pressed": "false", title: o.help || null, onclick: () => choose(question, o.key) },
          el("span", {}, o.label),
          oi < KEYS.length ? el("kbd", { "aria-hidden": "true" }, KEYS[oi]) : null));
      const id = `q${qi}`;
      const node = el("div", { class: "qblock" },
        el("p", { class: "question", id }, question.label),
        el("div", { class: gridClass(options), role: "group", "aria-labelledby": id }, buttons));
      return { question, options, buttons, node };
    });

    const backButton = el("button", { class: "link", type: "button", disabled: index === 0, onclick: () => back() }, "Back");
    const nextButton = el("button", { class: "next", type: "button", onclick: () => next() }, "Next");
    const hint = el("p", { class: "hint" });

    function paint() {
      for (const { question, buttons } of blocks) {
        for (const b of buttons) {
          const on = working[question.key] === b.dataset.key;
          b.classList.toggle("chosen", on);
          b.setAttribute("aria-pressed", String(on));
          b.disabled = saving;
        }
      }
      // The keys act on the first question without an answer; its buttons show their keys.
      const active = blocks.find((b) => !working[b.question.key]) || null;
      for (const b of blocks) b.node.classList.toggle("active", b === active);
      const ready = complete(item, working);
      nextButton.disabled = !ready || saving;
      nextButton.textContent = noteOpen ? "Save and next" : "Next";
      hint.textContent = saving ? "Saving…" : ready ? (noteOpen ? "Tap Save and next when the note is done." : "") : "";
    }

    const changed = () =>
      asked(item).some((q) => working[q.key] !== (state.labels[item.id] || {})[q.key]) ||
      noteInput.value.trim() !== (state.notes[item.id] || "");

    // The label is kept on the page at once and sent in the background, so the next line comes up without a wait.
    // send() keeps trying; the status line says so while anything is unsent, and the page warns before it is closed.
    async function save() {
      const note = noteOpen ? noteInput.value.trim() : "";
      state.labels[item.id] = { ...working };
      if (note) state.notes[item.id] = note;
      else delete state.notes[item.id];
      state.queue.push({ set: state.setId, name: state.name, item: item.id, answers: { ...working }, note, client_at: new Date().toISOString() });
      send();
      return true;
    }

    // One tap on the last unanswered question saves the item and brings up the next one.
    async function choose(question, key) {
      if (saving) return;
      working[question.key] = key;
      paint();
      if (complete(item, working) && !noteOpen && (await save())) showItem(index + 1);
    }
    async function next() {
      if (saving || !complete(item, working)) return;
      if (!changed() || (await save())) showItem(index + 1);
    }
    function back() {
      if (saving || index === 0) return;
      showItem(index - 1);
    }

    state.screen = {
      index, next, back,
      // A number key answers the first question that has no answer yet (or the only question).
      key(n) {
        const block = blocks.find((b) => !working[b.question.key]) || (blocks.length === 1 ? blocks[0] : null);
        const option = block && block.options[n - 1];
        if (option) choose(block.question, option.key);
      },
      // Takes back the last choice made on this line.
      unchoose() {
        const answered = blocks.filter((b) => working[b.question.key]);
        if (!answered.length || saving) return;
        delete working[answered[answered.length - 1].question.key];
        paint();
      },
    };
    document.body.classList.add("labelling");

    // On a wide screen the exchange sits on the left and the questions on the right.
    show(
      progress(index),
      el("div", { class: "columns" },
        el("div", { class: "reading" },
          item.scene ? el("p", { class: "scene-name" }, item.scene) : null,
          item.setup ? el("p", { class: "setup" }, item.setup) : null,
          script(item.lines, item.opens),
          item.file ? el("button", { class: "play again", type: "button", onclick: () => {
            audio = audio || new Audio(new URL(item.file, document.baseURI).href);
            audio.currentTime = 0;
            audio.play().catch(() => say("This clip didn't play. Tap Play to try again.", true));
          } }, "Play") : null),
        el("div", { class: "asking" },
          blocks.map((b) => b.node),
          noteBox,
          hint)),
      el("div", { class: "spacer" }),
      el("div", { class: "nav" }, backButton, noteButton, nextButton),
    );
    paint();
  }

  function showDone() {
    state.screen = null;
    document.body.classList.remove("labelling");
    const total = state.items.length;
    const done = labelledCount();
    show(
      progress(total),
      el("h1", {}, done >= total ? `All ${total} labelled` : `${done} of ${total} labelled`),
      el("p", {}, "Your labels are saved. You can close this page, or go back through them to change any."),
      el("button", { class: "primary", type: "button", onclick: () => showItem(done >= total ? 0 : firstUnlabelled()) },
        done >= total ? "Review from the start" : "Continue"),
      state.items.length ? el("button", { class: "link", type: "button", onclick: () => showItem(total - 1) }, "Back to the last one") : null,
    );
  }

  document.addEventListener("keydown", (event) => {
    if (event.metaKey || event.ctrlKey || event.altKey || event.repeat || !state.screen) return;
    const typing = event.target && event.target.tagName === "INPUT";
    if (typing) {
      if (event.key === "Enter") { event.preventDefault(); state.screen.next(); }
      return;
    }
    if (event.key.length === 1 && KEYS.includes(event.key)) { event.preventDefault(); state.screen.key(KEYS.indexOf(event.key) + 1); }
    else if (event.key === "Backspace") { event.preventDefault(); state.screen.unchoose(); }
    else if (event.key === "ArrowLeft") { event.preventDefault(); state.screen.back(); }
    else if (event.key === "ArrowRight") { event.preventDefault(); state.screen.next(); }
  });

  start();
})();
