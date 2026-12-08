import { execFileSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import pg from "pg";
import { DsqlSigner } from "@aws-sdk/dsql-signer";

const {account, lambdaKeyArn} = JSON.parse(await readFile(new URL("../infra/local/release.json", import.meta.url), "utf8"));
if (!/^\d{12}$/.test(account) || !lambdaKeyArn.startsWith("arn:aws:kms:us-east-2:"+account+":key/")) throw Error("Check infra/local/release.json");
const region = "us-east-2",
  stack = "workout-log";
const profile = process.argv.includes("--bootstrap")
  ? "personal-workout"
  : "personal-workout-deploy";
const aws = (...args) =>
  execFileSync(
    "aws",
    [...args, "--profile", profile, "--region", region, "--no-cli-pager"],
    { encoding: "utf8" },
  ).trim();
const identity = JSON.parse(
  aws("sts", "get-caller-identity", "--output", "json"),
);
if (
  identity.Account !== account ||
  (profile.endsWith("-deploy") &&
    !identity.Arn.includes(":assumed-role/WorkoutAppDeploy/"))
)
  throw Error("Unexpected deploy identity");
if (profile === "personal-workout") {
  aws(
    "cloudformation",
    "deploy",
    "--template-file",
    "infra/app.yaml",
    "--stack-name",
    stack,
    "--parameter-overrides",
    "LambdaKeyArn=" + lambdaKeyArn,
    "--capabilities",
    "CAPABILITY_IAM",
    "--no-fail-on-empty-changeset",
  );
  const outputs = JSON.parse(
    aws(
      "cloudformation",
      "describe-stacks",
      "--stack-name",
      stack,
      "--query",
      "Stacks[0].Outputs",
      "--output",
      "json",
    ),
  );
  const o = Object.fromEntries(
    outputs.map((x) => [x.OutputKey, x.OutputValue]),
  );
  // Signing uses the same explicit profile selected for bootstrap.
  const session = JSON.parse(aws("configure", "export-credentials", "--format", "process"));
  const signer = new DsqlSigner({
    region, hostname: o.DbHost,
    credentials: {accessKeyId: session.AccessKeyId, secretAccessKey: session.SecretAccessKey, sessionToken: session.SessionToken}
  });
  const client = new pg.Client({
    host: o.DbHost,
    user: "admin",
    database: "postgres",
    ssl: { rejectUnauthorized: true },
    password: await signer.getDbConnectAdminAuthToken(),
  });
  await client.connect();
  try {
    for (const ddl of (await readFile("api/schema.sql", "utf8"))
      .split(";")
      .filter((s) => s.trim()))
      await client.query(ddl);
    if (
      !(
        await client.query(
          "SELECT rolname FROM pg_roles WHERE rolname='workout_api'",
        )
      ).rows.length
    )
      await client.query("CREATE ROLE workout_api WITH LOGIN");
    if (!(o.RuntimeArn.startsWith("arn:aws:iam::"+account+":role/") && /^arn:aws:iam::\d{12}:role\/[\w+=,.@/-]+$/.test(o.RuntimeArn)))
      throw Error("Unexpected runtime role");
    await client.query("AWS IAM GRANT workout_api TO '" + o.RuntimeArn + "'");
    await client.query(
      "GRANT SELECT, INSERT, UPDATE ON workout TO workout_api",
    );
    await client.query(
      "GRANT SELECT, INSERT, DELETE ON workout_set TO workout_api",
    );
  } finally {
    await client.end();
  }
  await writeFile(
    "build/site-config.json",
    JSON.stringify({
      api: o.Api,
      issuer: o.Issuer,
      clientId: o.ClientId,
      domain: o.Domain,
    }),
  );
  console.log("Website:", o.Web, "User pool:", o.PoolId);
} else {
  const config = await readFile("build/site-config.json", "utf8");
  await writeFile("dist/config.json", config);
  aws(
    "lambda",
    "update-function-code",
    "--function-name",
    "workout-api",
    "--zip-file",
    "fileb://build/workout-api.zip",
    "--query",
    "FunctionArn",
  );
  aws("lambda", "wait", "function-updated", "--function-name", "workout-api");
  const dest = "s3://workout-web-" + account + "-" + region + "/";
  aws(
    "s3",
    "cp",
    "dist/assets",
    dest + "assets/",
    "--recursive",
    "--cache-control",
    "public,max-age=31536000,immutable",
  );
  for (const f of ["config.json", "index.html"])
    aws("s3", "cp", "dist/" + f, dest + f, "--cache-control", "no-cache");
  console.log("Released workout frontend and API.");
}
