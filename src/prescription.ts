import { draftTarget } from "./draft-targets.mjs";

// Keep the trainer's text editable. Review and logging use the same derived targets.
const cache = new WeakMap();
export function targets(exercise) {
  if (Array.isArray(exercise.structuredSets)) return exercise.structuredSets.map(draftTarget);
  const plan = exercise.plan;
  const working = !!exercise.ramps?.length || /drop[^\n]*\|/i.test(plan);
  const cached = cache.get(exercise);
  if (cached?.plan === plan && cached.working === working)
    return cached.targets;
  const result = [];
  for (const line of plan.split(/\n| · /)) {
    const separator = line.indexOf(" | ");
    const prefix = separator < 0 ? "" : line.slice(0, separator);
    const body = line.slice(separator < 0 ? 0 : separator + 3).trim();
    const sets = body.match(/^(\d+)(?:\s*[-–]\s*(\d+))?\s*[x×]\s*(.+)$/i);
    const amount = (sets?.[3] || body).match(
      /^(\d+(?:[-–]\d+)?(?:\s*,\s*\d+(?:[-–]\d+)?)*)\s*(sec|min|reps)?(.*)$/i,
    );
    if (!sets && !amount) {
      if (result.length && body) result.at(-1).cue += " " + body;
      continue;
    }
    const counts = amount?.[1].split(/\s*,\s*/) || [];
    const min = Number(sets?.[1] || 1);
    const max = Math.min(200, Number(sets?.[2] || min));
    for (let i = 0; i < max; i++) {
      result.push({
        count: counts[i] || counts.at(-1) || "",
        measure: amount?.[2]?.toLowerCase() || "reps",
        description: amount ? "" : sets[3],
        optional: i >= min,
        cue: [amount?.[3].trim(), prefix].filter(Boolean).join(" · "),
        kind: prefix ? "Drop set" : working ? "Working set" : "Set",
      });
    }
  }
  cache.set(exercise, { plan, working, targets: result });
  return result;
}
