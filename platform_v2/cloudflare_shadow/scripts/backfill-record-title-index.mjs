import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

export const RECORD_TITLE_PREFIX = "record-title/";
export const SIGNBOARD_TITLE_PREFIX = "signboard-title/";

export const UPSERT_CUSTOM_TITLE_SQL = `INSERT INTO record_title_index (observation_id, custom_title, signboard_title, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(observation_id) DO UPDATE SET
         custom_title = excluded.custom_title,
         updated_at = excluded.updated_at`;

export const UPSERT_SIGNBOARD_TITLE_SQL = `INSERT INTO record_title_index (observation_id, custom_title, signboard_title, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(observation_id) DO UPDATE SET
         signboard_title = excluded.signboard_title,
         updated_at = excluded.updated_at`;

const normalizeTitle = (value) => {
  const trimmed = typeof value === "string" ? value.trim() : "";
  return trimmed || null;
};

const parseJsonObject = (raw) => {
  if (raw && typeof raw === "object" && !Array.isArray(raw)) return raw;
  if (typeof raw !== "string") return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
};

const objectIdFromKey = (key, prefix) => {
  if (typeof key !== "string" || !key.startsWith(prefix) || !key.endsWith(".json")) return null;
  const id = key.slice(prefix.length, -".json".length);
  return id || null;
};

export function parseRecordTitleObject(raw) {
  const parsed = parseJsonObject(raw);
  if (!parsed) return { ok: false, value: null, confirmed: false };
  const value = typeof parsed.title === "string" ? parsed.title.trim() : "";
  if (!value) return { ok: true, value: null, confirmed: false };
  return { ok: true, value, confirmed: true };
}

export function parseSignboardTitleObject(raw) {
  const parsed = parseJsonObject(raw);
  if (!parsed) return { ok: false, value: null, confirmed: false };
  if (parsed.status !== "ready") return { ok: true, value: null, confirmed: false };
  const value = typeof parsed.title === "string" ? parsed.title.trim() : "";
  if (!value) return { ok: true, value: null, confirmed: false };
  return { ok: true, value, confirmed: true };
}

const keyFromItem = (item) => {
  if (Array.isArray(item)) return item[0];
  if (!item || typeof item !== "object") return null;
  if (typeof item.key === "string") return item.key;
  if (typeof item.name === "string") return item.name;
  if (typeof item.objectKey === "string") return item.objectKey;
  return null;
};

const rawFromItem = (item) => {
  if (typeof item === "string") return item;
  if (Array.isArray(item)) return item[1];
  if (!item || typeof item !== "object") return null;
  for (const key of ["raw", "text", "body", "content", "json", "value"]) {
    if (Object.prototype.hasOwnProperty.call(item, key)) return item[key];
  }
  return null;
};

export function parseTitleIndexObjects(objects) {
  const updates = new Map();
  const errors = [];
  const prefixes = {
    [RECORD_TITLE_PREFIX]: { target: 0, applied: 0, skipped: 0, failed: 0 },
    [SIGNBOARD_TITLE_PREFIX]: { target: 0, applied: 0, skipped: 0, failed: 0 },
  };
  const list = Array.isArray(objects) ? objects : [];
  for (const item of list) {
    const key = keyFromItem(item);
    if (typeof key !== "string" || !key) {
      errors.push({ key: "", reason: "missing_key" });
      continue;
    }
    const customId = objectIdFromKey(key, RECORD_TITLE_PREFIX);
    const signboardId = objectIdFromKey(key, SIGNBOARD_TITLE_PREFIX);
    if (!customId && !signboardId) continue;
    const prefix = customId ? RECORD_TITLE_PREFIX : SIGNBOARD_TITLE_PREFIX;
    const stat = prefixes[prefix];
    stat.target += 1;
    const raw = rawFromItem(item);
    const parsed = customId
      ? parseRecordTitleObject(raw)
      : parseSignboardTitleObject(raw);
    if (!parsed.ok) {
      stat.failed += 1;
      errors.push({ key, reason: raw === null || raw === undefined ? "object_unavailable" : "invalid_json" });
      continue;
    }
    if (!parsed.confirmed) {
      stat.skipped += 1;
      continue;
    }
    const id = customId ?? signboardId;
    const entry = updates.get(id) ?? {};
    if (customId) entry.customTitle = parsed.value;
    else entry.signboardTitle = parsed.value;
    updates.set(id, entry);
    stat.applied += 1;
  }
  return { updates, errors, prefixes };
}

export function collectTitleIndexUpdates(objects) {
  return parseTitleIndexObjects(objects).updates;
}

const normalizeEntries = (updates) => {
  if (updates instanceof Map) return [...updates.entries()];
  if (Array.isArray(updates)) {
    return updates.map((item) => (Array.isArray(item) ? [item[0], item[1]] : [item.observation_id ?? item.id, item]));
  }
  if (updates && typeof updates === "object") return Object.entries(updates);
  return [];
};

const countEntries = (updates) => {
  const entries = normalizeEntries(updates);
  let custom = 0;
  let signboard = 0;
  for (const [, entry] of entries) {
    if (!entry || typeof entry !== "object") continue;
    if (Object.prototype.hasOwnProperty.call(entry, "customTitle")) custom += 1;
    if (Object.prototype.hasOwnProperty.call(entry, "signboardTitle")) signboard += 1;
  }
  return { observations: entries.length, statements: custom + signboard, custom, signboard };
};

export async function applyTitleIndexUpdates(db, updates, updatedAt = new Date().toISOString()) {
  const entries = normalizeEntries(updates).sort((a, b) => String(a[0]).localeCompare(String(b[0])));
  let statements = 0;
  let custom = 0;
  let signboard = 0;
  for (const [rawId, entry] of entries) {
    if (!entry || typeof entry !== "object") continue;
    const id = String(rawId);
    if (Object.prototype.hasOwnProperty.call(entry, "customTitle")) {
      await db
        .prepare(UPSERT_CUSTOM_TITLE_SQL)
        .bind(id, normalizeTitle(entry.customTitle), null, updatedAt)
        .run();
      custom += 1;
      statements += 1;
    }
    if (Object.prototype.hasOwnProperty.call(entry, "signboardTitle")) {
      await db
        .prepare(UPSERT_SIGNBOARD_TITLE_SQL)
        .bind(id, null, normalizeTitle(entry.signboardTitle), updatedAt)
        .run();
      signboard += 1;
      statements += 1;
    }
  }
  return { observations: entries.length, statements, custom, signboard };
}

const sqlLiteral = (value) => {
  if (value === null || value === undefined) return "NULL";
  return `'${String(value).replace(/'/g, "''")}'`;
};

export function buildTitleIndexBackfillSql(updates, updatedAt = new Date().toISOString()) {
  const entries = normalizeEntries(updates).sort((a, b) => String(a[0]).localeCompare(String(b[0])));
  const lines = [];
  for (const [rawId, entry] of entries) {
    if (!entry || typeof entry !== "object") continue;
    const id = sqlLiteral(String(rawId));
    const updated = sqlLiteral(updatedAt);
    if (Object.prototype.hasOwnProperty.call(entry, "customTitle")) {
      lines.push(
        `INSERT INTO record_title_index (observation_id, custom_title, signboard_title, updated_at) VALUES (${id}, ${sqlLiteral(normalizeTitle(entry.customTitle))}, NULL, ${updated}) ON CONFLICT(observation_id) DO UPDATE SET custom_title = excluded.custom_title, updated_at = excluded.updated_at;`,
      );
    }
    if (Object.prototype.hasOwnProperty.call(entry, "signboardTitle")) {
      lines.push(
        `INSERT INTO record_title_index (observation_id, custom_title, signboard_title, updated_at) VALUES (${id}, NULL, ${sqlLiteral(normalizeTitle(entry.signboardTitle))}, ${updated}) ON CONFLICT(observation_id) DO UPDATE SET signboard_title = excluded.signboard_title, updated_at = excluded.updated_at;`,
      );
    }
  }
  return lines.length === 0 ? "" : `${lines.join("\n")}\n`;
}

export const buildBackfillSql = buildTitleIndexBackfillSql;

const objectText = async (value) => {
  if (value === null || value === undefined) return null;
  if (typeof value === "string") return value;
  if (typeof value.arrayBuffer === "function") return new TextDecoder().decode(new Uint8Array(await value.arrayBuffer()));
  if (typeof value.text === "function") return await value.text();
  if (value.body !== null && value.body !== undefined) return await new Response(value.body).text();
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
};

const keysFromListing = (listed) => {
  if (Array.isArray(listed)) {
    return listed.map((item) => (typeof item === "string" ? item : item?.key)).filter((key) => typeof key === "string");
  }
  if (listed && Array.isArray(listed.objects)) {
    return listed.objects.map((item) => (typeof item === "string" ? item : item?.key)).filter((key) => typeof key === "string");
  }
  return [];
};

const listKeysFrom = async (options, prefix) => {
  if (typeof options.listObjects === "function") return keysFromListing(await options.listObjects(prefix));
  const bucket = options.bucket;
  if (bucket && typeof bucket.list === "function") {
    const keys = [];
    let cursor;
    do {
      const listed = await bucket.list({ prefix, limit: 1000, ...(cursor ? { cursor } : {}) });
      keys.push(...keysFromListing(listed));
      cursor = listed?.truncated ? listed.cursor : undefined;
    } while (cursor);
    return keys;
  }
  return [];
};

const readObjectText = async (options, key) => {
  if (typeof options.getObjectText === "function") return await objectText(await options.getObjectText(key));
  if (typeof options.getObject === "function") return await objectText(await options.getObject(key));
  if (options.bucket && typeof options.bucket.get === "function") return await objectText(await options.bucket.get(key));
  throw new Error(`missing_setting:getObjectText:${key}`);
};

export async function backfillRecordTitleIndex(options = {}) {
  const updatedAt = options.updatedAt ?? new Date().toISOString();
  const errors = [];
  const readFailures = { [RECORD_TITLE_PREFIX]: 0, [SIGNBOARD_TITLE_PREFIX]: 0 };
  let objects = options.objects;
  if (!Array.isArray(objects)) {
    objects = [];
    for (const prefix of [RECORD_TITLE_PREFIX, SIGNBOARD_TITLE_PREFIX]) {
      const keys = await listKeysFrom(options, prefix);
      for (const key of keys) {
        try {
          const raw = await readObjectText(options, key);
          if (raw === null || raw === undefined) {
            errors.push({ key, reason: "object_unavailable" });
            readFailures[prefix] += 1;
            continue;
          }
          objects.push({ key, raw });
        } catch (error) {
          errors.push({ key, reason: error instanceof Error ? error.message : String(error) });
          readFailures[prefix] += 1;
        }
      }
    }
  }
  const parsed = parseTitleIndexObjects(objects);
  errors.push(...parsed.errors);
  const prefixes = {
    [RECORD_TITLE_PREFIX]: { ...parsed.prefixes[RECORD_TITLE_PREFIX] },
    [SIGNBOARD_TITLE_PREFIX]: { ...parsed.prefixes[SIGNBOARD_TITLE_PREFIX] },
  };
  for (const prefix of [RECORD_TITLE_PREFIX, SIGNBOARD_TITLE_PREFIX]) {
    prefixes[prefix].target += readFailures[prefix];
    prefixes[prefix].failed += readFailures[prefix];
  }
  const counts = countEntries(parsed.updates);
  const sql = buildTitleIndexBackfillSql(parsed.updates, updatedAt);
  const base = { objects: objects.length, ...counts, prefixes, errors };
  if (options.db && options.apply !== false) {
    const applied = await applyTitleIndexUpdates(options.db, parsed.updates, updatedAt);
    return { ...base, applied: true, ...applied, sql };
  }
  return { ...base, applied: false, sql };
}

const parseArgs = (argv) => {
  const values = new Map();
  const flags = new Set();
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i];
    if (!key?.startsWith("--")) throw new Error(`invalid_argument:${key}`);
    if (["--dry-run", "--execute", "--help"].includes(key)) {
      flags.add(key);
      continue;
    }
    const value = argv[i + 1];
    if (value === undefined || value.startsWith("--")) throw new Error(`missing_value:${key}`);
    values.set(key, value);
    i += 1;
  }
  return { values, flags };
};

const readObjectsFile = (file) => {
  const parsed = JSON.parse(readFileSync(file, "utf8"));
  if (Array.isArray(parsed)) return parsed;
  if (parsed && typeof parsed === "object") {
    return Object.entries(parsed).map(([key, raw]) => ({ key, raw }));
  }
  throw new Error("objects_file_invalid");
};

const loadJsonc = async (file) => {
  const { parseJsonc } = await import("./read-jsonc.mjs");
  return parseJsonc(readFileSync(file, "utf8"));
};

const cloudflareRequest = async (token, requestPath, init = {}, fetchImpl) => {
  const doFetch = fetchImpl ?? ((input, options) => fetch(input, options));
  const response = await doFetch(`https://api.cloudflare.com/client/v4${requestPath}`, {
    ...init,
    headers: {
      authorization: `Bearer ${token}`,
      ...(init.headers ?? {}),
    },
  });
  const text = await response.text();
  let payload = null;
  try {
    payload = JSON.parse(text);
  } catch {
    payload = null;
  }
  if (!response.ok || (payload && payload.success === false)) {
    const message = payload?.errors?.map((item) => item.message).join("; ") || text.slice(0, 200);
    throw new Error(`cloudflare_api_${response.status}:${message}`);
  }
  return { text, payload };
};

export function createCloudflareR2Reader({ token, accountId, bucket, fetchImpl } = {}) {
  const doFetch = fetchImpl ?? ((input, options) => fetch(input, options));
  const listObjects = async (prefix) => {
    const keys = [];
    let cursor;
    do {
      const query = new URLSearchParams({ prefix, per_page: "1000" });
      if (cursor) query.set("cursor", cursor);
      const { payload } = await cloudflareRequest(
        token,
        `/accounts/${accountId}/r2/buckets/${bucket}/objects?${query.toString()}`,
        {},
        doFetch,
      );
      const result = payload && typeof payload === "object" ? payload.result : undefined;
      if (!Array.isArray(result)) throw new Error("r2_list_result_invalid");
      for (const item of result) {
        if (!item || typeof item !== "object" || typeof item.key !== "string" || !item.key) {
          throw new Error("r2_list_item_invalid");
        }
        keys.push(item.key);
      }
      const info = payload.result_info;
      if (!info || typeof info !== "object" || Array.isArray(info) || typeof info.is_truncated !== "boolean") {
        throw new Error("r2_list_result_info_invalid");
      }
      if (!info.is_truncated) {
        cursor = undefined;
        continue;
      }
      if (typeof info.cursor !== "string" || !info.cursor) throw new Error("r2_list_cursor_invalid");
      cursor = info.cursor;
    } while (cursor);
    return keys;
  };
  const getObjectText = async (key) => {
    const response = await doFetch(
      `https://api.cloudflare.com/client/v4/accounts/${accountId}/r2/buckets/${bucket}/objects/${encodeURIComponent(key)}`,
      { headers: { authorization: `Bearer ${token}` } },
    );
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`r2_object_get_${response.status}:${key}`);
    return await response.text();
  };
  return { listObjects, getObjectText };
}

const sqliteDb = async (file) => {
  const { DatabaseSync } = await import("node:sqlite");
  const sqlite = new DatabaseSync(file);
  return {
    sqlite,
    db: {
      prepare(query) {
        let params = [];
        const stmt = {
          bind(...args) {
            params = args;
            return stmt;
          },
          async run() {
            return { meta: { changes: Number(sqlite.prepare(query).run(...params).changes) } };
          },
        };
        return stmt;
      },
    },
  };
};

const remoteTarget = async (args) => {
  const token = process.env.CLOUDFLARE_API_TOKEN;
  const accountId = args.values.get("--account-id") ?? process.env.CLOUDFLARE_ACCOUNT_ID;
  if (!token || !accountId) throw new Error("cloudflare_credentials_required");
  const envName = args.values.get("--env") ?? "shadow";
  const configPath = path.resolve(args.values.get("--config") ?? path.join(import.meta.dirname, "..", "wrangler.jsonc"));
  const config = await loadJsonc(configPath);
  const section = envName === "default" ? config : (config.env?.[envName] ?? config);
  const bucketEntry = (section.r2_buckets ?? config.r2_buckets ?? []).find((item) => item.binding === "ASSET_BUCKET");
  const databaseEntry = (section.d1_databases ?? config.d1_databases ?? []).find((item) => item.binding === "OBS_DB");
  const bucket = args.values.get("--bucket") ?? bucketEntry?.bucket_name;
  const databaseId = args.values.get("--database-id") ?? databaseEntry?.database_id;
  if (!bucket) throw new Error("r2_bucket_required");
  const { listObjects, getObjectText } = createCloudflareR2Reader({ token, accountId, bucket });

  const db = {
    prepare(sql) {
      let params = [];
      const stmt = {
        bind(...args) {
          params = args;
          return stmt;
        },
        async run() {
          const { payload } = await cloudflareRequest(token, `/accounts/${accountId}/d1/database/${databaseId}/query`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ sql, params }),
          });
          return { meta: { changes: Number(payload?.result?.[0]?.meta?.changes ?? 0) } };
        },
      };
      return stmt;
    },
  };

  return { listObjects, getObjectText, db, databaseId };
};

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.flags.has("--help")) {
    console.log("usage: backfill-record-title-index.mjs [--objects <file>] [--sqlite <file>] [--sql-out <file>] [--env <name>] [--execute]");
    return;
  }
  const objects = args.values.has("--objects") ? readObjectsFile(args.values.get("--objects")) : undefined;
  let sqliteHandle = null;
  let db;
  if (args.values.has("--sqlite")) {
    if (!objects) throw new Error("objects_required_with_sqlite");
    sqliteHandle = await sqliteDb(args.values.get("--sqlite"));
    db = sqliteHandle.db;
  }
  let result;
  if (objects) {
    result = await backfillRecordTitleIndex({
      objects,
      db,
      apply: Boolean(db) && !args.flags.has("--dry-run"),
    });
  } else {
    const remote = await remoteTarget(args);
    const execute = args.flags.has("--execute") && !args.flags.has("--dry-run");
    if (execute && !remote.databaseId) throw new Error("d1_database_required");
    result = await backfillRecordTitleIndex({
      listObjects: remote.listObjects,
      getObjectText: remote.getObjectText,
      db: execute ? remote.db : undefined,
      apply: execute,
    });
  }
  if (sqliteHandle) sqliteHandle.sqlite.close();
  if (args.values.has("--sql-out")) writeFileSync(args.values.get("--sql-out"), result.sql, "utf8");
  console.log(JSON.stringify({ ...result, sql: undefined }));
  if (result.errors.length > 0) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
