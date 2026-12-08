// Preserve blank lines: they delimit circuits even when the SMS mixes line endings.
function tokenize(raw) {
  const text = raw.trim();
  const patterns = [
    ["title", /^Workout\s+(\d{4})(\d{2})(\d{2})$/i],
    ["label", /^([a-z]\d*)[.)]+\s*(.+)$/i],
    ["leadingRounds", /^(\d+)(?:\s*[-–]\s*(\d+))?\s+rounds?\s*:?$/i],
    ["rounds", /^x\s*(\d+)(?:\s*[-–]\s*(\d+))?(?:\s+rounds?)?$/i],
    ["rest", /^rest\b/i],
    ["ramp", /^\*?.*\bramp[ -]?up/i],
    ["drop", /^\*?\s*drop\b/i],
    ["cue", /^[*(]/],
    [
      "dose",
      /^(?:\d+(?:\s*[-–]\s*\d+)?\s*[x×]\s*\S|@|tempo\b|weight\b|load\b)/i,
    ],
    ["interval", /^(\d+(?:[-–]\d+)?\s*(?:sec|min))\s+@\s*(.+)$/i],
    ["movement", /^(\d+(?:[-–]\d+)?(?:\s+(?:min|sec|reps)\b)?)\s+(.+)$/i],
    ["inline", /^(.+?)\s+[-–:]?\s*(\d+(?:[-–]\d+)?\s*[x×]\s*.+)$/i],
  ];
  for (const [kind, pattern] of patterns) {
    const match = text.match(pattern);
    if (match) return { kind, text, parts: match.slice(1) };
  }
  return { kind: text ? "text" : "blank", text, parts: [] };
}

export function parse(source, date, decisions = new Map()) {
  const tokens = source.split(/\r\n|[\r\n\u2028\u2029]/).map((raw, line) => {
    const token = { ...tokenize(raw), line };
    const choice = decisions.get(line);
    if (!choice) return token;
    if (choice.kind === "exercise")
      return { ...token, kind: "named", text: choice.value };
    return { ...token, kind: choice.wasExercise ? "blank" : "resolved" };
  });
  const exercises = [],
    issues = [];
  function warn(token) {
    issues.push({ line: token.line, text: token.text });
  }
  let index = 0,
    group = "Warm-up",
    circuitStart = 0;
  let setup = [],
    ramps = [];
  function exercise(header) {
    if (/\s[a-z]\d+[.)]+\s/i.test(header.text)) warn(header);
    const sourceLine = header.line;
    let label = "",
      name = header.text,
      plan = "";
    if (header.kind === "label") {
      [label, name] = header.parts;
      const nextGroup = "Block " + label[0].toUpperCase();
      if (group !== nextGroup) circuitStart = exercises.length;
      group = nextGroup;
      header = tokenize(name);
    }
    if (label && header.kind === "interval") {
      [plan, name] = header.parts;
    } else if (header.kind === "movement") {
      const [dose, movement] = header.parts;
      const [title, ...cue] = movement.split(/\s+@\s*/);
      name = title;
      plan = [dose, ...cue.map((s) => "@ " + s)].join(" ");
    } else if (header.kind === "inline") {
      [name, plan] = header.parts;
    } else if (
      /^z(?:one\s*)?\d+$/i.test(name) &&
      tokens[index]?.kind === "movement" &&
      /\b(min|sec)$/i.test(tokens[index].parts[0])
    ) {
      const [duration, activity] = tokens[index++].parts;
      name += " · " + activity;
      plan = duration;
    }
    const card = {
      sourceLine,
      label,
      group,
      name: name.replace(/^[-•]\s*/, ""),
      plan,
      rest: "",
      notes: "",
      setup: setup.map((t) => t.text.replace(/^\*\s*/, "")).join("\n"),
      ramps: ramps.map((t) => ({
        text: t.text.replace(/^\*\s*/, ""),
        done: false,
      })),
      sets: [],
    };
    exercises.push(card);
    setup = [];
    ramps = [];
    let drop = null;
    while (index < tokens.length) {
      const { kind, text } = tokens[index];
      if (kind === "dose" || kind === "interval") {
        card.plan +=
          (card.plan ? "\n" : "") +
          (drop ? drop.text.replace(/^\*\s*/, "") + " | " : "") +
          text;
        drop = null;
      } else if (kind === "drop") {
        if (drop) warn(drop);
        drop = tokens[index];
      } else if (kind === "rest") {
        card.rest += (card.rest ? "\n" : "") + text;
      } else if (kind === "cue") {
        card.notes += (card.notes ? "\n" : "") + text.replace(/^\*\s*/, "");
      } else if (kind !== "resolved") break;
      index++;
    }
    if (drop) warn(drop);
  }
  while (index < tokens.length) {
    const line = tokens[index++];
    switch (line.kind) {
      case "resolved":
        break;
      case "blank":
        circuitStart = exercises.length;
        break;
      case "title":
        date = line.parts.join("-");
        break;
      case "rounds": {
        const [lo, hi] = line.parts.map(Number);
        if (circuitStart === exercises.length || !lo || hi < lo) {
          warn(line);
          break;
        }
        for (const card of exercises.slice(circuitStart)) {
          card.circuit = circuitStart;
          card.rounds = hi || lo;
          if (hi) card.minRounds = lo;
        }
        circuitStart = exercises.length;
        break;
      }
      case "ramp":
        ramps.push(line);
        if (tokens[index]?.text.startsWith("(")) {
          setup.push(ramps.pop());
          ramps.push(
            ...tokens[index].text
              .replace(/^\(|\)$/g, "")
              .split(/,\s*/)
              .map((text) => ({ line: tokens[index].line, text })),
          );
          index++;
        }
        break;
      case "cue":
        setup.push(line);
        break;
      case "text":
        if (
          !["dose", "interval"].includes(tokens[index]?.kind) &&
          !/^[-•]\s/.test(line.text)
        ) {
          warn(line);
          break;
        }
        exercise(line);
        break;
      case "named":
      case "label":
      case "movement":
      case "inline":
        exercise(line);
        break;
      default:
        warn(line);
    }
  }
  for (const token of [...setup, ...ramps])
    if (!issues.some((i) => i.line === token.line)) warn(tokens[token.line]);
  const warnings = issues.map((i) => i.text);
  return { source, date, format: 2, warnings, issues, exercises, roundLog: {} };
}
