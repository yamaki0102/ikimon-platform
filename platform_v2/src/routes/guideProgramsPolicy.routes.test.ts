import assert from "node:assert/strict";
import test from "node:test";
import { buildApp } from "../app.js";
import { __test__ as dbTest } from "../db.js";
import { configureGuideSpotLocationPolicyD1 } from "../services/guideSpotLocationPolicy.js";

function configureGuidePolicyD1(
  locationModes: Record<string, string>,
  outcome: "ok" | "http_error" | "throw" = "ok",
) {
  const calls: Array<{ url: string; authorization: string; params: string[] }> = [];
  configureGuideSpotLocationPolicyD1({
    accountId: "a".repeat(32),
    databaseId: "a6d64135-4420-47f7-b2fd-3155c0e0a3be",
    databaseName: "ikimon_shadow_observations_2026_06",
    apiToken: "test-policy-read-token-placeholder",
    requestTimeoutMs: 1_000,
    fetcher: async (input, init) => {
      const body = JSON.parse(String(init.body)) as { params?: string[] };
      const params = Array.isArray(body.params) ? body.params : [];
      calls.push({
        url: input,
        authorization: String((init.headers as Record<string, string>).Authorization ?? ""),
        params,
      });
      if (outcome === "throw") throw new Error("d1_unreachable");
      if (outcome === "http_error") {
        return new Response(JSON.stringify({ success: false, errors: [{ code: 7403 }] }), {
          status: 403,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(JSON.stringify({
        success: true,
        result: [{
          success: true,
          results: params
            .filter((placeId) => Object.prototype.hasOwnProperty.call(locationModes, placeId))
            .map((placeId) => ({ place_id: placeId, public_location_mode: locationModes[placeId] })),
        }],
      }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    },
  });
  return calls;
}

function setGuidePolicyPool(locationModes: Record<string, string>) {
  const requestedIds: string[][] = [];
  dbTest.setPool({
    query: async (sql: string, params?: unknown[]) => {
      if (sql.includes("FROM place_policies")) {
        const requested = Array.isArray(params?.[0]) ? params[0] as string[] : [];
        requestedIds.push(requested);
        return {
          rows: requested
            .filter((placeId) => Object.prototype.hasOwnProperty.call(locationModes, placeId))
            .map((placeId) => ({ place_id: placeId, public_location_mode: locationModes[placeId] })),
        };
      }
      if (sql.includes("FROM guide_programs")) return { rows: [] };
      if (sql.includes("FROM guide_unlocks")) return { rows: [] };
      throw new Error(`unexpected_query:${sql}`);
    },
  } as never);
  return requestedIds;
}

test("guide program HTML hides map link, tiles, pins, and coordinates when the place is not in place mode", async () => {
  const app = buildApp();
  const requested = setGuidePolicyPool({ plc_98aaae2aa4bd02fa: "hidden" });
  try {
    const response = await app.inject({
      method: "GET",
      url: "/guide-programs/aikan-renri-guide-relay?lang=ja",
      headers: { accept: "text/html" },
    });
    assert.equal(response.statusCode, 200);
    assert.match(response.body, /連理の木 自然共生ガイドリレー/);
    assert.match(response.body, /Cafe &amp; Restaurant LENRIと連理の木/);
    assert.doesNotMatch(response.body, /34\.81435|137\.7327/);
    assert.doesNotMatch(response.body, /data-guide-program-map-preview|data-guide-static-tile|class="guide-program-map-pin"|lat=/);
    assert.deepEqual(requested.at(-1), ["plc_98aaae2aa4bd02fa"]);
  } finally {
    dbTest.setPool(null);
    await app.close();
  }
});

test("guide program HTML hides coordinates when the place has no policy row", async () => {
  const app = buildApp();
  setGuidePolicyPool({});
  try {
    const response = await app.inject({
      method: "GET",
      url: "/guide-programs/aikan-renri-guide-relay?lang=ja",
      headers: { accept: "text/html" },
    });
    assert.equal(response.statusCode, 200);
    assert.match(response.body, /Cafe &amp; Restaurant LENRIと連理の木/);
    assert.doesNotMatch(response.body, /34\.81435|137\.7327|data-guide-program-map-preview|lat=/);
  } finally {
    dbTest.setPool(null);
    await app.close();
  }
});

test("guide program HTML keeps place-mode coordinates and map previews", async () => {
  const app = buildApp();
  setGuidePolicyPool({ plc_98aaae2aa4bd02fa: "place" });
  try {
    const response = await app.inject({
      method: "GET",
      url: "/guide-programs/aikan-renri-guide-relay?lang=ja",
      headers: { accept: "text/html" },
    });
    assert.equal(response.statusCode, 200);
    assert.match(response.body, /data-guide-program-map-preview="static-gsi"/);
    assert.match(response.body, /data-guide-static-tile="true"/);
    assert.match(response.body, /class="guide-program-map-pin"/);
    assert.match(response.body, /lat=34\.814350/);
    assert.match(response.body, /lng=137\.732700/);
  } finally {
    dbTest.setPool(null);
    await app.close();
  }
});

test("guide program HTML keeps place names but omits coordinates for hidden, area, and place-less spots", async () => {
  const app = buildApp();
  setGuidePolicyPool({
    plc_63feda2dc103f6a8: "place",
    plc_7cbde98c5eee3e24: "hidden",
    plc_2bed946617d0d889: "hidden",
    plc_b197708d4fe398c8: "place",
    plc_535f4fecdca5e20d: "area",
  });
  try {
    const response = await app.inject({
      method: "GET",
      url: "/guide-programs/hamamatsu-heritage-guide-relay?lang=ja",
      headers: { accept: "text/html" },
    });
    assert.equal(response.statusCode, 200);
    for (const title of [
      "蜆塚遺跡",
      "中村家住宅",
      "旧舞坂脇本陣",
      "浜松城跡",
      "龍潭寺庭園",
      "摩訶耶寺庭園",
      "初山宝林寺",
      "浜松地域遺産認定制度",
    ]) {
      assert.ok(response.body.includes(title), title);
    }
    assert.match(response.body, /data-guide-program-map-preview="static-gsi"/);
    assert.doesNotMatch(
      response.body,
      /34\.6974944|137\.6336934|34\.68472|137\.6087012|34\.7117306|137\.7249641|34\.8176672|137\.5568322|34\.8170097|137\.6917906|34\.710834|137\.726126/,
    );
  } finally {
    dbTest.setPool(null);
    await app.close();
  }
});

test("guide program HTML hides coordinates when the place policy query throws", async () => {
  const app = buildApp();
  dbTest.setPool({
    query: async () => {
      throw new Error("place_policies_unavailable");
    },
  } as never);
  try {
    const response = await app.inject({
      method: "GET",
      url: "/guide-programs/aikan-renri-guide-relay?lang=ja",
      headers: { accept: "text/html" },
    });
    assert.equal(response.statusCode, 200);
    assert.match(response.body, /連理の木 自然共生ガイドリレー/);
    assert.match(response.body, /Cafe &amp; Restaurant LENRIと連理の木/);
    assert.doesNotMatch(response.body, /34\.81435|137\.7327/);
    assert.doesNotMatch(response.body, /data-guide-program-map-preview|data-guide-static-tile|class="guide-program-map-pin"|lat=/);
  } finally {
    dbTest.setPool(null);
    await app.close();
  }
});

test("guide program HTML hides coordinates when no database or policy source is configured", async () => {
  const app = buildApp();
  const previousDatabaseUrl = process.env.DATABASE_URL;
  delete process.env.DATABASE_URL;
  dbTest.setPool(null);
  configureGuideSpotLocationPolicyD1(null);
  try {
    const response = await app.inject({
      method: "GET",
      url: "/guide-programs/aikan-renri-guide-relay?lang=ja",
      headers: { accept: "text/html" },
    });
    assert.equal(response.statusCode, 200);
    assert.match(response.body, /Cafe &amp; Restaurant LENRIと連理の木/);
    assert.doesNotMatch(response.body, /34\.81435|137\.7327|data-guide-program-map-preview|lat=/);
  } finally {
    if (previousDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previousDatabaseUrl;
    dbTest.setPool(null);
    await app.close();
  }
});

test("guide program HTML keeps place-mode coordinates through the read-only D1 policy API without a database connection", async () => {
  const app = buildApp();
  const previousDatabaseUrl = process.env.DATABASE_URL;
  delete process.env.DATABASE_URL;
  dbTest.setPool(null);
  const calls = configureGuidePolicyD1({ plc_98aaae2aa4bd02fa: "place" });
  try {
    const response = await app.inject({
      method: "GET",
      url: "/guide-programs/aikan-renri-guide-relay?lang=ja",
      headers: { accept: "text/html" },
    });
    assert.equal(response.statusCode, 200);
    assert.match(response.body, /data-guide-program-map-preview="static-gsi"/);
    assert.match(response.body, /data-guide-static-tile="true"/);
    assert.match(response.body, /class="guide-program-map-pin"/);
    assert.match(response.body, /lat=34\.814350/);
    assert.match(response.body, /lng=137\.732700/);
    assert.equal(calls.length, 1);
    assert.equal(
      calls[0]?.url,
      `https://api.cloudflare.com/client/v4/accounts/${"a".repeat(32)}/d1/database/a6d64135-4420-47f7-b2fd-3155c0e0a3be/query`,
    );
    assert.equal(calls[0]?.authorization, "Bearer test-policy-read-token-placeholder");
    assert.deepEqual(calls[0]?.params, ["plc_98aaae2aa4bd02fa"]);
  } finally {
    configureGuideSpotLocationPolicyD1(null);
    if (previousDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previousDatabaseUrl;
    dbTest.setPool(null);
    await app.close();
  }
});

test("guide program HTML omits non-place and place-less coordinates through the read-only D1 policy API", async () => {
  const app = buildApp();
  const previousDatabaseUrl = process.env.DATABASE_URL;
  delete process.env.DATABASE_URL;
  dbTest.setPool(null);
  const calls = configureGuidePolicyD1({
    plc_63feda2dc103f6a8: "place",
    plc_7cbde98c5eee3e24: "hidden",
    plc_2bed946617d0d889: "hidden",
    plc_b197708d4fe398c8: "place",
    plc_535f4fecdca5e20d: "area",
  });
  try {
    const response = await app.inject({
      method: "GET",
      url: "/guide-programs/hamamatsu-heritage-guide-relay?lang=ja",
      headers: { accept: "text/html" },
    });
    assert.equal(response.statusCode, 200);
    for (const title of [
      "蜆塚遺跡",
      "中村家住宅",
      "旧舞坂脇本陣",
      "浜松城跡",
      "龍潭寺庭園",
      "摩訶耶寺庭園",
      "初山宝林寺",
      "浜松地域遺産認定制度",
    ]) {
      assert.ok(response.body.includes(title), title);
    }
    assert.match(response.body, /data-guide-program-map-preview="static-gsi"/);
    assert.doesNotMatch(
      response.body,
      /34\.6974944|137\.6336934|34\.68472|137\.6087012|34\.7117306|137\.7249641|34\.8176672|137\.5568322|34\.8170097|137\.6917906|34\.710834|137\.726126/,
    );
    assert.equal(calls.length, 1);
    assert.deepEqual(
      [...(calls[0]?.params ?? [])].sort(),
      [
        "plc_2bed946617d0d889",
        "plc_535f4fecdca5e20d",
        "plc_63feda2dc103f6a8",
        "plc_7cbde98c5eee3e24",
        "plc_b197708d4fe398c8",
      ].sort(),
    );
    assert.ok(!(calls[0]?.params ?? []).includes("plc_49c15b8c1716b7be"));
  } finally {
    configureGuideSpotLocationPolicyD1(null);
    if (previousDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previousDatabaseUrl;
    dbTest.setPool(null);
    await app.close();
  }
});

test("guide program HTML fails closed when the read-only D1 policy API rejects or is unreachable", async () => {
  for (const outcome of ["http_error", "throw"] as const) {
    const app = buildApp();
    const previousDatabaseUrl = process.env.DATABASE_URL;
    delete process.env.DATABASE_URL;
    dbTest.setPool(null);
    configureGuidePolicyD1({ plc_98aaae2aa4bd02fa: "place" }, outcome);
    try {
      const response = await app.inject({
        method: "GET",
        url: "/guide-programs/aikan-renri-guide-relay?lang=ja",
        headers: { accept: "text/html" },
      });
      assert.equal(response.statusCode, 200);
      assert.match(response.body, /Cafe &amp; Restaurant LENRIと連理の木/);
      assert.doesNotMatch(response.body, /34\.81435|137\.7327|data-guide-program-map-preview|lat=/);
    } finally {
      configureGuideSpotLocationPolicyD1(null);
      if (previousDatabaseUrl === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = previousDatabaseUrl;
      dbTest.setPool(null);
      await app.close();
    }
  }
});
