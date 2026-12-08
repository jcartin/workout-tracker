import { connector } from "./connector.mjs";
import pg from "pg";
import { DsqlSigner } from "@aws-sdk/dsql-signer";
import { serve } from "./service.mjs";
const host = process.env.DSQL_ENDPOINT;
const signer = new DsqlSigner({
  hostname: host,
  region: process.env.AWS_REGION,
});
const pool = new pg.Pool({
  host,
  port: 5432,
  database: "postgres",
  user: "workout_api",
  ssl: { rejectUnauthorized: true },
  password: () => signer.getDbConnectAuthToken(),
  max: 1,
  connectionTimeoutMillis: 6000,
  idleTimeoutMillis: 30000,
});
pool.on("error", (err) => console.error("DB connection", err.code));
const connect = () => pool.connect();
export const handler = (event) =>
  event.rawPath === "/workouts" || event.rawPath?.startsWith("/workouts/")
    ? serve(event, connect)
    : connector(event, connect, {
        api: process.env.WORKOUT_API,
        web: process.env.WORKOUT_WEB,
        pool: process.env.POOL_ID,
        issuer: process.env.POOL_ISSUER,
        client: process.env.CONNECTOR_CLIENT,
        browser: process.env.BROWSER_CLIENT,
      });
