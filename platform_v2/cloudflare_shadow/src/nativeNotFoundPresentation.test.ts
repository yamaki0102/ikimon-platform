import assert from "node:assert/strict";
import test from "node:test";
import publicPresentationEntry from "./publicPresentationEntry";

const paths = [
  { prefix: "", lang: "ja", title: "ページが見つかりません", top: "/ja/", map: "/ja/map", message: "指定されたページは表示できません。" },
  { prefix: "/ja", lang: "ja", title: "ページが見つかりません", top: "/ja/", map: "/ja/map", message: "指定されたページは表示できません。" },
  { prefix: "/en", lang: "en", title: "Page not found", top: "/en/", map: "/en/map", message: "The requested page cannot be shown." },
  { prefix: "/es", lang: "es", title: "Página no encontrada", top: "/es/", map: "/es/map", message: "La página solicitada no se puede mostrar." },
  { prefix: "/pt-br", lang: "pt-BR", title: "Página não encontrada", top: "/pt-br/", map: "/pt-br/map", message: "A página solicitada não pode ser exibida." },
] as const;

test("unknown public pages keep a branded, localized 404 at the final Worker entry", async () => {
  const effects = { db: 0, r2: 0 };
  const forbiddenNetwork = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error("external fetch forbidden in not-found fixture"); };
  const db = { prepare() { effects.db += 1; throw new Error("database access forbidden in not-found fixture"); } };
  const env = {
    ENVIRONMENT: "production",
    CORE_DB: db,
    OBS_DB: db,
    ASSET_BUCKET: {
      async get() { effects.r2 += 1; throw new Error("R2 access forbidden in not-found fixture"); },
      async put() { effects.r2 += 1; throw new Error("R2 access forbidden in not-found fixture"); },
      async delete() { effects.r2 += 1; throw new Error("R2 access forbidden in not-found fixture"); },
    },
  };

  try {
    for (const page of paths) {
      const path = `${page.prefix}/missing-native-page`;
      const response = await publicPresentationEntry.fetch(
        new Request(`https://zukan.earth${path}`),
        env,
        { waitUntil() {} },
      );
      const html = await response.text();
      const csp = response.headers.get("content-security-policy") ?? "";

      assert.equal(response.status, 404, path);
      assert.match(html, new RegExp(`<html lang="${page.lang}">`), path);
      assert.match(html, new RegExp(`<title>${page.title} - ZUKAN</title>`), path);
      assert.match(html, new RegExp(`href="${page.map}"`), path);
      assert.match(html, new RegExp(`href="${page.top}"`), path);
      assert.match(html, new RegExp(`>${page.message.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}<`), path);
      assert.match(html, /data-zukan-error="404"/, path);
      assert.doesNotMatch(html, /移動した可能性|公開されていないページ|may have moved|no longer public|存在/, path);
      assert.match(csp, /script-src[^;]*'nonce-[^']+'/u, path);
      assert.match(csp, /style-src[^;]*'unsafe-inline'/u, path);
      assert.match(csp, /frame-ancestors 'none'/u, path);
      assert.equal(response.headers.get("x-content-type-options"), "nosniff", path);
      assert.equal(response.headers.get("x-frame-options"), "SAMEORIGIN", path);

      const head = await publicPresentationEntry.fetch(
        new Request(`https://zukan.earth${path}`, { method: "HEAD" }),
        env,
        { waitUntil() {} },
      );
      assert.equal(head.status, 404, `HEAD ${path}`);
      assert.equal(await head.text(), "", `HEAD ${path} body must be empty`);
      const headCsp = head.headers.get("content-security-policy") ?? "";
      assert.match(headCsp, /script-src[^;]*'nonce-[^']+'/u, `HEAD ${path}`);
      assert.match(headCsp, /frame-ancestors 'none'/u, `HEAD ${path}`);
      assert.equal(head.headers.get("x-content-type-options"), "nosniff", `HEAD ${path}`);
      assert.equal(head.headers.get("x-frame-options"), "SAMEORIGIN", `HEAD ${path}`);
    }
    assert.deepEqual(effects, { db: 0, r2: 0 });
  } finally {
    globalThis.fetch = forbiddenNetwork;
  }
});
