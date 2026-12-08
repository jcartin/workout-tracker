import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { serve } from "../api/service.mjs";
test("owner isolation, atomic revision updates and ordered set round trips", async () => {
  const db = new PGlite();
  await db.exec(await readFile("api/schema.sql", "utf8"));
  try {
    const connect = async () => ({
      query: async (...args) => {
        const r = await db.query(...args);
        return { ...r, rowCount: r.affectedRows };
      },
      release() {},
    });
    const w = {
      source: "A.) Row\n3x8",
      date: "2026-12-03",
      format: 2,
      roundLog: {},
      warnings: [],
      exercises: [
        {
          name: "Row",
          group: "Block A",
          plan: "3x8",
          label: "A",
          notes: "",
          rest: "",
          setup: "",
          ramps: [],
          sets: [
            {
              count: "8",
              weight: "35",
              unit: "lb",
              measure: "reps",
              note: "last two were slow",
            },
          ],
        },
      ],
    };
    const id = createHash("sha256")
      .update(w.date + "\n" + w.source)
      .digest("hex");
    const req = (owner, method, id, revision = 0, workout = w) =>
      serve(
        {
          requestContext: {
            http: { method },
            authorizer: {
              jwt: { claims: { sub: owner, token_use: "access" } },
            },
          },
          pathParameters: { id },
          body: JSON.stringify({ revision, workout }),
        },
        connect,
      );
    assert.equal((await req("", "GET")).statusCode, 401);
    assert.equal((await req("a", "PUT", id)).statusCode, 200);
    assert.equal((await req("a", "PUT", id)).statusCode, 409);
    assert.deepEqual(JSON.parse((await req("b", "GET")).body), []);
    assert.equal((await req("b", "GET", id)).statusCode, 404);
    assert.deepEqual(JSON.parse((await req("a", "GET", id)).body).workout, w);
    w.exercises[0].sets.push({ ...w.exercises[0].sets[0], count: "7" });
    assert.equal((await req("a", "PUT", id, 1)).statusCode, 200);
    assert.equal((await req("a", "PUT", id, 1)).statusCode, 409);
    assert.deepEqual(JSON.parse((await req("a", "GET", id)).body), {
      revision: 2,
      workout: w,
    });
    assert.equal(
      (await req("a", "PUT", id, 2, { ...w, date: "2026-02-31" })).statusCode,
      400,
    );
    assert.equal((await req("a", "PUT", id, 2, { ...w, closedDate: "2026-02-31" })).statusCode, 400);
    const closed = { ...w, closedDate: "2026-12-04" };
    assert.equal((await req("a", "PUT", id, 2, closed)).statusCode, 200);
    assert.equal((await req("a", "PUT", id, 3, w)).statusCode, 423);
    assert.equal((await req("a", "PUT", id, 3, { ...closed, exercises: [ {...w.exercises[0], sets: []} ] })).statusCode, 423);
    assert.deepEqual(JSON.parse((await req("a", "GET", id)).body), { revision: 3, workout: closed });
  } finally {
    await db.close();
  }
});
