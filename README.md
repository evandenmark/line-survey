# line-survey

A small listening survey. A listener types a first name, hears short audio clips one at a time, and taps one
answer per clip. They can stop and come back; the name finds their place.

At the moment it holds only test material: two test surveys with placeholder clips (two computer voices) and three
test labelling pages with invented lines.

## How it fits together

| Part | Where it runs | Folder |
|---|---|---|
| The page and the audio clips | GitHub Pages | `docs/` |
| The answer service | Cloudflare Workers | `worker/` |
| The answers | Cloudflare D1 (SQLite) | `worker/migrations/` |
| The surveys: clips, versions, who hears what | built into the answer service | `surveys/` |

The page asks the service for a listener's clips. The service gives each new name the lowest free numbered slot,
and a slot fixes the clips and their order. The page is never told which version of a line a clip is.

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

- A clip never starts by itself. The listener taps Play (or presses the space bar).
- The answers unlock when the clip has played to the end. One tap (or a number key) answers and brings up the next clip.
- Replays are counted.
- The answer just given can be taken back once, for a mis-tap. The taken-back answer stays in the database, marked.
- Answers are given in order, and each clip position has at most one answer that counts.

## Run it on this computer

```sh
npm install
npm run db:local     # create the local database
npm run api          # the answer service on http://localhost:8787
npm run site         # the page on http://localhost:8788  (open /?s=test1 or /?s=test2)
npm test             # 25 checks of the service, with dummy names (the test data must be empty)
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

`npm run placeholders` regenerates the placeholder clips and the two test surveys (macOS `say` and `ffmpeg`).
