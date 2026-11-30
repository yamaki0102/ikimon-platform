import { createHash, randomUUID } from "node:crypto";
import { existsSync, readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const here = dirname(fileURLToPath(import.meta.url));
const pkg = join(here, "..");
const assets = join(pkg, "..");
const UID = "user_acceptance_verifier";
const NAME = "受け入れ確認用（検証）";
const EMAIL = "acceptance-verifier" + "@zukan.invalid";
const T0 = "2026-11-30T00:00:00.000Z";
const CORE = "ikimon_prod_core";
const OBS = "ikimon_prod_observations_2026_06";
const BUCKET = "ikimon-prod-media";
const WOOD = "検証の森（架空）", POND = "検証の池（架空）", RIVER = "検証の川原（架空）", GARDEN = "検証の庭（架空）";
const L = "assets/img/landing/";
const E = "public/assets/event-discovery/";
const V1B = new Set(["04", "05", "07", "08", "09"]);
const ROWS = [
  [1, "2026-05-03T09:10", WOOD, [34.71, 137.73], [34.71, 137.73], "アオサギ", L + "zukan-guest-v2-heron.webp", null],
  [2, "2026-05-03T09:40", WOOD, [34.7102, 137.7302], [34.71, 137.73], null, L + "zukan-guest-v2-pond.webp", null],
  [3, "2026-05-03T10:05", WOOD, [34.7101, 137.7301], [34.71, 137.73], "シロツメクサ", null, "写真なしの記録（検証用）"],
  [4, "2026-08-15T10:20", POND, [34.72, 137.74], [34.72, 137.74], "シオカラトンボ", E + "ryuyo-photo-dragonfly-e6c8709084c5.webp", null],
  [5, "2026-08-15T11:00", POND, [34.7201, 137.7401], [34.72, 137.74], null, E + "ryuyo-photo-pond-4c2957c4bb1a.webp", null],
  [6, "2026-10-20T14:30", RIVER, [34.735, 137.755], [34.74, 137.76], "ススキ", L + "home-daily-place.webp", null],
  [7, "2026-11-28T08:15", GARDEN, null, null, null, E + "ryuyo-photo-butterfly-24ed2129e469.webp", null],
  [8, "2026-11-28T08:40", GARDEN, null, null, "ジョウビタキ", E + "ryuyo-photo-mantis-a263162fb3fc.webp", null],
  [9, "2025-11-28T09:00", WOOD, [34.71, 137.73], [34.71, 137.73], "クヌギ", E + "ryuyo-photo-leaf-0b26a34b41a8.webp", null],
].map(([n, jst, area, coords, cell, taxon, photo, note]) => {
  const nn = String(n).padStart(2, "0");
  const utc = new Date(Date.parse(jst + ":00+09:00")).toISOString();
  return { nn, utc, area, coords, cell: cell ? cell.join(",") : "unknown", taxon, photo, note, month: utc.slice(0, 7) };
});

const q = v => v === null || v === undefined ? "NULL" : typeof v === "number" ? String(v) : `'${String(v).replaceAll("'", "''")}'`;
const sha = b => createHash("sha256").update(b).digest("hex");
const keys = nn => { const v = V1B.has(nn) ? "acceptance-v1b" : "acceptance-v1"; return { derived: `derived/${v}/obs-${nn}/display.webp`, original: `original/${v}/obs-${nn}/original.webp` }; };
const srcBytes = r => { const f = join(assets, r.photo); if (!existsSync(f)) throw new Error(`missing source file: ${f}`); const b = readFileSync(f); if (b.length < 1000) throw new Error(`source too small: ${f}`); return b; };
const photos = () => ROWS.filter(r => r.photo).map(r => ({ ...r, file: join(assets, r.photo), keys: keys(r.nn) }));
const stamp = utc => utc.slice(0, 10) + " " + new Date(Date.parse(utc) + 300000).toISOString().slice(11, 19);

export function buildSeedSql() {
  const core = [
    `INSERT OR IGNORE INTO users (user_id, created_at) VALUES (${q(UID)}, ${q(T0)});`,
    `INSERT OR IGNORE INTO auth_users (user_id, email, password_hash, display_name, role_name, rank_label, banned, created_at, updated_at) VALUES (${q(UID)}, ${q(EMAIL)}, NULL, ${q(NAME)}, 'Observer', NULL, 0, ${q(T0)}, ${q(T0)});`,
  ];
  for (const [id, title] of [["acceptance-v1-obs-04", "シオカラトンボ（検証）"], ["acceptance-v1-obs-06", "ススキ（検証）"]])
    core.push(`INSERT OR IGNORE INTO user_saved_items (user_id, object_kind, object_id, canonical_path, display_title, state, revision, last_command_id, last_command_digest, saved_at, updated_at) VALUES (${q(UID)}, 'record', ${q(id)}, ${q("/observations/" + id)}, ${q(title)}, 'saved', 1, 'acceptance-v1-seed', ${q(sha(`acceptance-v1-seed:${id}`))}, ${q(T0)}, ${q(T0)});`);
  const obs = [];
  for (const r of ROWS) {
    const id = `acceptance-v1-obs-${r.nn}`, draft = `acceptance-v1-draft-${r.nn}`;
    const [lat, lng] = r.coords ?? [null, null];
    const acc = r.coords ? 10 : null;
    obs.push(`INSERT OR IGNORE INTO observations (observation_id, draft_id, owner_user_id, observed_at, taxon_label, note, exact_lat, exact_lng, location_accuracy_m, public_cell, visibility, emergency_hidden, processing_state, created_at, partition_month, public_area_label) VALUES (${q(id)}, ${q(draft)}, ${q(UID)}, ${q(r.utc)}, ${q(r.taxon)}, ${q(r.note)}, ${q(lat)}, ${q(lng)}, ${q(acc)}, ${q(r.cell)}, 'private', 0, 'accepted', ${q(r.utc)}, ${q(r.month)}, ${q(r.area)});`);
    obs.push(`INSERT OR IGNORE INTO draft_observations (draft_id, owner_user_id, observed_at, exact_lat, exact_lng, location_accuracy_m, public_cell, visibility, processing_state, created_at, finalized_at, partition_month) VALUES (${q(draft)}, ${q(UID)}, ${q(r.utc)}, ${q(lat)}, ${q(lng)}, ${q(acc)}, ${q(r.cell)}, 'private', 'finalized', ${q(r.utc)}, ${q(r.utc)}, ${q(r.month)});`);
    if (r.photo) {
      const bytes = srcBytes(r);
      const k = keys(r.nn), h = sha(bytes), ts = stamp(r.utc);
      obs.push(`INSERT OR IGNORE INTO asset_ledger (asset_id, draft_id, observation_id, owner_user_id, object_key, sha256, mime, bytes, visibility, processing_state, created_at, uploaded_at, public_derivative_key, public_derivative_sha256, exif_scrub_state, public_ready_at, partition_month, public_derivative_verified_at, public_derivative_metadata_json) VALUES (${q(`acceptance-v1-asset-${r.nn}`)}, ${q(draft)}, ${q(id)}, ${q(UID)}, ${q(k.original)}, ${q(h)}, 'image/webp', ${bytes.length}, 'private', 'uploaded', ${q(ts)}, ${q(ts)}, ${q(k.derived)}, ${q(h)}, 'scrubbed', ${q(ts)}, ${q(r.month)}, ${q(ts)}, ${q('{"tool":"acceptance-fixture-v1","contentType":"image/webp"}')});`);
    }
  }
  obs.push(`INSERT OR IGNORE INTO draft_observations (draft_id, owner_user_id, observed_at, public_cell, visibility, processing_state, created_at, finalized_at, partition_month) VALUES ('acceptance-v1-draft-10', ${q(UID)}, '2026-11-29T01:00:00.000Z', 'unknown', 'private', 'draft', '2026-11-29T01:00:00.000Z', NULL, '2026-11');`);
  const cfg = q('{"program_receiver_private":1,"acceptance_fixture":"v1"}');
  for (const [k, title, s, e] of [["past", "検証用の観察会（架空・終了）", "2026-08-15T00:00:00.000Z", "2026-08-15T05:00:00.000Z"], ["upcoming", "検証用の観察会（架空・予定）", "2027-06-01T00:00:00.000Z", "2027-06-01T05:00:00.000Z"]]) {
    obs.push(`INSERT OR IGNORE INTO observation_event_sessions (session_id, event_code, title, organizer_user_id, plan, started_at, ended_at, config_json, created_at, updated_at) VALUES (${q("acceptance-v1-event-" + k)}, NULL, ${q(title)}, ${q(UID)}, 'community', ${q(s)}, ${q(e)}, ${cfg}, ${q(T0)}, ${q(T0)});`);
    obs.push(`INSERT OR IGNORE INTO observation_event_participants (participant_id, session_id, user_id, display_name, role, status, checked_in_at, created_at, updated_at) VALUES (${q("acceptance-v1-part-" + k)}, ${q("acceptance-v1-event-" + k)}, ${q(UID)}, ${q(NAME)}, 'participant', 'registered', ${q(k === "past" ? "2026-08-15T00:30:00.000Z" : null)}, ${q(T0)}, ${q(T0)});`);
  }
  return { core: core.join("\n") + "\n", obs: obs.join("\n") + "\n" };
}

export function buildReseedMediaSql() {
  return photos().filter(r => V1B.has(r.nn)).map(r => {
    const b = srcBytes(r), h = sha(b), ts = stamp(r.utc);
    return `UPDATE asset_ledger SET object_key=${q(r.keys.original)}, sha256=${q(h)}, mime='image/webp', bytes=${b.length}, processing_state='uploaded', exif_scrub_state='scrubbed', public_derivative_key=${q(r.keys.derived)}, public_derivative_sha256=${q(h)}, public_ready_at=${q(ts)}, public_derivative_verified_at=${q(ts)} WHERE asset_id=${q(`acceptance-v1-asset-${r.nn}`)} AND asset_id LIKE 'acceptance-v1-asset-%';`;
  }).join("\n") + "\n";
}

function putR2(p) {
  for (const key of [p.keys.derived, p.keys.original])
    wrangler(["r2", "object", "put", `${BUCKET}/${key}`, "--file", p.file, "--content-type", "image/webp", "--remote"]);
}

export function buildRevokeSql(action, now = new Date().toISOString()) {
  const ban = action === "revoke" ? 1 : 0;
  const stmts = [`UPDATE auth_users SET banned=${ban}, updated_at=${q(now)} WHERE user_id=${q(UID)};`];
  if (action === "revoke") stmts.push(`UPDATE auth_sessions SET expires_at='1970-01-01T00:00:00.000Z' WHERE user_id=${q(UID)};`);
  stmts.push(`INSERT INTO operation_audit (audit_id, operation_type, target_id, payload_json) VALUES (${q(randomUUID())}, ${q("acceptance." + action)}, ${q(UID)}, ${q(JSON.stringify({ observed_at: now, actor: "owner-cli" }))});`);
  return stmts.join("\n") + "\n";
}

export function buildUnseedSql() {
  const ids = ROWS.map(r => q("acceptance-v1-obs-" + r.nn)).join(",");
  return {
    core: `DELETE FROM user_saved_items WHERE user_id=${q(UID)} AND object_id LIKE 'acceptance-v1-%';\nDELETE FROM auth_sessions WHERE user_id=${q(UID)};\nDELETE FROM auth_users WHERE user_id=${q(UID)};\nDELETE FROM users WHERE user_id=${q(UID)};\n`,
    obs: `DELETE FROM observation_event_participants WHERE participant_id LIKE 'acceptance-v1-part-%';\nDELETE FROM observation_event_sessions WHERE session_id LIKE 'acceptance-v1-event-%';\nDELETE FROM asset_ledger WHERE asset_id LIKE 'acceptance-v1-asset-%';\nDELETE FROM observations WHERE observation_id IN (${ids});\nDELETE FROM draft_observations WHERE draft_id LIKE 'acceptance-v1-draft-%';\n`,
  };
}

function wrangler(args) {
  const r = spawnSync(process.execPath, [join(pkg, "node_modules/wrangler/bin/wrangler.js"), ...args], { cwd: pkg, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`wrangler ${args.slice(0, 3).join(" ")} failed: ${(r.stderr || r.stdout).slice(0, 500)}`);
  return r.stdout;
}
function d1File(db, sql) {
  const dir = mkdtempSync(join(tmpdir(), "acceptance-"));
  const file = join(dir, "q.sql");
  try { writeFileSync(file, sql); return wrangler(["d1", "execute", db, "--remote", "--env", "production", "--file", file]); }
  finally { rmSync(dir, { recursive: true, force: true }); }
}
function d1Query(db, sql) {
  const out = wrangler(["d1", "execute", db, "--remote", "--env", "production", "--json", "--command", sql]);
  return JSON.parse(out)[0]?.results ?? [];
}
function status() {
  const one = (db, sql) => d1Query(db, sql)[0] ?? {};
  console.log(JSON.stringify({
    user: d1Query(CORE, `SELECT user_id, banned FROM auth_users WHERE user_id='${UID}'`),
    live_sessions: one(CORE, `SELECT count(*) AS n FROM auth_sessions WHERE user_id='${UID}' AND expires_at > strftime('%Y-%m-%dT%H:%M:%fZ','now')`).n,
    saved_items: one(CORE, `SELECT count(*) AS n FROM user_saved_items WHERE user_id='${UID}' AND state='saved'`).n,
    observations: one(OBS, `SELECT count(*) AS n FROM observations WHERE observation_id LIKE 'acceptance-v1-obs-%'`).n,
    assets: one(OBS, `SELECT count(*) AS n FROM asset_ledger WHERE asset_id LIKE 'acceptance-v1-asset-%'`).n,
    drafts: one(OBS, `SELECT count(*) AS n FROM draft_observations WHERE draft_id LIKE 'acceptance-v1-draft-%'`).n,
    participants: one(OBS, `SELECT count(*) AS n FROM observation_event_participants WHERE participant_id LIKE 'acceptance-v1-part-%'`).n,
    audit: d1Query(CORE, `SELECT created_at, operation_type, json_extract(payload_json,'$.outcome') AS outcome, json_extract(payload_json,'$.reason') AS reason, json_extract(payload_json,'$.work_id') AS work_id FROM operation_audit WHERE json_extract(payload_json,'$.identity')='acceptance-verifier' OR operation_type LIKE 'acceptance.%' ORDER BY created_at DESC LIMIT 5`),
  }, null, 1));
}

function main(argv) {
  const [cmd, ...rest] = argv;
  const execute = rest.includes("--execute");
  if (cmd === "sql") {
    const which = rest[0];
    if (which !== "core" && which !== "obs") throw new Error("sql <core|obs>");
    process.stdout.write(buildSeedSql()[which]);
  } else if (cmd === "seed") {
    const sql = buildSeedSql();
    if (!execute) {
      console.log(`dry-run: core ${sql.core.split("\n").length - 1} statements, obs ${sql.obs.split("\n").length - 1} statements, ${photos().length * 2} R2 objects. Use --execute with ZUKAN_ACCEPTANCE_SEED_APPROVED=1`);
      return;
    }
    if (process.env.ZUKAN_ACCEPTANCE_SEED_APPROVED !== "1") throw new Error("ZUKAN_ACCEPTANCE_SEED_APPROVED=1 required");
    d1File(CORE, sql.core);
    d1File(OBS, sql.obs);
    for (const p of photos()) putR2(p);
    status();
  } else if (cmd === "reseed-media") {
    const sql = buildReseedMediaSql();
    const targets = photos().filter(r => V1B.has(r.nn));
    if (!execute) {
      console.log("dry-run (ikimon_prod_observations_2026_06):\n" + sql + `R2 puts: ${targets.length * 2} objects -> ${targets.flatMap(p => [p.keys.derived, p.keys.original]).join(", ")}\nUse --execute with ZUKAN_ACCEPTANCE_SEED_APPROVED=1`);
      return;
    }
    if (process.env.ZUKAN_ACCEPTANCE_SEED_APPROVED !== "1") throw new Error("ZUKAN_ACCEPTANCE_SEED_APPROVED=1 required");
    for (const p of targets) putR2(p);
    d1File(OBS, sql);
    status();
  } else if (cmd === "status") status();
  else if (cmd === "revoke" || cmd === "enable") { d1File(CORE, buildRevokeSql(cmd)); status(); }
  else if (cmd === "unseed") {
    if (!execute) throw new Error("unseed requires --execute");
    const sql = buildUnseedSql();
    d1File(OBS, sql.obs); d1File(CORE, sql.core);
    for (const p of photos()) for (const key of [p.keys.derived, p.keys.original])
      wrangler(["r2", "object", "delete", `${BUCKET}/${key}`, "--remote"]);
  } else throw new Error("usage: sql <core|obs> | seed [--execute] | reseed-media [--execute] | status | revoke | enable | unseed --execute");
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main(process.argv.slice(2));
