import assert from "node:assert/strict";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { renderPlaceMembershipReviewPage } from "./placeMembershipReviewPage";

class Element {
  children: Element[] = [];
  listeners = new Map<string, () => unknown>();
  textContent = "";
  disabled = false;
  href = "";

  constructor(readonly tag: string) {}

  append(...children: Element[]) { this.children.push(...children); }
  replaceChildren(...children: Element[]) { this.children = children; }
  setAttribute() {}
  focus() {}
  addEventListener(event: string, listener: () => unknown) { this.listeners.set(event, listener); }

  find(tag: string): Element[] {
    return [...(this.tag === tag ? [this] : []), ...this.children.flatMap(child => child.find(tag))];
  }

  get text(): string {
    return [this.textContent, ...this.children.map(child => child.text)].join(" ").trim();
  }
}

const candidate = {
  membershipId: "row/1",
  recordName: null,
  observedAt: null,
  recorderName: null,
  thumbnailUrl: null,
  basis: "boundary_containment",
  membershipState: "candidate",
  reviewedState: "unreviewed",
  reviewedBy: "hidden-user-id",
  reviewedAt: null,
  ambiguous: false,
};

const api = "/api/v1/places/place%2Fone/membership-candidates";
const result = (candidates: object[]) => Response.json({ ok: true, candidates });

async function browser(fetch: (path: string, options?: RequestInit) => Response | Promise<Response>, lang: "ja" | "en" = "ja") {
  const html = renderPlaceMembershipReviewPage("place/one", lang);
  const script = html.match(/<script>([\s\S]*?)<\/script>/)?.[1];
  assert.ok(script);
  const nodes = { candidates: new Element("ul"), "list-status": new Element("div"), notice: new Element("div") };
  await runInNewContext(script, {
    document: {
      documentElement: { lang },
      getElementById: (id: keyof typeof nodes) => nodes[id],
      createElement: (tag: string) => new Element(tag),
    },
    fetch,
  });
  return { html, list: nodes.candidates, status: nodes["list-status"], notice: nodes.notice };
}

test("distinguishes named, unidentified, and private records and omits reviewer identity", async () => {
  const { list } = await browser(() => result([
    { ...candidate, recordName: "<b>カワセミ</b>", thumbnailUrl: "/image" },
    { ...candidate, observedAt: "2026-11-30", recorderName: "記録者" },
    candidate,
  ]));
  assert.deepEqual(list.find("h2").map(node => node.textContent), ["<b>カワセミ</b>", "未同定", "非公開の記録"]);
  assert.equal(list.find("img").length, 1);
  assert.equal(list.find("time").length, 1);
  assert.match(list.children[1]!.text, /記録者/);
  assert.match(list.children[2]!.text, /場所の形の中に入っています/);
  assert.doesNotMatch(list.children[2]!.text, /記録者|2026/);
  assert.doesNotMatch(list.text, /hidden-user-id/);
});

test("offers actions only for unreviewed rows and explains ambiguity before promotion", async () => {
  const { list } = await browser(() => result([
    { ...candidate, ambiguous: true, otherCandidatePlaces: [{ placeId: "other", name: "隣の公園" }] },
    { ...candidate, reviewedState: "approved", membershipState: "confirmed", reviewedAt: "2026-11-30T01:00:00Z" },
    { ...candidate, reviewedState: "rejected" },
  ]));
  const [pending, confirmed, rejected] = list.children;
  assert.deepEqual(pending!.find("button").map(node => node.text), ["この場所の記録にする", "この場所ではない"]);
  assert.match(pending!.text, /あいまい.*隣の公園.*審査待ち.*ほかの場所の候補は下がります/);
  assert.equal(confirmed!.find("time").length, 1);
  assert.match(confirmed!.text, /この場所の記録です/);
  assert.match(rejected!.text, /この場所ではない（却下済み）/);
  assert.equal(confirmed!.find("button").length + rejected!.find("button").length, 0);
});

test("renders the empty state and localized shell", async () => {
  const ja = await browser(path => {
    assert.equal(path, api);
    return result([]);
  });
  assert.equal(ja.status.text, "審査待ちの候補はありません");
  const en = await browser(() => result([]), "en");
  assert.match(en.html, /<h1>Review place membership candidates<\/h1>/);
  assert.match(en.html, /href="\/en\/places\/place%2Fone"/);
  assert.equal(en.status.text, "No candidates are awaiting review");
});

test("distinguishes unauthenticated and forbidden responses", async () => {
  const unauthenticated = await browser(() => new Response(null, { status: 401 }));
  assert.match(unauthenticated.status.text, /ログインが必要です/);
  assert.equal(unauthenticated.status.find("a")[0]?.href, "/ja/login?redirect=%2Fja%2Fplaces%2Fplace%252Fone%2Fcandidates");
  const forbidden = await browser(() => new Response(null, { status: 403 }));
  assert.equal(forbidden.status.text, "この場所の管理者だけが見られます");
  assert.equal(forbidden.status.find("a").length, 0);
});

test("disables the row during promotion, announces demotion before reloading, and reads back the result", async () => {
  let finish!: (response: Response) => void;
  const post = new Promise<Response>(resolve => { finish = resolve; });
  let reads = 0;
  const view = await browser((path, options) => {
    if (options?.method === "POST") {
      assert.equal(path, api + "/row%2F1/promote");
      return post;
    }
    if (++reads === 1) return result([candidate]);
    assert.equal(view.notice.text, "ほかの場所の候補は下がりました");
    return result([{ ...candidate, reviewedState: "approved", membershipState: "confirmed" }]);
  });
  const [promote, reject] = view.list.find("button");
  const sent = promote!.listeners.get("click")!();
  assert.ok(promote!.disabled && reject!.disabled);
  assert.equal(promote!.text, "送っています…");
  finish(Response.json({ ok: true, state: "confirmed", demotedCount: 1 }));
  await sent;
  assert.equal(reads, 2);
  assert.match(view.list.text, /この場所の記録です/);
});

test("retries a failed rejection and reloads the list after a conflict", async () => {
  let posts = 0;
  let reads = 0;
  const view = await browser((path, options) => {
    if (options?.method === "POST") {
      assert.equal(path, api + "/row%2F1/reject");
      return new Response(null, { status: ++posts === 1 ? 500 : 409 });
    }
    return result(++reads === 1 ? [candidate] : [{ ...candidate, reviewedState: "rejected" }]);
  });
  const [promote, reject] = view.list.find("button");
  await reject!.listeners.get("click")!();
  assert.ok(!promote!.disabled && !reject!.disabled);
  assert.match(view.list.text, /できませんでした。もう一度お試しください/);
  await reject!.listeners.get("click")!();
  assert.equal(view.notice.text, "状態が変わっていました。一覧を取り直します");
  assert.match(view.list.text, /この場所ではない（却下済み）/);
  assert.equal(reads, 2);
});

test("serves a data-free shell on the Japanese and English Worker routes", async () => {
  const { worker } = await import("./index");
  const env = { ENVIRONMENT: "production" } as Parameters<typeof worker.fetch>[1];
  for (const lang of ["ja", "en"]) {
    const response = await worker.fetch(new Request("https://zukan.earth/" + lang + "/places/place%2Fone/candidates"), env);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("cache-control") ?? "", /no-store/);
    const nonce = response.headers.get("content-security-policy")?.match(/'nonce-([^']+)'/)?.[1];
    assert.ok(nonce);
    const body = await response.text();
    assert.ok(body.includes('<html lang="' + lang + '">'));
    assert.ok(body.includes('<script nonce="' + nonce + '">'));
    assert.ok(body.includes(api));
  }
});
