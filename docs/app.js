// The survey page. One clip at a time: tap play, listen to the end, tap one answer.
// A clip starts by itself only on a survey that asks for it (`autoplay`), and then a moment after it comes up.
// The answer service decides which clips a listener hears.
//
// A survey has one of three kinds of clip:
//   rate    one recording and one tap on an answer
//   adjust  the listener moves the last line earlier or later until it sounds right
//   pick    the same exchange in several versions, and the listener picks the best

(() => {
  "use strict";

  const API = window.SURVEY_API;
  const NAME_KEY = "line-survey:name";
  const app = document.getElementById("app");
  const statusLine = document.getElementById("status");

  const state = {
    surveyId: new URLSearchParams(location.search).get("s"),
    survey: null,   // title, intro, question, answers, total
    name: "",
    items: [],      // this listener's clips, in order
    next: 0,        // position of the next clip to answer
    canUndo: false,
    clip: null,     // what is on screen: { pos, audio, plays, ended, shownAt, endedAt, playing, saving }
    preloaded: new Map(),
  };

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
    for (const child of children.flat()) {
      if (child == null || child === false) continue;
      node.append(child.nodeType ? child : document.createTextNode(String(child)));
    }
    return node;
  }

  function show(...nodes) {
    app.replaceChildren(...nodes.flat().filter(Boolean));
  }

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
      const err = new Error("Can't reach the survey. Check your connection and try again.");
      err.code = "offline";
      throw err;
    }
    let data = null;
    try {
      data = await response.json();
    } catch { /* handled below */ }
    if (!response.ok || !data) {
      const err = new Error((data && data.message) || "Something went wrong. Please try again.");
      err.code = (data && data.error) || "server";
      err.data = data;
      throw err;
    }
    return data;
  }

  function remembered() {
    try { return localStorage.getItem(NAME_KEY) || ""; } catch { return ""; }
  }
  function remember(name) {
    try { localStorage.setItem(NAME_KEY, name); } catch { /* private browsing: the name is typed again next time */ }
  }

  function clipUrl(item) {
    return new URL(item.file, document.baseURI).href;
  }

  // ---------- screens ----------

  async function start() {
    try {
      if (!state.surveyId) {
        const { surveys } = await call("/api/surveys");
        if (surveys.length === 1) {
          state.surveyId = surveys[0].id;
        } else {
          return showSurveyList(surveys);
        }
      }
      state.survey = await call(`/api/survey?s=${encodeURIComponent(state.surveyId)}`);
      showEntry();
    } catch (err) {
      show(
        el("h1", {}, "Listening survey"),
        el("p", {}, err.code === "no_survey" ? "That survey isn't open. Check the link you were sent." : err.message),
        el("button", { class: "primary", type: "button", onclick: () => location.reload() }, "Try again"),
      );
    }
  }

  function showSurveyList(surveys) {
    document.title = "Listening survey";
    show(
      el("h1", {}, "Listening survey"),
      surveys.length
        ? el("p", {}, "Choose a survey.")
        : el("p", {}, "No survey is open at the moment."),
      el("ul", { class: "plain" }, surveys.map((s) => el("li", {}, el("a", { href: `?s=${encodeURIComponent(s.id)}` }, s.title)))),
    );
  }

  function showEntry(message) {
    document.title = state.survey.title;
    const input = el("input", {
      type: "text", id: "name", name: "name", autocomplete: "given-name", autocapitalize: "words",
      maxlength: "40", required: true, value: remembered(),
    });
    const button = el("button", { class: "primary", type: "submit" }, "Start");
    const form = el("form", {
      onsubmit: async (event) => {
        event.preventDefault();
        const name = input.value.trim();
        if (!name) return;
        button.disabled = true;
        say("Finding your place…");
        try {
          await enter(name);
        } catch (err) {
          button.disabled = false;
          say(err.message, true);
        }
      },
    },
      el("label", { for: "name" }, "Your first name"),
      input,
      el("p", { class: "quiet small" }, "Use the same name every time. It is how the survey finds where you left off."),
      button,
    );
    show(el("h1", {}, state.survey.title), el("p", {}, state.survey.intro), form);
    say(message || "");
    input.focus();
  }

  // A longer survey is several parts, each a survey of its own, done in order. Entering one that is already
  // finished moves on to the part after it, and entering one too early goes back to the part that comes first.
  async function enterPart(id, name) {
    for (let hops = 0; hops < 12; hops++) {
      let data;
      try {
        data = await call("/api/enter", { survey: id, name });
      } catch (err) {
        if (err.code !== "not_yet" || !err.data || !err.data.go) throw err;
        id = err.data.go;
        continue;
      }
      if (data.next >= data.total && data.then) id = data.then;
      else return data;
    }
    throw new Error("Something went wrong finding your place. Please try again.");
  }

  async function enter(name, part) {
    const data = await enterPart(part || state.surveyId, name);
    state.surveyId = data.id;
    state.survey = data;
    state.name = data.name;
    state.items = data.items;
    state.next = data.next;
    state.canUndo = false;
    remember(data.name);
    say("");
    showWelcome();
  }

  function showWelcome() {
    const total = state.items.length;
    const done = state.next;
    if (done >= total) return showDone();
    const go = el("button", { class: "primary", type: "button", onclick: () => showClip(state.next) },
      done ? "Continue" : "Begin");
    const steps = el("ol", { class: "steps" },
      (state.survey.steps || [state.survey.autoplay ? "Each clip starts by itself. Listen to the end." : "Tap Play and listen to the end.", "Tap one answer. The next clip comes up."]).map((text) => el("li", {}, text)),
      el("li", {}, "Stop whenever you like. Your place is kept."),
    );
    const tips = el("p", { class: "quiet small" }, `${total} short ${noun()}. Headphones are best. Go with your first reaction.`);
    const part = state.survey.section ? el("p", { class: "section" }, state.survey.section) : null;
    if (done) {
      // Coming back: the place, and a one-line reminder of the task.
      show(
        part,
        el("h1", {}, `Welcome back, ${state.name}`),
        el("p", {}, `${done} of ${total} answered. You'll carry on from where you stopped.`),
        state.survey.task ? el("p", { class: "task" }, state.survey.task) : null,
        steps, tips, go,
      );
    } else {
      show(
        part,
        // A later part of a longer survey opens under its own name.
        el("h1", {}, state.survey.first === false ? state.survey.title : `Hello, ${state.name}`),
        el("div", { class: "instructions" }, (state.survey.instructions || []).map((text) => el("p", {}, marked(text))),
          state.survey.answers.some((a) => a.help)
            ? [el("p", { class: "meanings-head" }, "What the answers mean:"),
               el("dl", { class: "meanings" }, state.survey.answers.filter((a) => a.help).flatMap((a) => [el("dt", {}, a.label), el("dd", {}, a.help)]))]
            : null),
        el("h2", {}, "How it works"),
        steps, tips, go,
      );
    }
    go.focus();
  }

  // Instruction text with the words between ** and ** made to stand out (bold and underlined).
  function marked(text) {
    return String(text).split("**").map((piece, i) => (i % 2 ? el("strong", {}, piece) : piece));
  }

  // What one item is called on this survey: "clips" unless the survey says otherwise.
  function noun() {
    return state.survey.noun || "clips";
  }

  function progress(done, total) {
    return el("div", { class: "progress" },
      el("div", {
        class: "bar", role: "progressbar", "aria-label": "Progress",
        "aria-valuemin": "0", "aria-valuemax": String(total), "aria-valuenow": String(done),
        "aria-valuetext": `${done} of ${total} answered`,
      }, el("div", { style: `width:${total ? (100 * done) / total : 0}%` })),
      el("span", { class: "count" }, `${state.survey.section ? state.survey.section + " · " : ""}${Math.min(done + 1, total)} of ${total}`),
    );
  }

  // The script of the clip. The last line is the one being judged: it is highlighted and labelled in words.
  // A line marked `unplayed` is on the screen for context only: the recording starts after it.
  function script(lines, opens) {
    const firstPlayed = lines.findIndex((line) => !line.unplayed);
    return el("div", { class: "script", role: "group", "aria-label": "Script of this clip" },
      opens ? el("p", { class: "scene-start" }, "The scene starts here.") : null,
      lines.flatMap((line, i) => {
        const judged = i === lines.length - 1;
        return [
          i === 0 && line.unplayed ? el("p", { class: "scene-start" }, "Just before (not played)") : null,
          i === firstPlayed && i > 0 ? el("p", { class: "scene-start" }, "What you hear") : null,
          el("p", { class: judged ? "line judged" : line.unplayed ? "line unplayed" : "line" },
            judged ? el("span", { class: "tag" }, state.survey.judge || "Judge this line") : null,
            el("span", { class: "who" }, line.speaker + ": "),
            el("span", { class: "said" }, line.text),
          ),
        ];
      }));
  }

  // An answer with its explanation: a small button beside the answer shows what the answer means.
  // It shows on hover and on keyboard focus, and a click keeps it open. It never answers, and it works
  // while the answers are still locked, so a listener can read the meanings before the clip ends.
  function option(a, answerButton) {
    if (!a.help) return answerButton;
    const tipId = `help-${a.key}`;
    const tip = el("span", { class: "tip", role: "tooltip", id: tipId }, a.help);
    const info = el("button", {
      class: "info", type: "button", "aria-label": `What "${a.label}" means`, "aria-describedby": tipId, "aria-expanded": "false",
      onclick: () => {
        const open = !wrap.classList.contains("open");
        for (const other of document.querySelectorAll(".opt.open")) {
          other.classList.remove("open");
          other.querySelector(".info").setAttribute("aria-expanded", "false");
        }
        wrap.classList.toggle("open", open);
        info.setAttribute("aria-expanded", String(open));
      },
    }, "?");
    const wrap = el("div", { class: "opt" }, answerButton, info, tip);
    return wrap;
  }

  const AUTOPLAY_AFTER_MS = 700;
  const PLAY_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M7 4.5v15a1 1 0 0 0 1.53.85l12-7.5a1 1 0 0 0 0-1.7l-12-7.5A1 1 0 0 0 7 4.5z"/></svg>';

  function audioFor(item) {
    let audio = state.preloaded.get(item.clip);
    if (!audio) {
      audio = new Audio();
      audio.preload = "auto";
      audio.src = clipUrl(item);
      state.preloaded.set(item.clip, audio);
    }
    return audio;
  }

  function showClip(pos, afterUndo) {
    const item = state.items[pos];
    if (!item) return showDone();
    if (state.survey.mode === "adjust") return showAdjust(pos);
    if (state.survey.mode === "pick") return showPick(pos, afterUndo);
    stopAudio();
    const audio = audioFor(item);
    const upcoming = state.items[pos + 1];
    if (upcoming) audioFor(upcoming).load();

    const clip = {
      pos, item, audio, plays: 0, ended: Boolean(afterUndo), playing: false, saving: false,
      shownAt: performance.now(), endedAt: afterUndo ? performance.now() : null,
    };
    clip.halt = () => { audio.pause(); clip.playing = false; };
    state.clip = clip;

    const playLabel = el("span", {}, "Play");
    const playButton = el("button", { class: "play", type: "button", onclick: () => play() });
    playButton.innerHTML = PLAY_ICON;
    playButton.append(playLabel);
    const hint = el("p", { class: "hint", id: "hint" });
    const answerButtons = state.survey.answers.map((a, i) =>
      el("button", { type: "button", "data-key": a.key, disabled: !clip.ended, "aria-describedby": "hint", onclick: () => answer(a.key) },
        el("span", {}, a.label), i < 9 ? el("kbd", { "aria-hidden": "true" }, String(i + 1)) : null));
    const options = state.survey.answers.map((a, i) => option(a, answerButtons[i]));
    const undoButton = el("button", { class: "link", type: "button", disabled: !state.canUndo, onclick: () => undo() },
      "Undo my last answer");
    clip.ui = { playButton, playLabel, hint, answerButtons, undoButton };
    const question = el("p", { class: "question", id: "question" }, state.survey.question);
    const answersBox = el("div", { class: "answers" + (answerButtons.length > 4 ? " many" : ""), role: "group", "aria-labelledby": "question" }, options);

    const backBox = el("div", { class: "under" });
    // An answer can ask one more thing. Its buttons take the place of the answers; nothing is saved until one is tapped.
    clip.askMore = (a) => {
      const buttons = a.more.answers.map((m, i) =>
        el("button", { type: "button", "data-key": m.key, "aria-describedby": "hint", onclick: () => submit(clip, a.key, buttons[i], { more: m.key }) },
          el("span", {}, m.label), el("kbd", { "aria-hidden": "true" }, String(i + 1))));
      const back = el("button", { class: "link", type: "button", onclick: () => clip.closeMore() }, "Back to the answers");
      clip.more = true;
      clip.ui.answerButtons = buttons;
      question.textContent = `${a.label}. ${a.more.question}`;
      answersBox.className = "answers";
      answersBox.replaceChildren(...buttons);
      backBox.replaceChildren(back);
      paint();
      buttons[0].focus({ preventScroll: true });
    };
    clip.closeMore = () => {
      if (!clip.more || clip.saving) return;
      clip.more = false;
      clip.ui.answerButtons = answerButtons;
      question.textContent = state.survey.question;
      answersBox.className = "answers" + (answerButtons.length > 4 ? " many" : "");
      answersBox.replaceChildren(...options);
      backBox.replaceChildren();
      paint();
    };

    audio.onended = () => {
      if (state.clip !== clip) return;
      clip.playing = false;
      if (!clip.ended) {
        clip.ended = true;
        clip.endedAt = performance.now();
      }
      paint();
    };
    audio.onerror = () => {
      if (state.clip !== clip) return;
      clip.playing = false;
      paint();
      say("This clip didn't load. Tap Play to try again.", true);
    };

    show(
      progress(pos, state.items.length),
      item.practice ? el("span", { class: "badge" }, "Practice") : null,
      el("p", { class: "setup" }, item.setup),
      script(item.lines, item.opens),
      playButton,
      question,
      answersBox,
      backBox,
      hint,
      el("div", { class: "spacer" }),
      el("div", { class: "under" }, undoButton),
    );
    paint();
    playButton.focus({ preventScroll: true });
    // On a survey that asks for it, the clip starts by itself a moment after it comes up. If the browser
    // won't start sound without a tap, nothing happens and Play works as usual.
    if (state.survey.autoplay && !afterUndo) {
      setTimeout(() => { if (state.clip === clip && clip.plays === 0 && !clip.playing && !clip.saving) play(true); }, AUTOPLAY_AFTER_MS);
    }
  }

  // Bring the buttons into line with where the clip is.
  function paint() {
    const clip = state.clip;
    if (!clip || !clip.ui) return;
    if (clip.paint) return clip.paint();
    const { playButton, playLabel, hint, answerButtons, undoButton } = clip.ui;
    // While it plays the button stays focusable but does nothing, so the keyboard focus isn't lost.
    playButton.disabled = clip.saving;
    playButton.setAttribute("aria-disabled", String(clip.playing || clip.saving));
    playButton.classList.toggle("playing", clip.playing);
    playButton.classList.toggle("again", !clip.playing && clip.ended);
    playLabel.textContent = clip.playing ? "Playing…" : clip.ended ? "Play again" : "Play";
    for (const b of answerButtons) b.disabled = !clip.ended || clip.saving;
    hint.textContent = clip.saving ? "Saving…"
      : clip.ended ? ""
      : clip.playing ? "The answers unlock when the clip finishes."
      : state.survey.autoplay && clip.plays === 0 ? "The answers unlock when the clip finishes."
      : "Tap Play. The answers unlock when the clip finishes.";
    undoButton.disabled = !state.canUndo || clip.saving || clip.playing;
  }

  function stopAudio() {
    const clip = state.clip;
    if (clip && clip.stop) return clip.stop();
    if (clip && clip.audio) {
      clip.audio.onended = null;
      clip.audio.onerror = null;
      clip.audio.pause();
    }
  }

  async function play(byItself) {
    const clip = state.clip;
    if (clip && clip.play) return clip.play();
    if (!clip || clip.playing || clip.saving) return;
    say("");
    clip.playing = true;
    paint();
    try {
      if (clip.audio.error) clip.audio.load();
      try { clip.audio.currentTime = 0; } catch { /* not loaded yet: it starts from the beginning anyway */ }
      await clip.audio.play();
      clip.plays += 1;
    } catch {
      if (state.clip !== clip) return;
      clip.playing = false;
      paint();
      if (byItself !== true) say("This clip didn't play. Tap Play to try again.", true);
    }
  }

  function answer(key) {
    const clip = state.clip;
    if (!clip || !clip.ended || clip.more) return;
    const a = state.survey.answers.find((x) => x.key === key);
    if (a && a.more) return clip.askMore(a);
    submit(clip, key, clip.ui.answerButtons.find((b) => b.dataset.key === key));
  }

  // Saves an answer and brings up the next clip. All three kinds of clip end here.
  async function submit(clip, value, chosen, detail) {
    if (!clip || clip.saving || state.clip !== clip) return;
    clip.saving = true;
    clip.halt();
    if (chosen) chosen.classList.add("chosen");
    paint();
    say("");
    const now = performance.now();
    try {
      const result = await call("/api/answer", {
        survey: state.surveyId,
        name: state.name,
        pos: clip.pos,
        clip: clip.item.clip,
        answer: value,
        plays: clip.plays,
        ms_shown: Math.round(now - clip.shownAt),
        ms_after_end: clip.endedAt == null ? null : Math.round(now - clip.endedAt),
        client_at: new Date().toISOString(),
        ...(detail ? { detail } : {}),
      });
      state.next = result.next;
      state.canUndo = Boolean(result.can_undo);
      if (state.next >= state.items.length) showDone();
      else showClip(state.next);
    } catch (err) {
      if (err.code === "out_of_order" || err.code === "not_entered") return resync(err.message);
      clip.saving = false;
      if (chosen) chosen.classList.remove("chosen");
      paint();
      say(`${err.message} Your answer isn't saved yet: tap it again.`, true);
    }
  }

  // ---------- "set it yourself" clips ----------
  //
  // The clip comes as three recordings: the lines of context, line A, and line B. Line A's recording ends on
  // its last sound and line B's starts on its first, so the gap set here is the gap that is heard. When B starts
  // before A has finished, A carries on under it and fades to silence.

  let audioContext = null;
  const decoded = new Map(); // address of a recording -> promise of its decoded sound

  function sounds() {
    if (!audioContext) audioContext = new (window.AudioContext || window.webkitAudioContext)();
    return audioContext;
  }

  function sound(file) {
    const url = new URL(file, document.baseURI).href;
    if (!decoded.has(url)) {
      const loading = fetch(url)
        .then((response) => {
          if (!response.ok) throw new Error("missing recording");
          return response.arrayBuffer();
        })
        .then((bytes) => sounds().decodeAudioData(bytes));
      loading.catch(() => decoded.delete(url));
      decoded.set(url, loading);
    }
    return decoded.get(url);
  }

  function soundsFor(item) {
    return Promise.all([item.parts.context ? sound(item.parts.context) : null, sound(item.parts.a), sound(item.parts.b)]);
  }

  function showAdjust(pos) {
    const item = state.items[pos];
    const { step, min, max, fade } = state.survey.adjust;
    stopAudio();
    soundsFor(item).catch(() => {});
    const upcoming = state.items[pos + 1];
    if (upcoming) soundsFor(upcoming).catch(() => {});

    // The gap is counted in whole steps from where the clip starts, so it never drifts.
    const clip = {
      pos, item, moved: 0, path: [item.start], heard: new Set(), plays: 0, whole: 0, run: 0, sources: [],
      playing: false, saving: false, unlocked: false, shownAt: performance.now(), endedAt: null,
    };
    const gap = () => Math.round((item.start + clip.moved * step) * 100) / 100;
    const lowest = Math.round((min - item.start) / step);
    const highest = Math.round((max - item.start) / step);

    clip.halt = () => {
      clip.run += 1;
      for (const source of clip.sources) {
        source.onended = null;
        try { source.stop(); } catch { /* it never started */ }
      }
      clip.sources = [];
      clip.playing = false;
    };
    clip.stop = clip.halt;
    clip.play = () => { if (!clip.playing) playFrom(true); };

    async function playFrom(top) {
      if (clip.saving) return;
      say("");
      clip.halt();
      const run = clip.run;
      clip.playing = true;
      clip.paint();
      let parts;
      try {
        if (sounds().state === "suspended") await sounds().resume();
        parts = await soundsFor(item);
      } catch {
        if (state.clip !== clip || clip.run !== run) return;
        clip.playing = false;
        clip.paint();
        say("This clip didn't load. Tap Play to try again.", true);
        return;
      }
      if (state.clip !== clip || clip.run !== run) return;
      const out = sounds();
      const [context, a, b] = parts;
      const set = gap();
      const begin = (buffer, when, into) => {
        const source = out.createBufferSource();
        source.buffer = buffer;
        source.connect(into || out.destination);
        source.start(when);
        clip.sources.push(source);
        return source;
      };
      let at = out.currentTime + 0.06;
      if (top && context) {
        begin(context, at);
        at += context.duration;
      }
      // The gap runs from line A's last sound to line B's first. A's recording may carry on a little after its
      // last sound (a_tail) and B's starts a moment before its first (b_head). Whatever of A is still running
      // when B's first sound comes fades to silence under it.
      const aEnds = at + a.duration - (item.a_tail || 0);
      const bStarts = Math.max(at + (item.b_head || 0), aEnds + set);
      const under = out.createGain();
      under.connect(out.destination);
      if (bStarts < at + a.duration) {
        under.gain.setValueAtTime(1, bStarts);
        under.gain.linearRampToValueAtTime(0, bStarts + fade);
      }
      begin(a, at, under);
      begin(b, bStarts - (item.b_head || 0)).onended = () => {
        if (state.clip !== clip || clip.run !== run) return;
        clip.playing = false;
        clip.heard.add(set);
        if (top) clip.unlocked = true;
        if (clip.endedAt == null) clip.endedAt = performance.now();
        clip.paint();
      };
      clip.plays += 1;
      if (top) clip.whole += 1;
    }

    function move(by) {
      const to = clip.moved + by;
      if (clip.saving || !clip.unlocked || to < lowest || to > highest) return;
      clip.moved = to;
      if (clip.path.length < 200) clip.path.push(gap());
      playFrom(false);
    }

    const playLabel = el("span", {}, "Play");
    const playButton = el("button", { class: "play", type: "button", onclick: () => clip.play() });
    playButton.innerHTML = PLAY_ICON;
    playButton.append(playLabel);
    const hint = el("p", { class: "hint", id: "hint" });
    const key = (n) => el("kbd", { "aria-hidden": "true" }, String(n));
    const earlier = el("button", { type: "button", "aria-describedby": "hint", onclick: () => move(-1) }, el("span", {}, "Earlier"), key(1));
    const later = el("button", { type: "button", "aria-describedby": "hint", onclick: () => move(1) }, el("span", {}, "Later"), key(2));
    const right = el("button", {
      class: "settle", type: "button", "aria-describedby": "hint",
      onclick: () => submit(clip, gap().toFixed(2), right, { path: clip.path, whole: clip.whole }),
    }, el("span", {}, "Sounds right"), key(3));
    const undoButton = el("button", { class: "link", type: "button", onclick: () => undo() }, "Undo my last answer");
    clip.ui = { answerButtons: [earlier, later, right], earlier, later };

    clip.paint = () => {
      playButton.disabled = clip.saving;
      playButton.setAttribute("aria-disabled", String(clip.playing || clip.saving));
      playButton.classList.toggle("playing", clip.playing);
      playButton.classList.toggle("again", !clip.playing && clip.unlocked);
      playLabel.textContent = clip.playing ? "Playing…" : clip.unlocked ? "Play from the top" : "Play";
      earlier.disabled = !clip.unlocked || clip.saving || clip.moved <= lowest;
      later.disabled = !clip.unlocked || clip.saving || clip.moved >= highest;
      right.disabled = clip.saving || !clip.heard.has(gap());
      hint.textContent = clip.saving ? "Saving…"
        : !clip.unlocked ? (clip.playing ? "The buttons unlock when the clip finishes." : "Tap Play. The buttons unlock when the clip finishes.")
        : clip.moved <= lowest ? "That is as early as it goes."
        : clip.moved >= highest ? "That is as late as it goes."
        : clip.playing && !clip.heard.has(gap()) ? "Listen, then move it again or tap Sounds right."
        : "";
      undoButton.disabled = !state.canUndo || clip.saving || clip.playing;
    };
    state.clip = clip;

    show(
      progress(pos, state.items.length),
      item.practice ? el("span", { class: "badge" }, "Practice") : null,
      el("p", { class: "setup" }, item.setup),
      script(item.lines, item.opens),
      playButton,
      el("p", { class: "question", id: "question" }, state.survey.question),
      el("div", { class: "answers adjust", role: "group", "aria-labelledby": "question" }, earlier, later, right),
      hint,
      el("div", { class: "spacer" }),
      el("div", { class: "under" }, undoButton),
    );
    clip.paint();
    playButton.focus({ preventScroll: true });
    // The first play from the top starts by itself where the survey asks for it and the browser allows sound.
    if (state.survey.autoplay) {
      setTimeout(async () => {
        const fresh = () => state.clip === clip && clip.plays === 0 && !clip.playing && !clip.saving;
        if (!fresh()) return;
        const out = sounds();
        await Promise.race([out.state === "suspended" ? out.resume().catch(() => {}) : null, new Promise((done) => setTimeout(done, 400))]);
        if (out.state === "running" && fresh()) clip.play();
      }, AUTOPLAY_AFTER_MS);
    }
  }

  // ---------- "pick the best" exchanges ----------
  //
  // One exchange in several versions, numbered in the order the answer service gave them. Nothing here knows
  // which version is which. The answers unlock when every version has been heard to the end.

  const recordings = new Map(); // address -> the audio element for it

  function recording(file) {
    const url = new URL(file, document.baseURI).href;
    let audio = recordings.get(url);
    if (!audio) {
      audio = new Audio();
      audio.preload = "auto";
      audio.src = url;
      recordings.set(url, audio);
    }
    return audio;
  }

  function showPick(pos, afterUndo) {
    const item = state.items[pos];
    stopAudio();
    const audios = item.files.map(recording);
    const upcoming = state.items[pos + 1];
    if (upcoming) for (const file of upcoming.files) recording(file).load();

    const clip = {
      pos, item, audios, counts: audios.map(() => 0), heard: audios.map(() => Boolean(afterUndo)), now: -1,
      plays: 0, saving: false, shownAt: performance.now(), endedAt: afterUndo ? performance.now() : null,
    };
    const all = () => clip.heard.every(Boolean);

    clip.halt = () => {
      if (clip.now >= 0) audios[clip.now].pause();
      clip.now = -1;
    };
    clip.stop = () => {
      clip.halt();
      for (const audio of audios) {
        audio.onended = null;
        audio.onerror = null;
      }
    };
    // The space bar plays the first version not yet heard.
    clip.play = () => {
      const unheard = clip.heard.indexOf(false);
      if (unheard >= 0) playOne(unheard);
    };

    async function playOne(i) {
      if (clip.saving || clip.now === i) return;
      say("");
      clip.halt();
      clip.now = i;
      clip.paint();
      const audio = audios[i];
      try {
        if (audio.error) audio.load();
        try { audio.currentTime = 0; } catch { /* not loaded yet: it starts from the beginning anyway */ }
        await audio.play();
        clip.counts[i] += 1;
        clip.plays += 1;
      } catch {
        // Stopped because another version was started: nothing went wrong.
        if (state.clip !== clip || clip.now !== i) return;
        clip.now = -1;
        clip.paint();
        say("That one didn't play. Tap it again.", true);
      }
    }

    audios.forEach((audio, i) => {
      audio.onended = () => {
        if (state.clip !== clip) return;
        if (clip.now === i) clip.now = -1;
        clip.heard[i] = true;
        if (all() && clip.endedAt == null) clip.endedAt = performance.now();
        clip.paint();
      };
      audio.onerror = () => {
        if (state.clip !== clip || clip.now !== i) return;
        clip.now = -1;
        clip.paint();
        say("That one didn't load. Tap it again.", true);
      };
    });

    const hint = el("p", { class: "hint", id: "hint" });
    const players = audios.map((_, i) => {
      const label = el("span", {});
      const button = el("button", { class: "play", type: "button", onclick: () => playOne(i) });
      button.innerHTML = PLAY_ICON;
      button.append(label);
      return { button, label };
    });
    // An answer whose key is a number goes under that version's Play button. Any other ("no difference") goes below.
    const answerButtons = state.survey.answers.map((a, i) =>
      el("button", {
        type: "button", "data-key": a.key, "aria-describedby": "hint",
        onclick: () => submit(clip, a.key, answerButtons[i], { plays: clip.counts }),
      }, el("span", {}, a.label), i < 9 ? el("kbd", { "aria-hidden": "true" }, String(i + 1)) : null));
    const under = (i) => answerButtons.filter((b) => b.dataset.key === String(i + 1));
    const below = answerButtons.filter((b) => !/^\d+$/.test(b.dataset.key) || Number(b.dataset.key) > audios.length);
    const undoButton = el("button", { class: "link", type: "button", onclick: () => undo() }, "Undo my last answer");
    clip.ui = { answerButtons };

    clip.paint = () => {
      players.forEach(({ button, label }, i) => {
        const playing = clip.now === i;
        button.disabled = clip.saving;
        button.setAttribute("aria-disabled", String(playing || clip.saving));
        button.classList.toggle("playing", playing);
        button.classList.toggle("again", !playing && clip.heard[i]);
        label.textContent = playing ? `Playing ${i + 1}…` : clip.heard[i] ? `Play ${i + 1} again` : `Play ${i + 1}`;
      });
      for (const b of answerButtons) b.disabled = !all() || clip.saving;
      const left = clip.heard.filter((h) => !h).length;
      hint.textContent = clip.saving ? "Saving…"
        : left === 0 ? ""
        : left === audios.length ? "Play all of them. The answers unlock when you have heard each one to the end."
        : `${left} still to hear. The answers unlock when you have heard each one to the end.`;
      undoButton.disabled = !state.canUndo || clip.saving || clip.now >= 0;
    };
    state.clip = clip;

    show(
      progress(pos, state.items.length),
      item.practice ? el("span", { class: "badge" }, "Practice") : null,
      el("p", { class: "setup" }, item.setup),
      script(item.lines, item.opens),
      el("p", { class: "question", id: "question" }, state.survey.question),
      el("div", { class: "versions", role: "group", "aria-labelledby": "question" },
        players.map(({ button }, i) => el("div", { class: "version" }, button, el("div", { class: "answers" }, under(i))))),
      below.length ? el("div", { class: "answers" }, below) : null,
      hint,
      el("div", { class: "spacer" }),
      el("div", { class: "under" }, undoButton),
    );
    clip.paint();
    players[0].button.focus({ preventScroll: true });
  }

  async function undo() {
    const clip = state.clip;
    if (!state.canUndo || (clip && (clip.saving || clip.playing || clip.now >= 0))) return;
    if (clip) { clip.saving = true; paint(); }
    try {
      const result = await call("/api/undo", { survey: state.surveyId, name: state.name });
      state.next = result.next;
      state.canUndo = false;
      showClip(state.next, true);
      say("Answer taken back. Choose again.");
    } catch (err) {
      state.canUndo = false;
      if (clip) { clip.saving = false; paint(); }
      if (!state.clip || !state.clip.ui) showDone();
      say(err.message, true);
    }
  }

  // The survey was carried on somewhere else (another tab or device): pick up from where the service says.
  async function resync(message) {
    try {
      await enter(state.name);
      say(message || "");
    } catch (err) {
      showEntry(err.message);
    }
  }

  function showDone() {
    stopAudio();
    state.clip = null;
    const total = state.items.length;
    const undoButton = el("button", { class: "link", type: "button", onclick: () => undo() }, "Undo my last answer");
    if (state.survey.then) {
      // One part of a longer survey is done: the next one opens with its own instructions.
      const go = el("button", {
        class: "primary", type: "button",
        onclick: async () => {
          go.disabled = true;
          say("Finding your place…");
          try {
            await enter(state.name, state.survey.then);
          } catch (err) {
            go.disabled = false;
            say(err.message, true);
          }
        },
      }, "Go on to the next part");
      show(
        progress(total, total),
        el("h1", {}, "That part is done"),
        el("p", {}, `All ${total} ${noun()} answered and saved. Carry on now, or stop here and come back later: your place is kept.`),
        go,
        state.canUndo ? el("div", { class: "under" }, undoButton) : null,
      );
      go.focus();
      return;
    }
    show(
      progress(total, total),
      el("h1", {}, `Thank you, ${state.name}`),
      el("p", {}, state.survey.section
        ? "That was the last part. Your answers are saved, and you can close this page."
        : `All ${total} ${noun()} answered. Your answers are saved, and you can close this page.`),
      state.canUndo ? el("div", { class: "under" }, undoButton) : null,
    );
  }

  // Space plays. The number keys answer.
  document.addEventListener("keydown", (event) => {
    if (event.metaKey || event.ctrlKey || event.altKey || event.repeat) return;
    const clip = state.clip;
    if (!clip || !clip.ui) return;
    const tag = event.target && event.target.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA") return;
    if (event.key === "Escape") {
      if (clip.closeMore) clip.closeMore();
      for (const open of document.querySelectorAll(".opt.open")) {
        open.classList.remove("open");
        open.querySelector(".info").setAttribute("aria-expanded", "false");
      }
      return;
    }
    if (event.code === "Space") {
      event.preventDefault();
      play();
      return;
    }
    // On a "set it yourself" clip the arrow keys move the line too.
    if (clip.ui.earlier && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
      event.preventDefault();
      (event.key === "ArrowLeft" ? clip.ui.earlier : clip.ui.later).click();
      return;
    }
    if (/^[1-9]$/.test(event.key)) {
      const button = clip.ui.answerButtons[Number(event.key) - 1];
      if (button && !button.disabled) {
        event.preventDefault();
        button.click();
      }
    }
  });

  // A focused button would otherwise also be pressed when the space bar comes up.
  document.addEventListener("keyup", (event) => {
    const tag = event.target && event.target.tagName;
    if (event.code === "Space" && state.clip && state.clip.ui && tag !== "INPUT" && tag !== "TEXTAREA") event.preventDefault();
  });

  start();
})();
