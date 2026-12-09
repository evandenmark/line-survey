// Builds the page on which the labeller settles disagreements between two sets of labels.
// Each disagreement becomes one item showing both labels as buttons, in a shuffled order and
// without saying whose is whose, plus "Neither".

function shuffler(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

// `mine` and `theirs` are { itemId: { questionKey: value } }.
export function compare(set, mine, theirs) {
  const perQuestion = {};
  const conflicts = [];
  for (const question of set.questions) {
    const pairs = [];
    for (const item of set.items) {
      const a = mine[item.id]?.[question.key];
      const b = theirs[item.id]?.[question.key];
      if (a == null || b == null) continue;
      pairs.push([a, b]);
      if (a !== b) conflicts.push({ item, question, a, b });
    }
    const n = pairs.length;
    const agree = pairs.filter(([a, b]) => a === b).length;
    // Cohen's kappa: agreement beyond what the two sets of labels would reach by chance.
    const keys = question.options.map((o) => o.key);
    const chance = keys.reduce((sum, k) => {
      const pa = pairs.filter(([a]) => a === k).length / (n || 1);
      const pb = pairs.filter(([, b]) => b === k).length / (n || 1);
      return sum + pa * pb;
    }, 0);
    const observed = n ? agree / n : 0;
    perQuestion[question.key] = { n, agree, observed, kappa: chance < 1 ? (observed - chance) / (1 - chance) : 1 };
  }
  return { perQuestion, conflicts };
}

export function conflictSet(set, conflicts, seed = 1) {
  const random = shuffler(seed);
  const label = (question, key) => question.options.find((o) => o.key === key)?.label || key;
  return {
    kind: "labels",
    id: `${set.id}-conflicts`,
    ...(set.listed === false ? { listed: false } : {}),
    title: `${set.title}: settle the differences`,
    labellers: set.labellers || null,
    instructions: [
      "Two sets of labels disagreed on these lines. One set is yours; the other is a model's.",
      "Each line shows both labels, in a mixed order and without saying whose is whose. Tap the one that fits, or Neither.",
    ],
    questions: [{ key: "settled", label: "Which label fits the highlighted line?", options: [] }],
    items: conflicts.map(({ item, question, a, b }) => {
      const two = random() < 0.5 ? [a, b] : [b, a];
      return {
        ...item,
        id: `${item.id}.${question.key}`,
        setup: set.questions.length > 1 ? `${item.setup ? item.setup + " " : ""}Question: ${question.label}` : item.setup,
        options: {
          settled: [...two.map((k) => ({ key: k, label: label(question, k) })), { key: "__neither", label: "Neither" }],
        },
      };
    }),
  };
}
