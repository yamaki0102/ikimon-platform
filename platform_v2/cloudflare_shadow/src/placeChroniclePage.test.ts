import { test } from "node:test";
import assert from "node:assert/strict";
import { renderPlaceChroniclePage } from "./placeChroniclePage.ts";

test("chronicle page: all rows, place back link, mark header, closes on the first discovery", () => {
  const html = renderPlaceChroniclePage({
    placeName: "連理の木の下で",
    placeHref: "/ja/places/plc_98aaae2aa4bd02fa",
    items: [
      { observedAt: "2026-12-09T00:00:00+09:00", title: "アシダカグモ科", href: "/ja/observations/r1", thumbUrl: null, kind: "unidentified", tags: [] },
      { observedAt: "2026-03-04T00:00:00+09:00", title: "ノゲシ属", href: "/ja/observations/r2", thumbUrl: null, kind: "organism", tags: ["第一発見"] },
    ],
  });
  assert.match(html, /zukan-symbol-v2\.svg/);
  assert.match(html, /連理の木の下での年代記/);
  assert.match(html, /href="\/ja\/places\/plc_98aaae2aa4bd02fa"/);
  assert.equal((html.match(/<a class="pv4-crow"/g) ?? []).length, 2);
  assert.ok(html.indexOf("アシダカグモ科") < html.indexOf("ノゲシ属"));
  assert.match(html, /第一発見/);
});
