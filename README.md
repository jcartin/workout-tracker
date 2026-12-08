# Workout log

Run `npm ci` and `npm run dev`, then open http://127.0.0.1:4178 on the Mac. The preview uses one local identity and a persistent PostgreSQL-compatible database in `.local-data/`. Access is limited to loopback. Use Import backup to add workouts from the original prototype, or Import → Try an example for a disposable workout.

Once a workout is open, set entries are saved in browser storage before syncing. Sync runs on save, reconnect, opening the app, or pressing Sync. Each workout has a revision. If two devices edit the same saved workout, choose the device or server version. Export a backup first if you want to retain both. Opening an offline session from a cold start requires the app assets to be available.

`npm test` checks the workout API against local SQL. `npm run build` builds the static site and Lambda release archive. Local testing requires no AWS credentials.

## AWS release

The deployment template and scripts are separate from local development. The production frontend requires a valid config.json and Cognito access token. The development identity provider is part of the loopback server only.

Copy `infra/release.example.json` to `infra/local/release.json` and enter the intended account ID and regional Lambda KMS key ARN. The IAM policy examples in `infra/` use placeholders for your own account and trusted principal. Configure the `personal-workout` and `personal-workout-deploy` CLI profiles before releasing.

After approving cloud setup, run `npm run build`, then `node scripts/release.mjs --bootstrap` with the personal owner session available. This creates a dedicated stack, installs the schema, and sets grants for the runtime role. Run `node scripts/release.mjs` for the restricted upload and Lambda code release. The local build directory holds site configuration from bootstrap. The owner can invite the intended email address to the user pool after release.

## Local structured draft review

In Import, open **Import structured draft**, then paste version 1 JSON or choose the example draft. The contract is in [workout-draft-v1.json](schemas/workout-draft-v1.json). Lines are one-based and refer to the verbatim source, counting blank lines. Each exercise's first line is its circuit identifier. Every meaningful source line must be referenced or listed under `unresolved`. A nullable date can be confirmed during review. The sets array contains one entry per planned set, so editing a single entry never expands a repeated prescription or invokes the text importer.

The public example in `examples/workout-draft.json` uses synthetic data. Personal workout notes, optional regression cases and a local example override belong in the ignored `test/private/` directory. Accepting a draft creates a local workout with empty actual logs.
