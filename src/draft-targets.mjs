export function draftTarget(s) {
  const count = s.amount
    ? s.amount.min === s.amount.max
      ? String(s.amount.min)
      : s.amount.min + "–" + s.amount.max
    : "";
  const cue = [
    s.tempo && "Tempo " + s.tempo,
    s.cue,
    s.load &&
      (s.load.approximate ? "About " : "") +
        s.load.reductionPercent +
        "% below working weight",
  ]
    .filter(Boolean)
    .join(" · ");
  return {
    count,
    measure: ["min", "sec"].includes(s.unit) ? s.unit : "reps",
    description: s.description || "",
    perSide: !!s.perSide,
    cue,
    optional: !!s.optional,
    kind: { working: "Working set", drop: "Drop set", warmup: "Warm-up set" }[
      s.kind
    ],
  };
}
export function setSummary(s) {
  const t = draftTarget(s);
  return [
    t.kind,
    t.description || t.count + " " + s.unit,
    t.perSide && "per side",
    t.optional && "optional",
    t.cue,
  ]
    .filter(Boolean)
    .join(" · ");
}
export function acceptDraft(d, date) {
  const exercises = d.blocks.flatMap((b) =>
    b.exercises.map((e) => ({
      name: e.name,
      group: b.name,
      label: e.label || "",
      sourceLine: e.lines[0] - 1,
      plan: e.sets.map(setSummary).join("\n"),
      structuredSets: structuredClone(e.sets),
      notes: e.cues.map((n) => n.text).join("\n"),
      rest: e.rest.map((n) => n.text).join("\n"),
      setup: "",
      ramps: e.ramps.map((n) => ({ text: n.text, done: false })),
      sets: [],
    })),
  );
  const byLine = new Map(exercises.map((e, i) => [e.sourceLine + 1, i]));
  for (const c of d.circuits)
    for (const member of c.members) {
      const e = exercises[byLine.get(member)];
      e.circuit = byLine.get(c.members[0]);
      e.rounds = c.rounds.max;
      if (c.rounds.min !== c.rounds.max) e.minRounds = c.rounds.min;
    }
  return {
    format: 2,
    reviewedDraft: structuredClone({...d, source: undefined, date}),
    source: d.source,
    date,
    exercises,
    roundLog: {},
    workoutNotes: d.notes.map((n) => n.text).join("\n"),
    warnings: d.unresolved.map((n) => n.text),
  };
}
