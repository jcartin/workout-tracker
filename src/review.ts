import { parse } from "./candidate.ts";

export const meanings = {
  exercise: "Exercise",
  set: "Set prescription",
  cue: "Trainer cue",
  rest: "Rest",
  rounds: "Circuit rounds",
  note: "Workout note",
  ignore: "Ignore",
};

export function suggestChoice(text, line, workout) {
  const cards = workout.exercises.filter((e) => e.sourceLine !== line);
  const before = cards.filter((e) => e.sourceLine < line).at(-1);
  const after = cards.find((e) => e.sourceLine > line);
  const rounds = text.match(/^(\d+)\s+rounds?/i);
  const drop = text.match(
    /drop\s+(.+?)\s+for\s+(?:a|an|the)\s+\d+\w*\s+set\s+of\s+(\d+(?:[-–]\d+)?)\s*reps/i,
  );
  let kind = "note",
    value = text;
  if (rounds) {
    kind = "rounds";
    value = rounds[1];
  } else if (drop) {
    kind = "set";
    value = "Drop " + drop[1] + " | 1X" + drop[2];
  } else if (/^rest\b/i.test(text)) kind = "rest";
  else if (/^\*/.test(text)) kind = "cue";
  const first = (rounds ? after : before) || after || before;
  const lines = workout.source.split(/\r\n|[\r\n\u2028\u2029]/);
  let last = first;
  if (rounds && first) {
    for (const e of cards.filter((e) => e.sourceLine > first.sourceLine)) {
      if (
        e.group !== first.group ||
        lines.slice(last.sourceLine + 1, e.sourceLine).some((s) => !s.trim())
      )
        break;
      last = e;
    }
  }
  return { kind, value, target: first?.sourceLine, end: last?.sourceLine };
}

// Replay edits in user order, using source line numbers as stable exercise identities.
export function reviewWorkout(source, date, actions) {
  const choices = new Map(
    actions.filter((a) => a.type === "choice").map((a) => [a.line, a]),
  );
  const w = parse(source, date, choices);
  const cards = w.exercises;
  const circuits = new Map(
    cards
      .filter((e) => e.circuit !== undefined)
      .map((e) => [e, cards[e.circuit]]),
  );
  const notes = [];
  for (const a of actions) {
    const e = cards.find((e) => e.sourceLine === a.line);
    if (a.type === "edit") {
      if (e) e[a.field] = a.value;
      continue;
    }
    if (a.type === "remove") {
      if (e) cards.splice(cards.indexOf(e), 1);
      continue;
    }
    if (choices.get(a.line) !== a) continue;
    if (a.kind === "note") {
      notes.push(a.value);
      continue;
    }
    if (a.kind === "exercise" || a.kind === "ignore") continue;
    const i = cards.findIndex((e) => e.sourceLine === a.target);
    const j = cards.findIndex((e) => e.sourceLine === a.end);
    if (
      i < 0 ||
      (a.kind === "rounds" && j < i) ||
      actions.some(
        (b) =>
          b.type === "remove" &&
          (b.line === a.target || (a.kind === "rounds" && b.line === a.end)),
      )
    ) {
      w.issues.push({ line: a.line, text: a.original });
      continue;
    }
    if (a.kind === "rounds") {
      const key = {};
      for (const card of cards.slice(i, j + 1)) {
        circuits.set(card, key);
        card.rounds = Number(a.value);
        delete card.minRounds;
      }
    } else {
      const field = { cue: "notes", set: "plan", rest: "rest" }[a.kind];
      cards[i][field] = [cards[i][field], a.value].filter(Boolean).join("\n");
    }
  }
  const leaders = new Map();
  cards.forEach((card, i) => {
    if (!circuits.has(card)) return;
    const key = circuits.get(card);
    if (!leaders.has(key)) leaders.set(key, i);
    card.circuit = leaders.get(key);
  });
  w.workoutNotes = notes.join("\n");
  w.warnings = w.issues.map((i) => i.text);
  return w;
}
