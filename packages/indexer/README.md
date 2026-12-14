# Stylus dashboard indexer

Envio HyperIndex indexer for Stylus and EVM deployments on Arbitrum One. Architecture and operations: [docs/architecture.md](../../docs/architecture.md) and [docs/deployment.md](../../docs/deployment.md).

## Startup does not reset

The Docker image runs `pnpm envio start` without `-r`. A restart or a redeploy resumes from the last committed checkpoint and keeps the indexed data.

On start, Envio compares the current config against the config it stored when the database was initialized (the `envio_info` row). This covers everything in the config file, for example `full_batch_size`, `start_block` and the contracts, as well as the entities from `schema.graphql` and the envio version. RPC and HyperSync URLs are excluded.

- **No difference:** it logs `Found existing indexer storage. Resuming indexing state...` and continues.
- **Any difference:** it stops with `The following config changes are incompatible with the existing indexer data` and lists them. It does not reset by itself. On Railway, the service then restarts and fails again until you act.

Handler code is **not** checked. A change in `src/` that alters what gets written for blocks already indexed resumes without a warning and leaves old and new data mixed. Examples: `HISTORICAL_END_BLOCK`, the window sizes, or the stats logic. Treat such a change like a schema change and reset.

## Resetting the indexer

A reset deletes all indexed data and starts the sync from `start_block`. On a metered HyperSync token, a full backfill takes days. Back up the database first if the data matters.

**On Railway** (production):

1. In the indexer service settings, set **Custom Start Command** to `pnpm envio start -r`, and deploy the commit you want.
2. Wait for `Initializing the indexer storage...` and then `The indexer storage is ready. Starting indexing!` in the logs.
3. Remove the Custom Start Command again right away, then **deploy the staged change**. Railway stages service-setting changes: removing the override does not redeploy by itself, and until you deploy it the running deployment keeps `-r`. While `-r` is active, every crash or restart wipes the data again.
4. In the new deployment's logs, check for `Found existing indexer storage. Resuming indexing state...` and `Successfully resumed indexing state! Continuing from the last checkpoint.`, not `Initializing the indexer storage...`.

**Locally:** `pnpm dev:reset` (`envio dev -r`), or `pnpm envio local db-migrate setup` to drop and recreate the schema without starting the indexer.
