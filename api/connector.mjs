import { createHash } from "node:crypto";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { CognitoJwtVerifier } from "aws-jwt-verify";
import { draftFormat, validateDraft } from "../src/structured-draft.mjs";
import { acceptDraft } from "../src/draft-targets.mjs";

const json = (statusCode, data, headers = {}) => ({
  statusCode,
  headers: {
    "content-type": "application/json",
    "cache-control": "no-store",
    ...headers,
  },
  body: JSON.stringify(data),
});
let verifier;
export function verifyAccess(token, config) {
  verifier ??= CognitoJwtVerifier.create({
    userPoolId: config.pool,
    tokenUse: "access",
    clientId: config.client,
  });
  return verifier.verify(token);
}
// Cognito subjects are UUIDs. Draft records are isolated from the workout list and update paths.
const draftOwner = (sub) => "draft:" + sub;
export async function createDraft(connect, owner, input) {
  const draft = validateDraft(input);
  if (
    Buffer.byteLength(
      JSON.stringify({ revision: 0, workout: acceptDraft(draft, draft.date) }),
    ) > 250000
  )
    throw new RangeError("Draft exceeds workout size limit.");
  const id = createHash("sha256")
    .update(JSON.stringify([draft.date, draft.source.trim()]))
    .digest("hex");
  const client = await connect();
  try {
    await client.query(
      "INSERT INTO workout (owner_id,workout_id,revision,workout_date,plan_text) VALUES ($1,$2,1,$3,$4)",
      [
        draftOwner(owner),
        id,
        draft.date || new Date().toISOString().slice(0, 10),
        JSON.stringify(draft),
      ],
    );
  } catch (e) {
    if (e.code !== "23505") throw e;
  } finally {
    client.release();
  }
  return id;
}
export async function connector(event, connect, c, verify = verifyAccess) {
  const path = event.rawPath;
  const resource = c.api + "/mcp",
    scope = resource + "/create",
    metadata = c.api + "/.well-known/oauth-protected-resource/mcp";
  if (
    path === "/.well-known/oauth-protected-resource/mcp" ||
    path === "/.well-known/oauth-protected-resource"
  )
    return json(200, {
      resource,
      resource_name: "Workout Log",
      authorization_servers: [c.issuer],
      scopes_supported: [scope],
      bearer_methods_supported: ["header"],
    });
  if (path.startsWith("/drafts/")) {
    const claims = event.requestContext.authorizer?.jwt?.claims;
    if (
      !claims?.sub ||
      claims.token_use !== "access" ||
      claims.client_id !== c.browser
    )
      return json(401, { error: "Sign in to review." });
    const id = event.pathParameters?.id;
    if (!/^[a-f0-9]{64}$/.test(id))
      return json(400, { error: "Invalid draft ID." });
    const client = await connect();
    try {
      const { rows } = await client.query(
        "SELECT plan_text FROM workout WHERE owner_id=$1 AND workout_id=$2",
        [draftOwner(claims.sub), id],
      );
      return rows.length
        ? json(200, JSON.parse(rows[0].plan_text))
        : json(404, { error: "Draft not found for this account." });
    } finally {
      client.release();
    }
  }
  if (path !== "/mcp") return json(404, { error: "Unknown route." });
  const headers = event.headers || {};
  const challenge = {
    "www-authenticate":
      'Bearer resource_metadata="' + metadata + '", scope="' + scope + '"',
  };
  let claims;
  try {
    const token = headers.authorization?.match(/^Bearer (\S+)$/i)?.[1];
    if (!token) throw Error();
    claims = await verify(token, c);
    // Cognito only sets aud when the pool uses managed login and the client sends
    // `resource`; the classic hosted UI omits it. The verifier already pins
    // client_id to the connector client, and the scope below is specific to this
    // resource server, so a missing aud is accepted but a different one is not.
    if ((claims.aud !== undefined && claims.aud !== resource) || !claims.sub)
      throw Error();
  } catch {
    return json(
      401,
      { error: "Connect with your workout account." },
      challenge,
    );
  }
  if (!claims.scope?.split(" ").includes(scope))
    return json(403, { error: "Draft creation scope required." }, challenge);
  if (headers.origin && !["https://claude.ai", c.web].includes(headers.origin))
    return json(403, { error: "Unsupported origin." });
  if (event.requestContext.http.method !== "POST")
    return json(405, { error: "Use POST." }, { allow: "POST" });
  const body = event.isBase64Encoded
    ? Buffer.from(event.body, "base64").toString("utf8")
    : event.body || "";
  if (Buffer.byteLength(body) > 250000)
    return json(413, { error: "Request too large." });
  const server = new McpServer({ name: "workout-log", version: "1.0.0" });
  server.registerTool(
    "create_workout_draft",
    {
      title: "Create workout draft",
      description:
        "Import a trainer's message as a private reviewable draft. Copy source verbatim. Lines are one-based, including blank lines. Reference every nonblank line or mark it unresolved. Each exercise's first line identifies it in circuits. Expand repeated prescriptions into individual planned sets, preserve approximate reductions, and leave date null if unknown. Never invent logged results. Return the review link to the user.",
      inputSchema: draftFormat,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (input) => {
      let id;
      try {
        id = await createDraft(connect, claims.sub, input);
      } catch (e) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: e.code
                ? "Draft storage unavailable. Retry this import."
                : e.message,
            },
          ],
        };
      }
      const url = c.web + "/?draft=" + id;
      return {
        content: [{ type: "text", text: "Review your workout draft: " + url }],
      };
    },
  );
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  try {
    await server.connect(transport);
    const response = await transport.handleRequest(
      new Request(resource, { method: "POST", headers, body }),
    );
    return {
      statusCode: response.status,
      headers: Object.fromEntries(response.headers),
      body: await response.text(),
    };
  } finally {
    await server.close();
  }
}
