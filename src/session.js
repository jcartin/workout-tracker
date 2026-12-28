import { reviewWorkout, meanings, suggestChoice } from "./review.ts";
import { targets } from "./prescription.ts";
import Sortable from "sortablejs";
import { previousParse, legacyParse, today, sample } from "./parser";
export function startSession(root, store, logout, {draftId,api} = {}) {
  root.innerHTML = `
    <header class="bg-graphite text-white">
      <div class="mx-auto flex max-w-4xl flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-8">
        <strong class="text-2xl font-bold tracking-tight">Workout log</strong>
        <nav aria-label="Tracker views" class="grid grid-cols-3 gap-1 rounded-xl bg-black/20 p-1 [&_button]:bg-transparent [&_button]:px-3 [&_button:hover]:bg-white/10 [&_button[aria-current=true]]:bg-mist [&_button[aria-current=true]]:text-graphite">
          <button data-view="session">Session</button>
          <button data-view="importer">Import</button>
          <button data-view="progress">Progress</button>
        </nav>
      </div>
    </header>
    <div id="error" role="alert" class="mx-auto max-w-4xl px-4 text-red-800 sm:px-8"></div>
    <main id="app"></main>
    <footer>
      <button class="secondary" id="signout">Sign out</button>
      <div class="row">
        <button id="export" class="secondary">Export backup</button>
        <button id="restore" class="secondary">Import backup</button>
        <input type="file" id="file" accept=".json" hidden>
      </div>
      <div id="status" role="status"></div>
    </footer>`;
  const app = root.querySelector("#app");
  const esc = (x) =>
    String(x ?? "").replace(
      /[&<>"']/g,
      (c) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        })[c],
    );
  function plannedRounds(e) {
    return Number.isInteger(e.minRounds) ? e.minRounds + "–" + e.rounds : e.rounds;
  }
  const normal = (s) => s.trim().toLowerCase().replace(/\s+/g, " ");
  const perDB = (e) => /\b(db|dumbbell[s]?)\b/i.test(e.name);
  const side = (e) => /\/per\b|\bper side\b/i.test(e.name + " " + e.plan);
  function migrate(w) {
    if (w.format === 2) return w;
    const old = legacyParse(w.source, w.date);
    // Reinterpret untouched prescriptions only. Keep any hand-edited or logged session intact.
    if (
      w.exercises.every(
        (e, i) => JSON.stringify(e) === JSON.stringify(old.exercises[i]),
      ) &&
      w.exercises.length === old.exercises.length
    )
      return { ...previousParse(w.source, w.date), date: w.date };
    return {
      ...w,
      format: 2,
      warnings: [],
      roundLog: {},
      exercises: w.exercises.map((e) => ({ ...e, ramps: [], setup: "" })),
    };
  }

  // Matches the top of the workout dropdown, which lists the latest date first.
  function newest(workouts) {
    return workouts.reduce(
      (best, w, i) => (w.date > workouts[best].date ? i : best),
      0,
    );
  }

  let db = store.workouts,
    selected = newest(db),
    view = db.length ? "session" : "importer",
    draft = "",
    draftDate = today(),
    preview = null,
    metric = "weight",
    unit = "lb",
    exercise = "",
    editor = null;
  function save() {
    try {
      store.save(db);
      statusText("Saved on this device.");
    } catch {
      document.querySelector("#error").textContent =
        "Device storage is full or unavailable. Export your backup before closing.";
    }
  }
  root.querySelector("#signout").onclick = logout;
  function closureDate(w) {
    return w.closedDate || store.conflicts.find(e =>
      e.workout.date === w.date && e.workout.source === w.source)?.remote?.workout.closedDate;
  }
  store.onUpdate = () => {
    const previous = db[selected];
    db = store.workouts;
    const current = db.findIndex(
      (w) => previous?.source === w.source && previous?.date === w.date,
    );
    selected = current < 0 ? newest(db) : current;
    if (db[selected] && closureDate(db[selected])) editor = null;
    if (!editor && !preview) render();
  };
  function statusText(t) {
    document.querySelector("#status").textContent = t;
  }
  function option(v, t, chosen) {
    return (
      '<option value="' +
      esc(v) +
      '" ' +
      (String(v) === String(chosen) ? "selected" : "") +
      ">" +
      esc(t) +
      "</option>"
    );
  }
  function reference(e) {
    const last = e.sets.filter((s) => s.count || s.weight).at(-1);
    if (last) return { set: last, label: "Last set this session" };
    for (const w of db
      .filter((w) => w !== db[selected] && w.date <= db[selected].date)
      .sort((a, b) => b.date.localeCompare(a.date))) {
      const s = w.exercises
        .filter((x) => normal(x.name) === normal(e.name))
        .flatMap((x) => x.sets)
        .filter((s) => s.count || s.weight)
        .at(-1);
      if (s) return { set: s, label: w.date };
    }
  }
  function describe(s, e) {
    const load =
      s.weight !== ""
        ? s.weight + " " + s.unit + (perDB(e) ? " per dumbbell" : "")
        : "";
    const amount =
      s.right || s.left
        ? "R " + s.right + " / L " + s.left + " " + s.measure
        : s.count
          ? s.count + " " + s.measure + (side(e) ? " per side" : "")
          : "";
    return [load, amount].filter(Boolean).join(" × ");
  }
  function next(e) {
    const t = targets(e);
    return (
      t[e.sets.length] || {
        kind: t.length ? "Extra set" : "Set",
        count: "",
        measure:
          t.at(-1)?.measure || (/cardio|\bz2\b/i.test(e.name) ? "min" : "reps"),
        cue: "",
      }
    );
  }
  function suggest(e) {
    const t = next(e),
      p = reference(e)?.set;
    const matching = p?.measure === t.measure;
    let count = /^\d+$/.test(t.count) ? t.count : matching ? p.count : "";
    return {
      count,
      weight: t.kind === "Drop set" ? "" : p?.weight || "",
      unit: p?.unit || "lb",
      measure: t.measure,
      note: "",
      kind: t.kind,
    };
  }
  function reviewField(e, i, k, label) {
    return (
      "<label>" +
      label +
      '<textarea rows="1" data-i="' +
      i +
      '" data-edit="' +
      k +
      '">' +
      esc(e[k] || "") +
      "</textarea></label>"
    );
  }
  let actions = [], interpreting = null, choiceDraft = null;
  function rebuildReview() {
    const date = preview?.date;
    preview = reviewWorkout(draft,draftDate,actions);
    if (date) preview.date = date;
  }
  function interpretationCard(line, text, decision) {
    const active = interpreting === line;
    const id = 'id="interpret-' + line + '" tabindex="-1"';
    const title = decision ? meanings[decision.kind] : "Needs review";
    const heading = '<strong>' + esc(title) + '</strong><p class="cue">' + esc(text) + '</p>';
    if (!active) return '<section '+id+'>'+heading+'<div class="row"><button class="secondary" data-interpret="'+line+'">'+(decision?'Change':'Interpret line')+'</button>'+
      (decision?'<button class="secondary" data-revert="'+line+'">Undo</button>':'')+'</div></section>';
    const c=choiceDraft, cards=preview.exercises.filter(e=>e.sourceLine!==line);
    const field = (title, key, options) => '<label>'+title+'<select data-choice="'+key+'">'+options+'</select></label>';
    const optionsFor = (key) => cards.map(e=>option(e.sourceLine,[e.group,e.label,e.name].filter(Boolean).join(" · "),c[key])).join("");
    const needsTarget = ["set","cue","rest","rounds"].includes(c.kind);
    return '<section '+id+'>'+heading+'<div class="row">'+
      field('Use as','kind',Object.entries(meanings).map(([v,label])=>option(v,label,c.kind)).join(""))+
      (needsTarget ? field(c.kind==="rounds"?'First exercise':'Apply to','target',optionsFor('target')):'')+
      (c.kind==="rounds"?field('Last exercise','end',optionsFor('end')):'')+'</div>'+
      (c.kind==="ignore"?'': '<label class="grid">'+esc({set:"Sets to append (for example, 1X15-20)",rounds:"Number of rounds",exercise:"Exercise name"}[c.kind] || meanings[c.kind])+'<input data-choice="value" value="'+esc(c.value)+'"></label>')+
      '<p class="cue" data-proposal></p><div class="row"><button data-apply="'+line+'">Apply</button><button class="secondary" data-later>Leave for later</button></div></section>';
  }
  function proposal() {
    const output=app.querySelector('[data-proposal]');
    if (!output) return;
    const c=choiceDraft, e=preview.exercises.find(e=>e.sourceLine===c.target);
    const steps=c.kind==="set"?targets({plan:c.value}):[];
    const destination=e?.name || "an exercise";
    output.textContent=c.kind==="set" ? 'Append '+steps.length+' set(s) to '+destination+' · '+c.value :
      c.kind==="rounds" ? 'Apply '+c.value+' rounds from '+destination+' through '+(preview.exercises.find(e=>e.sourceLine===c.end)?.name || "the last exercise") :
      c.kind==="ignore" ? 'Keep this line only in the original workout.' :
      c.kind==="cue" || c.kind==="rest" ? 'Add to '+destination : 'Add '+meanings[c.kind].toLowerCase()+' to this workout.';
  }
  function focusLine(line) {
    const el=app.querySelector('#interpret-'+line) || app.querySelector('#step-'+line);
    el?.focus({preventScroll:true});
    el?.scrollIntoView({block:"nearest"});
  }
  function renderImport() {
    app.innerHTML =
      '<h1>Import workout</h1><section><label class="mb-2" for="sms">Trainer’s message or workout note</label><textarea id="sms" rows="7" placeholder="Paste your workout here">' +
      esc(draft) +
      '</textarea><div class="row"><label>Workout date<input type="date" id="date" value="' +
      esc(preview?.date || draftDate) +
      '"></label><button id="parse">Review workout</button>' +
      (!draft
        ? '<button class="secondary" id="sample">Try an example</button>'
        : "") +
      (import.meta.env.DEV ? '<button id="structured-import" class="secondary">Import structured draft</button>' : '') +
      "</div></section>";
    if (!preview) return;
    const cards =
      preview.exercises
        .map(
          (e, i) =>
            '<section id="step-'+e.sourceLine+'" tabindex="-1" class="review"><div class="flex items-center justify-between gap-2 sm:col-span-2"><span class="tag">' +
            esc(e.group + " " + e.label) +
            '</span><div class="row"><button class="secondary" data-interpret="'+e.sourceLine+'">Interpretation</button><button class="secondary" data-remove-step="' + i +
            '" aria-label="Remove step: ' + esc(e.name) + '">Remove step</button></div></div>' +
            reviewField(e, i, "name", "Exercise") +
            reviewField(e, i, "plan", "Prescription") +
            (e.setup ? reviewField(e, i, "setup", "Block setup") : "") +
            (e.ramps.length
              ? '<label>Ramp-up checklist · one per line<textarea data-edit="ramps" data-i="' +
                i +
                '">' +
                esc(e.ramps.map((r) => r.text).join("\n")) +
                "</textarea></label>"
              : "") +
            reviewField(e, i, "notes", "Trainer cues") +
            (e.rest ? reviewField(e, i, "rest", "Rest") : "") +
            (e.rounds ? "<small>" + plannedRounds(e) + " circuit rounds</small>" : "") +
            '<small data-breakdown="' +
            i +
            '">' +
            esc(breakdown(e)) +
            "</small></section>",
        )
        .map((html,i)=>({line:preview.exercises[i].sourceLine,html}));
    const lines = draft.split(/\r\n|[\r\n\u2028\u2029]/);
    const issues = new Set(preview.issues.map(i=>i.line));
    const decisions = new Map(actions.filter(a=>a.type==="choice").map(a=>[a.line,a]));
    const reviewLines = new Set([...issues,...decisions.keys()]);
    if (interpreting!==null) reviewLines.add(interpreting);
    for (const line of reviewLines) cards.push({line,html:interpretationCard(line,lines[line],issues.has(line)?null:decisions.get(line))});
    app.innerHTML += "<h2>Review exercises</h2>" +
      (issues.size ? '<button class="secondary" data-jump="'+Math.min(...issues)+'">'+issues.size+' '+(issues.size===1?'line needs':'lines need')+' review</button>' : '')+
      cards.sort((a,b)=>a.line-b.line).map(c=>c.html).join("") +
      (preview.exercises.length
        ? '<button id="commit">Save workout</button>'
        : '<p>No steps to save. Edit the pasted text and select Review workout again.</p>');
    proposal();
  }
  function breakdown(e) {
    const t = targets(e);
    return t
      .map(
        (v, j) =>
          (v.kind === "Drop set" ? "Drop set" : "#" + (j + 1)) +
          " · " +
          (v.description || v.count + " " + v.measure) + (v.optional ? " (optional)" : ""),
      )
      .join("   /   ");
  }
  function logForm(e, i) {
    const s = editor.data;
    const field = (key, label, type = "number") =>
      "<label>" +
      label +
      '<input name="' +
      key +
      '" type="' +
      type +
      '" ' +
      (type === "number" ? 'inputmode="decimal" min="0" step="any"' : "") +
      ' value="' +
      esc(s[key] || "") +
      '"></label>';
    return (
      '<form id="logform" data-i="' +
      i +
      '"><div class="row">' +
      (editor.split
        ? field("right", "Right") + field("left", "Left")
        : field("count", "Actual amount")) +
      '<label>Measure<select name="measure">' +
      ["reps", "sec", "min"].map((v) => option(v, v, s.measure)).join("") +
      "</select></label>" +
      field("weight", perDB(e) ? "Weight per dumbbell" : "Weight") +
      '<label>Unit<select name="unit">' +
      ["lb", "kg"].map((v) => option(v, v, s.unit)).join("") +
      "</select></label></div>" +
      (side(e)
        ? '<button type="button" class="secondary" id="split">' +
          (editor.split
            ? "Use same amount for both sides"
            : "Enter sides separately") +
          "</button>"
        : "") +
      '<div class="row">' +
      field("note", "Set note", "text") +
      '</div><div class="row"><button>Save set</button><button type="button" class="secondary" id="cancel">Cancel</button></div></form>'
    );
  }
  let sortable;
  function sessionOrder(w) {
    const order = w.cardOrder;
    if (Array.isArray(order) && order.length === w.exercises.length &&
        new Set(order).size === order.length &&
        order.every(i => Number.isInteger(i) && i >= 0 && i < order.length)) return [...order];
    return w.exercises.map((_, i) => i);
  }
  function sharePreview(w, closedDate, order) {
    const lines = [w.date, "Completed on " + closedDate];
    if (w.exercises.every(e => !e.sets.length)) lines.push("Not logged");
    let previousGroup;
    for (const i of order) {
      const e = w.exercises[i];
      lines.push("");
      if (e.group !== previousGroup) lines.push(e.group);
      previousGroup = e.group;
      lines.push(e.name);
      if (!e.sets.length) lines.push("Not logged");
      for (const s of e.sets) lines.push("• " + [
        s.kind === "Drop set" ? "Drop set" : "",
        describe(s, e),
        s.note ? "(" + s.note + ")" : "",
      ].filter(Boolean).join(" "));
      if (e.circuit === i) lines.push("Circuit · " + (w.roundLog[i] || 0) + " of " + plannedRounds(e) + " rounds completed");
      const ramps = e.ramps.filter(r => r.done).map(r => r.text);
      if (ramps.length) lines.push("Ramp-up completed · " + ramps.join(", "));
    }
    return '<details class="card"><summary>Share results</summary><label class="grid">Message preview<textarea id="recap" rows="9">' +
      esc(lines.join("\n")) + '</textarea></label><div class="row">' +
      (navigator.share ? '<button id="share-recap">Share text</button>' : '') +
      '<button class="secondary" id="copy-recap">Copy text</button><span role="status" id="recap-status"></span></div></details>';
  }
  function moveCard(workout, from, to) {
    if (db[selected] !== workout || view !== "session") return;
    const order = sessionOrder(workout);
    if (from === to || to < 0 || to >= order.length) return;
    const destinationGroup = workout.exercises[order[to]].group;
    const [card] = order.splice(from, 1);
    order.splice(to, 0, card);
    const exercise = workout.exercises[card];
    if (exercise.group !== destinationGroup) {
      exercise.originalGroup ??= exercise.group;
      exercise.group = destinationGroup;
    }
    workout.cardOrder = order;
    save();
    render();
    app.querySelector('[data-grip="' + card + '"]')?.focus({preventScroll:true});
    statusText(exercise.name + " moved to position " + (to + 1) + " in " + exercise.group + ".");
  }
  function sessionCard(e, i, previousGroup) {
    const w = db[selected],
      t = next(e),
      list = targets(e),
      s = suggest(e),
      ref = reference(e),
      open = editor?.i === i;
    const heading =
      previousGroup !== e.group
        ? "<h2>" + esc(e.group) + "</h2>"
        : "";
    let circuit = "";
    if (e.circuit === i) {
      const done = w.roundLog[i] || 0;
      circuit =
        '<div class="row"><strong>Circuit · ' +
        done +
        " of " +
        plannedRounds(e) +
        ' rounds</strong><button data-round="' +
        i +
        '" ' +
        (done >= e.rounds ? "disabled" : "") +
        ">Complete round as written</button>" +
        (done
          ? '<button class="secondary" data-undo="' +
            i +
            '">Undo round</button>'
          : "") +
        "</div>";
    }
    return (
      heading +
      (e.setup ? '<p class="cue">' + esc(e.setup) + "</p>" : "") +
      circuit +
      '<section id="card-' +
      i +
      '">' +
      (w.exercises.length > 1 ? '<button type="button" class="card-grip" data-grip="' + i +
        '" aria-label="Reorder ' + esc(e.name) + '" aria-describedby="reorder-help" title="Drag to reorder"><span aria-hidden="true">⠿</span></button>' : '') +
      '<div class="name"><span class="tag">' +
      esc(e.label && e.originalGroup && e.originalGroup !== e.group ? "Originally " + e.label : e.label) +
      "</span>" +
      esc(e.name) +
      '</div><div class="plan">' +
      esc(e.plan.replace(/ \| /g, " · ")) +
      '</div><div class="cue">' +
      esc(e.notes) +
      "</div>" +
      e.ramps
        .map(
          (r, j) =>
            '<label class="check"><input type="checkbox" data-ramp="' +
            i +
            '" data-j="' +
            j +
            '" ' +
            (r.done ? "checked" : "") +
            ">Ramp up · " +
            esc(r.text) +
            "</label>",
        )
        .join("") +
      "<small>" +
      e.sets.length +
      " logged" +
      (list.length ? " / " + list.length + " planned" : "") +
      "</small>" +
      (!list.length || e.sets.length < list.length
        ? '<div class="target">' +
          esc(
            t.kind +
              " " +
              (e.sets.length + 1) +
              (t.description ? " · " + t.description : t.count ? " · " + t.count + " " + t.measure : "") +
              (t.optional ? " (optional)" : "") +
              (side(e) ? " per side" : ""),
          ) +
          '</div><div class="cue">' +
          esc(t.cue) +
          "</div>"
        : "") +
      (ref
        ? "<small>" + esc(ref.label + " · " + describe(ref.set, e)) + "</small>"
        : "") +
      (open
        ? logForm(e, i)
        : '<div class="row">' +
          (s.count && t.kind !== "Drop set" && ref
            ? '<button data-quick="' +
              i +
              '">Log ' +
              esc(describe(s, e)) +
              "</button>"
            : "") +
          (ref &&
          t.kind !== "Drop set" &&
          describe(s, e) !== describe(ref.set, e)
            ? '<button class="secondary" data-repeat="' +
              i +
              '">Repeat ' +
              esc(describe(ref.set, e)) +
              "</button>"
            : "") +
          '<button class="secondary" data-entry="' +
          i +
          '">' +
          (e.sets.length ? "Enter another set" : "Enter set") +
          "</button></div>") +
      (e.sets.length
        ? "<details><summary>Logged sets (" +
          e.sets.length +
          ")</summary>" +
          e.sets
            .map(
              (s, j) =>
                '<div class="history">' +
                esc(
                  (s.kind || "Set") +
                    " " +
                    (j + 1) +
                    " · " +
                    describe(s, e) +
                    (s.note ? " · " + s.note : ""),
                ) +
                ' <button class="secondary" data-correct="' +
                i +
                '" data-j="' +
                j +
                '">Edit</button> <button class="secondary" data-remove="' +
                i +
                '" data-j="' +
                j +
                '">Remove</button></div>',
            )
            .join("") +
          "</details>"
        : "") +
      "</section>" +
      (e.rest ? '<div class="rest">' + esc(e.rest) + "</div>" : "")
    );
  }
  function render() {
    sortable?.destroy();
    sortable = null;
    document
      .querySelectorAll("[data-view]")
      .forEach((b) =>
        b.setAttribute("aria-current", String(b.dataset.view === view)),
      );
    if (view === "structured" && app.querySelector("#structured-review")) return;
    if (view === "importer") return renderImport();
    if (view === "progress") return renderProgress();
    const w = db[selected];
    if (!w) {
      app.innerHTML =
        '<h1>Training session</h1><section><p>Your log is ready for its first workout.</p><button data-view="importer">Import workout</button></section>';
      return;
    }
    const closedDate = closureDate(w);
    const order = sessionOrder(w);
    app.innerHTML =
      '<h1>Training session</h1><div class="flex flex-wrap items-end gap-3"><label>Workout<select id="session">' +
      db
        .map((w, i) => ({ w, i }))
        .sort((a, b) => b.w.date.localeCompare(a.w.date))
        .map(({ w, i }) => option(i, w.date + (w.closedDate ? " · Closed" : ""), selected))
        .join("") +
      "</select></label>" +
      (closedDate ? '<p class="text-sm text-graphite sm:ml-auto sm:pb-3">Completed on <time class="font-semibold" datetime="' +
        esc(closedDate) + '">' + esc(new Date(closedDate + "T12:00:00").toLocaleDateString(undefined, { dateStyle: "long" })) + '</time> · Read-only</p>'
        : '<button id="close-workout" class="secondary ml-auto" ' + (editor ? 'disabled' : '') + '>Close workout</button>') +
      '</div>' + (w.workoutNotes ? '<section><strong>Workout notes</strong><p class="cue">'+esc(w.workoutNotes)+'</p></section>' : '') +
      '<p class="sr-only" id="reorder-help">Drag to reorder, or use the up and down arrow keys. Moving past a card in another block joins that block.</p><div id="exercise-cards">' +
      order.map((i, pos) => '<div data-card="' + i + '">' + sessionCard(w.exercises[i], i, w.exercises[order[pos-1]]?.group) + '</div>').join("") + '</div>' +
      '<details class="card"><summary>Original workout</summary><pre>' +
      esc(w.source) +
      "</pre></details>" +
      (closedDate ? sharePreview(w, closedDate, order) : "");
    const cards = app.querySelector("#exercise-cards");
    if (closedDate) {
      cards.querySelectorAll("button").forEach(button => button.remove());
      cards.querySelectorAll("input").forEach(input => input.disabled = true);
      return;
    }
    sortable = Sortable.create(cards, {
      handle: ".card-grip", draggable: "[data-card]", animation: 140,
      ghostClass: "card-placeholder", fallbackTolerance: 4, direction: "vertical",
      onEnd: ({oldIndex, newIndex}) => moveCard(w, oldIndex, newIndex)
    });
    cards.onkeydown = event => {
      const grip = event.target.closest("[data-grip]");
      if (!grip || !["ArrowUp","ArrowDown"].includes(event.key)) return;
      event.preventDefault();
      const from = order.indexOf(Number(grip.dataset.grip));
      moveCard(w, from, from + (event.key === "ArrowUp" ? -1 : 1));
      app.querySelector('[data-grip="' + grip.dataset.grip + '"]')?.scrollIntoView({block:"nearest"});
    };
  }
  function renderProgress() {
    const rows = db.flatMap((w) =>
      w.exercises.flatMap((e) =>
        e.sets
          .filter((s) => s.count || s.weight || s.right)
          .map((s) => ({ date: w.date, e, s })),
      ),
    );
    const names = new Map(rows.map(({ e }) => [normal(e.name), e.name]));
    if (!names.has(exercise)) exercise = names.keys().next().value || "";
    const history = rows
      .filter(({ e }) => normal(e.name) === exercise)
      .sort((a, b) => b.date.localeCompare(a.date));
    const daily = new Map();
    for (const { date, s } of history) {
      let value;
      if (metric === "sets") value = (daily.get(date) || 0) + 1;
      if (metric === "weight" && s.unit === unit && s.weight !== "")
        value = +s.weight;
      if (metric === s.measure && (s.count || s.right))
        value = s.right ? Math.max(+s.right, +s.left) : +s.count;
      if (Number.isFinite(value))
        daily.set(date, Math.max(value, daily.get(date) || 0));
    }
    const maximum = Math.max(1, ...daily.values());
    const suffix =
      metric === "weight"
        ? unit + (history.length && perDB(history[0].e) ? " per dumbbell" : "")
        : metric;
    app.innerHTML =
      "<h1>Progress</h1>" +
      (history.length
        ? '<div class="row"><label>Exercise<select id="exercise">' +
          [...names].map(([k, v]) => option(k, v, exercise)).join("") +
          '</select></label><label>Show<select id="metric">' +
          Object.entries({
            weight: "Heaviest set",
            reps: "Most reps (either side)",
            sec: "Longest set (seconds)",
            min: "Longest set (minutes)",
            sets: "Sets logged",
          })
            .map(([k, v]) => option(k, v, metric))
            .join("") +
          "</select></label>" +
          (metric === "weight"
            ? '<label>Unit<select id="unit">' +
              ["lb", "kg"].map((x) => option(x, x, unit)).join("") +
              "</select></label>"
            : "") +
          "</div><section>" +
          ([...daily]
            .sort()
            .map(
              ([d, n]) =>
                '<div class="chartrow"><span>' +
                esc(d) +
                '</span><div class="bar" style="width:' +
                (100 * n) / maximum +
                '%"></div><strong>' +
                n +
                " " +
                esc(suffix) +
                "</strong></div>",
            )
            .join("") || "No entries for this measure yet.") +
          "</section><h2>Set history</h2><section>" +
          history
            .map(
              ({ date, e, s }) =>
                '<div class="history">' +
                esc(
                  date +
                    " · " +
                    (s.kind || "Set") +
                    " · " +
                    describe(s, e) +
                    (s.note ? " · " + s.note : ""),
                ) +
                "</div>",
            )
            .join("") +
          "</section>"
        : "<section>Log a set to see your exercise history.</section>");
  }
  function storedBackup(w) {
    const str = (x) => typeof x === "string",
      num = (x) => str(x) && (x === "" || (Number.isFinite(+x) && +x >= 0));
    return (
      w &&
      str(w.source) &&
      (w.closedDate === undefined || (str(w.closedDate) &&
        /^\d{4}-\d{2}-\d{2}$/.test(w.closedDate) &&
        new Date(w.closedDate + "T12:00Z").toJSON()?.slice(0, 10) === w.closedDate)) &&
      /^\d{4}-\d{2}-\d{2}$/.test(w.date) &&
      Array.isArray(w.exercises) &&
      w.exercises.every(
        (e) =>
          e &&
          ["name", "plan", "group", "notes", "rest", "label"].every((k) =>
            str(e[k]),
          ) &&
          Array.isArray(e.sets) &&
          e.sets.every(
            (s) =>
              s &&
              num(s.count) &&
              num(s.weight) &&
              ["reps", "sec", "min"].includes(s.measure) &&
              ["lb", "kg"].includes(s.unit) &&
              (!s.right || (num(s.right) && num(s.left))),
          ) &&
          (!w.format ||
            (Array.isArray(e.ramps) &&
              e.ramps.every(
                (r) => str(r.text) && typeof r.done === "boolean",
              ))) &&
          (!e.rounds || Number.isInteger(e.rounds)) &&
          (e.circuit === undefined || Number.isInteger(e.circuit)),
      ) &&
      (!w.format ||
        (w.format === 2 &&
          w.roundLog &&
          Object.values(w.roundLog).every(
            (n) => Number.isInteger(n) && n >= 0,
          ) &&
          Array.isArray(w.warnings)))
    );
  }
  document.addEventListener("click", async (ev) => {
    const b = ev.target.closest("button");
    if (!b) return;
    const d = b.dataset,
      w = db[selected],
      at = (i) => w.exercises[Number(i)];
    if (import.meta.env.DEV && b.id==="structured-import") { await openStructured(); return; }
    if (b.id === "share-recap" || b.id === "copy-recap") {
      const preview = app.querySelector("#recap");
      const feedback = app.querySelector("#recap-status");
      feedback.textContent = "";
      try {
        if (b.id === "share-recap") await navigator.share({ text: preview.value });
        else {
          await navigator.clipboard.writeText(preview.value);
          feedback.textContent = "Copied.";
        }
      } catch (error) {
        if (error.name !== "AbortError") {
          preview.focus();
          preview.select();
          feedback.textContent = "Copy the selected text to paste into Messages.";
        }
      }
      return;
    }
    if (d.view) {
      view = d.view;
      render();
      return;
    }
    if (b.id === "close-workout") {
      if (editor || w.closedDate || !confirm("Close this workout? You can still view it, but you won’t be able to change it.")) return;
      w.closedDate = today();
      save();
      render();
      return;
    }
    if (d.jump!==undefined) { focusLine(+d.jump); return; }
    if (d.interpret!==undefined) {
      interpreting=+d.interpret;
      const text=draft.split(/\r\n|[\r\n\u2028\u2029]/)[interpreting];
      const existing=actions.find(a=>a.type==="choice" && a.line===interpreting);
      choiceDraft={...suggestChoice(text,interpreting,preview),...existing};
      renderImport(); focusLine(interpreting); return;
    }
    if (d.apply!==undefined || d.revert!==undefined || d.later!==undefined) {
      const line=Number(d.apply ?? d.revert ?? interpreting);
      const c=choiceDraft;
      if (d.apply!==undefined) {
        if (c.kind!=="ignore" && !c.value.trim()) return alert("Enter a value first.");
        if (["set","cue","rounds","rest"].includes(c.kind) && !preview.exercises.some(e=>e.sourceLine===c.target && e.sourceLine!==line)) return alert("Choose an exercise.");
        if (c.kind==="rounds" && (!/^\d+$/.test(c.value) || !Number.isSafeInteger(+c.value) || +c.value<1 || !preview.exercises.some(e=>e.sourceLine===c.end && e.sourceLine>=c.target))) return alert("Choose a valid round count and exercise range.");
        if (c.kind==="set" && !targets({plan:c.value}).length) return alert("Enter a prescription such as 1X15-20.");
      }
      if (d.later===undefined) {
        const prior=actions.find(a=>a.type==="choice" && a.line===line);
        const choice={...c,type:"choice",line,original:draft.split(/\r\n|[\r\n\u2028\u2029]/)[line],wasExercise:prior?.wasExercise ?? preview.exercises.some(e=>e.sourceLine===line)};
        if (prior) actions.splice(actions.indexOf(prior),1,...(d.apply!==undefined?[choice]:[]));
        else if (d.apply!==undefined) actions.push(choice);
      }
      interpreting=null; rebuildReview(); renderImport(); focusLine(line);
      if (d.apply!==undefined && ["set","cue","rounds","rest"].includes(c.kind)) {
        const updated=app.querySelector("#step-"+c.target);
        updated?.scrollIntoView({block:"nearest"});
        updated?.animate([{backgroundColor:"#e9e6e7"},{backgroundColor:"white"}],{duration:900});
      }
      return;
    }
    if (b.id === "sample") {
      actions=[]; interpreting=null;
      draft = sample;
      preview = null;
      render();
      return;
    }
    if (b.id === "parse") {
      rebuildReview();
      if (!preview.exercises.length && !preview.warnings.length) {
        preview = null;
        alert("Paste a workout first.");
      }
      render();
      document.querySelector(".review")?.scrollIntoView({ block: "start" });
      return;
    }
    if (d.removeStep !== undefined && preview) {
      const index = Number(d.removeStep);
      const steps = preview.exercises;
      if (!confirm('Remove “' + steps[index].name + '” from this workout?')) return;
      actions.push({type:"remove",line:steps[index].sourceLine});
      rebuildReview();
      renderImport();
      const nextCard = app.querySelectorAll(".review")[Math.min(index, steps.length - 1)];
      (nextCard?.querySelector('[data-edit="name"]') || app.querySelector("#parse")).focus({preventScroll:true});
      statusText("Step removed.");
      return;
    }
    if (b.id === "commit" && preview) {
      if (!preview.date || preview.exercises.some((e) => !e.name.trim()))
        return alert("Enter a date and a name for each exercise.");
      const existing = db.findIndex(
        (w) =>
          w.date === preview.date && w.source.trim() === preview.source.trim(),
      );
      if (existing < 0) {
        preview.interpretations=actions.filter(a=>a.type==="choice");
        delete preview.issues;
        db.push(preview);
        selected = db.length - 1;
      } else selected = existing;
      actions=[]; interpreting=null;
      draft = "";
      preview = null;
      editor = null;
      view = "session";
      save();
      render();
      window.scrollTo(0, 0);
      if (existing >= 0) statusText("Opened your existing workout.");
      return;
    }
    if (d.entry !== undefined || d.correct !== undefined) {
      const i = Number(d.entry ?? d.correct),
        j = d.j === undefined ? null : Number(d.j),
        data = j === null ? suggest(at(i)) : { ...at(i).sets[j] };
      editor = { i, j, data, split: !!data.right };
      render();
      document.querySelector("#logform input").focus();
      return;
    }
    if (b.id === "cancel") {
      editor = null;
      render();
      return;
    }
    if (b.id === "split") {
      editor.split = !editor.split;
      render();
      return;
    }
    if (d.repeat !== undefined) {
      const e = at(d.repeat),
        last = reference(e).set;
      e.sets.push({
        ...last,
        kind: next(e).kind,
        note: "",
        loggedAt: new Date().toISOString(),
      });
      save();
      render();
      return;
    }
    if (d.quick !== undefined) {
      const e = at(d.quick);
      e.sets.push({ ...suggest(e), loggedAt: new Date().toISOString() });
      save();
      render();
      return;
    }
    if (d.round !== undefined || d.undo !== undefined) {
      const i = Number(d.round ?? d.undo);
      w.roundLog[i] = Math.max(
        0,
        Math.min(
          at(i).rounds,
          (w.roundLog[i] || 0) + (d.round !== undefined ? 1 : -1),
        ),
      );
      save();
      render();
      return;
    }
    if (d.remove !== undefined && confirm("Remove this logged set?")) {
      at(d.remove).sets.splice(Number(d.j), 1);
      editor = null;
      save();
      render();
      return;
    }
    if (b.id === "export") {
      const a = document.createElement("a"),
        url = URL.createObjectURL(
          new Blob([JSON.stringify({ version: 2, workouts: db })], {
            type: "application/json",
          }),
        );
      a.href = url;
      a.download = "workout-log-" + today() + ".json";
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    }
    if (b.id === "restore") document.querySelector("#file").click();
  });
  document.addEventListener("submit", (ev) => {
    if (ev.target.id !== "logform") return;
    ev.preventDefault();
    const { data: s, i, j, split } = editor;
    if (split && (!s.right || !s.left))
      return alert("Enter an amount for both sides.");
    if (split) s.count = "";
    else {
      delete s.left;
      delete s.right;
    }
    if (!s.count && !s.weight && !s.right)
      return alert("Enter reps, time, or weight.");
    const sets = db[selected].exercises[i].sets;
    if (j === null) sets.push({ ...s, loggedAt: new Date().toISOString() });
    else sets[j] = { ...s };
    editor = null;
    save();
    render();
  });
  document.addEventListener("input", (ev) => {
    const t = ev.target;
    if (t.dataset.choice==="value") { choiceDraft.value=t.value; proposal(); return; }
    if (t.closest("#logform") && t.name) {
      editor.data[t.name] = t.value;
      return;
    }
    if (t.id === "sms") {
      draft = t.value;
      actions=[]; interpreting=null;
      if (preview) {
        preview = null;
        render();
        document.querySelector("#sms").focus();
      }
      return;
    }
    if (t.id === "date") {
      draftDate = t.value;
      if (preview) preview.date = draftDate;
      return;
    }
    if (t.dataset.edit) {
      const e = preview.exercises[t.dataset.i],
        field = t.dataset.edit;
      e[field] =
        field === "ramps"
          ? t.value
              .split("\n")
              .filter(Boolean)
              .map((text) => ({ text, done: false }))
          : t.value;
      const previous=actions.at(-1);
      if (previous?.type==="edit" && previous.line===e.sourceLine && previous.field===field) previous.value=e[field];
      else actions.push({type:"edit",line:e.sourceLine,field,value:e[field]});
      document.querySelector(
        '[data-breakdown="' + t.dataset.i + '"]',
      ).textContent = breakdown(e);
    }
  });
  document.addEventListener("change", async (ev) => {
    const t = ev.target;
    if (t.dataset.choice==="kind") {
      const text=draft.split(/\r\n|[\r\n\u2028\u2029]/)[interpreting];
      const hint=suggestChoice(text,interpreting,preview);
      choiceDraft={...hint,kind:t.value,value:hint.kind===t.value?hint.value:t.value==="rounds"?"1":t.value==="set"?"":text};
      renderImport(); app.querySelector('[data-choice="kind"]').focus({preventScroll:true}); return;
    }
    if (["target","end"].includes(t.dataset.choice)) {choiceDraft[t.dataset.choice]=Number(t.value); proposal(); return;}
    if (t.dataset.ramp !== undefined) {
      db[selected].exercises[t.dataset.ramp].ramps[t.dataset.j].done =
        t.checked;
      save();
      return;
    }
    if (t.id === "session") {
      selected = +t.value;
      editor = null;
      save();
    } else if (t.id === "metric") metric = t.value;
    else if (t.id === "unit") unit = t.value;
    else if (t.id === "exercise") exercise = t.value;
    else if (t.id === "file") {
      try {
        const p = JSON.parse(await t.files[0].text());
        if (
          ![1, 2].includes(p.version) ||
          !Array.isArray(p.workouts) ||
          !p.workouts.length ||
          !p.workouts.every(storedBackup)
        )
          throw Error();
        if (confirm("Add new workouts from this backup to your history?")) {
          for (const w of p.workouts.map(migrate)) {
            if (
              !db.some(
                (old) =>
                  old.date === w.date && old.source.trim() === w.source.trim(),
              )
            )
              db.push(w);
          }
          selected = newest(db);
          editor = null;
          view = "session";

          save();
        }
      } catch {
        alert("Invalid workout backup.");
      }
      t.value = "";
    } else return;
    render();
  });
  async function openStructured(initialDraft) {
      const { draftReview } = await import("./draft-review.js");
      view = "structured";
      app.innerHTML = '<div id="structured-review"></div>';
      draftReview(app.firstElementChild, {
        esc, today, initialDraft,
        back() { if(initialDraft) history.replaceState({}, "", "/"); view = "importer"; render(); },
        save(workout) {
          if (db.some(w => w.date === workout.date && w.source.trim() === workout.source.trim()))
            throw Error("This workout is already saved for that date. Your draft is still open for review.");
          if(initialDraft) history.replaceState({}, "", "/");
          db.push(workout); selected = db.length - 1; view = "session"; editor = null;
          save(); render(); window.scrollTo(0,0);
        },
      });
  }
  render();
  if (draftId && /^[a-f0-9]{64}$/.test(draftId)) {
    api("/drafts/"+draftId).then(async response=>{
      if(!response.ok) throw Error();
      await openStructured(await response.json());
    }).catch(()=>{root.querySelector("#error").textContent="This draft could not be opened. Check your account and connection, then reload.";});
  }
}
