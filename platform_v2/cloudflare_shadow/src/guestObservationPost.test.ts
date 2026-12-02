import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import type { Env } from "./core/env";
import { GUEST_PASS_COOKIE_NAME, GUEST_PHOTO_MAX_BYTES, issueGuestPass } from "./guestPosting";
import {
  handleCreateGuestObservation,
  handleListGuestObservations,
  handleUploadGuestObservationPhoto,
} from "./guestObservationPost";

function sqliteObsDb(sqlite: DatabaseSync): Env["OBS_DB"] {
  const wrapStmt = (query: string, values: unknown[]) => ({
    runSync: () => ({ meta: { changes: Number(sqlite.prepare(query).run(...(values as never[])).changes) } }),
  });
  return {
    prepare(query: string) {
      let values: unknown[] = [];
      const stmt = {
        bind(...args: unknown[]) {
          values = args;
          return stmt;
        },
        async run() {
          return wrapStmt(query, values).runSync();
        },
        async first<T>() {
          return (sqlite.prepare(query).get(...(values as never[])) as T | undefined) ?? null;
        },
        async all<T>() {
          return { results: sqlite.prepare(query).all(...(values as never[])) as T[] };
        },
        __raw: () => wrapStmt(query, values),
      };
      return stmt as unknown as ReturnType<Env["OBS_DB"]["prepare"]>;
    },
    async batch(stmts: Array<{ __raw?: () => { runSync: () => unknown }; run: () => Promise<unknown> }>) {
      const results: unknown[] = [];
      for (const s of stmts) {
        results.push(s.__raw ? s.__raw().runSync() : await s.run());
      }
      return results;
    },
  } as unknown as Env["OBS_DB"];
}

function createMemoryBucket() {
  const objects = new Map<string, { bytes: Uint8Array; contentType?: string }>();
  const bucket = {
    async put(key: string, value: ArrayBuffer | Uint8Array, options?: { httpMetadata?: { contentType?: string } }) {
      const bytes = value instanceof Uint8Array ? value : new Uint8Array(value);
      objects.set(key, { bytes, contentType: options?.httpMetadata?.contentType });
    },
    async delete(key: string) {
      objects.delete(key);
    },
  };
  return { bucket: bucket as unknown as Env["ASSET_BUCKET"], objects };
}

async function setupDb(t: test.TestContext) {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  const sql0001 = await readFile(new URL("../migrations/observations/0001_observation_write_contract.sql", import.meta.url), "utf8");
  const sql0011 = await readFile(new URL("../migrations/observations/0011_logical_partition_month.sql", import.meta.url), "utf8");
  const sql0078 = await readFile(new URL("../migrations/observations/0078_guest_posting_core.sql", import.meta.url), "utf8");
  const sql0106 = await readFile(new URL("../migrations/observations/0106_guest_posting_spec_diff.sql", import.meta.url), "utf8");
  sqlite.exec(sql0001);
  sqlite.exec(sql0011);
  sqlite.exec(sql0078);
  sqlite.exec(sql0106);
  return { sqlite, db: sqliteObsDb(sqlite) };
}

test("guest observation endpoints return 404 when GUEST_POSTING_ENABLED is off", async (t) => {
  const { db } = await setupDb(t);
  const { bucket } = createMemoryBucket();
  const env = { OBS_DB: db, ASSET_BUCKET: bucket, GUEST_POSTING_ENABLED: "false" } as unknown as Env;

  const createRes = await handleCreateGuestObservation(
    new Request("https://ikimon.life/api/v1/guest/observations", { method: "POST", body: "{}" }),
    env
  );
  assert.equal(createRes.status, 404);

  const photoRes = await handleUploadGuestObservationPhoto(
    "obs_1",
    new Request("https://ikimon.life/api/v1/guest/observations/obs_1/photos", { method: "POST", body: "{}" }),
    env
  );
  assert.equal(photoRes.status, 404);

  const listRes = await handleListGuestObservations(
    new Request("https://ikimon.life/api/v1/guest/observations"),
    env
  );
  assert.equal(listRes.status, 404);
});

test("guest observation post enforces 401/403, forces guest:<passId> & private, and marks photo pending_inspection", async (t) => {
  const { sqlite, db } = await setupDb(t);
  const { bucket, objects } = createMemoryBucket();
  const env = { OBS_DB: db, ASSET_BUCKET: bucket, GUEST_POSTING_ENABLED: "true", ENVIRONMENT: "staging" } as unknown as Env;

  // No cookie -> 401
  const noAuth = await handleCreateGuestObservation(
    new Request("https://ikimon.life/api/v1/guest/observations", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ destinationKind: "event", destinationId: "evt-1", taxonLabel: "カワセミ" }),
    }),
    env
  );
  assert.equal(noAuth.status, 401);

  const passA = await issueGuestPass(db, { destination: { kind: "event", id: "evt-1" } });
  const passB = await issueGuestPass(db, { destination: { kind: "event", id: "evt-1" } });

  // Spoofed visibility/owner/id in body are ignored; server sets guest:<passId> and private
  const createRes = await handleCreateGuestObservation(
    new Request("https://ikimon.life/api/v1/guest/observations", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: `${GUEST_PASS_COOKIE_NAME}=${passA.rawToken}`,
      },
      body: JSON.stringify({
        id: "obs_spoof",
        ownerUserId: "user_admin",
        visibility: "public",
        destinationKind: "event",
        destinationId: "evt-1",
        taxonLabel: "カワセミ",
        note: "川沿いで見かけた",
      }),
    }),
    env
  );
  assert.equal(createRes.status, 201);
  const created = await createRes.json() as {
    ok: boolean;
    observationId: string;
    ownerKey: string;
    visibility: string;
    inspectionStatus: string;
  };
  assert.equal(created.ok, true);
  assert.notEqual(created.observationId, "obs_spoof");
  assert.equal(created.ownerKey, `guest:${passA.passId}`);
  assert.equal(created.visibility, "private");
  assert.equal(created.inspectionStatus, "pending");

  const obsRow = sqlite.prepare("SELECT owner_user_id, visibility FROM observations WHERE observation_id = ?").get(created.observationId) as {
    owner_user_id: string;
    visibility: string;
  };
  assert.equal(obsRow.owner_user_id, `guest:${passA.passId}`);
  assert.equal(obsRow.visibility, "private");

  // Never published to readmodel_public_observations
  const pubCount = sqlite.prepare("SELECT COUNT(*) AS cnt FROM readmodel_public_observations").get() as { cnt: number };
  assert.equal(pubCount.cnt, 0);

  const resvRow = sqlite.prepare("SELECT status FROM guest_slot_reservations WHERE pass_id = ?").get(passA.passId) as {
    status: string;
  };
  assert.equal(resvRow.status, "used");
  const passCounter = sqlite.prepare(
    "SELECT count FROM guest_admit_counters WHERE scope_kind = 'pass_day' AND scope_key = ?"
  ).get(passA.passId) as { count: number };
  assert.equal(passCounter.count, 1);
  const destCounter = sqlite.prepare(
    "SELECT count FROM guest_admit_counters WHERE scope_kind = 'destination_day' AND scope_key = 'event:evt-1'"
  ).get() as { count: number };
  assert.equal(destCounter.count, 1);

  // Minimal valid JPEG bytes (FF D8 FF E0)
  const jpegBase64 = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]).toString("base64");

  // Other guest -> 403
  const otherPhotoRes = await handleUploadGuestObservationPhoto(
    created.observationId,
    new Request(`https://ikimon.life/api/v1/guest/observations/${created.observationId}/photos`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: `${GUEST_PASS_COOKIE_NAME}=${passB.rawToken}`,
      },
      body: JSON.stringify({ mimeType: "image/jpeg", filename: "bird.jpg", base64Data: jpegBase64 }),
    }),
    env
  );
  assert.equal(otherPhotoRes.status, 403);

  // Owner guest -> 201, stored in R2 + asset_ledger with pending_inspection
  const photoRes = await handleUploadGuestObservationPhoto(
    created.observationId,
    new Request(`https://ikimon.life/api/v1/guest/observations/${created.observationId}/photos`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: `${GUEST_PASS_COOKIE_NAME}=${passA.rawToken}`,
      },
      body: JSON.stringify({ mimeType: "image/jpeg", filename: "bird.jpg", base64Data: jpegBase64 }),
    }),
    env
  );
  assert.equal(photoRes.status, 201);
  const photoJson = await photoRes.json() as {
    ok: boolean;
    assetId: string;
    visibility: string;
    processingState: string;
    inspectionStatus: string;
  };
  assert.equal(photoJson.ok, true);
  assert.equal(photoJson.visibility, "private");
  assert.equal(photoJson.processingState, "pending_inspection");
  assert.equal(photoJson.inspectionStatus, "pending");
  assert.equal(objects.size, 1);

  // List only shows own private observations
  const listA = await handleListGuestObservations(
    new Request("https://ikimon.life/api/v1/guest/observations", {
      headers: { cookie: `${GUEST_PASS_COOKIE_NAME}=${passA.rawToken}` },
    }),
    env
  );
  assert.equal(listA.status, 200);
  const listAJson = await listA.json() as { observations: Array<{ observationId: string; inspectionStatus: string; photoCount: number }> };
  assert.equal(listAJson.observations.length, 1);
  assert.equal(listAJson.observations[0]?.observationId, created.observationId);
  assert.equal(listAJson.observations[0]?.inspectionStatus, "pending");
  assert.equal(listAJson.observations[0]?.photoCount, 1);

  const listB = await handleListGuestObservations(
    new Request("https://ikimon.life/api/v1/guest/observations", {
      headers: { cookie: `${GUEST_PASS_COOKIE_NAME}=${passB.rawToken}` },
    }),
    env
  );
  assert.equal(listB.status, 200);
  const listBJson = await listB.json() as { observations: unknown[] };
  assert.equal(listBJson.observations.length, 0);
});

test("guest observation post enforces 6 photos per observation and 4MB per photo", async (t) => {
  const { sqlite, db } = await setupDb(t);
  const { bucket } = createMemoryBucket();
  const env = { OBS_DB: db, ASSET_BUCKET: bucket, GUEST_POSTING_ENABLED: "true", ENVIRONMENT: "staging" } as unknown as Env;

  const pass = await issueGuestPass(db, { destination: { kind: "event", id: "evt-1" } });

  const tooManyDeclared = await handleCreateGuestObservation(
    new Request("https://ikimon.life/api/v1/guest/observations", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: `${GUEST_PASS_COOKIE_NAME}=${pass.rawToken}`,
      },
      body: JSON.stringify({
        destinationKind: "event",
        destinationId: "evt-1",
        taxonLabel: "カワセミ",
        photoCount: 7,
      }),
    }),
    env
  );
  assert.equal(tooManyDeclared.status, 400);

  const tooManyPhotosArray = await handleCreateGuestObservation(
    new Request("https://ikimon.life/api/v1/guest/observations", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: `${GUEST_PASS_COOKIE_NAME}=${pass.rawToken}`,
      },
      body: JSON.stringify({
        destinationKind: "event",
        destinationId: "evt-1",
        taxonLabel: "カワセミ",
        photos: [1, 2, 3, 4, 5, 6, 7],
      }),
    }),
    env
  );
  assert.equal(tooManyPhotosArray.status, 400);

  const preCounter = sqlite.prepare(
    "SELECT count FROM guest_admit_counters WHERE scope_kind = 'pass_day' AND scope_key = ?"
  ).get(pass.passId);
  assert.equal(preCounter, undefined);

  const createRes = await handleCreateGuestObservation(
    new Request("https://ikimon.life/api/v1/guest/observations", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: `${GUEST_PASS_COOKIE_NAME}=${pass.rawToken}`,
      },
      body: JSON.stringify({
        destinationKind: "event",
        destinationId: "evt-1",
        taxonLabel: "カワセミ",
        photoCount: 6,
      }),
    }),
    env
  );
  assert.equal(createRes.status, 201);
  const { observationId } = await createRes.json() as { observationId: string };

  const jpegHeader = [0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46];
  const oversizeBytes = new Uint8Array(GUEST_PHOTO_MAX_BYTES + 1);
  oversizeBytes.set(jpegHeader, 0);
  const oversizeRes = await handleUploadGuestObservationPhoto(
    observationId,
    new Request(`https://ikimon.life/api/v1/guest/observations/${observationId}/photos`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: `${GUEST_PASS_COOKIE_NAME}=${pass.rawToken}`,
      },
      body: JSON.stringify({
        mimeType: "image/jpeg",
        filename: "too-big.jpg",
        base64Data: Buffer.from(oversizeBytes).toString("base64"),
      }),
    }),
    env
  );
  assert.equal(oversizeRes.status, 400);
  const oversizeJson = await oversizeRes.json() as { error: string };
  assert.equal(oversizeJson.error, "image_too_large");

  const exactLimitBytes = new Uint8Array(GUEST_PHOTO_MAX_BYTES);
  exactLimitBytes.set(jpegHeader, 0);
  const exactRes = await handleUploadGuestObservationPhoto(
    observationId,
    new Request(`https://ikimon.life/api/v1/guest/observations/${observationId}/photos`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: `${GUEST_PASS_COOKIE_NAME}=${pass.rawToken}`,
      },
      body: JSON.stringify({
        mimeType: "image/jpeg",
        filename: "exact-4mb.jpg",
        base64Data: Buffer.from(exactLimitBytes).toString("base64"),
      }),
    }),
    env
  );
  assert.equal(exactRes.status, 201);

  const smallJpeg = Buffer.from(jpegHeader).toString("base64");
  for (let i = 2; i <= 6; i++) {
    const res = await handleUploadGuestObservationPhoto(
      observationId,
      new Request(`https://ikimon.life/api/v1/guest/observations/${observationId}/photos`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: `${GUEST_PASS_COOKIE_NAME}=${pass.rawToken}`,
        },
        body: JSON.stringify({ mimeType: "image/jpeg", filename: `p${i}.jpg`, base64Data: smallJpeg }),
      }),
      env
    );
    assert.equal(res.status, 201);
  }

  const seventhRes = await handleUploadGuestObservationPhoto(
    observationId,
    new Request(`https://ikimon.life/api/v1/guest/observations/${observationId}/photos`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: `${GUEST_PASS_COOKIE_NAME}=${pass.rawToken}`,
      },
      body: JSON.stringify({ mimeType: "image/jpeg", filename: "p7.jpg", base64Data: smallJpeg }),
    }),
    env
  );
  assert.equal(seventhRes.status, 400);
  const seventhJson = await seventhRes.json() as { error: string };
  assert.equal(seventhJson.error, "photo_count_limit_exceeded");
});
