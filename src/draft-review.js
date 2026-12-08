import { validateDraft, sourceLines } from "./structured-draft.mjs";
import { setSummary, acceptDraft } from "./draft-targets.mjs";

// This view owns a validated draft for the duration of review. Only the selected
// set is replaced; no operation runs the message importer.
export function draftReview(host, { esc, back, save, today, initialDraft }) {
  let draft, original, editing;
  const lines = () => sourceLines(draft.source);
  const setAt = (path, d = draft) => {
    const [b, e, s] = path.split(".").map(Number);
    return d.blocks[b].exercises[e].sets[s];
  };
  const evidence = (refs) => refs.map((i) => lines()[i - 1]).join("\n");
  function error(message) {
    host.querySelector("[role=alert]").textContent = message;
  }
  function load(text) {
    try {
      draft = validateDraft(JSON.parse(text));
      original = structuredClone(draft);
      editing = null;
      render();
    } catch (e) {
      error(e.message);
    }
  }
  function editor(s) {
    const field = (label, key, value, type = "text") =>
      "<label>" +
      label +
      '<input name="' +
      key +
      '" type="' +
      type +
      '" ' +
      (type === "number" ? 'step="any"' : "") +
      ' value="' +
      esc(value ?? "") +
      '"></label>';
    const check = (label, key, value) =>
      '<label><input type="checkbox" name="' +
      key +
      '" ' +
      (value ? "checked" : "") +
      "> " +
      label +
      "</label>";
    const select = (key, options) =>
      "<label>" +
      key +
      '<select name="' +
      key +
      '">' +
      options
        .map(
          (v) =>
            "<option " +
            (s[key] === v ? "selected" : "") +
            ">" +
            v +
            "</option>",
        )
        .join("") +
      "</select></label>";
    return (
      '<form id="one-set"><small>Trainer’s wording</small><p class="cue">' +
      esc(evidence(s.lines)) +
      '</p><div class="row">' +
      select("kind", ["working", "drop", "warmup"]) +
      select("unit", ["reps", "sec", "min", "distance", "effort"]) +
      field("Minimum", "min", s.amount?.min, "number") +
      field("Maximum", "max", s.amount?.max, "number") +
      field("Target description", "description", s.description) +
      field("Tempo", "tempo", s.tempo) +
      field("Cue", "cue", s.cue) +
      field(
        "Reduction from working weight (%)",
        "reduction",
        s.load?.reductionPercent,
        "number",
      ) +
      check("Approximate", "approx", s.load?.approximate) +
      check("Per side", "perSide", s.perSide) +
      check("Optional", "optional", s.optional) +
      '</div><button>Apply set correction</button> <button type="button" data-cancel-set class="secondary">Cancel</button></form>'
    );
  }
  function render() {
    host.innerHTML =
      '<h1>Review structured draft</h1><div role="alert" class="warning" hidden></div>' +
      '<label>Workout date<input id="draft-date" type="date" value="' +
      esc(draft.date || today()) +
      '"></label>' +
      draft.blocks
        .map(
          (b, bi) =>
            "<h2>" +
            esc(b.name) +
            "</h2>" +
            b.exercises
              .map((e, ei) => {
                const circuit = draft.circuits.find(
                  (c) => c.members[0] === e.lines[0],
                );
                return (
                  "<section><strong>" +
                  esc([e.label, e.name].filter(Boolean).join(" · ")) +
                  "</strong>" +
                  (circuit
                    ? "<p>Circuit · " +
                      esc(
                        circuit.rounds.min === circuit.rounds.max
                          ? circuit.rounds.max
                          : circuit.rounds.min + "–" + circuit.rounds.max,
                      ) +
                      " rounds</p>"
                    : "") +
                  e.sets
                    .map((s, si) => {
                      const path = [bi, ei, si].join(".");
                      return (
                        '<div class="history" id="set-' +
                        path.replaceAll(".", "-") +
                        '">Set ' +
                        (si + 1) +
                        " · " +
                        esc(setSummary(s)) +
                        (editing === path
                          ? editor(s)
                          : ' <button class="secondary" data-edit-set="' +
                            path +
                            '">Edit set</button>' +
                            (JSON.stringify(s) !==
                            JSON.stringify(setAt(path, original))
                              ? ' <button class="secondary" data-restore-set="' +
                                path +
                                '">Undo correction</button>'
                              : "")) +
                        "</div>"
                      );
                    })
                    .join("") +
                  [...e.cues, ...e.ramps, ...e.rest]
                    .map((n) => '<p class="cue">' + esc(n.text) + "</p>")
                    .join("") +
                  "</section>"
                );
              })
              .join(""),
        )
        .join("") +
      draft.notes.map((n) => "<p>" + esc(n.text) + "</p>").join("") +
      draft.unresolved
        .map(
          (n) =>
            '<p class="warning">Needs review · ' +
            esc(n.text) +
            "<br>" +
            esc(evidence(n.lines)) +
            "</p>",
        )
        .join("") +
      '<details class="card"><summary>Original workout</summary><pre>' +
      esc(draft.source) +
      '</pre></details><div class="row"><button data-save-draft ' +
      (editing ? "disabled" : "") +
      '>Save workout</button><button class="secondary" data-back>Back to import</button></div>';
    host.querySelector("[role=alert]").hidden = false;
    host.querySelector("[role=alert]").className = "text-red-800";
  }
  function refresh(path) {
    render();
    host
      .querySelector("#set-" + path.replaceAll(".", "-") + " button")
      ?.focus({ preventScroll: true });
  }
  host.innerHTML =
    '<h1>Import structured draft</h1><section><label class="grid">Draft JSON<textarea rows="8" id="draft-json"></textarea></label><p role="alert" class="text-red-800"></p><div class="row"><button data-load>Review draft</button><button class="secondary" data-example>Try an example draft</button><button class="secondary" data-back>Back to import</button></div></section>';
  host.oninput = (e) => {
    if (e.target.id === "draft-date") draft.date = e.target.value;
  };
  host.onclick = async (ev) => {
    const b = ev.target.closest("button");
    if (!b) return;
    const a = b.dataset;
    if (a.back !== undefined) {
      back();
      return;
    }
    if (a.load !== undefined) load(host.querySelector("#draft-json").value);
    if (a.example !== undefined) {
      try {
        const r = await fetch("/api/examples/draft");
        if (!r.ok) throw Error();
        load(await r.text());
      } catch {
        error("The example draft is unavailable.");
      }
    }
    if (a.editSet) {
      editing = a.editSet;
      refresh(editing);
    }
    if (a.cancelSet !== undefined) {
      const path = editing;
      editing = null;
      refresh(path);
    }
    if (a.restoreSet) {
      const [bi, ei, si] = a.restoreSet.split(".");
      draft.blocks[bi].exercises[ei].sets[si] = structuredClone(
        setAt(a.restoreSet, original),
      );
      refresh(a.restoreSet);
    }
    if (a.saveDraft !== undefined && !editing) {
      try {
        const date = host.querySelector("#draft-date").value;
        if (!date) throw Error("Choose a workout date.");
        const workout = acceptDraft(validateDraft(draft), date);
        if (new TextEncoder().encode(JSON.stringify({revision:0,workout})).length > 250000) throw Error("This workout exceeds the sync size limit.");
        save(workout);
      } catch (e) {
        error(e.message);
      }
    }
  };
  host.onsubmit = (ev) => {
    ev.preventDefault();
    const f = new FormData(ev.target),
      s = { ...setAt(editing) },
      path = editing;
    s.kind = f.get("kind");
    s.unit = f.get("unit");
    for (const k of ["description", "tempo", "cue"]) {
      const value = f.get(k).trim();
      if (value) s[k] = value;
      else delete s[k];
    }
    for (const k of ["perSide", "optional"]) {
      if (f.has(k)) s[k] = true;
      else if (s[k]) delete s[k];
    }
    if (f.get("min") || f.get("max"))
      s.amount = { min: Number(f.get("min")), max: Number(f.get("max")) };
    else delete s.amount;
    if (f.get("reduction"))
      s.load = {
        relativeTo: "working_weight",
        reductionPercent: Number(f.get("reduction")),
        approximate: f.has("approx"),
      };
    else delete s.load;
    const next = structuredClone(draft),
      [bi, ei, si] = path.split(".");
    next.blocks[bi].exercises[ei].sets[si] = s;
    try {
      draft = validateDraft(next);
      editing = null;
      refresh(path);
    } catch (e) {
      error(e.message);
      ev.target.querySelector("input")?.focus();
    }
  };
  if (initialDraft) load(JSON.stringify(initialDraft));
}
