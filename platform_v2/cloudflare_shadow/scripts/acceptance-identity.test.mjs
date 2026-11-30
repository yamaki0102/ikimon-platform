import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join, dirname } from "node:path";
import { buildSeedSql, buildRevokeSql } from "./acceptance-identity.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");
function migrated(dir) {
  const db = new DatabaseSync(":memory:");
  for (const f of readdirSync(join(root, dir)).filter(n => n.endsWith(".sql")).sort()) db.exec(readFileSync(join(root, dir, f), "utf8"));
  return db;
}
const count = (db, t) => db.prepare(`SELECT count(*) AS n FROM ${t}`).get().n;

test("seed is idempotent, private and unpublished", () => {
  const sql = buildSeedSql();
  const core = migrated("core"), obs = migrated("observations");
  core.exec(sql.core); obs.exec(sql.obs);
  const snap = () => ["observations", "asset_ledger", "draft_observations", "observation_event_sessions", "observation_event_participants"].map(t => count(obs, t))
    .concat(["users", "auth_users", "user_saved_items"].map(t => count(core, t)));
  const first = snap();
  assert.deepEqual(first, [9, 8, 10, 2, 2, 1, 1, 2]);
  core.exec(sql.core); obs.exec(sql.obs);
  assert.deepEqual(snap(), first);
  assert.equal(obs.prepare("SELECT count(*) AS n FROM observations WHERE visibility<>'private' OR emergency_hidden<>0").get().n, 0);
  assert.equal(obs.prepare("SELECT count(*) AS n FROM asset_ledger WHERE visibility<>'private'").get().n, 0);
  const hashes = obs.prepare("SELECT observation_id, sha256, bytes, public_derivative_key FROM asset_ledger ORDER BY observation_id").all();
  assert.equal(hashes.length, 8);
  assert.equal(new Set(hashes.map(r => r.sha256)).size, 8);
  assert.equal(new Set(hashes.map(r => r.public_derivative_key)).size, 8);
  for (const r of hashes) {
    assert.ok(r.bytes >= 1000);
    assert.ok(String(r.public_derivative_key).startsWith("derived/"));
  }
  for (const id of ["acceptance-v1-obs-04", "acceptance-v1-obs-05"]) {
    assert.ok(hashes.some(r => r.observation_id === id && r.bytes >= 1000));
  }
  assert.equal(obs.prepare("SELECT count(*) AS n FROM observation_event_sessions WHERE event_code IS NOT NULL").get().n, 0);
  for (const t of ["zukan_observation_publications", "zukan_book_publications"]) assert.equal(count(core, t), 0);
  assert.equal(core.prepare("SELECT password_hash, banned FROM auth_users").get().banned, 0);
  assert.equal(buildSeedSql().core, sql.core);
  assert.equal(buildSeedSql().obs, sql.obs);
});

test("revoke expires issued sessions and bans; enable unbans", () => {
  const core = migrated("core");
  core.exec(buildSeedSql().core);
  core.prepare("INSERT INTO auth_sessions (token_hash, user_id, display_name, role_name, banned, expires_at) VALUES ('h','user_acceptance_verifier','x','Observer',0,'2099-01-01T00:00:00.000Z')").run();
  core.exec(buildRevokeSql("revoke"));
  assert.equal(core.prepare("SELECT expires_at FROM auth_sessions").get().expires_at, "1970-01-01T00:00:00.000Z");
  assert.equal(core.prepare("SELECT banned FROM auth_users").get().banned, 1);
  core.exec(buildRevokeSql("enable"));
  assert.equal(core.prepare("SELECT banned FROM auth_users").get().banned, 0);
  assert.equal(core.prepare("SELECT count(*) AS n FROM operation_audit WHERE operation_type LIKE 'acceptance.%'").get().n, 2);
});

test("reseed-media is scoped to acceptance rows and sources exist", async () => {
  const { buildReseedMediaSql } = await import("./acceptance-identity.mjs");
  const sql = buildReseedMediaSql().trim().split("\n");
  assert.equal(sql.length, 5);
  for (const l of sql) assert.match(l, /^UPDATE asset_ledger SET .* WHERE asset_id='acceptance-v1-asset-\d\d' AND asset_id LIKE 'acceptance-v1-asset-%';$/);
  assert.ok(!/DELETE|INSERT/.test(sql.join("")));
  assert.match(sql.join(""), /acceptance-v1b/);
  assert.match(sql.join(""), /acceptance-v1-asset-09/);
});
