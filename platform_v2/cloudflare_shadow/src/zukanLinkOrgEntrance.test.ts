import assert from "node:assert/strict";
import test from "node:test";
import { LINK_TARGETS_ENABLED, renderLinkChooserSheet, renderOrgLinkRequestFormPage } from "./zukanLinkFlow.js";
import type { TopLibraryGroup } from "./zukanTopPage.js";

const group: TopLibraryGroup = {
  groupKey: "2026-09-18:place-1",
  headerLabel: "9月18日 みなと川の土手",
  placeId: "place-1",
  placeName: "みなと川の土手",
  published: false,
  photos: [
    { observationId: "obs-1", photoUrl: null, observedAt: "2026-09-18T15:20:00Z" } as TopLibraryGroup["photos"][number],
  ],
};

test("org is an enabled link target and the chooser offers the org row", () => {
  assert.ok(LINK_TARGETS_ENABLED.includes("org"));
  const html = renderLinkChooserSheet({ lang: "ja", group, event: null });
  assert.match(html, /value="org"/);
  assert.match(html, /団体のページ/);
  assert.match(html, /団体のページに載せるには、許可がいります/);
});

test("the org request form posts the group reference and the org name to the org-request endpoint", () => {
  const html = renderOrgLinkRequestFormPage({ lang: "ja", group });
  assert.match(html, /data-zukan-link-org-form="j6-form"/);
  assert.match(html, /action="\/ja\/library\/link\/org-request"/);
  assert.match(html, /name="org"/);
  assert.match(html, /name="obs" value="obs-1"/);
  assert.match(html, /name="place" value="place-1"/);
  assert.match(html, /お願いを送ると、許可が出るまで写真は載りません/);
  assert.match(html, /お願いを送る/);
});
