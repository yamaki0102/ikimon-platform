import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import worker from "./index";
import {
  loadPlacePublicRecordCounts,
  loadPlacePublicRecordsAndPhotos,
  renderPlaceRecordsAndPhotosPage,
} from "./zukanPlaceRecordsAndPhotos";

function placeCountsDb() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(`
    CREATE TABLE observations (
      observation_id TEXT PRIMARY KEY,
      taxon_label TEXT,
      observed_at TEXT NOT NULL,
      visibility TEXT NOT NULL,
      emergency_hidden INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE readmodel_public_observations (
      observation_id TEXT PRIMARY KEY,
      asset_count INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE asset_ledger (
      asset_id TEXT PRIMARY KEY,
      observation_id TEXT,
      exif_scrub_state TEXT NOT NULL DEFAULT 'not_started'
    );
    CREATE TABLE record_place_memberships (
      membership_id TEXT PRIMARY KEY,
      record_id TEXT NOT NULL,
      place_id TEXT NOT NULL,
      membership_state TEXT NOT NULL DEFAULT 'candidate',
      public_precision TEXT NOT NULL DEFAULT 'place',
      removed_at TEXT
    );
  `);

  const observation = (
    id: string,
    observedAt: string,
    options: { visibility?: string; hidden?: number; inReadmodel?: boolean; assetCount?: number } = {}
  ) => {
    const visibility = options.visibility ?? "public";
    sqlite
      .prepare("INSERT INTO observations VALUES (?, ?, ?, ?, ?)")
      .run(id, `label_${id}`, observedAt, visibility, options.hidden ?? 0);
    if (visibility === "public" && options.inReadmodel !== false) {
      sqlite
        .prepare("INSERT INTO readmodel_public_observations VALUES (?, ?)")
        .run(id, options.assetCount ?? 0);
    }
  };

  const membership = (
    id: string,
    recordId: string,
    options: { state?: string; precision?: string; removedAt?: string | null; placeId?: string } = {}
  ) => {
    sqlite
      .prepare("INSERT INTO record_place_memberships VALUES (?, ?, ?, ?, ?, ?)")
      .run(
        id,
        recordId,
        options.placeId ?? "plc_1",
        options.state ?? "confirmed",
        options.precision ?? "place",
        options.removedAt ?? null
      );
  };

  const asset = (id: string, observationId: string, scrubState = "scrubbed") => {
    sqlite
      .prepare("INSERT INTO asset_ledger VALUES (?, ?, ?)")
      .run(id, observationId, scrubState);
  };

  observation("rec_a", "2026-01-05T00:00:00Z");
  observation("rec_b", "2026-01-04T00:00:00Z");
  observation("rec_c", "2026-01-03T00:00:00Z");
  observation("rec_d", "2026-01-03T00:00:00Z");
  observation("rec_e", "2026-01-01T00:00:00Z", { assetCount: -1 });
  observation("rec_candidate", "2025-12-30T00:00:00Z");
  observation("rec_area", "2025-12-29T00:00:00Z");
  observation("rec_removed", "2025-12-28T00:00:00Z");
  observation("rec_private", "2025-12-27T00:00:00Z", { visibility: "private" });
  observation("rec_not_readmodel", "2025-12-26T00:00:00Z", { inReadmodel: false });
  observation("rec_hidden", "2025-12-25T00:00:00Z", { hidden: 1 });

  for (const recordId of ["rec_a", "rec_b", "rec_c", "rec_d", "rec_e"]) {
    membership(`mem_${recordId}`, recordId);
  }
  membership("mem_candidate", "rec_candidate", { state: "candidate" });
  membership("mem_area", "rec_area", { precision: "area" });
  membership("mem_removed", "rec_removed", { removedAt: "2026-02-01T00:00:00Z" });
  membership("mem_private", "rec_private");
  membership("mem_not_readmodel", "rec_not_readmodel");
  membership("mem_hidden", "rec_hidden");
  membership("mem_other_place", "rec_a", { placeId: "plc_2" });

  asset("asset_a1", "rec_a");
  asset("asset_a2", "rec_a");
  asset("asset_b1", "rec_b");
  asset("asset_b_bad", "rec_b", "not_started");
  asset("asset_d1", "rec_d");
  asset("asset_d2", "rec_d");
  asset("asset_d3", "rec_d");
  asset("asset_e1", "rec_e");
  asset("asset_candidate", "rec_candidate");
  asset("asset_area", "rec_area");
  asset("asset_removed", "rec_removed");
  asset("asset_private", "rec_private");
  asset("asset_not_readmodel", "rec_not_readmodel");
  asset("asset_hidden", "rec_hidden");

  return {
    prepare(sql: string) {
      const stmt = sqlite.prepare(sql);
      return {
        bind(...values: unknown[]) {
          return {
            async first() {
              return (stmt.get(...(values as never[])) as never) ?? null;
            },
            async all() {
              return { results: stmt.all(...(values as never[])) as never[] };
            },
          };
        },
      };
    },
  };
}

test("loadPlacePublicRecordsAndPhotos queries only public observations for the place", async () => {
  let capturedSql = "";
  const fakeDb = {
    prepare(sql: string) {
      capturedSql = sql;
      return {
        bind() {
          return {
            async all() {
              return {
                results: [
                  {
                    observation_id: "obs_pub_1",
                    taxon_label: "アゲハ",
                    observed_at: "2026-11-20T09:00:00Z",
                    asset_id: "asset_1",
                  },
                ],
              };
            },
          };
        },
      };
    },
  };

  const data = await loadPlacePublicRecordsAndPhotos(fakeDb as any, "place_sanaru", 24);
  assert.match(capturedSql, /visibility\s*=\s*'public'/);
  assert.equal(data.records.length, 1);
  assert.equal(data.photos.length, 1);
  assert.equal(data.records[0]?.observationId, "obs_pub_1");
});

test("loadPlacePublicRecordCounts counts only public in-place records and scrubbed, non-withheld photos", async () => {
  const db = placeCountsDb();
  const counts = await loadPlacePublicRecordCounts(db as any, "plc_1");
  assert.deepEqual(counts, { records: 5, photos: 6 });

  const { records, photos } = await loadPlacePublicRecordsAndPhotos(db as any, "plc_1", 80);
  assert.deepEqual(
    records.map((record) => record.observationId),
    ["rec_a", "rec_b", "rec_d", "rec_c", "rec_e"]
  );
  assert.deepEqual(
    photos.map((photo) => photo.assetId),
    ["asset_a1", "asset_a2", "asset_b1", "asset_d1", "asset_d2", "asset_d3"]
  );
  assert.equal(counts.records, records.length);
  assert.equal(counts.photos, photos.length);

  const excluded = [
    "rec_candidate",
    "rec_area",
    "rec_removed",
    "rec_private",
    "rec_not_readmodel",
    "rec_hidden",
  ];
  for (const id of excluded) {
    assert.equal(records.some((record) => record.observationId === id), false);
  }
  assert.equal(photos.some((photo) => photo.assetId === "asset_b_bad"), false);
  assert.equal(photos.some((photo) => photo.assetId === "asset_e1"), false);
});

test("loadPlacePublicRecordsAndPhotos pages by record and reaches every record exactly once", async () => {
  const db = placeCountsDb();
  const counts = await loadPlacePublicRecordCounts(db as any, "plc_1");

  const pages = [];
  for (let offset = 0; offset < 10; offset += 2) {
    pages.push(await loadPlacePublicRecordsAndPhotos(db as any, "plc_1", 2, offset));
  }

  const pagedIds = pages.flatMap((page) => page.records.map((record) => record.observationId));
  assert.deepEqual(pagedIds, ["rec_a", "rec_b", "rec_d", "rec_c", "rec_e"]);
  assert.equal(new Set(pagedIds).size, pagedIds.length);
  assert.equal(pagedIds.length, counts.records);

  const pagedPhotos = pages.flatMap((page) => page.photos.map((photo) => photo.assetId));
  assert.deepEqual(pagedPhotos, [
    "asset_a1",
    "asset_a2",
    "asset_b1",
    "asset_d1",
    "asset_d2",
    "asset_d3",
  ]);
  assert.equal(new Set(pagedPhotos).size, pagedPhotos.length);
  assert.equal(pagedPhotos.length, counts.photos);

  assert.deepEqual(pages[0]?.records.map((record) => record.observationId), ["rec_a", "rec_b"]);
  assert.deepEqual(pages[0]?.photos.map((photo) => photo.assetId), ["asset_a1", "asset_a2", "asset_b1"]);
  assert.deepEqual(pages[1]?.records.map((record) => record.observationId), ["rec_d", "rec_c"]);
  assert.deepEqual(pages[2]?.records.map((record) => record.observationId), ["rec_e"]);
  assert.deepEqual(pages[2]?.photos, []);
});

test("loadPlacePublicRecordsAndPhotos keeps the default offset and limit rounding", async () => {
  const db = placeCountsDb();
  const withoutOffset = await loadPlacePublicRecordsAndPhotos(db as any, "plc_1", 2);
  const withZeroOffset = await loadPlacePublicRecordsAndPhotos(db as any, "plc_1", 2, 0);
  assert.deepEqual(withoutOffset, withZeroOffset);
  assert.deepEqual(withoutOffset.records.map((record) => record.observationId), ["rec_a", "rec_b"]);

  const flooredLimit = await loadPlacePublicRecordsAndPhotos(db as any, "plc_1", 0, -5);
  assert.deepEqual(flooredLimit.records.map((record) => record.observationId), ["rec_a"]);

  const cappedLimit = await loadPlacePublicRecordsAndPhotos(db as any, "plc_1", 500, 0);
  assert.equal(cappedLimit.records.length, 5);
});

test("renderPlaceRecordsAndPhotosPage renders E2 PC layout, E4 records list, and E5 photos grid", () => {
  const records = [
    {
      observationId: "obs_1",
      taxonName: "カワセミ",
      observedAt: "2026-11-20T09:00:00Z",
      photoAssetId: "asset_1",
    },
  ];
  const photos = [
    {
      observationId: "obs_1",
      assetId: "asset_1",
      taxonName: "カワセミ",
    },
  ];

  const recordsHtml = renderPlaceRecordsAndPhotosPage({
    placeId: "place_sanaru",
    placeName: "佐鳴湖公園",
    lang: "ja",
    tab: "records",
    authenticated: false,
    records,
    photos,
  });
  assert.match(recordsHtml, /data-place-view="e2-e4-e5"/);
  assert.match(recordsHtml, /カワセミ/);
  assert.match(recordsHtml, /href="\/ja\/places\/place_sanaru\/photos"/);
  assert.match(recordsHtml, /min-width:\s*960px/);

  const photosHtml = renderPlaceRecordsAndPhotosPage({
    placeId: "place_sanaru",
    placeName: "佐鳴湖公園",
    lang: "ja",
    tab: "photos",
    authenticated: false,
    records,
    photos,
  });
  assert.match(photosHtml, /data-place-tab="photos"/);
  assert.match(photosHtml, /\/thumb\/400\/asset_1/);
});

test("GET /ja/places/:id/records and /ja/places/:id/photos return 200 HTML", async () => {
  const fakeDb = {
    prepare() {
      return {
        bind() {
          return {
            async first() {
              return { place_id: "place_sanaru", canonical_name: "佐鳴湖公園", public_profile_status: "published" };
            },
            async all() {
              return { results: [] };
            },
          };
        },
      };
    },
  };

  const resRecords = await worker.fetch(
    new Request("https://shadow.test/ja/places/place_sanaru/records"),
    { OBS_DB: fakeDb } as any
  );
  assert.equal(resRecords.status, 200);
  assert.match(await resRecords.text(), /data-place-view="e2-e4-e5"/);

  const resPhotos = await worker.fetch(
    new Request("https://shadow.test/ja/places/place_sanaru/photos"),
    { OBS_DB: fakeDb } as any
  );
  assert.equal(resPhotos.status, 200);
  assert.match(await resPhotos.text(), /data-place-tab="photos"/);
});
