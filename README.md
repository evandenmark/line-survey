# line-survey

A small listening survey. A listener types a first name, hears short audio clips one at a time, and taps one
answer per clip. They can stop and come back; the name finds their place.

The public repository holds only test material: test surveys with placeholder clips (two computer voices) and three
test labelling pages with invented lines. Real surveys live in `surveys/private/`, which is not in the repository.

## How it fits together

| Part | Where it runs | Folder |
|---|---|---|
| The page and the audio clips | GitHub Pages | `docs/` |
| The answer service | Cloudflare Workers | `worker/` |
| The answers | Cloudflare D1 (SQLite) | `worker/migrations/` |
| The surveys: clips, versions, who hears what | built into the answer service | `surveys/` |

The page asks the service for a listener's clips. The service gives each new name the lowest free numbered slot,
and a slot fixes the clips and their order. The page is never told which version of a line a clip is.

## Three kinds of clip

A survey has one kind, set by `"mode"` in its file.

| Mode | What the listener does | Test survey |
|---|---|---|
| `rate` (the default) | Hears one recording and taps one answer | `test1`, `test2` |
| `adjust` | Taps **Earlier** or **Later** to move the last line in steps, then **Sounds right** | `test3` |
| `pick` | Hears the same exchange in three versions, numbered 1 to 3, and picks the best or **No difference** | `test4` |

- **`adjust`.** A clip is three recordings (`parts`: the context, line A, line B) and a starting gap (`start`). The page
  puts them together, so nothing on screen shows the gap. The gap runs from line A's last sound to line B's first.
  Line A's recording may run on after its last sound for `a_tail` seconds and line B's may start `b_head` seconds
  before its first sound; without them the recordings end and start on those sounds. They are FLAC, which has no
  padding at the ends. When line B's first sound comes before line A's recording has ended,
  line A carries on under it and fades to silence over `adjust.fade` seconds. The stored answer is the gap in
  seconds; `detail` holds every gap the listener stepped through. Keys: 1 or ← earlier, 2 or → later, 3 sounds right.
- **`pick`.** A clip is one exchange with its recordings in one order (`files`, and `order` naming the version at
  each position, which the page is never sent). The answers unlock when every version has been heard to the end.
  The stored answer is the position picked; the export adds `picked`, the version that sat there. A line marked
  `unplayed` is shown on screen but is not in the recordings.

In a survey's `instructions`, words between `**` and `**` are shown bold and underlined.

## A survey in parts

A longer survey is several survey files, one for each part, done in order. The link is the first part's.

| Field | On which part | What it does |
|---|---|---|
| `then` | every part but the last | the part that follows; the page offers it when this one is finished |
| `after` | every part but the first | the part that must be finished before this one opens |
| `slots_from` | every part but the first | the part whose numbered slot a listener keeps, so one person hears one plan throughout |
| `section` | any | the part's name, shown above its instructions and beside the count |
| `reserved` | the first | slots kept for named people: `{"1": ["sam"]}`. They get that slot and nobody else does |
| `listed: false` | any | keeps a survey out of the list of surveys; it is reached only by its link |

- A part where a slot has no clips is skipped for that listener.
- Coming back to the link later goes straight to the part the listener is on.
- **One more tap.** An answer with `more` (`{question, answers}`) asks one more thing when tapped. Nothing is saved until one
  of those is tapped; it is stored in the answer's `detail` and exported as the column `more`.
- `test5`, `test6` and `test7` are a test survey in three parts (`node tools/make_parts_test.mjs` writes them).

## Labelling pages

`docs/label.html?s=<label set>` is for one person putting labels on lines: the exchange on screen, the labels as
buttons, one tap saves and brings up the next. Labels can be changed at any time; every label given is kept, and the
newest counts. A label set is a JSON file in `surveys/` with `"kind": "labels"`.

- **Keys.** The number row chooses an option of the first unanswered question (the key is shown on each button);
  the last choice saves in the background and brings up the next item. Backspace takes back the last choice; the
  arrow keys move back and forward.
- **Real sets are private.** A set in `surveys/private/` is deployed with the service but is not in this repository,
  and `"listed": false` keeps it out of the list of sets, so only someone with its link can open it. The tools find
  a set in either folder.
- **Per item.** `scene` (a heading), `setup` (a few sentences shown above the script), `opens` (the scene starts
  with the first line shown) and `only` (the question keys this item asks, when it does not ask them all).

```sh
node tools/export_labels.mjs labels-test-type --remote                      # the newest labels, as CSV
node tools/compare_labels.mjs <label set> <name> other-labels.json --remote # agreement with a second set of labels,
                                                                            # and the page that settles the differences
```

## Rules the page keeps

- A clip never starts by itself, unless the survey sets `"autoplay": true`: then each clip starts a moment after it comes up
  (and the first play of a set-it-yourself clip). A pick-the-best exchange never does. If the browser refuses to start
  sound without a tap, the listener taps Play (or presses the space bar) as usual.
- The answers unlock when the clip has played to the end. One tap (or a number key) answers and brings up the next clip.
- Replays are counted.
- On a `pick` survey the answers unlock when every version has played to the end. On an `adjust` survey **Sounds right**
  unlocks when the gap now set has been heard.
- The answer just given can be taken back once, for a mis-tap. The taken-back answer stays in the database, marked.
- Answers are given in order, and each clip position has at most one answer that counts.

## Run it on this computer

```sh
npm install
npm run db:local     # create the local database
npm run api          # the answer service on http://localhost:8787
npm run site         # the page on http://localhost:8788  (open /?s=test1 ... /?s=test4)
npm test             # 44 checks of the service, with dummy names (the test data must be empty)
npm run export test1 # write the answers to exports/ and check them against the survey's plan
npm run reset-test   # delete the test surveys' listeners and answers
```

Add `--remote` to `export` and `reset-test` to use the deployed database:
`node tools/export.mjs test1 --remote`.

## Deploy

```sh
npm run db:remote    # apply database changes on Cloudflare
npm run deploy       # the answer service
git push             # the page and clips (GitHub Pages serves docs/ from main)
```

`npm run placeholders` regenerates the placeholder clips and the four test surveys (macOS `say` and `ffmpeg`).
