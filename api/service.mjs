import { createHash } from "node:crypto";

const reply = (statusCode, data) => ({
  statusCode,
  headers: { "content-type": "application/json", "cache-control": "no-store" },
  body: JSON.stringify(data),
});
const statements = {
  list: "SELECT workout_id AS id, revision FROM workout WHERE owner_id=$1 AND workout_id>$2 ORDER BY workout_id LIMIT 200",
  plan: "SELECT revision,plan_text FROM workout WHERE owner_id=$1 AND workout_id=$2",
  sets: "SELECT exercise_no,amount,measure,weight,weight_unit,details FROM workout_set WHERE owner_id=$1 AND workout_id=$2 ORDER BY exercise_no,set_no",
};
const validNum = (x) =>
  typeof x === "string" && (x === "" || /^\d+(?:\.\d+)?$/.test(x));
function validWorkout(w) {
  return (
    w?.format === 2 &&
    typeof w.source === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(w.date) &&
    new Date(w.date + "T12:00Z").toJSON()?.slice(0, 10) === w.date &&
    (w.closedDate === undefined ||
      (typeof w.closedDate === "string" &&
        /^\d{4}-\d{2}-\d{2}$/.test(w.closedDate) &&
        new Date(w.closedDate + "T12:00Z").toJSON()?.slice(0, 10) === w.closedDate)) &&
    Array.isArray(w.warnings) &&
    w.warnings.every((t) => typeof t === "string") &&
    w.roundLog &&
    typeof w.roundLog === "object" &&
    Object.values(w.roundLog).every((v) => Number.isSafeInteger(v) && v >= 0) &&
    Array.isArray(w.exercises) &&
    w.exercises.length > 0 &&
    w.exercises.length <= 200 &&
    w.exercises.every(
      (e) =>
        e &&
        ["name", "group", "plan", "label", "notes", "rest", "setup"].every(
          (k) => typeof e[k] === "string",
        ) &&
        e.name.trim() &&
        Array.isArray(e.ramps) &&
        e.ramps.every(
          (r) => typeof r?.text === "string" && typeof r.done === "boolean",
        ) &&
        (e.circuit === undefined || Number.isSafeInteger(e.circuit)) &&
        (e.rounds === undefined ||
          (Number.isSafeInteger(e.rounds) && e.rounds >= 0)) &&
        Array.isArray(e.sets) &&
        e.sets.every(
          (s) =>
            s &&
            validNum(s.count) &&
            validNum(s.weight) &&
            (!s.right || (validNum(s.right) && validNum(s.left))) &&
            ["reps", "min", "sec"].includes(s.measure) &&
            ["lb", "kg"].includes(s.unit),
        ),
    )
  );
}
export async function serve(event, connect) {
  const claims = event.requestContext?.authorizer?.jwt?.claims;
  if (!claims?.sub || claims.token_use !== "access")
    return reply(401, { error: "Sign in to continue." });
  const owner = claims.sub,
    id = event.pathParameters?.id,
    method = event.requestContext.http.method;
  if (id && !/^[a-f0-9]{64}$/.test(id))
    return reply(400, { error: "Invalid workout ID." });
  let client,
    transaction = false;
  try {
    let workout, revision;
    if (method === "PUT" && id) {
      if ((event.body?.length || 0) > 250000)
        return reply(413, { error: "This workout is too large." });
      try {
        ({ workout, revision } = JSON.parse(event.body));
      } catch {
        return reply(400, { error: "Invalid JSON." });
      }
      if (
        !validWorkout(workout) ||
        !Number.isSafeInteger(revision) ||
        revision < 0
      )
        return reply(400, { error: "Invalid workout." });
      const fingerprint = createHash("sha256")
        .update(workout.date + "\n" + workout.source.trim())
        .digest("hex");
      if (fingerprint !== id)
        return reply(400, { error: "Workout ID does not match." });
    } else if (method !== "GET")
      return reply(405, { error: "Unsupported method." });
    client = await connect();
    if (method === "GET" && !id)
      return reply(
        200,
        (
          await client.query(statements.list, [
            owner,
            event.queryStringParameters?.after || "",
          ])
        ).rows,
      );
    await client.query("BEGIN");
    transaction = true;
    if (method === "GET") {
      const {
        rows: [row],
      } = await client.query(statements.plan, [owner, id]);
      if (!row) return reply(404, { error: "Unknown workout." });
      workout = JSON.parse(row.plan_text);
      for (const s of (await client.query(statements.sets, [owner, id])).rows) {
        workout.exercises[s.exercise_no].sets.push({
          ...JSON.parse(s.details),
          count: s.amount,
          measure: s.measure,
          weight: s.weight,
          unit: s.weight_unit,
        });
      }
      await client.query("COMMIT");
      transaction = false;
      return reply(200, { revision: row.revision, workout });
    }
    const plan = JSON.stringify({
      ...workout,
      exercises: workout.exercises.map((e) => ({ ...e, sets: [] })),
    });
    if (!revision)
      await client.query("INSERT INTO workout VALUES ($1,$2,1,$3,$4)", [
        owner,
        id,
        workout.date,
        plan,
      ]);
    else {
      const { rows: [stored] } = await client.query(statements.plan, [owner, id]);
      if (stored && JSON.parse(stored.plan_text).closedDate)
        return reply(423, { error: "This workout is closed." });
      const result = await client.query(
        "UPDATE workout SET revision=revision+1,plan_text=$4 WHERE owner_id=$1 AND workout_id=$2 AND revision=$3",
        [owner, id, revision, plan],
      );
      if (!result.rowCount)
        return reply(409, { error: "Workout changed on another device." });
      await client.query(
        "DELETE FROM workout_set WHERE owner_id=$1 AND workout_id=$2",
        [owner, id],
      );
    }
    const params = [],
      tuples = [];
    for (const [i, e] of workout.exercises.entries())
      for (const [j, s] of e.sets.entries()) {
        const { count, measure, weight, unit, ...extra } = s;
        const values = [
          owner,
          id,
          i,
          j,
          e.name,
          count,
          measure,
          weight,
          unit,
          JSON.stringify(extra),
        ];
        tuples.push(
          "(" +
            values.map((_, k) => "$" + (params.length + k + 1)).join(",") +
            ")",
        );
        params.push(...values);
      }
    if (tuples.length)
      await client.query(
        "INSERT INTO workout_set VALUES " + tuples.join(","),
        params,
      );
    await client.query("COMMIT");
    transaction = false;
    return reply(200, { revision: revision + 1 });
  } catch (error) {
    if (["23505", "40001", "OC000", "OC001"].includes(error.code))
      return reply(409, { error: "Workout changed. Refresh its revision." });
    console.error("Workout API error", error.code || error.name);
    return reply(503, { error: "Database unavailable. Try again." });
  } finally {
    if (client) {
      try {
        if (transaction) await client.query("ROLLBACK");
      } finally {
        client.release();
      }
    }
  }
}
