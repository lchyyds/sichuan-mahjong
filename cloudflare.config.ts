import { bindings, defineConfig, exports } from "cf/config";
import * as entrypoint from "./src/index.js" with { type: "cf-worker" };

/**
 * Cloudflare Worker + Static Assets + D1 (SQLite) + SQLite Durable Objects.
 * Replace `<D1_DATABASE_ID>` after creating the database:
 *   npx cf d1 create --name sichuan-mahjong-db
 *   npx cf d1 migrations apply sichuan-mahjong-db --dir migrations
 */
export default defineConfig({
  worker: {
    name: "sichuan-mahjong",
    entrypoint,
    compatibilityDate: "2026-12-20",
    observability: {
      enabled: true,
      traces: {
        enabled: true,
      },
    },
    exports: {
      MahjongRoom: exports.durableObject({ storage: "sqlite" }),
    },
    env: {
      ASSETS: bindings.assets(),
      DB: bindings.d1({
        name: "sichuan-mahjong-db",
        // Local dev uses this ID with --local; replace with real UUID from `cf d1 create` before deploying
        id: "00000000-0000-4000-8000-000000000001",
      }),
    },
  },
});
