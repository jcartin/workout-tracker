import { createServer } from "vite";
import { PGlite } from "@electric-sql/pglite";
import { readFile, mkdir } from "node:fs/promises";
import { serve } from "../api/service.mjs";
import { resolve } from "node:path";
const port = Number(process.env.WORKOUT_PORT || 4178);
const address = "127.0.0.1:" + port;
process.umask(0o077);
const directory = process.env.WORKOUT_DEV_DATA || resolve(".local-data");
await mkdir(directory, { recursive: true, mode: 0o700 });
const db = new PGlite(directory);
await db.exec(
  await readFile(new URL("../api/schema.sql", import.meta.url), "utf8"),
);
let previous = Promise.resolve();
async function connect() {
  const ready = previous;
  let release;
  previous = new Promise((r) => (release = r));
  await ready;
  return {
    query: async (sql, args) => {
      const result = await db.query(sql, args);
      return { ...result, rowCount: result.affectedRows };
    },
    release,
  };
}
const server = await createServer({
  server: {
    host: "127.0.0.1",
    port,
    strictPort: true,
    fs: {
      deny: ["**/.env*", "**/.git/**", "**/.local-data/**", "**/infra/**", "**/test/private/**"],
    },
  },
  plugins: [
    {
      name: "local-workout-api",
      configureServer(s) {
        s.middlewares.use(async (req, res, next) => {
          if (req.url !== "/config.json" && !req.url.startsWith("/api/"))
            return next();
          if (
            req.headers.host !== address ||
            (req.headers.origin && req.headers.origin !== "http://" + address)
          ) {
            res.writeHead(403).end();
            return;
          }
          if (req.url === "/config.json") {
            res.setHeader("Content-Type", "application/json");
            res.end(JSON.stringify({ local: true, api: "/api" }));
            return;
          }
          if (req.url === "/api/examples/draft" && req.method === "GET") {
            try {
              const example = await readFile(new URL("../test/private/local-example.json", import.meta.url)).catch(err => {
                if (err.code !== "ENOENT") throw err;
                return readFile(new URL("../examples/workout-draft.json", import.meta.url));
              });
              res.writeHead(200, {"content-type":"application/json", "cache-control":"no-store"}).end(example);
            } catch { res.writeHead(404).end(); }
            return;
          }
          const url = new URL(req.url, "http://127.0.0.1:4178"),
            match = url.pathname.match(
              /^\/api\/workouts(?:\/([a-f0-9]{64}))?$/,
            );
          if (!match) {
            res.writeHead(404).end();
            return;
          }
          let body = "";
          for await (const part of req) {
            body += part;
            if (body.length > 250000) {
              res.writeHead(413).end();
              return;
            }
          }
          const event = {
            body,
            pathParameters: { id: match[1] },
            queryStringParameters: Object.fromEntries(url.searchParams),
            requestContext: {
              http: { method: req.method },
              authorizer: {
                jwt: { claims: { sub: "local", token_use: "access" } },
              },
            },
          };
          const result = await serve(event, connect);
          res.writeHead(result.statusCode, result.headers).end(result.body);
        });
      },
    },
  ],
});
await server.listen();
server.printUrls();
