import assert from "node:assert/strict";
import test from "node:test";
import { migratedDb } from "./externalAggregation/sqliteDb.testkit";
import { loadRegionEventShelfV2 } from "./externalAggregation/regionShelf";
import { renderEventCardV2 } from "./externalAggregation/eventCardV2";
import { handleEventsPortalV2 } from "./eventsPortalV2";

const NOW = new Date("2026-12-10T03:00:00Z");
const START = "2027-01-10T09:00:00+09:00";
const END = "2027-01-10T12:00:00+09:00";

function seedEvents(sqlite: { exec(sql: string): void; prepare(sql: string): { run(...values: unknown[]): unknown } }) {
  sqlite.exec("INSERT INTO places (place_id,canonical_name,canonical_name_normalized,locality_label,place_kind,public_profile_status,municipality) VALUES ('zp-1','佐鳴湖公園','佐鳴湖公園','中央区','park','published','浜松市')");
  const event = sqlite.prepare(
    `INSERT INTO observation_event_sessions (
       session_id, event_code, title, organizer_user_id, started_at, ended_at, field_id, config_json,
       registration_deadline_at, event_status, rescheduled_started_at, rescheduled_ended_at
     ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`
  );
  event.run("zk-open", "ZK-201", "通常の観察会", "org", START, END, "zp-1", JSON.stringify({ capacity: 5 }), null, "scheduled", null, null);
  event.run("zk-cancel", "ZK-202", "中止の観察会", "org", START, END, "zp-1", "{}", "2026-12-05T00:00:00Z", "cancelled", null, null);
  event.run("zk-postpone", "ZK-203", "延期の観察会", "org", START, END, "zp-1", "{}", "2026-12-05T00:00:00Z", "postponed", "2027-02-14T09:00:00+09:00", "2027-02-14T12:00:00+09:00");
  event.run("zk-deadline", "ZK-204", "締切後の観察会", "org", START, END, "zp-1", "{}", "2026-12-05T00:00:00Z", "scheduled", null, null);
  event.run("zk-full", "ZK-205", "満員の観察会", "org", START, END, "zp-1", JSON.stringify({ capacity: 1 }), null, "scheduled", null, null);
  const participant = sqlite.prepare("INSERT INTO observation_event_participants (participant_id, session_id, user_id, role, status, party_size) VALUES (?,?,?,?,?,?)");
  participant.run("zkf-1", "zk-full", "u1", "participant", "registered", 1);
  participant.run("zko-org", "zk-open", "org", "organizer", "registered", 5);
}

test("region shelf derives zukan event state while external events keep no state", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  seedEvents(sqlite);
  const shelf = await loadRegionEventShelfV2(db, "浜松市", NOW);
  const byId = new Map(shelf.items.map((item) => [item.id, item]));
  assert.equal(byId.get("zk-open")?.event_state, "open");
  assert.equal(byId.get("zk-cancel")?.event_state, "cancelled");
  assert.equal(byId.get("zk-postpone")?.event_state, "postponed");
  assert.equal(byId.get("zk-deadline")?.event_state, "deadline");
  assert.equal(byId.get("zk-full")?.event_state, "full");

  const mapped = shelf.items.map((i) => ({
    id: i.id,
    kind: i.kind,
    title: i.title,
    starts_at: i.starts_at,
    ends_at: i.ends_at,
    all_day: i.all_day,
    venue_name: i.venue_name,
    source_name: i.source_name,
    fee_text: i.fee_text,
    apply_required: i.apply_required,
    capacity_text: i.capacity_text,
    event_state: i.event_state,
    tags: i.tags,
    photo_url: i.photo_url,
    href: `/ja/events/${i.id}/preview`,
  }));
  const shelfHtml = mapped.map((item) => renderEventCardV2("ja", item)).join("");
  assert.match(shelfHtml, /data-event-id="zk-cancel"[\s\S]*?data-event-state="cancelled"[\s\S]*?data-event-state-chip="cancelled">中止/);
  assert.match(shelfHtml, /data-event-id="zk-postpone"[\s\S]*?data-event-state="postponed"[\s\S]*?data-event-state-chip="postponed">延期/);
  assert.match(shelfHtml, /data-event-id="zk-deadline"[\s\S]*?data-event-state-chip="deadline">締切/);
  assert.match(shelfHtml, /data-event-id="zk-full"[\s\S]*?data-event-state-chip="full">定員到達/);
  const openCard = renderEventCardV2("ja", mapped.find((item) => item.id === "zk-open")!);
  assert.match(openCard, /ZUKANの観察会/);
  assert.doesNotMatch(openCard, /data-event-state-chip|data-event-state=/);

  const external = renderEventCardV2("ja", {
    id: "ext-1",
    kind: "ext_event",
    title: "外部行事",
    starts_at: START,
    ends_at: END,
    all_day: false,
    venue_name: "会場",
    source_name: "出典",
    fee_text: null,
    apply_required: null,
    capacity_text: null,
    event_state: "cancelled",
    tags: [],
    photo_url: null,
    href: "https://example.invalid",
  });
  assert.match(external, /外部の行事/);
  assert.doesNotMatch(external, /data-event-state|中止|Cancelled/);
});

test("events portal list shows restricted states for zukan events", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  seedEvents(sqlite);
  const response = await handleEventsPortalV2({
    method: "GET",
    url: new URL("https://zukan.earth/ja/community/events?view=all"),
    lang: "ja",
    session: null,
    db,
    deps: {},
    extDetail: false,
    isProduction: false,
    now: NOW,
  });
  assert.equal(response.status, 200);
  const html = await response.text();
  for (const [id, state, label] of [
    ["zk-cancel", "cancelled", "中止"],
    ["zk-postpone", "postponed", "延期"],
    ["zk-deadline", "deadline", "締切"],
    ["zk-full", "full", "定員到達"],
  ] as const) {
    const article = html.match(new RegExp(`<article class="ep-card"[^>]*data-event-id="${id}"[\\s\\S]*?</article>`))?.[0] ?? "";
    assert.match(article, new RegExp(`data-event-state="${state}"`), id);
    assert.match(article, new RegExp(`data-event-state-chip="${state}">${label}`), id);
  }
  const openArticle = html.match(/<article class="ep-card"[^>]*data-event-id="zk-open"[\s\S]*?<\/article>/)?.[0] ?? "";
  assert.match(openArticle, /ZUKANの行事・参加できます/);
  assert.doesNotMatch(openArticle, /data-event-state|data-event-state-chip/);
});
