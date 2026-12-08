import { z } from "zod";
const text = z.string().trim().min(1).max(3000);
const line = z.int().positive();
const refs = z.array(line).min(1);
const range = z.strictObject({
  min: z.number().positive(),
  max: z.number().positive(),
});
const note = z.strictObject({ text, lines: refs });
export const setFormat = z.strictObject({
  kind: z.enum(["working", "drop", "warmup"]),
  amount: range.optional(),
  unit: z.enum(["reps", "sec", "min", "distance", "effort"]),
  description: text.optional(),
  cue: text.optional(),
  tempo: text.optional(),
  perSide: z.boolean().optional(),
  optional: z.boolean().optional(),
  load: z
    .strictObject({
      relativeTo: z.literal("working_weight"),
      reductionPercent: z.number().positive().max(100),
      approximate: z.boolean(),
    })
    .optional(),
  lines: refs,
});
export const draftFormat = z.strictObject({
  version: z.literal(1),
  source: z.string().min(1).max(70000),
  date: z.iso.date().nullable(),
  blocks: z
    .array(
      z.strictObject({
        name: text,
        exercises: z
          .array(
            z.strictObject({
              name: text,
              label: text.optional(),
              lines: refs,
              sets: z.array(setFormat).max(200),
              cues: z.array(note),
              rest: z.array(note),
              ramps: z.array(note),
            }),
          )
          .min(1),
      }),
    )
    .min(1),
  circuits: z.array(
    z.strictObject({ members: refs, rounds: range, lines: refs }),
  ),
  notes: z.array(note),
  unresolved: z.array(note),
});
export const sourceLines = (source) => source.split(/\r\n|[\n\r\u2028\u2029]/);
export function validateDraft(input) {
  const parsed = draftFormat.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw Error(issue.path.join(".") + " — " + issue.message);
  }
  const d = parsed.data,
    lines = sourceLines(d.source),
    used = new Set(),
    ids = new Map(),
    assigned = new Set();
  function mark(refs) {
    for (const n of refs) {
      if (!lines[n - 1]?.trim()) throw Error("Invalid source line " + n);
      used.add(n);
    }
  }
  for (const [bi, b] of d.blocks.entries())
    for (const [i, e] of b.exercises.entries()) {
      const id = e.lines[0];
      if (ids.has(id)) throw Error("Two exercise headings use line " + id);
      ids.set(id, { bi, i });
      mark(e.lines);
      for (const s of e.sets) {
        if (s.amount && s.amount.max < s.amount.min)
          throw Error("Maximum is below minimum at line " + s.lines[0]);
        if (!s.amount && !s.description)
          throw Error("Missing set target at line " + s.lines[0]);
        if (["distance", "effort"].includes(s.unit) && !s.description)
          throw Error("Describe the target at line " + s.lines[0]);
        mark(s.lines);
      }
      for (const n of [...e.rest, ...e.cues, ...e.ramps]) mark(n.lines);
    }
  if (ids.size > 200) throw Error("A draft can contain up to 200 exercises");
  for (const c of d.circuits) {
    const first = ids.get(c.members[0]);
    if (
      !Number.isInteger(c.rounds.min) ||
      !Number.isInteger(c.rounds.max) ||
      c.rounds.max < c.rounds.min
    )
      throw Error("Invalid circuit rounds");
    c.members.forEach((id, i) => {
      const member = ids.get(id);
      if (
        !first ||
        !member ||
        assigned.has(id) ||
        member.bi !== first.bi ||
        member.i !== first.i + i
      )
        throw Error("Invalid or overlapping circuit membership at line " + id);
      assigned.add(id);
    });
    mark(c.lines);
  }
  for (const n of [...d.notes, ...d.unresolved]) mark(n.lines);
  lines.forEach((s, i) => {
    if (s.trim() && !used.has(i + 1) && !/^Workout\s+\d{8}$/i.test(s.trim()))
      throw Error(
        "Unaccounted source line " +
          (i + 1) +
          ". Reference it or mark it unresolved.",
      );
  });
  return d;
}
