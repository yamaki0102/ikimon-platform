import assert from "node:assert/strict";
import test from "node:test";
import { loadFourBeats, loadPlaceSensitiveFlag, type FourBeatsDb } from "./fourBeats";

type Row = Record<string, unknown>;
function fakeDb(tables: { observations?: Row[]; memberships?: Row[]; places?: Row[]; readmodel?: Row[]; flags?: Row[]; releases?: Row[]; pii?: Row[]; gateError?: boolean }): FourBeatsDb {
  const stmt = (sql: string) => {
    let binds: unknown[] = [];
    const s = {
      bind(...v: unknown[]) { binds = v; return s; },
      async first<T>() {
        if (sql.includes("FROM observations")) return (tables.observations ?? []).find((r) => r.observation_id === binds[0]) ?? null as T;
        if (sql.includes("record_place_memberships m JOIN places")) {
          const m = (tables.memberships ?? []).filter((r) => r.record_id === binds[0] && !r.removed_at)
            .sort((a, b) => (a.membership_state === "confirmed" ? 0 : 1) - (b.membership_state === "confirmed" ? 0 : 1))[0];
          if (!m) return null as T;
          const p = (tables.places ?? []).find((x) => x.place_id === m.place_id);
          return (p ? { place_id: m.place_id, name: p.canonical_name } : null) as T;
        }
        if (sql.includes("place_sensitive_flags")) return (tables.flags ?? []).find((r) => r.place_id === binds[0]) ?? null as T;
        if (sql.includes("photo_pii_flags")) return ((tables.pii ?? []).some((r) => r.record_id === binds[0]) ? { hit: 1 } : null) as T;
        return null as T;
      },
      async all<T>() {
        if (sql.includes("JOIN readmodel_public_observations")) {
          const rows = (tables.memberships ?? []).filter((r) => r.place_id === binds[0] && r.membership_state === "confirmed" && !r.removed_at && r.record_id !== binds[1])
            .map((m) => {
              const r = (tables.readmodel ?? []).find((x) => x.observation_id === m.record_id);
              return r ? { record_id: m.record_id, observed_at: r.observed_at, taxon_label: r.taxon_label } : null;
            }).filter(Boolean)
            .sort((a, b) => String(b!.observed_at).localeCompare(String(a!.observed_at)));
          return { results: rows as T[] };
        }
        if (sql.includes("photo_finding_question_releases")) { if (tables.gateError) throw new Error("simulated_gate_failure"); return { results: (tables.releases ?? []) as T[] }; }
        return { results: [] as T[] };
      },
    };
    return s;
  };
  return { prepare: (sql: string) => stmt(sql) } as unknown as FourBeatsDb;
}
const bucketWith = (obj: unknown) => ({ get: async (_key: string) => (obj === null ? null : { text: async () => JSON.stringify(obj) }) });

test("beats assemble: place, last-year beat2, timeline, beat3 from findings", async () => {
  const db = fakeDb({
    observations: [{ observation_id: "obs1", owner_user_id: "u1", observed_at: "2026-06-12" }],
    memberships: [
      { record_id: "obs1", place_id: "plc1", membership_state: "confirmed", removed_at: null },
      { record_id: "old1", place_id: "plc1", membership_state: "confirmed", removed_at: null },
      { record_id: "old2", place_id: "plc1", membership_state: "confirmed", removed_at: null },
    ],
    places: [{ place_id: "plc1", canonical_name: "連理の木の下で" }],
    readmodel: [
      { observation_id: "old1", observed_at: "2025-06-20", taxon_label: "カタバミ" },
      { observation_id: "old2", observed_at: "2024-03-01", taxon_label: null },
    ],
    releases: [{ question_id: "Q09" }],
  });
  const beats = await loadFourBeats(db, bucketWith({ version: "scene-findings/v1", at: "x", photoKind: "wide", adopted: [{ q: "q09", value: null, p: 0.9 }], beat: { q: "q09", text: "石垣も写っています。" } }), "obs1", "u1");
  assert.ok(beats);
  assert.equal(beats.placeName, "連理の木の下で");
  assert.ok(beats.beat2?.text.includes("去年の今ごろ"));
  assert.ok(beats.beat2?.text.includes("カタバミ"));
  assert.equal(beats.beat3?.text, "石垣や石積みも写っています。積み方や苔の付き方が見どころです。");
  assert.deepEqual(beats.timeline?.years, [{ year: 2024, count: 1 }, { year: 2025, count: 1 }, { year: 2026, count: 1 }]);
  assert.ok(beats.pastRecordHref?.includes("old1"));
});

test("owner mismatch returns null; no place degrades beats", async () => {
  const db = fakeDb({ observations: [{ observation_id: "obs1", owner_user_id: "u1", observed_at: "2026-06-12" }] });
  assert.equal(await loadFourBeats(db, bucketWith(null), "obs1", "someone-else"), null);
  const beats = await loadFourBeats(db, bucketWith(null), "obs1", "u1");
  assert.ok(beats);
  assert.equal(beats.placeId, null);
  assert.equal(beats.beat2, null);
  assert.equal(beats.timeline, null);
  assert.equal(beats.beat3Pending, true);
});

test("sensitive flag read", async () => {
  const db = fakeDb({ flags: [{ place_id: "plc9", has_sensitive_taxon: 1, latest_confirmed_at: "2026-12-01" }] });
  assert.deepEqual(await loadPlaceSensitiveFlag(db, "plc9"), { hasSensitive: true, latestConfirmedAt: "2026-12-01" });
  assert.deepEqual(await loadPlaceSensitiveFlag(db, "plcX"), { hasSensitive: false, latestConfirmedAt: null });
});

const findingsWith = (adopted: unknown[], beat: unknown) => ({ version: "scene-findings/v1", at: "x", photoKind: "wide", adopted, beat });
const baseTables = { observations: [{ observation_id: "obs1", owner_user_id: "u1", observed_at: "2026-06-12" }] };

test("beat3 is suppressed when the stored beat comes from a held question", async () => {
  const db = fakeDb({ ...baseTables, releases: [{ question_id: "Q09" }] });
  const beats = await loadFourBeats(db, bucketWith(findingsWith([{ q: "q02", value: null, p: 0.95 }], { q: "q02", text: "紅葉や黄葉が写っています。色づきの進み具合が見どころです。" })), "obs1", "u1");
  assert.ok(beats);
  assert.equal(beats.beat3, null);
  assert.equal(beats.beat3Pending, false);
});

test("beat3 is re-picked from adopted findings when the stored beat is held but a released finding exists", async () => {
  const db = fakeDb({ ...baseTables, releases: [{ question_id: "Q01" }] });
  const beats = await loadFourBeats(db, bucketWith(findingsWith([{ q: "q02", value: null, p: 0.95 }, { q: "q01", value: null, p: 0.9 }], { q: "q02", text: "紅葉や黄葉が写っています。色づきの進み具合が見どころです。" })), "obs1", "u1");
  assert.ok(beats);
  assert.equal(beats.beat3?.text, "主役のほかに、花を咲かせている植物も写っています。");
});

test("beat3 is suppressed while a personal-info flag for the record is pending", async () => {
  const db = fakeDb({ ...baseTables, releases: [{ question_id: "Q01" }], pii: [{ record_id: "obs1" }] });
  const beats = await loadFourBeats(db, bucketWith(findingsWith([{ q: "q01", value: null, p: 0.9 }], { q: "q01", text: "主役のほかに、花を咲かせている植物も写っています。" })), "obs1", "u1");
  assert.ok(beats);
  assert.equal(beats.beat3, null);
});

test("beat3 is suppressed when no question is released", async () => {
  const db = fakeDb({ ...baseTables, releases: [] });
  const beats = await loadFourBeats(db, bucketWith(findingsWith([{ q: "q01", value: null, p: 0.9 }], { q: "q01", text: "主役のほかに、花を咲かせている植物も写っています。" })), "obs1", "u1");
  assert.ok(beats);
  assert.equal(beats.beat3, null);
});

test("beat3 fails closed when the release gate query errors", async () => {
  const db = fakeDb({ ...baseTables, releases: [{ question_id: "Q01" }], gateError: true });
  const beats = await loadFourBeats(db, bucketWith(findingsWith([{ q: "q01", value: null, p: 0.9 }], { q: "q01", text: "x" })), "obs1", "u1");
  assert.ok(beats);
  assert.equal(beats.beat3, null);
  assert.equal(beats.beat3Pending, false);
});
