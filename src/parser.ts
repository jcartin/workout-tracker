export const today = () => new Date().toLocaleDateString("sv-SE");
export function legacyParse(source, date) {
  const title = source.match(/^\s*Workout\s+(\d{4})(\d{2})(\d{2})\s*$/im);
  const exercises = [];
  let current = null,
    group = "Warm-up",
    block = [];
  function add(name, label = "", plan = "") {
    current = { name, label, group, plan, notes: "", rest: "", sets: [] };
    exercises.push(current);
    block.push(current);
  }
  for (let raw of source.split(/\r?\n/)) {
    let line = raw.trim();
    if (!line) {
      block = [];
      continue;
    }
    if (/^Workout\s+\d{8}$/i.test(line)) continue;
    const letter = line.match(/^([A-Z])(\d*)[.)]+\s*(.+)$/i);
    if (letter) {
      group = "Block " + letter[1].toUpperCase();
      const parts = letter[3].split(/\s+(?=(?:[-–:]\s*)?\d+\s*[x×]\s*\d)/i);
      add(
        parts.shift().trim(),
        letter[1] + letter[2],
        parts.join(" ").replace(/^[-–:]\s*/, ""),
      );
      continue;
    }
    if (/^rest\b/i.test(line) && current) {
      current.rest = line;
      continue;
    }
    if (/^x\s*\d+$/i.test(line) && current) {
      for (const e of block.length ? block : [current])
        e.rounds = Number(line.slice(1));
      continue;
    }
    if (
      current &&
      /^(?:\d+\s*[x×]\s*\d|[*(@]|tempo\b|weight\b|load\b)/i.test(line)
    ) {
      if (/^[*(]/.test(line))
        current.notes += [
          current.notes ? "\n" : "",
          line.replace(/^\*\s*/, ""),
        ].join("");
      else current.plan += (current.plan ? " · " : "") + line;
      continue;
    }
    const inline = line.match(/^(.+?)\s+(?:[-–:]\s*)?(\d+\s*[x×]\s*\d.*)$/i);
    if (inline) {
      add(inline[1], "", inline[2]);
      continue;
    }
    const warm = line.match(
      /^(\d+(?:[-–]\d+)?(?:\s+(?:min|sec|reps)\b)?)\s+(.+)$/i,
    );
    if (warm) {
      let [name, ...cues] = warm[2].split(/\s+@\s*/);
      add(name, "", [warm[1], ...cues.map((s) => "@ " + s)].join(" "));
      continue;
    }
    add(line.replace(/^[-•]\s*/, ""));
  }
  return {
    date: title ? title.slice(1).join("-") : date,
    source,
    exercises,
  };
}
export const sample = `4 min cycle

8 step ups
12 calf raises
X2

A.) Goblet squat
2X10
Drop 20%
1X15-20 @ steady
Rest 1 min

B.) Cable row
3X9 @ controlled`;
export { parse } from "./candidate.ts";
export function previousParse(source, date) {
  const exercises = [],
    warnings = [];
  let group = "Warm-up",
    current = null,
    run = [],
    setup = [],
    ramps = [],
    pendingDrop = "";
  const title = source.match(/^\s*Workout\s+(\d{4})(\d{2})(\d{2})\s*$/im);
  function add(name, label = "", plan = "") {
    let timed = name.match(/^(\d+(?:[-–]\d+)?)\s+(min|sec)\s+@?\s*(.+)$/i);
    if (timed) {
      name = timed[3];
      plan = timed[1] + " " + timed[2];
    }
    current = {
      name,
      group,
      label,
      plan,
      notes: "",
      rest: "",
      setup: setup.join("\n"),
      ramps: ramps.map((text) => ({ text, done: false })),
      sets: [],
    };
    setup = [];
    ramps = [];
    pendingDrop = "";
    exercises.push(current);
    run.push(current);
  }
  for (const raw of source.split(/\r\n|[\r\n\u2028\u2029]/)) {
    const line = raw.trim();
    if (!line) {
      run = [];
      current = null;
      continue;
    }
    if (/^Workout\s+\d{8}$/i.test(line)) continue;
    const letter = line.match(/^([a-z])(\d*)[.)]+\s*(.+)$/i);
    if (letter) {
      group = "Block " + letter[1].toUpperCase();
      const parts = letter[3].split(/\s+(?=(?:[-–:]\s*)?\d+\s*[x×]\s*\d)/i);
      add(
        parts.shift(),
        letter[1] + letter[2],
        parts.join(" ").replace(/^[-–:]\s*/, ""),
      );
      continue;
    }
    const rounds = line.match(/^x\s*(\d+)(?:\s*[-–]\s*(\d+))?$/i);
    if (rounds && run.length) {
      for (const e of run) {
        e.rounds = Number(rounds[2] || rounds[1]);
        if (rounds[2]) e.minRounds = Number(rounds[1]);
        e.circuit = exercises.indexOf(run[0]);
      }
      current = null;
      continue;
    }
    if (/^\*?.*\bramp[ -]?up/i.test(line)) {
      ramps.push(line.replace(/^\*\s*/, ""));
      continue;
    }
    if (ramps.length && /^\(/.test(line)) {
      ramps = line.replace(/^\(|\)$/g, "").split(/,\s*/);
      continue;
    }
    if (/^\*?\s*drop\b/i.test(line) && current) {
      pendingDrop = line.replace(/^\*\s*/, "");
      continue;
    }
    if (/^rest\b/i.test(line) && current) {
      current.rest = line;
      continue;
    }
    if (/^[*(]/.test(line)) {
      const cue = line.replace(/^\*\s*/, "");
      if (current) current.notes += (current.notes ? "\n" : "") + cue;
      else setup.push(cue);
      continue;
    }
    if (
      current &&
      /^(?:\d+\s*[x×]\s*\d|@|tempo\b|weight\b|load\b)/i.test(line)
    ) {
      current.plan +=
        (current.plan ? "\n" : "") +
        (pendingDrop ? pendingDrop + " | " : "") +
        line;
      pendingDrop = "";
      continue;
    }
    if (current?.label && !current.plan && /^z(?:one\s*)?\d+$/i.test(current.name)) {
      const cardio = line.match(/^(\d+(?:[-–]\d+)?\s+(?:min|sec))\s+(.+)$/i);
      if (cardio) {
        current.name += " · " + cardio[2];
        current.plan = cardio[1];
        continue;
      }
    }
    if (/^\w$/.test(line)) {
      warnings.push(line);
      continue;
    }
    const inline = line.match(/^(.+?)\s+(?:[-–:]\s*)?(\d+\s*[x×]\s*\d.*)$/i);
    if (inline) {
      add(inline[1], "", inline[2]);
      continue;
    }
    const warm = line.match(
      /^(\d+(?:[-–]\d+)?(?:\s+(?:min|sec|reps)\b)?)\s+(.+)$/i,
    );
    if (warm) {
      let [name, ...cue] = warm[2].split(/\s+@\s*/);
      add(name, "", [warm[1], ...cue.map((c) => "@ " + c)].join(" "));
      continue;
    }
    add(line.replace(/^[-•]\s*/, ""));
  }
  warnings.push(...setup, ...ramps);
  if (pendingDrop) warnings.push(pendingDrop);
  return {
    format: 2,
    date: title ? title.slice(1).join("-") : date,
    source,
    exercises,
    warnings,
    roundLog: {},
  };
}
