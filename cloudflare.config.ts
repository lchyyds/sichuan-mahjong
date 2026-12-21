import { bindings, defineConfig, exports } from "cf/config";
import * as entrypoint from "./src/index.js" with { type: "cf-worker" };

/**
 * Cloudflare Worker + Static Assets + D1 (SQLite) + SQLite Durable Objects.
 * Replace `<D1_DATABASE_ID>` after creating the database:
 *   npx cf d1 create --name sichuan-mahjong-db
 *   npx cf d1 migrations apply sichuan-mahjong-db --dir migrations
 */
export default defineConfig({
  accountId: "ed39ce78f228214ca5b7fdc068f9ef6f",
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
        id: "a65c7de9-cf09-4750-ac7c-46e66e602d6a",
      }),
    },
  },
});
