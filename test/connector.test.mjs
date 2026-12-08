import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { connector } from "../api/connector.mjs";
const c = {
  api: "https://api.example.org",
  web: "https://workout.example.org",
  issuer: "https://issuer.example.org",
  browser: "browser",
};
const scope = c.api + "/mcp/create";
const claims = { sub: "athlete", aud: c.api + "/mcp", scope };
const req = (rpc) => ({
  rawPath: "/mcp",
  requestContext: { http: { method: "POST" } },
  headers: {
    authorization: "Bearer test",
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
  },
  body: JSON.stringify({ jsonrpc: "2.0", id: 1, ...rpc }),
});
test("authenticated MCP tool creates owner-only, retry-safe drafts that open in browser review", async () => {
  const db = new PGlite();
  await db.exec(await readFile("api/schema.sql", "utf8"));
  const connect = async () => ({
    query: (...a) => db.query(...a),
    release() {},
  });
  const call = (rpc, token = claims) =>
    connector(req(rpc), connect, c, async () => token);
  try {
    const init = await call({
      method: "initialize",
      params: {
        protocolVersion: "2025-11-25",
        capabilities: {},
        clientInfo: { name: "test", version: "1" },
      },
    });
    assert.equal(JSON.parse(init.body).result.serverInfo.name, "workout-log");
    const list = JSON.parse((await call({ method: "tools/list" })).body);
    assert.deepEqual(
      list.result.tools.map((t) => t.name),
      ["create_workout_draft"],
    );
    assert.equal(
      (await call({ method: "tools/list" }, { ...claims, aud: "other" }))
        .statusCode,
      401,
    );
    const { aud, ...noAud } = claims;
    assert.equal(
      (await call({ method: "tools/list" }, noAud)).statusCode,
      200,
      "Cognito classic hosted UI issues access tokens without aud",
    );
    assert.equal(
      (await call({ method: "tools/list" }, { ...claims, scope: "openid" }))
        .statusCode,
      403,
    );
    const draft = {
      version: 1,
      date: "2026-10-26",
      source: "Belt squat\n4X10",
      blocks: [
        {
          name: "Block A",
          exercises: [
            {
              name: "Belt squat",
              lines: [1],
              sets: Array.from({ length: 4 }, () => ({
                kind: "working",
                unit: "reps",
                amount: { min: 10, max: 10 },
                lines: [2],
              })),
              cues: [],
              rest: [],
              ramps: [],
            },
          ],
        },
      ],
      circuits: [],
      notes: [],
      unresolved: [],
    };
    const rpc = {
      method: "tools/call",
      params: { name: "create_workout_draft", arguments: draft },
    };
    const result = JSON.parse((await call(rpc)).body).result;
    assert.ok(!result.isError, JSON.stringify(result));
    const id = result.content[0].text.match(/draft=([a-f0-9]{64})/)[1];
    assert.deepEqual(JSON.parse((await call(rpc)).body).result, result);
    const get = (sub, client_id) =>
      connector(
        {
          rawPath: "/drafts/" + id,
          pathParameters: { id },
          requestContext: {
            authorizer: {
              jwt: { claims: { sub, token_use: "access", client_id } },
            },
          },
        },
        connect,
        c,
      );
    assert.equal(
      (
        await db.query("SELECT workout_id FROM workout WHERE owner_id=$1", [
          "athlete",
        ])
      ).rows.length,
      0,
    );
    assert.deepEqual(JSON.parse((await get("athlete", "browser")).body), draft);
    assert.equal((await get("other", "browser")).statusCode, 404);
    assert.equal((await get("athlete", "connector")).statusCode, 401);
  } finally {
    await db.close();
  }
});
