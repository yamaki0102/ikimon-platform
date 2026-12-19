import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { renderPlaceFactsHtml } from "./placeFacts";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import type { ObservationFirstRecordDetail } from "./cloudflareObservationReadModel";
import type { OwnerPublicationReturn } from "../../src/services/publicationSyndication";
import { isObservationDetectionEvidence, renderObservationFirstRecordDetailHtml, resolveObservationFirstDetectionState } from "./observationFirstRecordDetailHtml";
import worker, { resolveLiveSignboardTitle, resolveLiveSignboardTitleReadOnly } from "./index";
import { sha256Hex, textToArrayBuffer } from "./core/http";
import { OBSERVATION_PHOTO_MAX_BYTES } from "./observationPhotoLimits";
import { publicObservationAiFeedback } from "./publicObservationAiPresentation";
import { recordsDiscoveryDetailHref } from "./recordsDiscoveryContext";
import { zukanNavRouterScriptHtml } from "./zukanNavRouter";

const detail: ObservationFirstRecordDetail = {
  schema: "ikimon.observation-first-record-detail/v1",
  recordId: "visit-ui-contract",
  owner: true,
  visibility: "public",
  observationCount: 2,
  proposalPolicy: { identification: true, media: true, disabledReason: null },
  observations: [
    {
      observationId: "obs-owner",
      state: "active",
      subjectType: "organism",
      subjectLabel: "アゲハチョウ<script>alert(1)</script>",
      assertionStatus: "human_asserted",
      verificationStatus: "owner_confirmed",
      acceptedIdentification: null,
      communityIdentifications: [{ claimId: "claim-community", actorType: "community_member", proposedName: "ナミアゲハ", proposedScientificName: "Papilio xuthus", proposedRank: "species", stance: "support", accepted: false }],
      aiSuggestions: [{ suggestionId: "ai-1", proposedName: "ナミアゲハ", proposedScientificName: null, proposedRank: null, visualEvidence: ["後ろの翅に尾のような突起があります"], shootingAdvice: ["翅の表側も写すと比べやすくなります"], provisional: true }],
      media: [{ mediaId: "asset-1", mediaKind: "photo", displayOrder: 0 }],
      provenance: { owner: true, ai: true, community: false, curator: false, imported: true },
    },
    {
      observationId: "obs-group",
      state: "excluded",
      subjectType: "group",
      subjectLabel: "複数の生きもの",
      assertionStatus: "human_asserted",
      verificationStatus: "unverified",
      acceptedIdentification: null,
      communityIdentifications: [],
      aiSuggestions: [],
      media: [],
      provenance: { owner: true, ai: false, community: false, curator: false, imported: false },
    },
  ],
  privacy: { exactLocationExposed: false, publicLocationLabel: "位置情報は公開範囲に合わせて保護されています" },
};

test("detection presentation is derived only from durable assessment facts", () => {
  assert.equal(resolveObservationFirstDetectionState(1, null, null), "detected");
  assert.equal(resolveObservationFirstDetectionState(1, "completed_no_candidate", "completed"), "not_detected");
  assert.equal(resolveObservationFirstDetectionState(1, "completed_not_assessable", "completed"), "not_assessable");
  assert.equal(resolveObservationFirstDetectionState(0, "completed_no_candidate", "completed"), "not_detected");
  assert.equal(resolveObservationFirstDetectionState(0, "completed_not_assessable", "completed"), "not_assessable");
  assert.equal(resolveObservationFirstDetectionState(0, null, "failed"), "not_assessable");
  assert.equal(resolveObservationFirstDetectionState(0, null, "pending"), null);
  assert.equal(resolveObservationFirstDetectionState(0, null, null), null);
});

test("authenticated detail can carry the private Saved control without changing record meaning", () => {
  const rendered = renderObservationFirstRecordDetailHtml({ ...detail, owner: false }, {
    title: "庭の観察",
    observedLabel: "2026年7月22日 18:00",
    note: null,
    media: [],
    actionNonce: "nonce-saved",
    viewerAuthenticated: true,
    savedControlHtml: '<button data-zukan-save aria-pressed="false"><span>保存</span></button>',
    savedScriptHtml: '<script>window.savedContinuityFixture = true;</script>',
  });
  assert.match(rendered, /data-zukan-save/);
  assert.match(rendered, /savedContinuityFixture/);
  assert.doesNotMatch(rendered, /予約|応募|参加の申込み/);
});

test("navRouterHtml emits data-zk-nav-router exactly once for both owner and non-owner while keeping savedScriptHtml non-owner only", () => {
  const navRouterHtml = zukanNavRouterScriptHtml("nonce-nav");
  for (const owner of [true, false]) {
    const rendered = renderObservationFirstRecordDetailHtml({ ...detail, owner }, {
      title: "庭の観察",
      observedLabel: "2026年7月22日 18:00",
      note: null,
      media: [],
      actionNonce: "nonce-nav",
      viewerAuthenticated: true,
      savedControlHtml: '<button data-zukan-save aria-pressed="false"><span>保存</span></button>',
      savedScriptHtml: '<script>window.savedContinuityFixture = true;</script>',
      navRouterHtml,
    });
    assert.equal((rendered.match(/<script data-zk-nav-router/g) ?? []).length, 1, `owner=${owner}`);
    assert.equal(rendered.includes("savedContinuityFixture"), !owner, `savedScriptHtml owner=${owner}`);
  }
});

test("anonymous proposal sign-in returns to the same language, record and bounded discovery context", () => {
  const context = { view: "public" as const, query: '浜松 & café + "記録"' };
  for (const lang of ["ja", "en", "es", "pt-br"] as const) {
    const rendered = renderObservationFirstRecordDetailHtml({ ...detail, owner: false }, {
      lang, title: "庭の観察", observedLabel: "2026-10-01", note: null, media: [],
      actionNonce: "proposal-return", viewerAuthenticated: false, recordsDiscoveryContext: context,
    });
    const href = rendered.match(/class="of-login-proposal" href="([^"]+)"/)![1]!.replaceAll("&amp;", "&");
    const login = new URL(href, "https://zukan.earth");
    assert.equal(login.pathname, `/${lang}/login`);
    assert.equal(login.searchParams.get("redirect"), recordsDiscoveryDetailHref(detail.recordId, lang, context));
    assert.doesNotMatch(rendered.match(/href="(mailto:[^"]+)"/)![1]!, /records_view|records_q/u);
  }
});

test("generic imported placeholders do not override a durable no-biota result", () => {
  const placeholder: ObservationFirstRecordDetail["observations"][number] = {
    observationId: "placeholder",
    state: "active",
    subjectType: "unknown_subject",
    subjectLabel: "写っているもの",
    assertionStatus: "provisional",
    verificationStatus: "unreviewed",
    acceptedIdentification: null,
    communityIdentifications: [],
    aiSuggestions: [],
    media: [],
    provenance: { owner: false, ai: false, community: false, curator: false, imported: true },
  };
  assert.equal(isObservationDetectionEvidence(placeholder), false);
  assert.equal(resolveObservationFirstDetectionState([placeholder].filter(isObservationDetectionEvidence).length, "completed_no_candidate", "completed"), "not_detected");
  assert.equal(isObservationDetectionEvidence(detail.observations[0]!), true);
});

test("owner HTML is media-first, no-JS, privacy-safe, and gives every action its own idempotency key", () => {
  const rendered = renderObservationFirstRecordDetailHtml(detail, {
    title: "庭の観察",
    observedLabel: "2026年7月22日 18:00",
    note: "葉の上で休んでいた",
    media: [{ mediaId: "asset-1", mediaKind: "photo", url: "https://media.example/safe.jpg" }],
    publicLocationLabel: "浜松市周辺",
    environment: { place_type: "grassland_urban_edge", contact_surface: "plant", human_change: "mowing", place_type_source: "derived", environment_record_status: "auto_draft" },
    related: [{ recordId: "related-safe", title: "近くのアゲハ", observedLabel: "2026年7月20日", photoUrl: "https://media.example/related.jpg" }],
    canonicalUrl: "https://ikimon.life/ja/observations/visit-ui-contract",
    shareUrl: "https://ikimon.life/ja/observations/visit-ui-contract?from=line&utm_source=instagram",
    actionNonce: "nonce-contract",
    processingMessage: "写真を表示できるよう整えています。",
    aiFeedback: "主対象と環境の要素が確認できました。",
    aiNextPhoto: "頭部とくちばしの詳細がわかる角度から撮影してください。",
    mediaDedup: { sourcePhotoCount: 2, representativePhotoCount: 1, excludedPhotoCount: 1 },
    aiCandidateInsights: [
      {
        name: "ナミアゲハ",
        scientificName: "Papilio xuthus",
        supportingFeatures: ["後翅に尾状突起が見えます"],
        missingFeatures: ["翅の表側は確認できません"],
        contradictions: [],
      },
      {
        name: "キアゲハ",
        scientificName: "Papilio machaon",
        supportingFeatures: ["大きなアゲハ類の体形です"],
        missingFeatures: [],
        contradictions: ["前翅の模様は一致を確認できません"],
      },
    ],
    notice: "変更を記録しました。",
    viewerAuthenticated: true,
  });

  assert.match(rendered, /data-observation-first-record-detail="1"/);
  assert.match(rendered, /<title>庭の観察の記録 \| ZUKAN<\/title>/);
  assert.ok(rendered.indexOf("of-media-stage") < rendered.indexOf("of-record-info"));
  assert.equal((rendered.match(/<img[^>]+https:\/\/media\.example\/safe\.jpg/g) ?? []).length, 1);
  assert.match(rendered, /id="of-summary-title">見つかったもの</);
  assert.match(rendered, /<details class="of-manage is-linked"/);
  assert.match(rendered, /<summary[^>]*>記録に情報を追加<\/summary>/);
  assert.match(rendered, /name="action" value="set_visibility"/);
  assert.match(rendered, /name="visibility"[\s\S]*<option value="public" selected>公開<\/option>/);
  assert.match(rendered, /公開範囲を保存/);
  assert.match(rendered, /見つけた生きものや、環境、気づき、写真の整理を追加できます/);
  assert.match(rendered, /<summary[^>]*>名前を提案する<\/summary>/);
  assert.match(rendered, /見分けるポイント/);
  assert.match(rendered, /この場所のようす/);
  assert.match(rendered, /草地と市街地の境界/);
  assert.doesNotMatch(rendered, /草地と市街地の境界のようです|写真から読み取った候補です/);
  assert.match(rendered, /<h2 id="of-related-title">近くの記録<\/h2>/);
  assert.match(rendered, /浜松市周辺/);
  assert.match(rendered, /写真を表示できるよう整えています/);
  assert.doesNotMatch(rendered, /AIからの短いメモ|主対象と環境の要素が確認できました/);
  assert.doesNotMatch(rendered, /次に撮るとよい写真/);
  assert.match(rendered, /似た写真1枚は1枚にまとめて表示しています/);
  assert.match(rendered, /似ている候補との比較/);
  assert.match(rendered, /ナミアゲハ/);
  assert.match(rendered, /キアゲハ/);
  assert.match(rendered, /後翅に尾状突起が見えます/);
  assert.doesNotMatch(rendered, /confidence|0\.91/);
  assert.match(rendered, /変更を記録しました/);
  assert.doesNotMatch(rendered, /<script>alert\(1\)<\/script>/);
  assert.match(rendered, /data-owner-delete-script/);
  assert.match(rendered, /data-delete-endpoint="\/api\/v1\/observations\//);
  assert.match(rendered, /href="#of-manage-body"/);
  assert.match(rendered, /body=https%3A%2F%2Fikimon.life%2Fja%2Fobservations%2Fvisit-ui-contract%3Ffrom%3Dline%26utm_source%3Dinstagram/);
  assert.doesNotMatch(rendered, /latitude|longitude|exact_location|みんなに聞く|提案募集中|確認0件|観察記録|件の対象|名前は未決定|同定の履歴|人から記録された同定候補はまだありません|割り当てられたメディアはありません/i);

  const operationIds = [...rendered.matchAll(/name="operation_id" value="([^"]+)"/g)].map((match) => match[1]);
  assert.ok(operationIds.length >= 7);
  assert.equal(new Set(operationIds).size, operationIds.length);
  assert.ok(operationIds.includes("nonce-contract-0-split"));
  assert.ok(operationIds.includes("nonce-contract-0-identify"));
  assert.ok(operationIds.includes("nonce-contract-1-restore"));
  assert.ok(operationIds.includes("nonce-contract-0-accept-0"));
  assert.ok(operationIds.includes("nonce-contract-add"));
  assert.ok(operationIds.includes("nonce-contract-policy-off"));
  assert.ok(operationIds.includes("nonce-contract-visibility-public"));
});

test("owner processing panel is retained with the page CSP nonce", () => {
  const rendered = renderObservationFirstRecordDetailHtml(detail, {
    title: "庭の観察",
    observedLabel: "2026年7月22日 18:00",
    note: null,
    media: [],
    actionNonce: "nonce-processing",
    processingStatusPanel: '<section data-observation-processing-status><button data-observation-reassess>AIで再確認</button><script nonce="page-csp-nonce" data-observation-reassess-script>window.testReassess=true;</script></section>',
  });
  assert.match(rendered, /data-observation-processing-status/);
  assert.match(rendered, /<button data-observation-reassess>AIで再確認<\/button>/);
  assert.match(rendered, /<script nonce="page-csp-nonce" data-observation-reassess-script>/);
});

test("guest HTML omits owner management and keeps proposals on demand", () => {
  const rendered = renderObservationFirstRecordDetailHtml({ ...detail, owner: false }, {
    title: "公開記録",
    observedLabel: "観察日時は未設定です",
    note: null,
    media: [{ mediaId: "asset-1", mediaKind: "photo", url: "https://media.example/photo.jpg?lat=35.123456&lng=138.123456" }],
    mediaDedup: { sourcePhotoCount: 2, representativePhotoCount: 1, excludedPhotoCount: 1 },
    actionNonce: "nonce-guest",
    viewerAuthenticated: false,
  });
  assert.doesNotMatch(rendered, /記録に情報を追加|写真を対象へ割り当てる|別の対象として分ける|別の対象とまとめる/);
  assert.doesNotMatch(rendered, /name="action" value="identify"/);
  assert.match(rendered, /class="of-login-proposal" href="[^"]+">ログインする<\/a>/);
  assert.match(rendered, /ログインすると、名前の提案や、自分の記録ができます/);
  assert.doesNotMatch(rendered, /class="of-found-link"/);
  assert.match(rendered, /a,button,input,select,textarea,summary\{min-height:44px/);
  assert.doesNotMatch(rendered, /35\.123456|138\.123456|[?&]lat=/);
  assert.doesNotMatch(rendered, /data-media-dedup-notice|similar photos|似た写真/);
});

test("accepted human identification suppresses the provisional AI comparison", () => {
  const acceptedDetail: ObservationFirstRecordDetail = {
    ...detail,
    observations: [{
      ...detail.observations[0]!,
      acceptedIdentification: {
        claimId: "accepted-human",
        actorType: "owner",
        actorId: "owner-1",
        proposalActorType: "community_member",
        proposedName: "ナミアゲハ",
        proposedScientificName: "Papilio xuthus",
        proposedRank: "species",
        humanDecision: true,
      },
    }],
  };
  const rendered = renderObservationFirstRecordDetailHtml(acceptedDetail, {
    title: "人が確認した記録",
    observedLabel: "2026年7月23日",
    note: null,
    media: [],
    aiCandidateInsights: [{
      name: "キアゲハ",
      scientificName: "Papilio machaon",
      supportingFeatures: ["AIだけの候補"],
      missingFeatures: [],
      contradictions: [],
    }],
    actionNonce: "nonce-accepted-human",
    viewerAuthenticated: true,
  });

  assert.match(rendered, /ナミアゲハ/);
  assert.doesNotMatch(rendered, /似ている候補との比較|AIだけの候補/);
});

test("related records without a photo use the full card width", () => {
  const rendered = renderObservationFirstRecordDetailHtml({ ...detail, owner: false }, {
    title: "関連記録の表示",
    observedLabel: "2026年7月23日",
    note: null,
    media: [],
    related: [{ recordId: "related-without-photo", title: "同じ季節の記録", observedLabel: "2026年7月20日", photoUrl: null }],
    actionNonce: "nonce-related-no-photo",
    viewerAuthenticated: false,
  });

  assert.match(rendered, /class="of-related-card has-no-photo"/);
  assert.match(rendered, /\.of-related-card\.has-no-photo\{grid-template-columns:minmax\(0,1fr\)\}/);
});

test("owner identification remains available when external proposals are off", () => {
  const rendered = renderObservationFirstRecordDetailHtml({ ...detail, proposalPolicy: { identification: false, media: false, disabledReason: "record_policy" } }, {
    title: "非公開募集の記録",
    observedLabel: "観察日時は未設定です",
    note: null,
    media: [],
    actionNonce: "nonce-policy",
    viewerAuthenticated: true,
  });
  assert.match(rendered, /name="action" value="identify"/);
  assert.match(rendered, /名前の提案を受け付ける/);
});

test("all supported languages render localized viewer copy", () => {
  const expectations = {
    ja: "見つかったもの",
    en: "Found here",
    es: "Lo encontrado",
    "pt-br": "O que foi encontrado",
  } as const;
  for (const [lang, expected] of Object.entries(expectations)) {
    const rendered = renderObservationFirstRecordDetailHtml({ ...detail, owner: false }, {
      lang: lang as keyof typeof expectations,
      title: "Papilio xuthus",
      observedLabel: "2026-07-22",
      note: null,
      media: [{ mediaId: "asset-1", mediaKind: "photo", url: "https://media.example/photo.jpg" }],
      actionNonce: `nonce-${lang}`,
      viewerAuthenticated: false,
    });
    assert.match(rendered, new RegExp(expected));
    assert.match(rendered, new RegExp(`<html lang="${lang}"`));
  }
});

test("legacy unidentified sentinel is never exposed and uses a localized natural label", () => {
  const expectations = {
    ja: "写っているもの",
    en: "Something visible",
    es: "Algo visible",
    "pt-br": "Algo visível",
  } as const;
  const observations = [{
    ...detail.observations[0]!,
    subjectType: "unknown_subject" as const,
    subjectLabel: " unidentified ",
    acceptedIdentification: {
      claimId: "accepted-placeholder",
      actorType: "owner" as const,
      actorId: "owner",
      proposalActorType: "owner" as const,
      proposedName: "unidentified",
      proposedScientificName: null,
      proposedRank: null,
      humanDecision: true as const,
    },
    communityIdentifications: [{
      claimId: "community-placeholder",
      actorType: "community_member" as const,
      proposedName: "unknown_subject",
      proposedScientificName: null,
      proposedRank: null,
      stance: "support",
      accepted: false,
    }],
    aiSuggestions: [{
      suggestionId: "ai-placeholder",
      proposedName: "unclassified",
      proposedScientificName: null,
      proposedRank: null,
      visualEvidence: [],
      shootingAdvice: [],
      provisional: true as const,
    }],
  }];

  for (const [lang, expected] of Object.entries(expectations)) {
    const rendered = renderObservationFirstRecordDetailHtml({
      ...detail,
      owner: false,
      observationCount: 1,
      observations,
    }, {
      lang: lang as keyof typeof expectations,
      title: "Landscape record",
      observedLabel: "2026-07-23",
      note: null,
      media: [{ mediaId: "photo", mediaKind: "photo", url: "https://media.example/photo.jpg" }],
      actionNonce: `nonce-unidentified-${lang}`,
      viewerAuthenticated: false,
    });

    assert.match(rendered, new RegExp(expected));
    assert.doesNotMatch(rendered, /unidentified|unknown_subject|unclassified/i);
    if (lang === "ja") assert.doesNotMatch(rendered, /名前の提案があります/);
  }
});

test("scene and non-detection copy is localized in every supported language", () => {
  const expectations = {
    ja: ["見つかったもの", "この写真では、場所や周囲のようすが記録されています"],
    en: ["Found here", "This photo records the place and its surroundings"],
    es: ["Lo encontrado", "Esta foto registra el lugar y su entorno"],
    "pt-br": ["O que foi encontrado", "Esta foto registra o local e o seu entorno"],
  } as const;
  for (const [lang, expected] of Object.entries(expectations)) {
    const rendered = renderObservationFirstRecordDetailHtml({ ...detail, owner: false, observationCount: 0, observations: [] }, {
      lang: lang as keyof typeof expectations,
      title: "River scene",
      observedLabel: "2026-07-22",
      note: null,
      detectionState: "not_detected",
      sceneElements: ["water"],
      media: [{ mediaId: "scene", mediaKind: "photo", url: "https://media.example/scene.jpg" }],
      actionNonce: `nonce-scene-${lang}`,
      viewerAuthenticated: false,
    });
    assert.match(rendered, new RegExp(expected[0]));
    assert.match(rendered, new RegExp(expected[1]));
  }
});

test("zero observations remains a normal media record without empty-state management copy", () => {
  const rendered = renderObservationFirstRecordDetailHtml({ ...detail, owner: false, observationCount: 0, observations: [] }, {
    title: "夕方の空",
    observedLabel: "2026年7月22日 18:30",
    note: null,
    media: [
      { mediaId: "photo-only", mediaKind: "photo", url: "https://media.example/sky.jpg" },
      { mediaId: "sound-only", mediaKind: "audio", url: "https://media.example/birds.m4a" },
    ],
    actionNonce: "nonce-zero",
    viewerAuthenticated: false,
  });
  assert.match(rendered, /夕方の空/);
  assert.match(rendered, /<img[^>]+sky\.jpg/);
  assert.match(rendered, /<audio controls/);
  assert.doesNotMatch(rendered, /<section class="of-summary"|対象はまだ分けられていません|名前は未決定|0件/);
});

test("multiple observations expose at most three summary rows and keep every detail collapsed", () => {
  const observations = Array.from({ length: 5 }, (_, index) => ({
    ...detail.observations[0]!,
    observationId: `obs-${index}`,
    subjectLabel: `対象名 ${index + 1}`,
    acceptedIdentification: { claimId: `accepted-${index}`, actorType: "owner" as const, actorId: "owner", proposalActorType: "owner" as const, proposedName: `生きもの ${index + 1}`, proposedScientificName: null, proposedRank: null, humanDecision: true as const },
    communityIdentifications: [],
    aiSuggestions: [],
  }));
  const rendered = renderObservationFirstRecordDetailHtml({ ...detail, owner: false, observationCount: observations.length, observations }, {
    title: "林の記録",
    observedLabel: "2026年7月22日",
    note: null,
    media: [{ mediaId: "shared", mediaKind: "video", url: "https://media.example/forest.mp4" }],
    actionNonce: "nonce-many",
    viewerAuthenticated: true,
  });
  const summary = rendered.match(/<ul class="of-found-list">([\s\S]*?)<\/ul>/)?.[1] ?? "";
  assert.equal((summary.match(/<li/g) ?? []).length, 3);
  assert.equal((rendered.match(/<article class="of-observation-detail">/g) ?? []).length, 5);
  assert.match(rendered, /<details class="of-reading[^"]*" id="of-reading"><summary>名前と場所のようすの詳細<\/summary>/);
  assert.doesNotMatch(rendered, /<details class="of-reading[^>]* open/);
  assert.equal((rendered.match(/<video controls/g) ?? []).length, 1);
});

test("a completed scene analysis without a biological candidate remains a useful landscape record", () => {
  const rendered = renderObservationFirstRecordDetailHtml({ ...detail, owner: false, observationCount: 0, observations: [] }, {
    title: "川沿いの夕景",
    observedLabel: "2026年7月19日 18:42",
    note: "水面が夕日に光っていた",
    publicLocationLabel: "静岡県浜松市",
    locationProtectionLabel: "位置はぼかして表示",
    detectionState: "not_detected",
    sceneElements: ["water", "low_grass", "built_surface"],
    media: [{ mediaId: "scene", mediaKind: "photo", url: "https://media.example/river.jpg" }],
    environment: {
      place_type: "water_edge",
      surrounding_cover: "low_grass",
      contact_surface: "artificial",
      human_change: "construction",
      place_type_source: "derived",
      surrounding_cover_source: "derived",
      contact_surface_source: "derived",
      human_change_source: "derived",
      environment_record_status: "auto_draft",
    },
    actionNonce: "nonce-scene",
    viewerAuthenticated: false,
  });

  assert.match(rendered, /id="of-summary-title">見つかったもの</);
  assert.match(rendered, /水面/);
  assert.match(rendered, /草むら/);
  assert.match(rendered, /舗装・構造物/);
  assert.match(rendered, /この写真では、場所や周囲のようすが記録されています/);
  assert.match(rendered, /この場所のようす/);
  assert.match(rendered, /写真メモ/);
  assert.match(rendered, /位置はぼかして表示/);
  assert.doesNotMatch(rendered, /生きものなし|生きものはいない|不在|<section class="of-summary"/);
});

test("scene chips ignore non-derived environment fields and unknown internal codes", () => {
  const rendered = renderObservationFirstRecordDetailHtml({ ...detail, owner: false, observationCount: 0, observations: [] }, {
    title: "環境データ境界",
    observedLabel: "2026年7月19日",
    note: null,
    detectionState: "not_detected",
    media: [{ mediaId: "scene-boundary", mediaKind: "photo", url: "https://media.example/scene.jpg" }],
    environment: {
      place_type: "water_edge",
      place_type_source: "owner",
      surrounding_cover: "low_grass",
      surrounding_cover_source: "derived",
      contact_surface: "future_internal_code",
      contact_surface_source: "derived",
      environment_record_status: "auto_draft",
    },
    actionNonce: "nonce-scene-boundary",
    viewerAuthenticated: false,
  });

  assert.match(rendered, /草むら/);
  assert.doesNotMatch(rendered, /水面/);
  assert.doesNotMatch(rendered, /future_internal_code/);
});

test("an unassessable photo never becomes an absence claim", () => {
  const rendered = renderObservationFirstRecordDetailHtml({ ...detail, owner: true, observationCount: 0, observations: [] }, {
    title: "暗い林",
    observedLabel: "2026年7月22日 21:30",
    note: null,
    detectionState: "not_assessable",
    sceneElements: ["trees_shrubs"],
    media: [{ mediaId: "dark", mediaKind: "photo", url: "https://media.example/dark.jpg" }],
    actionNonce: "nonce-unassessable",
    viewerAuthenticated: true,
  });

  assert.match(rendered, /この写真だけでは、生きものの姿を判断できませんでした/);
  assert.match(rendered, /樹木・低木/);
  assert.match(rendered, /記録に情報を追加/);
  assert.doesNotMatch(rendered, /見つかりませんでした|生きものなし|不在/);
});

test("comparison appears only with an evidence-backed presentation", () => {
  const basePresentation = {
    title: "河原の記録",
    observedLabel: "2026年7月22日",
    note: null,
    detectionState: "not_detected" as const,
    sceneElements: [] as string[],
    media: [{ mediaId: "river", mediaKind: "photo" as const, url: "https://media.example/river.jpg" }],
    actionNonce: "nonce-comparison",
    viewerAuthenticated: false,
  };
  const withoutComparison = renderObservationFirstRecordDetailHtml({ ...detail, owner: false, observationCount: 0, observations: [] }, basePresentation);
  const withComparison = renderObservationFirstRecordDetailHtml({ ...detail, owner: false, observationCount: 0, observations: [] }, {
    ...basePresentation,
    comparison: {
      summary: "前回より草がよく茂って見えます。",
      comparedRecordId: "previous-safe",
      comparedObservedLabel: "2026年7月12日",
    },
  });

  assert.doesNotMatch(withoutComparison, /前の記録との変化/);
  assert.match(withComparison, /前の記録との変化/);
  assert.match(withComparison, /前回より草がよく茂って見えます/);
  assert.match(withComparison, /2026年7月12日/);
  assert.doesNotMatch(withComparison, /latitude|longitude|geohash|public_cell/i);
});

test("record detail labels an absent date as unknown in both summary and capture metadata", () => {
  const rendered = renderObservationFirstRecordDetailHtml({ ...detail, owner: false }, {
    title: "時点が未確認の記録",
    observedLabel: "",
    note: null,
    media: [],
    actionNonce: "nonce-unknown-date",
    viewerAuthenticated: false,
  });

  assert.match(rendered, /日時不明/);
  assert.doesNotMatch(rendered, /1970/);
});

test("detected records label learning and location protection without exposing internal state", () => {
  const rendered = renderObservationFirstRecordDetailHtml({ ...detail, owner: false }, {
    title: "庭のアゲハ",
    observedLabel: "2026年7月22日",
    note: null,
    publicLocationLabel: "浜松市周辺",
    locationProtectionLabel: "おおよその場所を表示",
    detectionState: "detected",
    sceneElements: [],
    media: [{ mediaId: "butterfly", mediaKind: "photo", url: "https://media.example/butterfly.jpg" }],
    actionNonce: "nonce-detected",
    viewerAuthenticated: false,
  });

  assert.match(rendered, /id="of-summary-title">見つかったもの</);
  assert.match(rendered, /わかること/);
  assert.match(rendered, /おおよその場所を表示/);
  assert.doesNotMatch(rendered, /provisional|human_asserted|accepted identification|provenance|occurrence/i);
  assert.match(rendered, /詳しい位置は、生きものの保全と場所のプライバシーのため公開していません/);
  assert.match(rendered, /ZUKAN（IKIMON株式会社）が保管しています/);
  assert.match(rendered, /研究・保全・行政の目的で必要な場合は、画面右下の「報告・要望」からご連絡ください/);
});

test("owner view does not carry the public location custody note", () => {
  const rendered = renderObservationFirstRecordDetailHtml({ ...detail, owner: true }, {
    title: "庭のアゲハ",
    observedLabel: "2026年7月22日",
    note: null,
    publicLocationLabel: "浜松市周辺",
    locationProtectionLabel: "おおよその場所を表示",
    detectionState: "detected",
    sceneElements: [],
    media: [{ mediaId: "butterfly", mediaKind: "photo", url: "https://media.example/butterfly.jpg" }],
    actionNonce: "nonce-owner",
    viewerAuthenticated: true,
  });
  assert.doesNotMatch(rendered, /<p class="of-location-note">/);
});

test("owner publication return distinguishes Review, eligible destination, and confirmed publication", () => {
  const publicationReturn: OwnerPublicationReturn = {
    schema_version: "zukan.publication-return/v1",
    review: { state: "approved", source: "human_review", decidedAt: "2026-09-14T12:00:00.000Z" },
    publication: {
      state: "eligible",
      exclusionCode: null,
      destinations: [{
        feedKey: "miyakoda-renri-area",
        label: "浜松・都田",
        sourceVersion: "public-feed-v1",
        sourceEnvironment: "production",
        readOnly: true,
        status: "eligible",
        exclusionCode: null,
      }],
    },
  };
  const rendered = renderObservationFirstRecordDetailHtml(detail, {
    title: "公開戻り値の記録",
    observedLabel: "2026年9月15日",
    note: null,
    media: [],
    publicationReturn,
    actionNonce: "nonce-publication-return",
    viewerAuthenticated: true,
  });
  assert.match(rendered, /data-publication-return="owner-only"/);
  assert.match(rendered, /公開の戻り値/);
  assert.match(rendered, /人によるReview/);
  assert.match(rendered, /Review済み・承認/);
  assert.match(rendered, /公開の権利条件を確認済み（公開先の掲載は未確認）/);
  assert.match(rendered, /公開先は設定済み（この記録の掲載は未確認）/);
  assert.match(rendered, /浜松・都田/);
  assert.match(rendered, /production Feed（読み取り専用）/);
  assert.match(rendered, /ポリシー版: public-feed-v1/);
  assert.doesNotMatch(rendered, /公開確認済み/);

  const published = renderObservationFirstRecordDetailHtml(detail, {
    title: "公開確認済みの記録",
    observedLabel: "2026年9月15日",
    note: null,
    media: [],
    publicationReturn: {
      ...publicationReturn,
      publication: {
        ...publicationReturn.publication,
        state: "published",
        destinations: [{ ...publicationReturn.publication.destinations[0]!, status: "published" }],
      },
    },
    actionNonce: "nonce-publication-published",
    viewerAuthenticated: true,
  });
  assert.match(published, /公開確認済み/);
});

test("owner publication destination uses a localized place label", () => {
  const publicationReturn: OwnerPublicationReturn = {
    schema_version: "zukan.publication-return/v1",
    review: { state: "not_reviewed", source: "none", decidedAt: null },
    publication: {
      state: "not_ready",
      exclusionCode: "review_not_approved",
      destinations: [{
        feedKey: "miyakoda-renri-area",
        label: "浜松・都田",
        sourceVersion: "public-feed-v1",
        sourceEnvironment: "production",
        readOnly: true,
        status: "excluded",
        exclusionCode: "review_not_approved",
      }],
    },
  };

  for (const lang of ["en", "es", "pt-br"] as const) {
    const rendered = renderObservationFirstRecordDetailHtml(detail, {
      lang,
      title: "Public record",
      observedLabel: "September 15, 2026",
      note: null,
      media: [],
      publicationReturn,
      actionNonce: `nonce-publication-${lang}`,
      viewerAuthenticated: true,
    });
    assert.match(rendered, /Miyakoda, Hamamatsu/);
    assert.doesNotMatch(rendered, /浜松・都田/);
  }
});

test("publication exclusion is owner-only and uses a safe localized reason", () => {
  const publicationReturn: OwnerPublicationReturn = {
    schema_version: "zukan.publication-return/v1",
    review: { state: "approved", source: "human_review", decidedAt: "2026-09-14T12:00:00.000Z" },
    publication: {
      state: "excluded",
      exclusionCode: "guardian_authority_unresolved",
      destinations: [{
        feedKey: "miyakoda-renri-area",
        label: "浜松・都田",
        sourceVersion: "public-feed-v1",
        sourceEnvironment: "production",
        readOnly: true,
        status: "excluded",
        exclusionCode: "guardian_authority_unresolved",
      }],
    },
  };
  const owner = renderObservationFirstRecordDetailHtml(detail, {
    title: "保護者確認待ち",
    observedLabel: "2026年9月15日",
    note: null,
    media: [],
    publicationReturn,
    actionNonce: "nonce-publication-excluded",
    viewerAuthenticated: true,
  });
  assert.match(owner, /公開対象外/);
  assert.match(owner, /保護者権限を確認できません/);
  assert.doesNotMatch(owner, /guardian_authority_unresolved/);

  const guest = renderObservationFirstRecordDetailHtml({ ...detail, owner: false }, {
    title: "公開記録",
    observedLabel: "2026年9月15日",
    note: null,
    media: [],
    publicationReturn,
    actionNonce: "nonce-publication-guest",
    viewerAuthenticated: false,
  });
  assert.doesNotMatch(guest, /data-publication-return|保護者権限を確認できません|miyakoda-renri-area/);
});

test("Japanese record detail suppresses English-only AI prose from reassessment", () => {
  const leakDetail: ObservationFirstRecordDetail = {
    ...detail,
    observations: detail.observations.map((card, index) => index === 0 ? {
      ...card,
      aiSuggestions: [{ ...card.aiSuggestions[0]!,
        visualEvidence: ["characteristic white and reddish-purple centered flowers and opposite leaves", "花の中心が赤紫色に見えます"],
        shootingAdvice: ["full root system details", "根系がわかる角度から撮影してください"],
      }],
    } : card),
  };
  const rendered = renderObservationFirstRecordDetailHtml(leakDetail, {
    lang: "ja", title: "ヘクソカズラ", observedLabel: "2026年9月2日", note: null, media: [], actionNonce: "nonce-ja-language",
    aiCandidateInsights: [{ name: "ヘクソカズラ", scientificName: "Paederia foetida",
      supportingFeatures: ["distinctive white-to-pinkish tubular flowers with dark red centers", "花冠の中心が赤紫色です"],
      missingFeatures: ["full root system details", "根系の詳細は確認できません"], contradictions: [],
    }],
    aiFeedback: "English feedback sentence", aiNextPhoto: "Take a closer photo of the roots",
  });
  assert.doesNotMatch(rendered, /characteristic white|distinctive white|full root system details|English feedback|Take a closer/);
  assert.match(rendered, /花の中心が赤紫色/);
  assert.match(rendered, /根系がわかる角度/);
  assert.match(rendered, /根系の詳細は確認できません/);
});

test("candidate comparison shows measured likelihood and how to tell lookalikes apart", () => {
  const rendered = renderObservationFirstRecordDetailHtml(detail, {
    lang: "ja", title: "カラス", observedLabel: "2026年11月23日", note: null, media: [], actionNonce: "nonce-likely",
    aiCandidateInsights: [
      { name: "ハシブトガラス", scientificName: "Corvus macrorhynchos", supportingFeatures: ["嘴: 太い"], missingFeatures: [], contradictions: [], probability: 0.93, howToTell: "嘴が太く額が盛り上がる" },
      { name: "ハシボソガラス", scientificName: "Corvus corone", supportingFeatures: [], missingFeatures: [], contradictions: ["嘴: 細め（写っていない）"], probability: 0.05 },
      { name: "ミヤマガラス", scientificName: "Corvus frugilegus", supportingFeatures: ["嘴の根元"], missingFeatures: [], contradictions: [] },
    ],
  });
  assert.match(rendered, /<em class="of-likely" data-likely="high">可能性 高<\/em>/);
  assert.match(rendered, /<em class="of-likely" data-likely="low">可能性 低<\/em>/);
  assert.match(rendered, /<b>見分けるポイント<\/b> 嘴が太く額が盛り上がる/);
  assert.equal((rendered.match(/class="of-likely"/g) ?? []).length, 2);
});

test("Japanese record detail suppresses mixed-language AI prose from reassessment", () => {
  const mixedLanguageDetail: ObservationFirstRecordDetail = {
    ...detail,
    observations: detail.observations.map((card, index) => index === 0 ? {
      ...card,
      aiSuggestions: [{ ...card.aiSuggestions[0]!,
        visualEvidence: ["この鳥は bright blue feathers near the neck が見えます"],
      }],
    } : card),
  };
  const rendered = renderObservationFirstRecordDetailHtml(mixedLanguageDetail, {
    lang: "ja", title: "地域の記録", observedLabel: "2026年10月3日", note: null, media: [], actionNonce: "nonce-ja-mixed-language",
    aiFeedback: "羽の模様は bright blue feathers near the neck のように見えます",
  });
  assert.doesNotMatch(rendered, /bright blue feathers/);
});

const humanAiCard: ObservationFirstRecordDetail["observations"][number] = {
  ...detail.observations[0]!,
  observationId: "person-ai",
  subjectLabel: "写っているもの",
  assertionStatus: "provisional",
  acceptedIdentification: null,
  communityIdentifications: [],
  aiSuggestions: [{
    suggestionId: "person-suggestion", proposedName: "人間", proposedScientificName: "Homo sapiens", proposedRank: "species",
    visualEvidence: ["観客が写っています"], shootingAdvice: ["人物の顔を近くから撮る"], provisional: true,
  }],
  provenance: { owner: false, ai: true, community: false, curator: false, imported: false },
};

test("person-only AI detail keeps the record without taxon comparisons or body close-up guidance", () => {
  const rendered = renderObservationFirstRecordDetailHtml({ ...detail, owner: false, observations: [humanAiCard] }, {
    lang: "ja", title: "競技場の記録", observedLabel: "2026年10月3日", note: "地域の行事を見学したときの記録。",
    media: [{ mediaId: "asset-public", mediaKind: "photo", url: "/derived/public-scene.webp" }], actionNonce: "person-scene",
    aiCandidateInsights: [{ name: "人間", scientificName: "Homo sapiens", supportingFeatures: ["観客が写っています"], missingFeatures: [], contradictions: [] }],
    aiFeedback: "地域の行事が記録されています。", aiNextPhoto: "頭部および胴体の鮮明な拡大画像",
  });
  for (const text of ["人間かもしれません", "Homo sapiens", "人物の顔を近くから撮る", "頭部および胴体の鮮明な拡大画像"]) {
    assert.equal(rendered.includes(text), false, text);
  }
  assert.match(rendered, /地域の行事を見学したときの記録/);
  assert.match(rendered, /\/derived\/public-scene\.webp/);
  assert.doesNotMatch(rendered, /地域の行事が記録されています/);
  assert.equal(rendered.includes('class="of-summary"'), false);
  assert.equal(rendered.includes("生きものは見つかりませんでした"), false);
});

test("person primary context suppresses novel AI names and learning while preserving the original record", () => {
  const personCard = {
    ...humanAiCard,
    subjectLabel: "男性",
    aiSuggestions: [{ ...humanAiCard.aiSuggestions[0]!, proposedName: "男性", proposedScientificName: null }],
  };
  for (const owner of [false, true]) {
    const rendered = renderObservationFirstRecordDetailHtml({ ...detail, owner, observations: [personCard] }, {
      lang: "ja", title: "男性", titleIsFallback: true, observedLabel: "2026年10月3日",
      note: "男性のいる地域の行事を記録しました。", actionNonce: "novel-person",
      media: [{ mediaId: "asset-public", mediaKind: "photo", url: "/derived/public-scene.webp" }],
      aiPersonPrimaryNames: ["男性"],
      aiCandidateInsights: [{ name: "男性", scientificName: null, supportingFeatures: ["観客が写っています"], missingFeatures: [], contradictions: [] }],
      aiFeedback: "地域の行事が記録されています。", aiNextPhoto: "頭部および胴体の鮮明な拡大画像",
    });
    assert.match(rendered, /<h1>10月3日の記録<\/h1>/);
    assert.doesNotMatch(rendered, /自然の記録/);
    assert.match(rendered, /男性のいる地域の行事を記録しました/);
    assert.match(rendered, /\/derived\/public-scene\.webp/);
    assert.doesNotMatch(rendered, /地域の行事が記録されています/);
    assert.doesNotMatch(rendered, /男性かもしれません|>男性<|観客が写っています|人物の顔を近くから撮る|頭部および胴体の鮮明な拡大画像/);
    assert.doesNotMatch(rendered, /class="of-summary"|生きものは見つかりませんでした/);
  }
});

test("person primary context retains coexisting bird and plant suggestions and accepted user names", () => {
  const subjects = [
    { name: "スズメ", scientificName: "Passer montanus", evidence: "頬の黒い斑点が見えます", advice: "翼とくちばしを横から撮る。" },
    { name: "ヒトリシズカ", scientificName: "Chloranthus japonicus", evidence: "白い花が見えます", advice: "葉の裏側と茎の付け根を撮る。" },
  ];
  for (const subject of subjects) {
    const personSuggestion = { ...humanAiCard.aiSuggestions[0]!, proposedName: "男性", proposedScientificName: null };
    const organismSuggestion = { ...personSuggestion, suggestionId: "coexisting", proposedName: subject.name, proposedScientificName: subject.scientificName, visualEvidence: [subject.evidence], shootingAdvice: [subject.advice] };
    const rendered = renderObservationFirstRecordDetailHtml({ ...detail, owner: false, observations: [{ ...humanAiCard, aiSuggestions: [personSuggestion, organismSuggestion] }] }, {
      lang: "ja", title: "行事の記録", observedLabel: "2026年10月3日", note: null, media: [], actionNonce: "person-and-organism",
      aiPersonPrimaryNames: ["男性"],
      aiCandidateInsights: [
        { name: "男性", scientificName: null, supportingFeatures: ["観客が写っています"], missingFeatures: [], contradictions: [] },
        { name: subject.name, scientificName: subject.scientificName, supportingFeatures: [subject.evidence], missingFeatures: [], contradictions: [] },
      ],
      aiNextPhoto: subject.advice,
    });
    for (const text of [subject.name, subject.evidence]) assert.ok(rendered.includes(text), text);
    assert.doesNotMatch(rendered, /男性かもしれません|>男性<|観客が写っています|人物の顔を近くから撮る/);
  }
  const acceptedCard = { ...humanAiCard, assertionStatus: "human_asserted", subjectLabel: "男性", acceptedIdentification: {
    claimId: "accepted-person", actorType: "owner" as const, actorId: "owner", proposalActorType: "owner" as const,
    proposedName: "男性", proposedScientificName: null, proposedRank: null, humanDecision: true as const,
  } };
  const acceptedHtml = renderObservationFirstRecordDetailHtml({ ...detail, observations: [acceptedCard] }, {
    lang: "ja", title: "男性", observedLabel: "2026年10月3日", note: "利用者が残した人物の記録。", media: [], actionNonce: "accepted-novel-person",
    aiPersonPrimaryNames: ["男性"], aiNextPhoto: "頭部および胴体の鮮明な拡大画像",
  });
  assert.match(acceptedHtml, /<h1>男性の記録<\/h1>/);
  assert.match(acceptedHtml, /<strong>男性<\/strong>/);
  assert.match(acceptedHtml, /利用者が残した人物の記録/);
  assert.doesNotMatch(acceptedHtml, /人物の顔を近くから撮る|頭部および胴体の鮮明な拡大画像/);
});

test("mixed AI detail retains bird evidence and mapped guidance while excluding the human alternative", () => {
  const birdSuggestion = { ...humanAiCard.aiSuggestions[0]!, suggestionId: "bird-suggestion", proposedName: "スズメ", proposedScientificName: "Passer montanus", visualEvidence: ["頬の黒い斑点が見えます"], shootingAdvice: ["翼とくちばしを横から撮る"] };
  const nextPhoto = publicObservationAiFeedback(JSON.stringify({
    recordClass: "mixed",
    topCandidates: [
      { candidateKey: "primary:person", name: "人間", scientificName: "Homo sapiens" },
      { candidateKey: "census:bird", name: "スズメ", scientificName: "Passer montanus" },
    ],
    summary: { subject_explanations: [
      { subject_id: "primary:person", title: "主対象", next_photo: "頭部および胴体の鮮明な拡大画像" },
      { subject_id: "census:bird", title: "鳥", next_photo: "翼を開いたところが撮れると比べやすくなります。" },
    ] },
  })).nextPhoto;
  const rendered = renderObservationFirstRecordDetailHtml({
    ...detail, owner: false, observations: [{ ...humanAiCard, aiSuggestions: [...humanAiCard.aiSuggestions, birdSuggestion] }],
  }, {
    lang: "ja", title: "地域の記録", observedLabel: "2026年10月3日", note: null, media: [], actionNonce: "mixed-scene", aiNextPhoto: nextPhoto,
    aiCandidateInsights: [
      { name: "人間", scientificName: "Homo sapiens", supportingFeatures: ["観客が写っています"], missingFeatures: [], contradictions: [] },
      { name: "スズメ", scientificName: "Passer montanus", supportingFeatures: ["頬に斑点が見えます"], missingFeatures: [], contradictions: [] },
    ],
  });
  for (const text of ["人間かもしれません", "Homo sapiens", "人物の顔を近くから撮る", "頭部および胴体の鮮明な拡大画像"]) {
    assert.equal(rendered.includes(text), false, text);
  }
  assert.match(rendered, /<span class="of-found-name">スズメ<\/span><span class="of-found-status is-ai">AIの候補・未確認<\/span>/);
  assert.match(rendered, /頬の黒い斑点が見えます/);
  assert.match(rendered, /翼とくちばしを横から撮る/);
  assert.doesNotMatch(rendered, /次に撮るとよい写真/);
});

test("human accepted claims and original notes remain visible when human AI advice is omitted", () => {
  const accepted = { ...humanAiCard, assertionStatus: "human_asserted", acceptedIdentification: {
    claimId: "owner-person-label", actorType: "owner" as const, actorId: "owner", proposalActorType: "owner" as const,
    proposedName: "人間", proposedScientificName: "Homo sapiens", proposedRank: "species", humanDecision: true as const,
  } };
  const rendered = renderObservationFirstRecordDetailHtml({ ...detail, observations: [accepted] }, {
    lang: "ja", title: "行事の記録", observedLabel: "2026年10月3日", note: "人物が写っています。", media: [], actionNonce: "accepted-person",
    aiNextPhoto: "頭部および胴体の鮮明な拡大画像",
  });
  assert.match(rendered, /<strong>人間<\/strong>/);
  assert.match(rendered, /人物が写っています/);
  assert.equal(rendered.includes("人間かもしれません"), false);
  assert.equal(rendered.includes("人物の顔を近くから撮る"), false);
  assert.equal(rendered.includes("頭部および胴体の鮮明な拡大画像"), false);
  assert.equal(accepted.acceptedIdentification.claimId, "owner-person-label");
});

test("record detail renders an in-page zoomable lightbox for photos and omits it without photos", () => {
  const withPhoto = renderObservationFirstRecordDetailHtml(detail, {
    lang: "ja",
    title: "庭の観察",
    observedLabel: "2026年7月22日 18:00",
    note: null,
    media: [{ mediaId: "asset-photo", mediaKind: "photo", url: "https://media.example/safe-full.webp" }],
    actionNonce: "nonce-zoom",
  });
  assert.match(withPhoto, /data-of-photo-trigger/);
  assert.match(withPhoto, /data-of-lightbox/);
  assert.match(withPhoto, /data-of-lightbox-toggle/);
  assert.match(withPhoto, /data-of-lightbox-close/);
  assert.match(withPhoto, /data-of-lightbox-script/);

  const withoutPhoto = renderObservationFirstRecordDetailHtml(detail, {
    lang: "ja",
    title: "音声のみの記録",
    observedLabel: "2026年7月22日 18:00",
    note: null,
    media: [{ mediaId: "asset-audio", mediaKind: "audio", url: "https://media.example/audio.mp3" }],
    actionNonce: "nonce-no-photo",
  });
  assert.doesNotMatch(withoutPhoto, /data-of-photo-trigger/);
  assert.doesNotMatch(withoutPhoto, /data-of-lightbox-script/);
});

test("record detail uses theme-aware surface tokens, mobile bottom-nav clearance, and distinct AI feedback styling", () => {
  const rendered = renderObservationFirstRecordDetailHtml(detail, {
    lang: "ja",
    title: "水辺の観察",
    observedLabel: "2026年7月22日 18:00",
    note: null,
    media: [{ mediaId: "asset-photo", mediaKind: "photo", url: "https://media.example/safe-full.webp" }],
    aiFeedback: "水辺の植物と水面の状態が記録されています。",
    actionNonce: "nonce-polish",
  });
  assert.match(rendered, /\.of-panel[^}]*background:var\(--paper\)/);
  assert.match(rendered, /\.of-related-card[^}]*background:var\(--paper\)/);
  assert.match(rendered, /margin-bottom:calc\(88px \+ env\(safe-area-inset-bottom,0px\)\)/);
  assert.match(rendered, /\[data-ai-feedback\]\{[^}]*background:var\(--soft\)/);
});

test("record detail resolves the 7 UX polish items: open capture, readable media nav, no radio meta, no empty subject row", () => {
  const rendered = renderObservationFirstRecordDetailHtml({
    ...detail,
    owner: false,
    observations: [{
      ...detail.observations[0]!,
      subjectType: "unknown_subject",
      subjectLabel: "写っているもの",
      acceptedIdentification: null,
      communityIdentifications: [],
      aiSuggestions: [],
    }],
  }, {
    lang: "ja",
    title: "水辺のトンボ",
    observedLabel: "2026/11/22 08:15",
    note: null,
    publicLocationLabel: "位置をぼかしています",
    media: [
      { mediaId: "p1", mediaKind: "photo", url: "https://media.example/1.webp" },
      { mediaId: "p2", mediaKind: "photo", url: "https://media.example/2.webp" },
    ],
    actionNonce: "nonce-7fixes",
    viewerAuthenticated: false,
  });
  assert.match(rendered, /<details class="of-capture" open>/);
  assert.doesNotMatch(rendered, /\.of-media-nav\{[^}]*position:absolute/);
  assert.match(rendered, /@media\(min-width:900px\)\{.*body\[data-zukan-app-experience\] \.of-media-slide :is\(img,video\)\{width:100%/);
  assert.doesNotMatch(rendered, /<span>◉<\/span>|<span>◌<\/span>/);
  assert.doesNotMatch(rendered, /位置はぼかして表示/);
  assert.doesNotMatch(rendered, /名前はこれから/);
});

test("existing landscape record without a stored AI note renders no AI sentence and avoids absence wording", () => {
  const rendered = renderObservationFirstRecordDetailHtml({ ...detail, owner: false, observationCount: 0, observations: [] }, {
    lang: "ja",
    title: "水辺の記録",
    observedLabel: "2026年11月22日",
    note: null,
    detectionState: "not_detected",
    aiFeedback: null,
    aiNextPhoto: null,
    media: [{ mediaId: "scene-water", mediaKind: "photo", url: "https://media.example/water.webp" }],
    environment: {
      place_type: "water_edge",
      surrounding_cover: "low_grass",
      place_type_source: "derived",
      surrounding_cover_source: "derived",
      environment_record_status: "auto_draft",
    },
    actionNonce: "nonce-water-scene",
    viewerAuthenticated: false,
  });
  assert.doesNotMatch(rendered, /<section class="of-note" data-ai-feedback/);
  assert.match(rendered, /水辺/);
  assert.doesNotMatch(rendered, /水辺のよう/);
  assert.doesNotMatch(rendered, /生きものの姿は見つかりませんでした/);
});

test("record detail fixes media-nav contrast after appExperience, desktop image height, and ai-feedback card framing", () => {
  const rendered = renderObservationFirstRecordDetailHtml(detail, {
    lang: "ja",
    title: "水辺の観察",
    observedLabel: "2026/11/22 08:15",
    note: null,
    aiFeedback: "水辺の植生が見えます。",
    media: [
      { mediaId: "p1", mediaKind: "photo", url: "https://media.example/1.webp" },
      { mediaId: "p2", mediaKind: "photo", url: "https://media.example/2.webp" },
    ],
    actionNonce: "nonce-3fixes",
    viewerAuthenticated: false,
  });
  assert.match(rendered, /\.of-media-nav a\{[^}]*color:var\(--ink\)/);
  assert.match(rendered, /body\[data-zukan-app-experience\] \.of-media-slide :is\(img,video\)\{[^}]*height:calc\(100vh - 96px\)/);
  assert.match(rendered, /body\[data-zukan-app-experience\] \.of-note\[data-ai-feedback\]\{[^}]*border:1px solid var\(--green\);border-radius:17px/);
});

test("rendered desktop 1440x900 page scales portrait photo height >= 600 and frames ai-feedback card", async () => {
  const { existsSync } = await import("node:fs");
  const chromePath = "/home/nexus/.cache/ms-playwright/chromium-1234/chrome-linux64/chrome";
  if (!existsSync(chromePath)) return;
  const { chromium } = await import("playwright-core");
  const portraitSvg = "data:image/svg+xml;utf8," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="330" height="446" viewBox="0 0 330 446"><rect width="330" height="446" fill="#245c3a"/></svg>');
  const rendered = renderObservationFirstRecordDetailHtml(detail, {
    lang: "ja",
    title: "水辺の観察",
    observedLabel: "2026/11/22 08:15",
    note: null,
    aiFeedback: "水辺の植生が見えます。",
    aiNote: [{ slot: 1, text: "水辺の草むらでは、足もとの植物の高さに違いが出ます。" }],
    media: [{ mediaId: "p1", mediaKind: "photo", url: portraitSvg }],
    actionNonce: "nonce-browser-measure",
    viewerAuthenticated: false,
  });
  const browser = await chromium.launch({ executablePath: chromePath, headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.setContent(rendered, { waitUntil: "load" });
    const metrics = await page.evaluate(() => {
      const img = document.querySelector(".of-media-slide img");
      const feedback = document.querySelector("[data-ai-feedback]");
      const imgRect = img ? img.getBoundingClientRect() : null;
      const feedbackStyle = feedback ? getComputedStyle(feedback) : null;
      return {
        imgHeight: imgRect ? imgRect.height : 0,
        borderRadius: feedbackStyle ? feedbackStyle.borderRadius : "",
        borderTopWidth: feedbackStyle ? feedbackStyle.borderTopWidth : "",
        borderLeftWidth: feedbackStyle ? feedbackStyle.borderLeftWidth : "",
        backgroundColor: feedbackStyle ? feedbackStyle.backgroundColor : "",
      };
    });
    assert.ok(metrics.imgHeight >= 600, `expected portrait imgHeight >= 600, got ${metrics.imgHeight}`);
    assert.equal(metrics.borderRadius, "18px");
    assert.equal(metrics.borderTopWidth, "0px");
    assert.equal(metrics.borderLeftWidth, "0px");
    assert.notEqual(metrics.backgroundColor, "rgb(255, 255, 255)");
  } finally {
    await browser.close();
  }
});

test("card mode renders each heading and candidate once without advice prose, comparison lead, or awaiting placeholder", () => {
  const rendered = renderObservationFirstRecordDetailHtml(
    {
      ...detail,
      owner: false,
      observationCount: 2,
      observations: [
        detail.observations[0]!,
        {
          ...detail.observations[0]!,
          observationId: "obs-2",
          subjectLabel: "写っているもの",
          acceptedIdentification: null,
          aiSuggestions: [],
          communityIdentifications: [],
        },
      ],
    },
    {
      lang: "ja",
      title: "ナミアゲハ",
      observedLabel: "2026年11月23日",
      note: null,
      aiFeedback: null,
      aiNextPhoto: "腹部の裏面",
      aiCandidateInsights: [
        {
          name: "ナミアゲハ",
          scientificName: "Papilio xuthus",
          supportingFeatures: ["前翅の黒と黄の模様"],
          missingFeatures: ["腹部の裏面"],
          contradictions: [],
        },
      ],
      media: [{ mediaId: "p1", mediaKind: "photo", url: "https://media.example/1.webp" }],
      actionNonce: "nonce-dedup",
      viewerAuthenticated: false,
    },
  );
  assert.equal((rendered.match(/<span class="of-found-name">ナミアゲハ<\/span>/g) ?? []).length, 1);
  assert.equal((rendered.match(/>ログインする<\/a>/g) ?? []).length, 1);
  assert.doesNotMatch(rendered, /写っているもの/);
  assert.doesNotMatch(rendered, /写真から見える特徴と、まだ確認できない点を並べています/);
  assert.doesNotMatch(rendered, /名前はこれから/);
  assert.doesNotMatch(rendered, /次に撮るとよい写真/);
  const feedbackBlock = rendered.match(/data-ai-feedback[\s\S]*?<\/section>/)?.[0] ?? "";
  assert.doesNotMatch(feedbackBlock, /比べやすくなります/);
});

test("card mode suppresses saved advice prose, trims next_photo to a noun, omits photoInference/hedge wording, and deduplicates evidence", () => {
  const cardWithDupEvidence = {
    ...detail.observations[0]!,
    aiSuggestions: [
      {
        suggestionId: "ai-dup",
        proposedName: "ナミアゲハ",
        proposedScientificName: "Papilio xuthus",
        proposedRank: "species",
        visualEvidence: ["実物の生体詳細"],
        shootingAdvice: ["腹部の裏面を撮影すると比べやすくなります"],
        provisional: true as const,
      },
    ],
  };
  const rendered = renderObservationFirstRecordDetailHtml(
    { ...detail, owner: false, observations: [cardWithDupEvidence] },
    {
      lang: "ja",
      title: "ナミアゲハ",
      observedLabel: "2026年11月23日",
      note: null,
      aiFeedback: "全景とあわせて特徴的な模様を撮影することで、情報のつながりがより伝わりやすくなります。あわせて記録することをおすすめします。",
      aiNextPhoto: "腹部の裏面が分かる角度からの撮影",
      aiCandidateInsights: [
        {
          name: "ナミアゲハ",
          scientificName: "Papilio xuthus",
          supportingFeatures: ["実物の生体詳細"],
          missingFeatures: ["後翅の模様"],
          contradictions: [],
        },
      ],
      environment: { place_type: "woodland", environment_record_status: "auto_draft" },
      media: [{ mediaId: "p1", mediaKind: "photo", url: "https://media.example/1.webp" }],
      actionNonce: "nonce-concise",
      viewerAuthenticated: false,
    },
  );
  assert.doesNotMatch(rendered, /AIからの短いメモ|伝わりやすくなります|おすすめします/);
  assert.doesNotMatch(rendered, /次に撮るとよい写真/);
  assert.doesNotMatch(rendered, /が分かる角度からの撮影/);
  assert.doesNotMatch(rendered, /写真から読み取った候補です/);
  assert.match(rendered, /<li>林の中<\/li>/);
  assert.doesNotMatch(rendered, /林の中のようです/);
  assert.equal((rendered.match(/実物の生体詳細/g) ?? []).length, 1);
});

test("AI sections carry explicit AI label across all locales and consolidate next-photo guidance without repeating missing features", () => {
  const card = {
    ...detail.observations[0]!,
    aiSuggestions: [
      {
        suggestionId: "ai-cons",
        proposedName: "ナミアゲハ",
        proposedScientificName: "Papilio xuthus",
        proposedRank: "species",
        visualEvidence: ["前翅の模様"],
        shootingAdvice: ["実物の生体や周囲の自然環境の詳細が分かる部位・角度"],
        provisional: true as const,
      },
    ],
  };
  const rendered = renderObservationFirstRecordDetailHtml(
    { ...detail, owner: false, observations: [card] },
    {
      lang: "ja",
      title: "ナミアゲハ",
      observedLabel: "2026年11月23日",
      note: null,
      aiFeedback: null,
      aiNote: [{ slot: 1, text: "木のまわりに草が茂り、日当たりの差が生まれています。" }],
      aiNextPhoto: "実物の生体や周囲の自然環境の詳細が分かる部位・角度",
      aiCandidateInsights: [
        {
          name: "ナミアゲハ",
          scientificName: "Papilio xuthus",
          supportingFeatures: ["前翅の模様"],
          missingFeatures: ["実物の生体詳細"],
          contradictions: [],
        },
      ],
      sceneElements: ["trees_shrubs"],
      detectionState: "detected",
      environment: { place_type: "woodland", environment_record_status: "auto_draft" },
      media: [{ mediaId: "p1", mediaKind: "photo", url: "https://media.example/1.webp" }],
      actionNonce: "nonce-ai-label",
      viewerAuthenticated: false,
    },
  );
  const bodyHtml = rendered.match(/<main\b[\s\S]*<\/main>/)?.[0] ?? "";
  const visibleText = bodyHtml.replace(/<[^>]*>/gu, " ");
  assert.match(visibleText, /題名とこの文章はAIが作成しました/);
  assert.match(visibleText, /この説明はAIが作成しました/);
  assert.match(visibleText, /この場所のようすはAIが読み取りました/);
  assert.equal((bodyHtml.match(/class="of-ai-note"/g) ?? []).length, 3);
  assert.equal((bodyHtml.match(/AIのコメント/g) ?? []).length, 1);
  assert.match(rendered, /確認の印がない名前と場所のようすは、AIが推定したものです。/);
  assert.doesNotMatch(rendered, /of-ai-badge|AIの見立て|AIからの短いメモ|AIが見つけた/);
  assert.doesNotMatch(rendered, /もう少し詳しく調べるには/);
  assert.doesNotMatch(rendered, /candidateUncertainty|まだ確認できない点/);
  assert.doesNotMatch(rendered, /次に撮るとよい写真/);
  assert.doesNotMatch(rendered, /の詳細が分かる部位・角度/);
});

test("signboard record with saved illustration-deer candidate suppresses organism candidate and shows 案内板", () => {
  const signCard = {
    ...detail.observations[0]!,
    aiSuggestions: [
      {
        suggestionId: "ai-sign",
        proposedName: "案内板のイラストのシカ",
        proposedScientificName: null,
        proposedRank: "species",
        visualEvidence: ["「四日市市少年自然の家パノラマ図」の案内板"],
        shootingAdvice: [],
        provisional: true as const,
      },
    ],
  };
  const rendered = renderObservationFirstRecordDetailHtml(
    { ...detail, owner: false, observations: [signCard] },
    {
      lang: "ja",
      title: "自然の記録",
      titleIsFallback: true,
      observedLabel: "2026年11月23日",
      note: null,
      aiFeedback: null,
      aiNextPhoto: "実物の生体や周囲の自然環境の詳細が分かる部位・角度",
      aiCandidateInsights: [
        {
          name: "案内板のイラストのシカ",
          scientificName: null,
          supportingFeatures: ["「四日市市少年自然の家パノラマ図」の案内板"],
          missingFeatures: [],
          contradictions: [],
        },
      ],
      sceneElements: ["trees_shrubs"],
      detectionState: "detected",
      media: [{ mediaId: "p1", mediaKind: "photo", url: "https://media.example/1.webp" }],
      actionNonce: "nonce-signboard",
      viewerAuthenticated: false,
    },
  );
  assert.match(rendered, /<h1>四日市市少年自然の家パノラマ図<\/h1>/);
  assert.doesNotMatch(rendered, /<h1>自然の記録<\/h1>/);
  assert.doesNotMatch(rendered, /シカかもしれません|案内板のイラストのシカ/);
  assert.doesNotMatch(rendered, /次に撮るとよい写真：実物の生体/);
  assert.equal((rendered.match(/id="of-summary-title">見つかったもの</g) ?? []).length, 1);
  assert.match(rendered, /<span class="of-found-name">案内板<\/span><span class="of-found-status is-ai">AIの候補・未確認<\/span>/);
  const bodyHtml = rendered.match(/<main\b[\s\S]*<\/main>/)?.[0] ?? "";
  assert.equal((bodyHtml.match(/AIの候補・未確認/g) ?? []).length, 1);

  const signCardNoQuote = {
    ...signCard,
    aiSuggestions: [
      {
        ...signCard.aiSuggestions[0]!,
        visualEvidence: ["案内板のイラスト"],
      },
    ],
  };
  const withFallbackOcrTitle = renderObservationFirstRecordDetailHtml(
    { ...detail, owner: false, observations: [signCardNoQuote] },
    {
      lang: "ja",
      title: "自然の記録",
      titleIsFallback: true,
      observedLabel: "2026-11-23 09:00",
      publicLocationLabel: "四日市市",
      note: "",
      media: [],
      actionNonce: "nonce-signboard-2",
      signboardTitle: "四日市市少年自然の家パノラマ図",
      aiFeedback: "",
    },
  );
  assert.match(withFallbackOcrTitle, /<title>四日市市少年自然の家パノラマ図 \| ZUKAN<\/title>/);
  assert.match(withFallbackOcrTitle, /<h1>四日市市少年自然の家パノラマ図<\/h1>/);
});

test("resolveLiveSignboardTitle runs OCR in waitUntil without blocking first render and caches failures for 24h", async () => {
  const bucket = new Map<string, string>();
  const env = {
    GEMINI_API_KEY: "test-key",
    ASSET_BUCKET: {
      async get(key: string) {
        const val = bucket.get(key);
        if (val === undefined) return null;
        return { body: new Response(val).body, httpMetadata: { contentType: "application/json" } };
      },
      async put(key: string, value: string) {
        bucket.set(key, value);
      },
    },
    OBS_DB: {
      prepare() {
        return {
          bind() {
            return {
              async first() {
                return { public_derivative_key: "photo/1.webp", mime: "image/webp" };
              },
            };
          },
        };
      },
    },
  } as unknown as Parameters<typeof resolveLiveSignboardTitle>[2];

  bucket.set("photo/1.webp", "fake-bytes");
  const pending: Promise<unknown>[] = [];
  const ctx = { waitUntil(p: Promise<unknown>) { pending.push(p); } } as unknown as Parameters<typeof resolveLiveSignboardTitle>[3];
  const origFetch = globalThis.fetch;
  let fetchCalls = 0;
  globalThis.fetch = (async () => {
    fetchCalls += 1;
    return new Response("upstream error", { status: 500 });
  }) as typeof fetch;

  try {
    const first = await resolveLiveSignboardTitle("visit-fail", "asset-1", env, ctx);
    assert.equal(first, null);
    assert.equal(pending.length, 1, "first miss schedules background OCR via waitUntil");
    await Promise.all(pending);
    assert.equal(fetchCalls, 1);

    const cachedRaw = bucket.get("signboard-title/visit-fail.json");
    assert.ok(cachedRaw, "failure must be persisted in R2 cache");
    assert.equal(JSON.parse(cachedRaw).status, "failed");

    const secondPending: Promise<unknown>[] = [];
    const secondCtx = { waitUntil(p: Promise<unknown>) { secondPending.push(p); } } as unknown as Parameters<typeof resolveLiveSignboardTitle>[3];
    const second = await resolveLiveSignboardTitle("visit-fail", "asset-1", env, secondCtx);
    assert.equal(second, null);
    assert.equal(secondPending.length, 0, "failed OCR must not be retried within 24h");
    assert.equal(fetchCalls, 1);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("resolveLiveSignboardTitle writes the resolved signboard title through to record_title_index", async () => {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(readFileSync(new URL("../migrations/observations/0142_record_title_index.sql", import.meta.url), "utf8"));
  sqlite.exec("CREATE TABLE asset_ledger (asset_id TEXT PRIMARY KEY, public_derivative_key TEXT, mime TEXT)");
  sqlite
    .prepare("INSERT INTO asset_ledger (asset_id, public_derivative_key, mime) VALUES (?, ?, ?)")
    .run("asset-1", "photo/1.webp", "image/webp");
  sqlite
    .prepare("INSERT INTO record_title_index (observation_id, custom_title, signboard_title, updated_at) VALUES (?, ?, ?, ?)")
    .run("visit-signboard", "記録の題名", null, "2026-01-01T00:00:00.000Z");
  const db = {
    prepare(query: string) {
      let values: unknown[] = [];
      const stmt = {
        bind(...args: unknown[]) {
          values = args;
          return stmt;
        },
        async first<T>() {
          return (sqlite.prepare(query).get(...(values as never[])) as T | undefined) ?? null;
        },
        async run() {
          return { meta: { changes: Number(sqlite.prepare(query).run(...(values as never[])).changes) } };
        },
      };
      return stmt;
    },
  } as unknown as Parameters<typeof resolveLiveSignboardTitle>[2]["OBS_DB"];
  const bucket = new Map<string, string>();
  bucket.set("photo/1.webp", "fake-bytes");
  bucket.set("record-title/visit-signboard.json", JSON.stringify({ title: "記録の題名" }));
  const env = {
    GEMINI_API_KEY: "test-key",
    ASSET_BUCKET: {
      async get(key: string) {
        const val = bucket.get(key);
        if (val === undefined) return null;
        return { body: new Response(val).body, httpMetadata: { contentType: "application/json" } };
      },
      async put(key: string, value: string) {
        bucket.set(key, value);
      },
    },
    OBS_DB: db,
  } as unknown as Parameters<typeof resolveLiveSignboardTitle>[2];
  const pending: Promise<unknown>[] = [];
  const ctx = { waitUntil(p: Promise<unknown>) { pending.push(p); } } as unknown as Parameters<typeof resolveLiveSignboardTitle>[3];
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ title: "里山の案内板" }) }] } }] }),
      { status: 200 },
    )) as typeof fetch;
  const readRow = (id: string) => {
    const row = sqlite
      .prepare("SELECT custom_title, signboard_title FROM record_title_index WHERE observation_id = ?")
      .get(id) as { custom_title: string | null; signboard_title: string | null } | undefined;
    return row ? { custom_title: row.custom_title, signboard_title: row.signboard_title } : undefined;
  };
  try {
    const first = await resolveLiveSignboardTitle("visit-signboard", "asset-1", env, ctx);
    assert.equal(first, null);
    assert.equal(pending.length, 1);
    await Promise.all(pending);
    assert.deepEqual(readRow("visit-signboard"), { custom_title: "記録の題名", signboard_title: "里山の案内板" });
    const cached = await resolveLiveSignboardTitle("visit-signboard", "asset-1", env, ctx);
    assert.equal(cached, "里山の案内板");
    assert.equal(pending.length, 1);

    const newPending: Promise<unknown>[] = [];
    const newCtx = { waitUntil(p: Promise<unknown>) { newPending.push(p); } } as unknown as Parameters<typeof resolveLiveSignboardTitle>[3];
    const firstNew = await resolveLiveSignboardTitle("visit-signboard-new", "asset-1", env, newCtx);
    assert.equal(firstNew, null);
    await Promise.all(newPending);
    assert.deepEqual(readRow("visit-signboard-new"), { custom_title: null, signboard_title: "里山の案内板" });

    sqlite
      .prepare("INSERT INTO record_title_index (observation_id, custom_title, signboard_title, updated_at) VALUES (?, ?, ?, ?)")
      .run("visit-bad-custom", "既存の題名", null, "2026-01-01T00:00:00.000Z");
    bucket.set("record-title/visit-bad-custom.json", "{broken");
    const badPending: Promise<unknown>[] = [];
    const badCtx = { waitUntil(p: Promise<unknown>) { badPending.push(p); } } as unknown as Parameters<typeof resolveLiveSignboardTitle>[3];
    const firstBad = await resolveLiveSignboardTitle("visit-bad-custom", "asset-1", env, badCtx);
    assert.equal(firstBad, null);
    await Promise.all(badPending);
    assert.deepEqual(readRow("visit-bad-custom"), { custom_title: "既存の題名", signboard_title: "里山の案内板" });
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("resolveLiveSignboardTitle only writes the index for ready signboard results and preserves confirmed values otherwise", async () => {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(readFileSync(new URL("../migrations/observations/0142_record_title_index.sql", import.meta.url), "utf8"));
  sqlite.exec("CREATE TABLE asset_ledger (asset_id TEXT PRIMARY KEY, public_derivative_key TEXT, mime TEXT)");
  sqlite
    .prepare("INSERT INTO asset_ledger (asset_id, public_derivative_key, mime) VALUES (?, ?, ?)")
    .run("asset-1", "photo/1.webp", "image/webp");
  sqlite
    .prepare("INSERT INTO asset_ledger (asset_id, public_derivative_key, mime) VALUES (?, ?, ?)")
    .run("asset-missing", null, "image/webp");
  const insertRow = sqlite.prepare(
    "INSERT INTO record_title_index (observation_id, custom_title, signboard_title, updated_at) VALUES (?, ?, ?, ?)",
  );
  for (const id of ["visit-ready", "visit-unreadable", "visit-unreadable-asset", "visit-failed-http", "visit-failed-exception"]) {
    insertRow.run(id, "記録の題名", "既存の看板", "2026-01-01T00:00:00.000Z");
  }
  const db = {
    prepare(query: string) {
      let values: unknown[] = [];
      const stmt = {
        bind(...args: unknown[]) {
          values = args;
          return stmt;
        },
        async first<T>() {
          return (sqlite.prepare(query).get(...(values as never[])) as T | undefined) ?? null;
        },
        async run() {
          return { meta: { changes: Number(sqlite.prepare(query).run(...(values as never[])).changes) } };
        },
      };
      return stmt;
    },
  } as unknown as Parameters<typeof resolveLiveSignboardTitle>[2]["OBS_DB"];
  const bucket = new Map<string, string>();
  bucket.set("photo/1.webp", "fake-bytes");
  bucket.set("record-title/visit-ready.json", JSON.stringify({ title: "記録の題名" }));
  const env = {
    GEMINI_API_KEY: "test-key",
    ASSET_BUCKET: {
      async get(key: string) {
        const val = bucket.get(key);
        if (val === undefined) return null;
        return { body: new Response(val).body, httpMetadata: { contentType: "application/json" } };
      },
      async put(key: string, value: string) {
        bucket.set(key, value);
      },
    },
    OBS_DB: db,
  } as unknown as Parameters<typeof resolveLiveSignboardTitle>[2];
  const readRow = (id: string) => {
    const row = sqlite
      .prepare("SELECT custom_title, signboard_title FROM record_title_index WHERE observation_id = ?")
      .get(id) as { custom_title: string | null; signboard_title: string | null } | undefined;
    return row ? { custom_title: row.custom_title, signboard_title: row.signboard_title } : undefined;
  };
  const responses: Array<() => Response> = [
    () =>
      new Response(
        JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ title: "里山の案内板" }) }] } }] }),
        { status: 200 },
      ),
    () =>
      new Response(
        JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ title: "" }) }] } }] }),
        { status: 200 },
      ),
    () => new Response("upstream error", { status: 500 }),
    () =>
      new Response(
        JSON.stringify({ candidates: [{ content: { parts: [{ text: "not-json" }] } }] }),
        { status: 200 },
      ),
  ];
  let fetchCalls = 0;
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async () => {
    const next = responses[fetchCalls];
    fetchCalls += 1;
    if (!next) throw new Error("unexpected_fetch");
    return next();
  }) as typeof fetch;
  const run = async (id: string, assetId = "asset-1") => {
    const pending: Promise<unknown>[] = [];
    const ctx = { waitUntil(p: Promise<unknown>) { pending.push(p); } } as unknown as Parameters<typeof resolveLiveSignboardTitle>[3];
    const first = await resolveLiveSignboardTitle(id, assetId, env, ctx);
    assert.equal(first, null);
    await Promise.all(pending);
  };
  try {
    await run("visit-ready");
    assert.deepEqual(readRow("visit-ready"), { custom_title: "記録の題名", signboard_title: "里山の案内板" });
    assert.equal(JSON.parse(bucket.get("signboard-title/visit-ready.json") ?? "{}").status, "ready");

    await run("visit-unreadable");
    assert.deepEqual(readRow("visit-unreadable"), { custom_title: "記録の題名", signboard_title: "既存の看板" });
    assert.equal(JSON.parse(bucket.get("signboard-title/visit-unreadable.json") ?? "{}").status, "unreadable");

    await run("visit-unreadable-asset", "asset-missing");
    assert.deepEqual(readRow("visit-unreadable-asset"), { custom_title: "記録の題名", signboard_title: "既存の看板" });
    assert.equal(bucket.has("signboard-title/visit-unreadable-asset.json"), false);

    await run("visit-failed-http");
    assert.deepEqual(readRow("visit-failed-http"), { custom_title: "記録の題名", signboard_title: "既存の看板" });
    assert.equal(JSON.parse(bucket.get("signboard-title/visit-failed-http.json") ?? "{}").status, "failed");

    await run("visit-failed-exception");
    assert.deepEqual(readRow("visit-failed-exception"), { custom_title: "記録の題名", signboard_title: "既存の看板" });
    assert.equal(JSON.parse(bucket.get("signboard-title/visit-failed-exception.json") ?? "{}").status, "failed");
    assert.equal(fetchCalls, 4);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("record detail shows owner title edit form and role-based provenance without user names", () => {
  const withMultiProposers = {
    ...detail,
    owner: true,
    observations: [
      {
        ...detail.observations[0]!,
        acceptedIdentification: { claimId: "acc-1", actorType: "owner" as const, actorId: "u1", proposalActorType: "owner" as const, proposedName: "キアゲハ", proposedScientificName: null, proposedRank: "species", humanDecision: true as const },
        communityIdentifications: [
          { claimId: "c1", actorType: "community_member" as const, proposedName: "ナミアゲハ", proposedScientificName: null, proposedRank: "species", stance: "support" as const, accepted: false },
          { claimId: "c2", actorType: "community_member" as const, proposedName: "ナミアゲハ", proposedScientificName: null, proposedRank: "species", stance: "support" as const, accepted: false },
        ],
      },
    ],
  };
  const ownerHtml = renderObservationFirstRecordDetailHtml(withMultiProposers, {
    lang: "ja",
    title: "キアゲハ",
    observedLabel: "2026年11月23日",
    publicLocationLabel: "静岡県浜松市",
    note: "",
    media: [],
    actionNonce: "nonce-roles",
  });
  assert.match(ownerHtml, /data-title-edit/);
  assert.match(ownerHtml, /<p class="of-title-edit"><a href="#of-manage-body" data-of-open="manage">題名を編集<\/a><\/p>/);
  assert.match(ownerHtml, /name="action" value="set_title"/);
  assert.match(ownerHtml, /記録した人が確認/);
  assert.match(ownerHtml, /ナミアゲハ.*ほかの人 2人/);

  const withCustomTitle = renderObservationFirstRecordDetailHtml(withMultiProposers, {
    lang: "ja",
    title: "キアゲハ",
    customTitle: "里山のチョウと野草",
    aiFeedback: "林縁の草地でよく見られます。",
    aiNote: [{ slot: 1, text: "木のまわりに草が茂り、日当たりの差が生まれています。" }],
    observedLabel: "2026年11月23日",
    publicLocationLabel: "静岡県浜松市",
    note: "",
    media: [],
    actionNonce: "nonce-custom-title",
  });
  assert.match(withCustomTitle, /<h1>里山のチョウと野草<\/h1>/);
  assert.match(withCustomTitle, /name="action" value="reset_title"/);
  assert.match(withCustomTitle, /自動の題名に戻す/);
  assert.match(withCustomTitle, /この文章はAIが作成しました/);
  assert.doesNotMatch(withCustomTitle, /題名とこの文章はAIが作成しました/);

  const guestHtml = renderObservationFirstRecordDetailHtml({ ...withMultiProposers, owner: false }, {
    lang: "ja",
    title: "キアゲハ",
    observedLabel: "2026年11月23日",
    publicLocationLabel: "静岡県浜松市",
    note: "",
    media: [],
    actionNonce: "nonce-roles-guest",
  });
  assert.doesNotMatch(guestHtml, /class="of-title-edit"/);
});


test("signboard, object, food, and person records do not fall back to 自然の記録 or biological advice", () => {
  const signboardWithIllustratedDeer = {
    ...detail,
    observations: [
      {
        ...detail.observations[0]!,
        acceptedIdentification: null,
        communityIdentifications: [],
        aiSuggestions: [
          {
            suggestionId: "ai-deer",
            proposedName: "シカ",
            proposedScientificName: "Cervus nippon",
            proposedRank: "species",
            visualEvidence: ["案内板のイラストに描かれたシカ"],
            shootingAdvice: [],
            provisional: true as const,
          },
        ],
      },
    ],
  };

  const signboardHtml = renderObservationFirstRecordDetailHtml(signboardWithIllustratedDeer, {
    lang: "ja",
    title: "自然の記録",
    titleIsFallback: true,
    recordClass: "document",
    observedLabel: "2026年11月23日",
    note: null,
    actionNonce: "n-sign",
    aiFeedback: "公園入口の看板「四日市市少年自然の家パノラマ図」です。",
    aiNextPhoto: "実物の生体や周囲の自然環境の詳細が分かる部位・角度",
    media: [{ mediaId: "m1", mediaKind: "photo", url: "/media/sign.jpg" }],
  });
  assert.match(signboardHtml, /<h1>四日市市少年自然の家パノラマ図<\/h1>/);
  assert.match(signboardHtml, /案内板/);
  assert.doesNotMatch(signboardHtml, /<h1>自然の記録<\/h1>/);
  assert.doesNotMatch(signboardHtml, /実物の生体/);
  assert.doesNotMatch(signboardHtml, />シカ</);

  const objectHtml = renderObservationFirstRecordDetailHtml(detail, {
    lang: "ja",
    title: "名前待ち",
    titleIsFallback: true,
    recordClass: "object",
    observedLabel: "2026年11月23日",
    note: null,
    actionNonce: "n-obj",
    aiNextPhoto: "実物の生体や周囲の自然環境の詳細が分かる部位・角度",
    media: [{ mediaId: "m2", mediaKind: "photo", url: "/media/building.jpg" }],
  });
  assert.match(objectHtml, /<h1>まちの記録<\/h1>/);
  assert.match(objectHtml, /建物・人工物/);
  assert.doesNotMatch(objectHtml, /<h1>自然の記録<\/h1>/);
  assert.doesNotMatch(objectHtml, /実物の生体/);

  const foodHtml = renderObservationFirstRecordDetailHtml(detail, {
    lang: "ja",
    title: "名前待ち",
    titleIsFallback: true,
    recordClass: "food",
    observedLabel: "2026年11月23日",
    note: null,
    actionNonce: "n-food",
    media: [{ mediaId: "m3", mediaKind: "photo", url: "/media/food.jpg" }],
  });
  assert.match(foodHtml, /<h1>食の記録<\/h1>/);
  assert.match(foodHtml, /料理・食/);
  assert.doesNotMatch(foodHtml, /<h1>自然の記録<\/h1>/);

  const personHtml = renderObservationFirstRecordDetailHtml(detail, {
    lang: "ja",
    title: "名前待ち",
    titleIsFallback: true,
    recordClass: "person",
    observedLabel: "2026年11月23日",
    note: null,
    actionNonce: "n-person",
    media: [{ mediaId: "m4", mediaKind: "photo", url: "/media/people.jpg" }],
  });
  assert.match(personHtml, /<h1>活動の記録<\/h1>/);
  assert.match(personHtml, /人の集まり・活動/);
  assert.doesNotMatch(personHtml, /<h1>自然の記録<\/h1>/);
});

test("AI note renders as one headless paragraph with the AI disclosure, slot 3 only for the owner, and never a banned phrase", () => {
  const aiNote = [
    { slot: 1 as const, text: "コサギらしい鳥が、浅い水辺に立っています。" },
    { slot: 2 as const, text: "足もとの面は人工の面に見えます。" },
    { slot: 3 as const, text: "次は少し離れて、場所全体も一緒に入れると、まわりの変化も残せます。" },
  ];
  const presentation = { lang: "ja" as const, title: "水辺の記録", observedLabel: "2026年11月25日", note: null, media: [], actionNonce: "nonce-ai-note", viewerAuthenticated: true, aiNote };
  const ownerHtml = renderObservationFirstRecordDetailHtml({ ...detail, owner: true }, presentation);
  const otherHtml = renderObservationFirstRecordDetailHtml({ ...detail, owner: false }, presentation);
  for (const slot of [1, 2, 3]) assert.match(ownerHtml, new RegExp(`data-ai-note-slot="${slot}"`));
  assert.match(otherHtml, /data-ai-note-slot="1"/);
  assert.match(otherHtml, /data-ai-note-slot="2"/);
  assert.doesNotMatch(otherHtml, /data-ai-note-slot="3"|次は少し離れて/);
  const block = ownerHtml.match(/<section class="of-note" data-ai-feedback data-ai-note[\s\S]*?<\/section>/)?.[0] ?? "";
  assert.doesNotMatch(block, /<h2|次に撮るなら|次に撮るとよい写真/);
  assert.match(block, /題名とこの文章はAIが作成しました/);
  const banned = renderObservationFirstRecordDetailHtml({ ...detail, owner: true }, { ...presentation, aiNote: [{ slot: 1, text: "水面がよく撮れています。" }, { slot: 2, text: "上手ですね。" }] });
  assert.doesNotMatch(banned, /よく撮れ|上手ですね|data-ai-note-slot/);
  const empty = renderObservationFirstRecordDetailHtml({ ...detail, owner: true }, { ...presentation, aiNote: [] });
  assert.doesNotMatch(empty, /<section class="of-note" data-ai-feedback/);
  const english = renderObservationFirstRecordDetailHtml({ ...detail, owner: true }, { ...presentation, lang: "en", aiNote });
  assert.doesNotMatch(english, /data-ai-note-slot/);
});

const mockPresentation = {
  lang: "ja" as const,
  title: "アオサギの記録",
  observedLabel: "2026年9月18日（金）15:20",
  note: null,
  publicLocationLabel: "浜松市中央区 ・ およそ半径1km以内",
  media: [{ mediaId: "m1", mediaKind: "photo" as const, url: "https://media.example/heron.jpg" }],
  environment: { place_type: "water_edge", contact_surface: "artificial", surrounding_cover: "low_grass", environment_condition: "sunny", human_change: "mowing", place_type_source: "derived", environment_record_status: "auto_draft" },
  sceneElements: ["water", "low_grass"],
  related: [{ recordId: "near-1", title: "近くの記録", observedLabel: "2026年9月18日", photoUrl: "https://media.example/near.jpg" }],
  aiNote: [
    { slot: 1 as const, text: "水面と足もとが入り、アオサギの立つ深さをたどれます。" },
    { slot: 2 as const, text: "アオサギは浅い水辺でじっと待って魚をとります。" },
  ],
  countBand: { text: "この記録で、みなと川の土手の秋の記録が12件になりました", href: "/api/v1/records/visit-ui-contract/place-season" },
  actionNonce: "nonce-mock",
};
const mainOf = (html: string): string => html.match(/<main\b[\s\S]*<\/main>/)?.[0] ?? "";
const renderMain = (...args: Parameters<typeof renderObservationFirstRecordDetailHtml>): string => mainOf(renderObservationFirstRecordDetailHtml(...args));
const orderMarks = ['class="of-media-stage"', 'class="of-record-info"', 'id="of-summary-title"', "data-ai-feedback", "data-count-band", 'id="of-environment-title"', 'class="of-capture"', 'id="of-related-title"', 'class="of-bottom-actions"'];

test("record page follows the mock order and the owner variant shows fix-name, settings and the visibility chip", () => {
  const html = renderMain({ ...detail, owner: true }, { ...mockPresentation, viewerAuthenticated: true });
  const at = orderMarks.map((mark) => html.indexOf(mark));
  assert.ok(at.every((index) => index >= 0), JSON.stringify(at));
  assert.deepEqual([...at].sort((a, b) => a - b), at);
  assert.match(html, /<a class="of-found-link" href="#of-reading-body" data-of-open="of-reading">名前を直す<\/a>/);
  assert.match(html, /<a class="of-cta" href="#of-reading-body" data-of-open="of-reading">名前と場所のようすを直す<\/a>/);
  assert.match(html, /<p class="of-settings-link"><a href="#of-manage-body" data-of-open="manage">この記録の設定<\/a><\/p>/);
  assert.match(html, /data-owner-visibility href="#of-manage-body" data-of-open="manage">公開<\/a>/);
  assert.match(html, /data-location-blur><svg[^>]*>.*?<\/svg>位置はぼかしています<\/span>/);
  assert.match(html, /題名とこの文章はAIが作成しました/);
  assert.match(html, /<span class="of-found-name">水面<\/span><span class="of-found-status is-ai">AIの候補・未確認<\/span>/);
  assert.match(html, /<li>水辺<\/li><li>人工の面<\/li><li>低い草<\/li><li>日が当たっている<\/li><li>草刈りの跡<\/li>/);
  assert.match(html, /この場所のようすはAIが読み取りました/);
  assert.match(html, /<a class="of-band" data-count-band href="\/api\/v1\/records\/visit-ui-contract\/place-season">/);
  assert.doesNotMatch(html, /class="of-login-proposal"|名前や場所のようすを提案する/);
  assert.equal((html.match(/id="of-summary-title"/g) ?? []).length, 1);
});

test("record page for someone else's record keeps one suggest link and bottom button, no owner chip or settings", () => {
  const html = renderMain({ ...detail, owner: false }, { ...mockPresentation, viewerAuthenticated: true });
  const at = orderMarks.map((mark) => html.indexOf(mark));
  assert.ok(at.every((index) => index >= 0), JSON.stringify(at));
  assert.deepEqual([...at].sort((a, b) => a - b), at);
  assert.match(html, /<a class="of-found-link" href="#of-reading-body" data-of-open="of-reading">名前を提案する<\/a>/);
  assert.equal((html.match(/class="of-found-link"/g) ?? []).length, 1);
  assert.match(html, /<a class="of-cta" href="#of-reading-body" data-of-open="of-reading">名前や場所のようすを提案する<\/a>/);
  assert.doesNotMatch(html, /data-owner-visibility|of-settings-link|名前を直す|名前と場所のようすを直す|この記録の設定|id="manage"|set_visibility/);
  assert.doesNotMatch(html, /class="of-login-proposal"/);
  assert.match(html, /題名とこの文章はAIが作成しました/);
  assert.match(html, /位置はぼかしています/);
});

test("record page for a logged-out viewer shows only the login button and sentence", () => {
  const html = renderMain({ ...detail, owner: false }, { ...mockPresentation, viewerAuthenticated: false });
  assert.match(html, /<a class="of-login-proposal" href="[^"]*\/ja\/login\?redirect=[^"]+">ログインする<\/a><p class="of-cta-note">ログインすると、名前の提案や、自分の記録ができます<\/p>/);
  assert.doesNotMatch(html, /class="of-found-link"|class="of-cta"|data-owner-visibility|of-settings-link|名前を直す|名前を提案する<\/a>|名前や場所のようすを提案する|name="action" value="identify"/);
  assert.match(html, /題名とこの文章はAIが作成しました/);
  assert.match(html, /data-count-band/);
});

test("record page omits the band without data and never renders the owner chip for hidden-band records", () => {
  const html = renderMain({ ...detail, owner: true }, { ...mockPresentation, viewerAuthenticated: true, countBand: null });
  assert.doesNotMatch(html, /data-count-band|of-band/);
  const ownerOnly = renderMain({ ...detail, owner: true }, { ...mockPresentation, viewerAuthenticated: true, countBand: { text: "あなたの記録では、初めての水辺です", href: null } });
  assert.match(ownerOnly, /<div class="of-band" data-count-band>/);
  assert.doesNotMatch(ownerOnly, /<a class="of-band"/);
});

test("record page renders the place facts block only when supplied", () => {
  const on = renderMain({ ...detail, owner: false }, { ...mockPresentation, placeFactsHtml: renderPlaceFactsHtml({ elevation_m: 74, slope_deg: 1.2, relief_m: 0.5, relief_kind: "flat", water_distance_m: 160, water_kind: "waterway" }) });
  assert.match(on, /data-place-facts[\s\S]*この場所の地形と水辺[\s\S]*標高[\s\S]*約75m/);
  const off = renderMain({ ...detail, owner: false }, { ...mockPresentation });
  assert.doesNotMatch(off, /data-place-facts|この場所の地形と水辺/);
});

test("multi-photo record keeps per-photo switching with a counter chip", () => {
  const html = renderMain({ ...detail, owner: false }, {
    ...mockPresentation,
    viewerAuthenticated: false,
    media: [
      { mediaId: "m1", mediaKind: "photo", url: "https://media.example/1.jpg" },
      { mediaId: "m2", mediaKind: "photo", url: "https://media.example/2.jpg" },
    ],
  });
  assert.match(html, /data-of-counter data-template="写真 \{n\} \/ 2">写真 1 \/ 2<\/span>/);
  assert.match(html, /<nav class="of-media-switch"/);
  assert.equal((html.match(/class="of-media-slide"/g) ?? []).length, 2);
});

const savedFixture = { savedControlHtml: '<div class="of-saved-control"><button type="button" class="zs-control" data-zukan-save aria-pressed="false"><span>保存</span></button></div>', savedScriptHtml: "<script>window.savedFixture=1;</script>" };
const threePhotos = [
  { mediaId: "m1", mediaKind: "photo" as const, url: "https://media.example/1.jpg" },
  { mediaId: "m2", mediaKind: "photo" as const, url: "https://media.example/2.jpg" },
  { mediaId: "m3", mediaKind: "photo" as const, url: "https://media.example/3.jpg" },
];
const blurOnlyPlace = "位置をぼかしています";

test("own multi-photo record has no bookmark, pencil, status card or duplicate blur line at the top", () => {
  const html = renderObservationFirstRecordDetailHtml({ ...detail, owner: true }, {
    ...mockPresentation, ...savedFixture, viewerAuthenticated: true, media: threePhotos, publicLocationLabel: blurOnlyPlace,
    processingMessage: null, processingStatusPanel: null,
  });
  const main = mainOf(html);
  assert.doesNotMatch(main, /data-zukan-save|of-fab-save|of-saved-control/);
  assert.doesNotMatch(html, /savedFixture/);
  assert.match(main, /class="of-title-edit"/);
  assert.doesNotMatch(main, /この記録の状態|obs-processing-status|AIの候補を見る|data-observation-processing-status/);
  assert.doesNotMatch(main.split('<details class="of-capture')[0]!, /位置をぼかしています/);
  assert.doesNotMatch(main, /of-meta-place/);
  assert.match(main, /<p class="of-meta-date">2026年9月18日（金）15:20 ・ 写真 3枚<\/p>/);
  assert.match(main, /<h1>アオサギの記録<\/h1>/);
  const manage = main.match(/<details class="of-manage[\s\S]*<\/details>/)?.[0] ?? "";
  assert.match(manage, /data-title-edit/);
  assert.match(manage, /name="action" value="set_title"/);
});

test("pending processing status still shows for the owner", () => {
  const html = renderMain({ ...detail, owner: true }, {
    ...mockPresentation, viewerAuthenticated: true, media: threePhotos,
    processingMessage: "写真からわかることを調べています。", processingStatusPanel: '<section data-observation-processing-status>調べています</section>',
  });
  assert.match(html, /data-observation-processing-status/);
  assert.match(html, /写真からわかることを調べています。/);
});

test("someone else's record carries the bookmark only as a small icon next to share in the photo corner", () => {
  const html = renderMain({ ...detail, owner: false }, { ...mockPresentation, ...savedFixture, viewerAuthenticated: true, media: threePhotos });
  assert.equal((html.match(/data-zukan-save/g) ?? []).length, 1);
  const share = html.indexOf("of-fab-share");
  const save = html.indexOf("of-fab-save");
  const frameEnd = html.indexOf('class="of-panel"');
  assert.ok(share >= 0 && save > share && save < frameEnd, JSON.stringify([share, save, frameEnd]));
  assert.doesNotMatch(html, /<div class="of-actions">/);
  assert.match(html, /data-record-visibility>公開<\/span>/);
  assert.doesNotMatch(html, /この記録の状態|of-title-edit|data-owner-visibility/);
});

test("logged-out viewer gets no bookmark and no status card", () => {
  const html = renderMain({ ...detail, owner: false }, { ...mockPresentation, viewerAuthenticated: false, media: threePhotos });
  assert.doesNotMatch(html, /data-zukan-save|of-fab-save|この記録の状態|of-title-edit/);
  assert.match(html, /of-fab-share/);
});

test("photo switcher uses thumbnails with explicit colors and never the visited-link default", () => {
  const full = renderObservationFirstRecordDetailHtml({ ...detail, owner: true }, { ...mockPresentation, viewerAuthenticated: true, media: threePhotos });
  const switcher = full.match(/<nav class="of-media-switch"[\s\S]*?<\/nav>/)?.[0] ?? "";
  assert.equal((switcher.match(/<a class="of-thumb"/g) ?? []).length, 3);
  assert.equal((switcher.match(/<img src="https:\/\/media\.example\/[123]\.jpg"/g) ?? []).length, 3);
  assert.doesNotMatch(switcher, /<a href=/);
  assert.match(switcher, /<a class="of-thumb" href="#record-media-1" data-of-thumb="0" aria-label="写真 1" aria-current="true">/);
  assert.doesNotMatch(full, /class="of-media-nav"/);
  assert.match(full, /a\.of-thumb:visited\{[^}]*color:var\(--zukan-text-primary\)/);
  assert.match(full, /:is\(\.of-page,\.of-header\) a:not\(\[class\],\[aria-current\]\):visited\{color:var\(--zukan-link\)\}/);
  assert.doesNotMatch(full, /purple|#551a8b/i);
  const single = renderObservationFirstRecordDetailHtml({ ...detail, owner: true }, { ...mockPresentation, viewerAuthenticated: true });
  assert.doesNotMatch(single, /<nav class="of-media-switch"|写真 \d+枚/);
});

test("own record order: photo, title, date, thumbnails, found, note, band, place, capture, nearby, button, settings", () => {
  const html = renderMain({ ...detail, owner: true }, { ...mockPresentation, viewerAuthenticated: true, media: threePhotos });
  const marks = ['class="of-media-stage"', "<h1>", 'class="of-meta-date"', 'class="of-media-switch"', 'id="of-summary-title"', "data-ai-feedback", "data-count-band", 'id="of-environment-title"', 'class="of-capture"', 'id="of-related-title"', 'class="of-bottom-actions"', 'id="manage"'];
  const at = marks.map((mark) => html.indexOf(mark));
  assert.ok(at.every((index) => index >= 0), JSON.stringify(at));
  assert.deepEqual([...at].sort((a, b) => a - b), at);
});

test("record title: named organism, then scene words, then the date, never 自然の記録", () => {
  const bare = { ...detail, owner: false, observations: [] as ObservationFirstRecordDetail["observations"] };
  const base = { lang: "ja" as const, note: null, media: [], actionNonce: "nonce-title-rule", observedLabel: "2026年7月28日（火）09:00" };
  const named = renderObservationFirstRecordDetailHtml(bare, { ...base, title: "ツツジ属" });
  assert.match(named, /<h1>ツツジ属の記録<\/h1>/);
  const already = renderObservationFirstRecordDetailHtml(bare, { ...base, title: "アオサギの記録" });
  assert.match(already, /<h1>アオサギの記録<\/h1>/);
  const scene = renderObservationFirstRecordDetailHtml(bare, { ...base, title: "自然の記録", titleIsFallback: true, sceneElements: ["water", "low_grass"] });
  assert.match(scene, /<h1>水面と草むらの記録<\/h1>/);
  assert.match(scene, /<title>水面と草むらの記録 \| ZUKAN<\/title>/);
  const long = renderObservationFirstRecordDetailHtml(bare, { ...base, title: "自然の記録", titleIsFallback: true, sceneElements: ["built_surface", "trees_shrubs"] });
  assert.match(long, /<h1>舗装・構造物の記録<\/h1>/);
  const dated = renderObservationFirstRecordDetailHtml(bare, { ...base, title: "自然の記録", titleIsFallback: true });
  assert.match(dated, /<h1>7月28日の記録<\/h1>/);
  for (const html of [named, already, scene, long, dated]) {
    assert.doesNotMatch(html, /<h1>自然の記録<\/h1>/);
    assert.ok((html.match(/<h1>([^<]*)<\/h1>/)?.[1] ?? "").length <= 12);
  }
  const undated = renderObservationFirstRecordDetailHtml(bare, { ...base, observedLabel: "", title: "自然の記録", titleIsFallback: true });
  assert.match(undated, /<h1>新しい記録<\/h1>/);
  const english = renderObservationFirstRecordDetailHtml(bare, { ...base, lang: "en", observedLabel: "7/28/2026, 09:00", title: "Nature record", titleIsFallback: true });
  assert.match(english, /<h1>Record of 7\/28<\/h1>/);
});

test("owner gets a per-photo rotate control in settings; guests do not", () => {
  const photos = [
    { mediaId: "asset-a", mediaKind: "photo" as const, url: "https://media.example/a.jpg" },
    { mediaId: "asset-b", mediaKind: "photo" as const, url: "https://media.example/b.jpg" },
  ];
  const owner = renderObservationFirstRecordDetailHtml({ ...detail, owner: true }, { lang: "ja", title: "庭", observedLabel: "2026年7月28日", note: null, media: photos, actionNonce: "nonce-rotate" });
  const forms = owner.match(/<form class="of-rotate-row"[\s\S]*?<\/form>/g) ?? [];
  assert.equal(forms.length, 2);
  assert.match(forms[0]!, /name="action" value="rotate_media"/);
  assert.match(forms[0]!, /name="media_id" value="asset-a"/);
  assert.ok(forms[0]!.includes('name="degrees" value="270">左に回す</button>') && forms[0]!.includes('name="degrees" value="90">右に回す</button>'));
  assert.match(forms[1]!, /name="media_id" value="asset-b"/);
  const guest = renderObservationFirstRecordDetailHtml({ ...detail, owner: false }, { lang: "ja", title: "庭", observedLabel: "2026年7月28日", note: null, media: photos, actionNonce: "nonce-rotate" });
  assert.doesNotMatch(guest, /value="rotate_media"|<form class="of-rotate-row"/);
});

test("owner gets a per-photo replace control with the no-undo note; guests do not", () => {
  const photos = [
    { mediaId: "asset-a", mediaKind: "photo" as const, url: "https://media.example/a.jpg" },
    { mediaId: "asset-b", mediaKind: "photo" as const, url: "https://media.example/b.jpg" },
  ];
  const owner = renderObservationFirstRecordDetailHtml({ ...detail, owner: true }, { lang: "ja", title: "庭", observedLabel: "2026年7月28日", note: null, media: photos, actionNonce: "nonce-replace" });
  const forms = owner.match(/<form class="of-replace-row"[\s\S]*?<\/form>/g) ?? [];
  assert.equal(forms.length, 2);
  assert.match(forms[0]!, /enctype="multipart\/form-data"/);
  assert.match(forms[0]!, /name="action" value="replace_media"/);
  assert.match(forms[0]!, /name="media_id" value="asset-a"/);
  assert.match(forms[0]!, /<input type="file" name="photo" accept="image\/\*" required/);
  assert.match(forms[0]!, /写真を変える<\/button>/);
  assert.match(forms[1]!, /name="media_id" value="asset-b"/);
  assert.match(owner, /写真を変えると、前の写真には戻せません。/);
  const guest = renderObservationFirstRecordDetailHtml({ ...detail, owner: false }, { lang: "ja", title: "庭", observedLabel: "2026年7月28日", note: null, media: photos, actionNonce: "nonce-replace" });
  assert.doesNotMatch(guest, /value="replace_media"|<form class="of-replace-row"/);
});

test("record with only a stored name still lists it under 見つかったもの with its status; AI sentence stays omitted without slots", () => {
  const bare = { ...detail, owner: false, observations: [] as ObservationFirstRecordDetail["observations"] };
  const base = { lang: "ja" as const, note: null, media: [], actionNonce: "nonce-found", observedLabel: "2026年7月28日（火）09:00", title: "カタバミ属" };
  const confirmed = renderObservationFirstRecordDetailHtml(bare, base);
  assert.match(confirmed, /<h1>カタバミ属の記録<\/h1>/);
  assert.match(confirmed, /<section class="of-found"[\s\S]*?<span class="of-found-name">カタバミ属<\/span><span class="of-found-status is-confirmed">確認済み/);
  assert.doesNotMatch(confirmed, /data-ai-note/);
  const proposed = renderObservationFirstRecordDetailHtml(bare, { ...base, titleStatus: "proposed" });
  assert.match(proposed, /of-found-status is-proposed">未確認/);
  const fallback = renderObservationFirstRecordDetailHtml(bare, { ...base, title: "自然の記録", titleIsFallback: true });
  assert.doesNotMatch(fallback, /<span class="of-found-name">/);
  assert.match(confirmed, /data-record-owner="0"/);
  assert.match(renderObservationFirstRecordDetailHtml({ ...bare, owner: true }, base), /data-record-owner="1"/);
});

const perMediaBase = {
  title: "川沿いの記録", observedLabel: "2026年11月26日 10:00", note: null, actionNonce: "per-media", viewerAuthenticated: true,
  environment: { place_type: "water_edge", contact_surface: "artificial", environment_condition: "sunny", surrounding_cover: "low_grass", human_change: "mowing" },
  aiNote: [{ slot: 1 as const, text: "水辺の護岸と草むらが並んでいます。" }],
};
const perMediaOwnerless: ObservationFirstRecordDetail = { ...detail, owner: false };
const emptyReadingPlace = () => ({ place_type: null, contact_surface: null, surrounding_cover: null, environment_condition: null, human_change: null });
const readingMedia = (assetId: string, over: Record<string, unknown> = {}) => ({ assetId, mediaKind: "photo" as const, position: 0, durationMs: null, found: [], place: emptyReadingPlace(), placeRead: false, ...over });
const readingFeature = (code: string, labelJa: string, over: Record<string, unknown> = {}) => ({ itemId: `f-${code}`, kind: "feature" as const, state: "ai_read" as const, code, labelJa, observationId: null, name: null, locator: { kind: "full" as const }, ...over });
const readingPlace = (slot: string, code: string, labelJa: string) => ({ itemId: `p-${slot}`, code, labelJa, state: "ai_read" as const, actorKind: "ai", locator: { kind: "full" as const } });
const readingOf = (media: unknown[], recordLevel: Record<string, unknown> = {}) => ({ recordId: "visit-ui-contract", analyzed: true, media, recordLevel: { found: [], place: emptyReadingPlace(), placeRead: false, ...recordLevel } }) as never;
const photoMedia = (...ids: string[]) => ids.map((id) => ({ mediaId: id, mediaKind: "photo" as const, url: `https://example.test/${id}.jpg` }));

test("record page per-media: no recordPage or no media is byte-identical to the current page", () => {
  const media = photoMedia("a1", "a2");
  const base = renderObservationFirstRecordDetailHtml(perMediaOwnerless, { ...perMediaBase, media });
  assert.equal(renderObservationFirstRecordDetailHtml(perMediaOwnerless, { ...perMediaBase, media, recordPage: null }), base);
  assert.equal(renderObservationFirstRecordDetailHtml(perMediaOwnerless, { ...perMediaBase, media, recordPage: undefined }), base);
  const noMediaBase = renderObservationFirstRecordDetailHtml(perMediaOwnerless, { ...perMediaBase, media: [] });
  assert.equal(renderObservationFirstRecordDetailHtml(perMediaOwnerless, { ...perMediaBase, media: [], recordPage: { reading: readingOf([]), protectedRecord: false } }), noMediaBase);
  assert.doesNotMatch(base, /data-of-media-panel|<dl class="of-place-fields">/u);
});

test("record page per-media: two photos render panels in place and the script toggles them with the photo", () => {
  const reading = readingOf([
    readingMedia("a1", { found: [readingFeature("building", "建物")], place: { ...emptyReadingPlace(), place_type: readingPlace("place_type", "urban", "まちなか") }, placeRead: true }),
    readingMedia("a2", { position: 1, found: [readingFeature("grass_patch", "草むら")], place: { ...emptyReadingPlace(), surrounding_cover: readingPlace("surrounding_cover", "low_grass", "低い草") }, placeRead: true }),
  ]);
  const html = renderObservationFirstRecordDetailHtml(perMediaOwnerless, { ...perMediaBase, media: photoMedia("a1", "a2"), recordPage: { reading, protectedRecord: false } });
  const panels = [...html.matchAll(/<section class="of-(found|environment)"[^>]*data-of-media-panel="(\d)"([^>]*)>/gu)];
  assert.deepEqual(panels.map((m) => [m[1], m[2], m[3]!.includes("hidden")]), [["found", "0", false], ["found", "1", true], ["environment", "0", false], ["environment", "1", true]]);
  assert.match(html, /この写真から見つかったもの/u);
  const firstPanel = html.indexOf('data-of-media-panel="0"');
  assert.ok(firstPanel > html.indexOf("of-media-stage") && firstPanel < html.indexOf("<section class=\"of-note\" data-ai-feedback") && html.lastIndexOf('data-of-media-panel="0"') > html.indexOf("<section class=\"of-note\" data-ai-feedback"));
  assert.match(html, /<span class="of-found-name">建物<\/span>/u);
  assert.match(html, /<dt>場所の種類<\/dt><dd><span class="of-place-value">まちなか<\/span>/u);
  assert.match(html, /<dt>周囲<\/dt><dd><span class="of-place-value">低い草<\/span>/u);
  assert.match(html, /pn\[q\]\.hidden=Number\(pn\[q\]\.getAttribute\('data-of-media-panel'\)\)!==i/u);
});

test("record page per-media: feature-only video shows both features, place, and the AI sentence for the object class in fixed order", () => {
  const media = [{ mediaId: "v1", mediaKind: "video" as const, url: "https://example.test/v1.mp4" }];
  const reading = readingOf([readingMedia("v1", {
    mediaKind: "video", durationMs: 9000,
    found: [readingFeature("revetment", "護岸", { locator: { kind: "time_range", startMs: 0, endMs: 5000 } }), readingFeature("grass_patch", "草むら", { locator: { kind: "time_range", startMs: 5000, endMs: 9000 } })],
    place: {
      place_type: readingPlace("place_type", "water_edge", "水辺"),
      contact_surface: readingPlace("contact_surface", "artificial", "人工の面"),
      surrounding_cover: readingPlace("surrounding_cover", "low_grass", "低い草"),
      environment_condition: readingPlace("environment_condition", "sunny", "日が当たっている"),
      human_change: readingPlace("human_change", "mowing", "草刈りの跡"),
    },
    placeRead: true,
  })]);
  const presentation = {
    ...perMediaBase,
    media,
    recordClass: "object",
    related: [{ recordId: "near-v1", title: "近くの水辺", observedLabel: "2026年11月25日", photoUrl: null }],
    recordPage: { reading, protectedRecord: false },
  };
  const html = renderObservationFirstRecordDetailHtml(perMediaOwnerless, presentation);
  assert.match(html, /この動画から見つかったもの/u);
  assert.equal([...html.matchAll(/<li data-found-kind="feature"/gu)].length, 2);
  assert.match(html, /0:00–0:05/u);
  assert.match(html, /<dt>場所の種類<\/dt><dd><span class="of-place-value">水辺<\/span>/u);
  assert.equal([...html.matchAll(/data-place-slot="/gu)].length, 5);
  assert.match(html, /data-ai-note/u);
  assert.match(html, /題名とこの文章はAIが作成しました/u);
  assert.match(html, /この場所のようすはAIが読み取りました/u);
  assert.doesNotMatch(html, /建物・人工物/u);
  assert.doesNotMatch(renderObservationFirstRecordDetailHtml(perMediaOwnerless, { ...presentation, recordPage: null }), /data-ai-note/u);
  const main = mainOf(html);
  const fixedMarks = ['class="of-media-stage"', 'class="of-record-info"', 'id="of-summary-title"', "data-ai-note", 'id="of-environment-title"', 'class="of-capture"', 'id="of-related-title"'];
  const positions = fixedMarks.map((mark) => main.indexOf(mark));
  assert.ok(positions.every((index) => index >= 0), JSON.stringify(positions));
  assert.deepEqual([...positions].sort((a, b) => a - b), positions);
  const readingBlock = main.match(/<details class="of-reading[\s\S]*?<\/details>/u)?.[0] ?? "";
  assert.doesNotMatch(readingBlock, /class="of-capture"/u);
});

test("record page per-media: protected record hides organism time detail", () => {
  const media = [{ mediaId: "v1", mediaKind: "video" as const, url: "https://example.test/v1.mp4" }];
  const reading = readingOf([readingMedia("v1", {
    mediaKind: "video",
    found: [{ ...readingFeature("revetment", "護岸"), kind: "organism", code: null, labelJa: null, observationId: "obs-x", name: { vernacular: "希少な鳥", scientific: null, rank: "species" }, locator: { kind: "time_range", startMs: 1000, endMs: 4000 } }],
  })]);
  const open = renderObservationFirstRecordDetailHtml(perMediaOwnerless, { ...perMediaBase, media, recordPage: { reading, protectedRecord: false } });
  const blocked = renderObservationFirstRecordDetailHtml(perMediaOwnerless, { ...perMediaBase, media, recordPage: { reading, protectedRecord: true } });
  assert.match(open, /0:01–0:04/u);
  assert.match(blocked, /希少な鳥/u);
  assert.doesNotMatch(blocked, /<span class="of-found-time">/u);
});

test("record page per-media: hidden asset readings are never rendered and unread media fall back to the record-level content", () => {
  const reading = readingOf([
    readingMedia("hidden", { found: [readingFeature("bridge", "橋")] }),
    readingMedia("a1", { position: 1, found: [readingFeature("fence", "柵")] }),
  ]);
  const html = renderObservationFirstRecordDetailHtml(perMediaOwnerless, { ...perMediaBase, media: photoMedia("a1", "a2"), recordPage: { reading, protectedRecord: false } });
  assert.doesNotMatch(html, /橋/u);
  assert.match(html, /柵/u);
  const second = html.match(/<section class="of-found" aria-labelledby="of-summary-title-1" data-of-media-panel="1" hidden>[\s\S]*?<\/section>/u);
  assert.ok(second);
  assert.doesNotMatch(second[0], /柵/u);
  const env = html.match(/<section class="of-environment" aria-labelledby="of-environment-title-1" data-of-media-panel="1" hidden>[\s\S]*?<\/section>/u);
  assert.ok(env);
  assert.match(env[0], /<ul class="of-chips">/u);
});

test("record page per-media: a record with no reading renders the current content inside panels", () => {
  const media = photoMedia("a1");
  const plain: ObservationFirstRecordDetail = { ...perMediaOwnerless, observations: perMediaOwnerless.observations.map((card) => ({ ...card, aiSuggestions: card.aiSuggestions.map((item) => ({ ...item, visualEvidence: [] })) })) };
  const base = renderObservationFirstRecordDetailHtml(plain, { ...perMediaBase, media });
  const html = renderObservationFirstRecordDetailHtml(plain, { ...perMediaBase, media, recordPage: { reading: null, protectedRecord: false } });
  assert.match(html, /<ul class="of-chips">/u);
  assert.doesNotMatch(html, /<dl class="of-place-fields">/u);
  const strip = (value: string) => value.replace(/ data-of-media-panel="0"/gu, "").replace(/<style>[\s\S]*?<\/style>/u, "").replace(/<script data-of-page-script>[\s\S]*?<\/script>/u, "");
  assert.equal(strip(html), strip(base));
});

const whyDetail = (suggestion: Partial<ObservationFirstRecordDetail["observations"][number]["aiSuggestions"][number]>): ObservationFirstRecordDetail => ({
  ...perMediaOwnerless,
  observations: perMediaOwnerless.observations.map((card) => card.observationId === "obs-owner" ? { ...card, aiSuggestions: [{ ...card.aiSuggestions[0]!, ...suggestion }] } : card),
});
const whyOrganism = (rank: string | null, over: Record<string, unknown> = {}) => ({ ...readingFeature("x", "x"), kind: "organism" as const, code: null, labelJa: null, observationId: "obs-owner", name: { vernacular: "アゲハ類", scientific: null, rank }, ...over });
const whyReading = (rank: string | null) => readingOf([readingMedia("a1", { found: [whyOrganism(rank), readingFeature("fence", "柵")] })]);
const whyHtml = (d: ObservationFirstRecordDetail, rank: string | null, extra: Record<string, unknown> = {}) =>
  renderObservationFirstRecordDetailHtml(d, { ...perMediaBase, media: photoMedia("a1"), recordPage: { reading: whyReading(rank), protectedRecord: false }, ...extra });

test("region link: a feature-only reading hides the wildlife link when the AI payload has no record class", () => {
  const links = { regionOn: true, areaLabel: "浜松市" };
  const featureOnly = renderObservationFirstRecordDetailHtml(perMediaOwnerless, {
    ...perMediaBase, recordClass: null, detailLinks: links,
    media: photoMedia("a1"),
    recordPage: { reading: readingOf([readingMedia("a1", { found: [readingFeature("pavement", "舗装"), readingFeature("building", "建物")] })]), protectedRecord: false },
  });
  assert.doesNotMatch(featureOnly, /data-of-link="region"/);

  const withOrganism = renderObservationFirstRecordDetailHtml(perMediaOwnerless, {
    ...perMediaBase, recordClass: null, detailLinks: links,
    media: photoMedia("a1"),
    recordPage: { reading: readingOf([readingMedia("a1", { found: [whyOrganism("species"), readingFeature("building", "建物")] })]), protectedRecord: false },
  });
  assert.match(withOrganism, /data-of-link="region"/);
  assert.match(withOrganism, /浜松市の生きもの/);

  const placeOnly = renderObservationFirstRecordDetailHtml(perMediaOwnerless, {
    ...perMediaBase, recordClass: null, detailLinks: links,
    media: photoMedia("a1"),
    recordPage: { reading: readingOf([readingMedia("a1", { place: { ...emptyReadingPlace(), place_type: readingPlace("place_type", "urban", "まちなか") }, placeRead: true })]), protectedRecord: false },
  });
  assert.match(placeOnly, /data-of-link="region"/);

  const payloadWins = renderObservationFirstRecordDetailHtml(perMediaOwnerless, {
    ...perMediaBase, recordClass: "organism", detailLinks: links,
    media: photoMedia("a1"),
    recordPage: { reading: readingOf([readingMedia("a1", { found: [readingFeature("building", "建物")] })]), protectedRecord: false },
  });
  assert.match(payloadWins, /data-of-link="region"/);
});

test("region link: an environment-classed record hides the wildlife link", () => {
  const links = { regionOn: true, areaLabel: "浜松市" };
  const html = renderObservationFirstRecordDetailHtml(perMediaOwnerless, {
    ...perMediaBase, recordClass: "environment", detailLinks: links,
    media: photoMedia("a1"),
    recordPage: { reading: readingOf([readingMedia("a1", { found: [readingFeature("pavement", "舗装"), readingFeature("building", "建物")] })]), protectedRecord: false },
  });
  assert.doesNotMatch(html, /data-of-link="region"/);
});

test("record page rationale: switch off stays byte-identical and renders no details", () => {
  const media = photoMedia("a1");
  const off = renderObservationFirstRecordDetailHtml(perMediaOwnerless, { ...perMediaBase, media });
  assert.doesNotMatch(off, /of-why/u);
  assert.equal(renderObservationFirstRecordDetailHtml(perMediaOwnerless, { ...perMediaBase, media, recordPage: null }), off);
});

test("record page rationale: row with evidence renders details with at most two points and feature rows stay plain", () => {
  const d = whyDetail({ visualEvidence: ["尾のような突起があります", "翅の模様が縞状です", "三つ目の根拠です"], shootingAdvice: [] });
  const html = whyHtml(d, "species");
  const row = html.match(/<li data-found-kind="organism"[^>]*class="of-has-why"><div class="of-why-row">[\s\S]*?<\/details><\/li>/u);
  assert.ok(row);
  assert.match(row[0], /<div class="of-why-row">[\s\S]*<span class="of-found-name">アゲハ類<\/span>[\s\S]*<\/div><details class="of-why"><summary><span class="of-why-peek">見分けた点：尾のような突起があります。翅の模様が縞状です。<\/span><span class="of-why-body"><span class="of-why-label">見分けた点<\/span><span class="of-why-item">尾のような突起があります<\/span><span class="of-why-item">翅の模様が縞状です<\/span><\/span><span class="of-why-more">続きを見る<\/span><span class="of-why-less">閉じる<\/span><\/summary><\/details>/u);
  assert.match(row[0], /見分けた点/u);
  assert.equal([...row[0].matchAll(/class="of-why-label"/gu)].length, 1);
  assert.equal([...row[0].matchAll(/class="of-why-item"/gu)].length, 2);
  assert.match(row[0], /\.of-why-peek|of-why-peek/u);
  assert.doesNotMatch(row[0], /三つ目の根拠/u);
  assert.doesNotMatch(row[0], /ここまでにした理由/u);
  assert.match(html, /<li data-found-kind="feature" data-ai-candidate="true"><span class="of-found-name">柵<\/span>/u);
});

test("record page rationale: genus rank shows the reason, species rank hides it", () => {
  const d = whyDetail({ visualEvidence: ["尾のような突起があります"], shootingAdvice: ["翅の表側も写すと比べやすくなります"] });
  const genus = whyHtml(d, "genus");
  assert.match(genus, /ここまでにした理由[\s\S]*翅の表側も写すと比べやすくなります/u);
  const species = whyHtml(d, "species");
  assert.doesNotMatch(species.match(/<details class="of-why">[\s\S]*?<\/details>/u)![0], /ここまでにした理由|翅の表側/u);
  const next = whyHtml(d, "genus", { aiNextPhoto: "翅の表側も写すと比べやすくなります" });
  assert.doesNotMatch(next.match(/<details class="of-why">[\s\S]*?<\/details>/u)![0], /ここまでにした理由/u);
});

test("record page rationale: no evidence renders a plain row", () => {
  const d = whyDetail({ visualEvidence: [], shootingAdvice: [] });
  const html = whyHtml(d, "genus");
  assert.doesNotMatch(html, /<details class="of-why">/u);
  assert.match(html, /<li data-found-kind="organism" data-ai-candidate="true"><span class="of-found-name">アゲハ類<\/span>/u);
});

test("record page rationale: row evidence is not repeated in the learning section", () => {
  const d = whyDetail({ visualEvidence: ["尾のような突起があります"], shootingAdvice: ["翅の表側も写すと比べやすくなります"] });
  const html = whyHtml(d, "species");
  const rowHtml = html.match(/<li data-found-kind="organism"[^>]*class="of-has-why">[\s\S]*?<\/details><\/li>/u)![0];
  assert.equal(rowHtml.split("尾のような突起があります").length - 1, 2);
  assert.equal(html.split("尾のような突起があります").length - 1, 2);
  assert.match(html, /翅の表側も写すと比べやすくなります/u);
  const off = renderObservationFirstRecordDetailHtml(d, { ...perMediaBase, media: photoMedia("a1") });
  assert.equal(off.split("尾のような突起があります").length - 1, 1);
});

test("record page rationale: signboard-like evidence is never shown in the row", () => {
  const d = whyDetail({ visualEvidence: ["案内板の文字が読めます", "尾のような突起があります"], shootingAdvice: [] });
  const html = whyHtml(d, "species");
  const body = html.match(/<details class="of-why">[\s\S]*?<\/details>/u)![0];
  assert.doesNotMatch(body, /案内板/u);
  assert.match(body, /尾のような突起/u);
});

test("record page rationale: record-level fallback rows get the same rationale", () => {
  const d = whyDetail({ visualEvidence: ["尾のような突起があります"], shootingAdvice: [] });
  const html = renderObservationFirstRecordDetailHtml(d, { ...perMediaBase, media: photoMedia("a1"), recordPage: { reading: null, protectedRecord: false } });
  assert.match(html, /<li class="of-has-why"><div class="of-why-row"><span class="of-found-name">ナミアゲハ<\/span>/u);
  assert.equal(html.split("尾のような突起があります").length - 1, 2);
});

const inlineEditOwner = {
  ...detail,
  owner: true,
  observations: [
    {
      ...detail.observations[0]!,
      acceptedIdentification: { claimId: "acc-ie", actorType: "owner" as const, actorId: "u1", proposalActorType: "owner" as const, proposedName: "キアゲハ", proposedScientificName: null, proposedRank: "species", humanDecision: true as const },
    },
  ],
};
const inlineEditBase = {
  lang: "ja" as const,
  title: "キアゲハ",
  customTitle: `里山の"チョウ"<b>x</b>`,
  observedLabel: "2026年11月23日",
  publicLocationLabel: "静岡県浜松市",
  note: "",
  media: [],
  actionNonce: "nonce-inline-edit",
};

test("inline edit off leaves owner and guest html unchanged", () => {
  const ownerDefault = renderObservationFirstRecordDetailHtml(inlineEditOwner, inlineEditBase);
  const ownerOff = renderObservationFirstRecordDetailHtml(inlineEditOwner, { ...inlineEditBase, inlineEdit: false });
  assert.equal(ownerOff, ownerDefault);
  assert.doesNotMatch(ownerOff, /data-of-ie|of-ie-tap|of-ie-form/);
  assert.match(ownerOff, /<p class="of-title-edit"><a href="#of-manage-body" data-of-open="manage">題名を編集<\/a><\/p>/);
  assert.match(ownerOff, /<label><span class="of-title-edit-text">題名を編集<\/span><input name="title"/);
  const guest = { ...inlineEditOwner, owner: false };
  const guestDefault = renderObservationFirstRecordDetailHtml(guest, inlineEditBase);
  const guestOn = renderObservationFirstRecordDetailHtml(guest, { ...inlineEditBase, inlineEdit: true });
  assert.equal(guestOn, guestDefault);
  assert.doesNotMatch(guestOn, /data-of-ie|of-ie-tap|of-ie-pen/);
});

test("inline edit on turns title, names and visibility into uniform tap-to-edit items for the owner", () => {
  const html = renderObservationFirstRecordDetailHtml(inlineEditOwner, { ...inlineEditBase, inlineEdit: true });
  assert.doesNotMatch(html, /<p class="of-title-edit">/);
  const title = html.match(/<div class="of-ie of-ie-title" data-of-ie="title" id="ie-title">[\s\S]*?<\/form><\/div>/)?.[0] ?? "";
  assert.match(title, /^<div class="of-ie of-ie-title" data-of-ie="title" id="ie-title"><h1><button type="button" class="of-ie-tap" data-of-ie-open aria-label="題名を編集" aria-expanded="false"><span class="of-ie-text">里山の&quot;チョウ&quot;&lt;b&gt;x&lt;\/b&gt;<\/span><svg class="of-ie-pen"/);
  assert.match(title, /<form class="of-ie-form" method="post" action="\/api\/v1\/records\/visit-ui-contract\/observation-actions" hidden>/);
  assert.match(title, /name="action" value="set_title"/);
  assert.match(title, /name="operation_id" value="nonce-inline-edit-ie-title"/);
  assert.match(title, /<input name="title" value="里山の&quot;チョウ&quot;&lt;b&gt;x&lt;\/b&gt;" maxlength="120" required/);
  assert.doesNotMatch(title, /<b>x<\/b>/);
  const name = html.match(/<div class="of-ie of-ie-row" data-of-ie="name">[\s\S]*?<\/form><\/div>/)?.[0] ?? "";
  assert.match(name, /aria-label="キアゲハを編集"/);
  assert.match(name, /name="action" value="identify"/);
  assert.match(name, /name="observation_id" value="obs-owner"/);
  assert.match(name, /name="proposed_name" value="キアゲハ"/);
  assert.match(html, /<li data-of-ie-row>|<li[^>]* data-of-ie-row/);
  const visibility = html.match(/<div class="of-ie of-ie-meta" data-of-ie="visibility" id="ie-visibility">[\s\S]*?<\/form><\/div>/)?.[0] ?? "";
  assert.match(visibility, /aria-label="公開範囲を編集"/);
  assert.match(visibility, /name="action" value="set_visibility"/);
  assert.match(visibility, /<option value="public" selected>/);
  for (const part of [title, name, visibility]) {
    for (const marker of ['class="of-ie-tap"', 'data-of-ie-open', 'class="of-ie-pen"', 'class="of-ie-form"', 'class="of-ie-save"', 'data-of-ie-cancel', "保存", "やめる"]) {
      assert.ok(part.includes(marker), `${marker} missing`);
    }
  }
  assert.match(html, /data-of-page-script[\s\S]*function ieSet\(/);
  assert.match(html, /\.of-ie-pen\{[^}]*stroke:#8a8f8a/);
  assert.doesNotMatch(html, /data-title-edit/);
  assert.doesNotMatch(html, /<h3>題名を編集<\/h3>/);
  assert.equal(html.split("name=\"action\" value=\"set_title\"").length - 1, 1);
});

test("inline edit stays off for non-japanese pages", () => {
  const html = renderObservationFirstRecordDetailHtml(inlineEditOwner, { ...inlineEditBase, lang: "en", inlineEdit: true });
  assert.doesNotMatch(html, /data-of-ie|of-ie-tap/);
});

test("inline edit on: per-media organism rows get the same tap-to-edit pattern, features stay plain", () => {
  const reading = readingOf([
    readingMedia("a1", { found: [readingFeature("building", "建物"), { itemId: "o-1", kind: "organism" as const, state: "confirmed" as const, code: null, labelJa: null, observationId: "obs-owner", name: { vernacular: "キアゲハ", scientific: null, rank: "species" }, locator: { kind: "full" as const } }] }),
  ]);
  const html = renderObservationFirstRecordDetailHtml(inlineEditOwner, { ...inlineEditBase, customTitle: null, media: photoMedia("a1"), recordPage: { reading, protectedRecord: false }, inlineEdit: true });
  const rows = [...html.matchAll(/<div class="of-ie of-ie-row" data-of-ie="name">/gu)];
  assert.ok(rows.length >= 1);
  assert.match(html, /aria-label="キアゲハを編集"/u);
  assert.match(html, /<span class="of-found-name">建物<\/span>/u);
  assert.doesNotMatch(html, /aria-label="建物を編集"/u);
});

const inlineEditEnv = { fields: [
  { field: "place_type", label: "場所", options: [{ value: "water_edge", label: "水辺" }, { value: "unknown", label: "不明" }] },
  { field: "surrounding_cover", label: "周囲", options: [{ value: "low_grass", label: "低い草地" }, { value: "unknown", label: "不明" }] },
] };
const inlineEditRound2 = {
  ...inlineEditBase,
  note: "朝の散歩<script>x</script>",
  environment: { place_type: "water_edge", surrounding_cover: "low_grass" },
  observedAtIso: "2026-11-23T01:12:00.000Z",
  inlineEdit: true,
  inlineEditCorrection: true,
  inlineEditEnvironment: inlineEditEnv,
};

test("inline edit round 2: note, observed date and place chips use the same pattern and JSON endpoints", () => {
  const html = renderObservationFirstRecordDetailHtml(inlineEditOwner, inlineEditRound2);
  const note = html.match(/<div class="of-ie of-ie-note" data-of-ie="note">[\s\S]*?<\/form><\/div>/)?.[0] ?? "";
  assert.match(note, /aria-label="メモを編集"/);
  assert.match(note, /action="\/api\/v1\/observations\/visit-ui-contract\/corrections" data-of-ie-json="note" hidden/);
  assert.match(note, /<textarea name="nextValue" rows="4" maxlength="1000" required aria-label="メモ">朝の散歩&lt;script&gt;x&lt;\/script&gt;<\/textarea>/);
  assert.doesNotMatch(note, /<script>x/);
  assert.doesNotMatch(note, /name="action"/);
  const date = html.match(/<div class="of-ie of-ie-meta-date" data-of-ie="observed-at">[\s\S]*?<\/form><\/div>/)?.[0] ?? "";
  assert.match(date, /aria-label="撮影日時を編集"/);
  assert.match(date, /action="\/api\/v1\/occurrences\/visit-ui-contract\/observed-at" data-of-ie-json="observed-at"/);
  assert.match(date, /<input type="datetime-local" name="observedAtLocal" value="2026-11-23T10:12" required/);
  const place = html.match(/<div class="of-ie of-ie-env-field" data-of-ie="place-place_type">[\s\S]*?<\/form><\/div>/)?.[0] ?? "";
  assert.match(place, /aria-label="場所を編集"/);
  assert.match(place, /action="\/api\/v1\/occurrences\/visit-ui-contract\/environment-field" data-of-ie-json="environment-field" data-of-ie-field="place_type"/);
  assert.match(place, /<span class="of-ie-chip">水辺<\/span>/);
  assert.match(place, /<input type="radio" name="place_type" value="water_edge" checked>/);
  assert.doesNotMatch(place, /<select/);
  const cover = html.match(/<div class="of-ie of-ie-env-field" data-of-ie="place-surrounding_cover">[\s\S]*?<\/form><\/div>/)?.[0] ?? "";
  assert.match(cover, /aria-label="周囲を編集"/);
  assert.match(cover, /data-of-ie-field="surrounding_cover"/);
  assert.match(cover, /<input type="checkbox" name="surrounding_cover" value="low_grass" checked>/);
  for (const part of [note, date, place]) {
    for (const marker of ['class="of-ie-tap"', "data-of-ie-open", 'class="of-ie-pen"', 'class="of-ie-form"', 'class="of-ie-save"', "data-of-ie-cancel", 'class="of-ie-msg"']) {
      assert.ok(part.includes(marker), `${marker} missing`);
    }
  }
  assert.match(html, /function ieJson\(/);
  assert.match(html, /\/api\/v1\/occurrences\/[^"]*|environment-record/);
});

test("capture info rows are tappable for the owner: datetime editor and place picker in place", () => {
  const html = renderObservationFirstRecordDetailHtml(inlineEditOwner, inlineEditRound2);
  const capture = html.match(/<details class="of-capture" open>[\s\S]*?<\/details>/)?.[0] ?? "";
  assert.match(capture, /data-of-ie="observed-at-capture"/);
  assert.match(capture, /action="\/api\/v1\/occurrences\/visit-ui-contract\/observed-at" data-of-ie-json="observed-at"/);
  assert.match(capture, /data-of-place-edit data-record="visit-ui-contract"/);
  assert.match(capture, /data-of-place-q/);
  assert.match(html, /data-of-place-edit/);
  const guest = renderObservationFirstRecordDetailHtml({ ...inlineEditOwner, owner: false }, inlineEditRound2);
  const guestCapture = guest.match(/<details class="of-capture" open>[\s\S]*?<\/details>/)?.[0] ?? "";
  assert.doesNotMatch(guestCapture, /data-of-place-edit|observed-at-capture/);
});

test("inline edit round 2: empty note offers an add row; correction off keeps the plain note", () => {
  const empty = renderObservationFirstRecordDetailHtml(inlineEditOwner, { ...inlineEditRound2, note: "" });
  assert.match(empty, /<span class="of-ie-placeholder">メモを追加<\/span>/);
  assert.match(empty, /<textarea name="nextValue"[^>]*>\s*<\/textarea>/);
  const off = renderObservationFirstRecordDetailHtml(inlineEditOwner, { ...inlineEditRound2, inlineEditCorrection: false });
  assert.doesNotMatch(off, /data-of-ie="note"/);
  assert.match(off, /<section class="of-note of-photo-note" aria-labelledby="of-note-title"><h2 id="of-note-title">[^<]*<\/h2><p>朝の散歩&lt;script&gt;x&lt;\/script&gt;<\/p><\/section>/);
});

test("inline edit round 2: title reset moves into the title editor, settings box loses the title form, guests and off-state unchanged", () => {
  const custom = renderObservationFirstRecordDetailHtml(inlineEditOwner, { ...inlineEditRound2, customTitle: "里山のチョウ" });
  assert.match(custom, /<button type="submit" form="ie-title-reset" formnovalidate class="of-ie-reset">自動の題名に戻す<\/button>/);
  assert.match(custom, /<form id="ie-title-reset" method="post" action="[^"]*"><input type="hidden" name="action" value="reset_title">/);
  assert.doesNotMatch(custom, /data-title-edit|<p class="of-title-edit">/);
  const plain = renderObservationFirstRecordDetailHtml(inlineEditOwner, { ...inlineEditRound2, customTitle: null });
  assert.doesNotMatch(plain, /ie-title-reset/);
  const base = { ...inlineEditBase, note: "メモ", environment: { place_type: "water_edge" } };
  const offOwner = renderObservationFirstRecordDetailHtml(inlineEditOwner, base);
  assert.match(offOwner, /data-title-edit/);
  assert.doesNotMatch(offOwner, /data-of-ie|ie-title-reset|datetime-local/);
  const guest = { ...inlineEditOwner, owner: false };
  assert.equal(renderObservationFirstRecordDetailHtml(guest, inlineEditRound2), renderObservationFirstRecordDetailHtml(guest, { ...inlineEditRound2, inlineEdit: false, inlineEditCorrection: false, inlineEditEnvironment: null }));
  assert.equal(renderObservationFirstRecordDetailHtml(guest, base).includes("data-of-ie"), false);
});

const multiEnvFields = { fields: [
  { field: "place_type", label: "場所", options: [{ value: "water_edge", label: "水辺" }, { value: "urban", label: "市街地" }, { value: "unknown", label: "不明" }] },
  { field: "contact_surface", label: "足元", options: [{ value: "soil", label: "土" }, { value: "plant", label: "植物上" }, { value: "unknown", label: "不明" }] },
  { field: "human_change", label: "人の影響", options: [{ value: "mowing", label: "草刈り" }, { value: "none_visible", label: "目立つ変化なし" }, { value: "unknown", label: "不明" }] },
] };
const multiEnvRender = (environment: Record<string, string>, extra: Record<string, unknown> = {}) => renderObservationFirstRecordDetailHtml(inlineEditOwner, { ...inlineEditRound2, environment, inlineEditEnvironment: multiEnvFields, ...extra });
const multiEnvPlace = (html: string) => html.match(/<section class="of-environment"[\s\S]*?<\/section>/)?.[0] ?? "";

test("environment multi: read-only chips show every selected label", () => {
  const guest = { ...inlineEditOwner, owner: false };
  const html = renderObservationFirstRecordDetailHtml(guest, { ...inlineEditBase, environment: { place_type: "water_edge", contact_surface: "soil", contact_surface_values: "soil,plant", human_change: "mowing" } });
  const chips = html.match(/<ul class="of-chips">[\s\S]*?<\/ul>/)?.[0] ?? "";
  assert.match(chips, /<li>土の面<\/li>/);
  assert.match(chips, /<li>植物<\/li>/);
  assert.match(chips, /<li>草刈りの跡<\/li>/);
  assert.match(chips, /<li>水辺<\/li>/);
});

test("environment multi: editor pre-checks from _values and from a legacy single value", () => {
  const fromValues = multiEnvPlace(multiEnvRender({ place_type: "water_edge", contact_surface: "soil", contact_surface_values: "soil,plant" }));
  assert.match(fromValues, /<input type="checkbox" name="contact_surface" value="soil" checked>/);
  assert.match(fromValues, /<input type="checkbox" name="contact_surface" value="plant" checked>/);
  assert.match(fromValues, /<input type="checkbox" name="contact_surface" value="unknown" data-of-ie-excl>/);
  assert.match(fromValues, /<input type="radio" name="place_type" value="water_edge" checked>/);
  assert.match(fromValues, /<input type="radio" name="place_type" value="urban"><span>/);
  assert.match(fromValues, /data-of-ie-group="contact_surface" data-of-ie-pick="many"><legend>足元<\/legend>/);
  assert.match(fromValues, /data-of-ie-group="place_type" data-of-ie-pick="one"><legend>場所<\/legend>/);
  assert.match(fromValues, /<input type="checkbox" name="human_change" value="unknown" checked data-of-ie-excl>/);
  const legacy = multiEnvPlace(multiEnvRender({ place_type: "urban", contact_surface: "plant", human_change: "none_visible" }));
  assert.match(legacy, /<input type="checkbox" name="contact_surface" value="plant" checked>/);
  assert.doesNotMatch(legacy, /<input type="checkbox" name="contact_surface" value="soil" checked>/);
  assert.match(legacy, /<input type="checkbox" name="human_change" value="none_visible" checked data-of-ie-excl>/);
  assert.doesNotMatch(legacy, /<select/);
});

test("environment multi: submit script collects arrays per group and exclusivity handler exists", () => {
  const html = multiEnvRender({ place_type: "water_edge" });
  assert.match(html, /querySelectorAll\('\[data-of-ie-group\]'\)/);
  assert.match(html, /'many'\?\(ar\.length\?ar:\['unknown'\]\)/);
  assert.match(html, /addEventListener\('change'/);
});

test("environment multi: switch off and non-owner output stay free of the editor", () => {
  const off = multiEnvRender({ place_type: "water_edge", contact_surface: "soil", contact_surface_values: "soil,plant" }, { inlineEdit: false, inlineEditCorrection: false, inlineEditEnvironment: null });
  assert.doesNotMatch(off, /data-of-ie-group|of-ie-opt"/);
  const guest = { ...inlineEditOwner, owner: false };
  const env = { place_type: "water_edge", contact_surface: "soil", contact_surface_values: "soil,plant" };
  assert.equal(
    renderObservationFirstRecordDetailHtml(guest, { ...inlineEditRound2, environment: env, inlineEditEnvironment: multiEnvFields }),
    renderObservationFirstRecordDetailHtml(guest, { ...inlineEditRound2, environment: env, inlineEdit: false, inlineEditCorrection: false, inlineEditEnvironment: null }),
  );
});

test("coarse AI stop displays AIの見立て：落葉広葉樹類（ここまで） and photo guidance without showing 未同定", () => {
  const coarseDetail: ObservationFirstRecordDetail = {
    schema: "ikimon.observation-first-record-detail/v1",
    recordId: "record-1795764955164-0bd3ee",
    owner: true,
    visibility: "private",
    observationCount: 1,
    proposalPolicy: { identification: true, media: true, disabledReason: null },
    observations: [{
      observationId: "obs-coarse-1",
      state: "active",
      subjectType: "organism",
      subjectLabel: "未同定",
      assertionStatus: "provisional",
      verificationStatus: "unreviewed",
      acceptedIdentification: null,
      communityIdentifications: [],
      aiSuggestions: [{
        suggestionId: "sug-coarse-1",
        proposedName: "落葉広葉樹類",
        proposedScientificName: null,
        proposedRank: "class",
        visualEvidence: [],
        shootingAdvice: [],
        provisional: true,
      }],
      media: [{ mediaId: "m1", mediaKind: "photo", displayOrder: 0 }],
      provenance: { owner: true, ai: true, community: false, curator: false, imported: false },
    }],
    privacy: { exactLocationExposed: false, publicLocationLabel: "位置情報は公開範囲に合わせて保護されています" },
  };
  const html = renderObservationFirstRecordDetailHtml(coarseDetail, {
    lang: "ja",
    title: "落葉広葉樹類",
    titleIsFallback: true,
    observedLabel: "2026年11月25日",
    note: null,
    media: [{ mediaId: "m1", mediaKind: "photo", url: "https://cdn.example.invalid/m1.webp" }],
    aiCandidateLabel: "落葉広葉樹類",
    aiCandidateRank: "class",
    aiGenericCandidateOnly: true,
    aiNote: [],
    actionNonce: "nonce-coarse",
  });
  assert.match(html, /AIの見立て：落葉広葉樹類（ここまで）/u);
  assert.match(html, /葉の表裏.*枝.*花や実/u);
  assert.doesNotMatch(html, /未同定/u);
});

test("record page links to the identify page for signed-in viewers and owners only", () => {
  const base = { title: "庭の観察", observedLabel: "2026年7月22日 18:00", note: null, media: [], actionNonce: "n" };
  const viewer = renderObservationFirstRecordDetailHtml({ ...detail, owner: false }, { ...base, viewerAuthenticated: true });
  assert.match(viewer, /<a href="\/ja\/identify" data-of-link="identify">同定ページへ<\/a>/);
  const owner = renderObservationFirstRecordDetailHtml(detail, { ...base, viewerAuthenticated: true });
  assert.match(owner, /data-of-link="identify">同定ページへ</);
  const anon = renderObservationFirstRecordDetailHtml({ ...detail, owner: false }, { ...base, viewerAuthenticated: false });
  assert.doesNotMatch(anon, /data-of-link="identify"/);
});

test("owner sees one line when the public side shows no photos, and visitors never see it", () => {
  const options = {
    title: "庭の観察",
    observedLabel: "2026年7月22日 18:00",
    note: null,
    media: [{ mediaId: "asset-1", mediaKind: "photo" as const, url: "https://media.example/safe.jpg" }],
    actionNonce: "nonce-media-withheld",
    viewerAuthenticated: true,
  };
  const owner = renderObservationFirstRecordDetailHtml(detail, { ...options, ownerPublicMediaWithheld: true });
  assert.equal((owner.match(/公開先では写真は出ていません/g) ?? []).length, 1);
  assert.match(owner, /<img[^>]+https:\/\/media\.example\/safe\.jpg/);
  const ownerOrdinary = renderObservationFirstRecordDetailHtml(detail, options);
  assert.doesNotMatch(ownerOrdinary, /公開先では写真は出ていません/);
  const visitor = renderObservationFirstRecordDetailHtml({ ...detail, owner: false }, { ...options, media: [], ownerPublicMediaWithheld: true });
  assert.doesNotMatch(visitor, /公開先では写真は出ていません/);
  assert.doesNotMatch(visitor, /<img[^>]+media\.example/);
});

test("owner sees the face-privacy hold and the completion script only while photos are pending", () => {
  const options = {
    title: "庭の観察",
    observedLabel: "2026年7月22日 18:00",
    note: null,
    media: [{ mediaId: "asset-1", mediaKind: "photo" as const, url: "https://media.example/safe.jpg" }],
    actionNonce: "nonce-face-privacy",
    viewerAuthenticated: true,
  };
  const owner = renderObservationFirstRecordDetailHtml(detail, { ...options, ownerFacePrivacyPending: true });
  assert.match(owner, /data-owner-face-privacy-pending="1"/);
  assert.match(owner, /顔の確認が終わっていない写真があるため、この記録はまだ公開されていません。/);
  assert.match(owner, /complete_face_privacy/);
  assert.match(owner, /"assetId":"asset-1"/);
  assert.match(owner, /replace_media/);
  assert.match(owner, /image\/jpeg/);
  assert.match(owner, /opaqueredirect/);
  assert.match(owner, /sniffType/);
  const ownerDone = renderObservationFirstRecordDetailHtml(detail, options);
  assert.doesNotMatch(ownerDone, /data-owner-face-privacy-pending/);
  assert.doesNotMatch(ownerDone, /complete_face_privacy/);
  const visitor = renderObservationFirstRecordDetailHtml({ ...detail, owner: false }, { ...options, media: [], ownerFacePrivacyPending: true });
  assert.doesNotMatch(visitor, /data-owner-face-privacy-pending/);
  assert.doesNotMatch(visitor, /complete_face_privacy/);
});

test("face-privacy completion script uses the provided blocked photo list when present", () => {
  const options = {
    title: "庭の観察",
    observedLabel: "2026年7月22日 18:00",
    note: null,
    media: [],
    actionNonce: "nonce-face-privacy-photos",
    viewerAuthenticated: true,
    ownerFacePrivacyPending: true,
  };
  const provided = renderObservationFirstRecordDetailHtml(detail, {
    ...options,
    facePrivacyPhotos: [{ assetId: "asset-blocked", url: "/api/v1/records/visit-ui-contract/face-privacy-media/asset-blocked" }],
  });
  assert.match(provided, /complete_face_privacy/);
  assert.match(provided, /"assetId":"asset-blocked"/);
  assert.match(provided, /\/api\/v1\/records\/visit-ui-contract\/face-privacy-media\/asset-blocked/);

  const fallback = renderObservationFirstRecordDetailHtml(detail, {
    ...options,
    media: [{ mediaId: "asset-media", mediaKind: "photo" as const, url: "https://media.example/safe.jpg" }],
  });
  assert.match(fallback, /complete_face_privacy/);
  assert.match(fallback, /"assetId":"asset-media"/);
  assert.doesNotMatch(fallback, /"assetId":"asset-blocked"/);

  const empty = renderObservationFirstRecordDetailHtml(detail, options);
  assert.doesNotMatch(empty, /complete_face_privacy/);
});

test("reading panel wires proposals, agree/object, owner revert and history only to the existing reading routes", () => {
  const reading = {
    recordId: "visit-ui-contract", analyzed: true, media: [],
    recordLevel: {
      found: [{ itemId: "item-1", kind: "organism", state: "proposed", code: null, labelJa: "ナミアゲハ", observationId: "obs-owner" }],
      place: { place_type: null, contact_surface: null, surrounding_cover: null, environment_condition: null, human_change: null }, placeRead: false,
    },
  } as unknown as NonNullable<Parameters<typeof renderObservationFirstRecordDetailHtml>[1]["recordPage"]>["reading"];
  const base = { title: "公開記録", observedLabel: "観察日時は未設定です", note: null, media: [], actionNonce: "nonce-rp", recordPage: { reading, protectedRecord: false } };
  const visitor = renderObservationFirstRecordDetailHtml({ ...detail, owner: false }, { ...base, viewerAuthenticated: true });
  assert.match(visitor, /data-of-rp data-record="visit-ui-contract" data-owner="0" data-viewer="1" data-accepts="1"/);
  assert.match(visitor, /<form class="of-rp-form" data-of-rp-form>/);
  assert.match(visitor, /\/reading-proposals/);
  assert.match(visitor, /\/reading-history/);
  assert.match(visitor, /op:'withdraw'/, "own proposals, agreements and objections can be withdrawn from the panel");
  assert.match(visitor, /賛成を取り消す/);
  assert.match(visitor, /異議を取り消す/);
  assert.match(visitor, /voidReason==='self_withdrawn'\?'（取り下げました）'/, "self-withdrawn rows are labelled as withdrawn, not voided");
  assert.match(visitor, /すでに取り下げられています/, "a repeated withdrawal is answered with the already-withdrawn wording");
  assert.match(visitor, /body\.messageJa/);
  assert.match(visitor, /item\.current\.name\.vernacular/, "history rows show the current organism name from the history response");
  assert.doesNotMatch(visitor, /少し時間をおいてからもう一度どうぞ/, "rate-limit wording comes from the route, not a client-made sentence");
  const guest = renderObservationFirstRecordDetailHtml({ ...detail, owner: false }, { ...base, viewerAuthenticated: false });
  assert.match(guest, /data-accepts="0"/);
  assert.doesNotMatch(guest, /<form class="of-rp-form"/);
  const owner = renderObservationFirstRecordDetailHtml(detail, { ...base, viewerAuthenticated: true });
  assert.match(owner, /data-owner="1" data-viewer="1" data-accepts="0"/);
  assert.match(owner, /op:'revert'/);
  assert.doesNotMatch(owner, /<form class="of-rp-form"/);
});

test("place card shows the resolved place name and record count for a guest", () => {
  const rendered = renderObservationFirstRecordDetailHtml({ ...detail, owner: false }, {
    lang: "ja",
    title: "庭の観察",
    observedLabel: "2026年7月22日 18:00",
    note: null,
    media: [],
    actionNonce: "nonce-place-card",
    placeHref: "/ja/places/plc_98aaae2aa4bd02fa",
    placeName: "連理の木の下で",
    placeRecordCount: 30,
  });
  assert.match(rendered, /<a class="of-place-card" href="\/ja\/places\/plc_98aaae2aa4bd02fa">/);
  assert.match(rendered, /連理の木の下で/);
  assert.match(rendered, /記録 30件/);
});

test("place card hides without a resolved place", () => {
  const rendered = renderObservationFirstRecordDetailHtml({ ...detail, owner: false }, {
    lang: "ja",
    title: "庭の観察",
    observedLabel: "2026年7月22日 18:00",
    note: null,
    media: [],
    actionNonce: "nonce-place-card-none",
  });
  assert.doesNotMatch(rendered, /of-place-card"/);
});

test("FB25: an owner record without a location shows the missing-place state and picker in the manage fold", () => {
  const base = {
    title: "庭の観察",
    observedLabel: "2026年7月22日 18:00",
    note: null,
    media: [],
    actionNonce: "nonce-fb25",
    viewerAuthenticated: true,
  };
  const withState = renderObservationFirstRecordDetailHtml({ ...detail, owner: true }, { ...base, recordNoLocation: true });
  assert.match(withState, /data-of-no-location/);
  assert.match(withState, /場所が入っていません/);
  assert.match(withState, /写真に位置の情報がなかったためです/);
  assert.match(withState, /data-of-pick-place/);
  assert.match(withState, /現在地を使う/);
  assert.match(withState, /\/api\/v1\/occurrences\//);
  const without = renderObservationFirstRecordDetailHtml({ ...detail, owner: true }, { ...base, recordNoLocation: false });
  assert.doesNotMatch(without, /data-of-no-location/);
  const notOwner = renderObservationFirstRecordDetailHtml({ ...detail, owner: false }, { ...base, recordNoLocation: true });
  assert.doesNotMatch(notOwner, /data-of-no-location/);
});

test("per-media place rows are tappable for the owner, with the AI badge only while the environment is an AI draft", () => {
  const reading = readingOf([
    readingMedia("a1", { place: { ...emptyReadingPlace(), place_type: readingPlace("place_type", "urban", "まちなか"), surrounding_cover: readingPlace("surrounding_cover", "low_grass", "低い草") }, placeRead: true }),
  ]);
  const base = {
    ...perMediaBase,
    media: photoMedia("a1"),
    recordPage: { reading, protectedRecord: false },
    inlineEdit: true,
    inlineEditCorrection: false,
    inlineEditEnvironment: inlineEditEnv,
  };
  const ownerDetail: ObservationFirstRecordDetail = { ...detail, owner: true };
  const draft = renderObservationFirstRecordDetailHtml(ownerDetail, { ...base, environment: { place_type: "water_edge", surrounding_cover: "low_grass", environment_record_status: "auto_draft" } });
  assert.match(draft, /data-of-ie="place-media-0-place_type"/);
  assert.match(draft, /data-of-ie-json="environment-field" data-of-ie-field="place_type"/);
  assert.match(draft, /of-ie-pen/);
  assert.match(draft, /水辺/);
  assert.match(draft, /この場所のようすはAIが読み取りました|AIが読み取/);
  const edited = renderObservationFirstRecordDetailHtml(ownerDetail, { ...base, environment: { place_type: "water_edge", surrounding_cover: "low_grass", environment_record_status: "user_edited" } });
  assert.match(edited, /data-of-ie="place-media-0-place_type"/);
  const editedEnv = edited.match(/<section class="of-environment"[\s\S]*?<\/section>/)?.[0] ?? "";
  assert.doesNotMatch(editedEnv, /of-ai-note/);
  const draftEnv = draft.match(/<section class="of-environment"[\s\S]*?<\/section>/)?.[0] ?? "";
  assert.match(draftEnv, /of-ai-note/);
  const guest = renderObservationFirstRecordDetailHtml(perMediaOwnerless, { ...base, environment: { place_type: "water_edge", surrounding_cover: "low_grass", environment_record_status: "auto_draft" } });
  assert.doesNotMatch(guest, /data-of-ie="place-media-0-place_type"/);
  assert.match(guest, /<span class="of-place-value">まちなか<\/span>/);
});

test("per-media place rows fall back to the reading label while the environment draft has no value for the field", () => {
  const reading = readingOf([
    readingMedia("a1", { place: { ...emptyReadingPlace(), place_type: readingPlace("place_type", "urban", "まちなか"), surrounding_cover: readingPlace("surrounding_cover", "low_grass", "低い草") }, placeRead: true }),
  ]);
  const base = {
    ...perMediaBase,
    media: photoMedia("a1"),
    recordPage: { reading, protectedRecord: false },
    inlineEdit: true,
    inlineEditCorrection: false,
    inlineEditEnvironment: inlineEditEnv,
  };
  const ownerDetail: ObservationFirstRecordDetail = { ...detail, owner: true };
  const draftUnknown = renderObservationFirstRecordDetailHtml(ownerDetail, { ...base, environment: { place_type: "urban", surrounding_cover: "unknown", environment_record_status: "auto_draft" } });
  assert.match(draftUnknown, /<span class="of-place-value">低い草<\/span>/);
  const editedUnknown = renderObservationFirstRecordDetailHtml(ownerDetail, { ...base, environment: { place_type: "urban", surrounding_cover: "unknown", environment_record_status: "user_edited" } });
  assert.match(editedUnknown, /<span class="of-place-value">不明<\/span>/);
});

test("per-media place rows keep the AI badge per field: only the owner-edited field loses it", () => {
  const reading = readingOf([
    readingMedia("a1", { place: { ...emptyReadingPlace(), place_type: readingPlace("place_type", "urban", "まちなか"), surrounding_cover: readingPlace("surrounding_cover", "low_grass", "低い草") }, placeRead: true }),
  ]);
  const base = {
    ...perMediaBase,
    media: photoMedia("a1"),
    recordPage: { reading, protectedRecord: false },
    inlineEdit: true,
    inlineEditCorrection: false,
    inlineEditEnvironment: inlineEditEnv,
  };
  const ownerDetail: ObservationFirstRecordDetail = { ...detail, owner: true };
  const rowOf = (html: string, slot: string) => html.match(new RegExp(`<div data-place-slot="${slot}">[\\s\\S]*?</div>`))?.[0] ?? "";
  const mixed = renderObservationFirstRecordDetailHtml(ownerDetail, { ...base, environment: { place_type: "water_edge", place_type_source: "user", surrounding_cover: "low_grass", surrounding_cover_source: "derived", environment_record_status: "user_edited" } });
  assert.match(rowOf(mixed, "place_type"), /水辺/);
  assert.doesNotMatch(rowOf(mixed, "place_type"), /of-found-status/);
  assert.match(rowOf(mixed, "surrounding_cover"), /of-found-status/);
  const mixedEnv = mixed.match(/<section class="of-environment"[\s\S]*?<\/section>/)?.[0] ?? "";
  assert.match(mixedEnv, /of-ai-note/);
  const allUser = renderObservationFirstRecordDetailHtml(ownerDetail, { ...base, environment: { place_type: "water_edge", place_type_source: "user", surrounding_cover: "low_grass", surrounding_cover_source: "user", environment_record_status: "user_edited" } });
  assert.doesNotMatch(rowOf(allUser, "surrounding_cover"), /of-found-status/);
  const allUserEnv = allUser.match(/<section class="of-environment"[\s\S]*?<\/section>/)?.[0] ?? "";
  assert.doesNotMatch(allUserEnv, /of-ai-note/);
});
test("capture info values keep to one line: narrow label column and no mid-phrase breaks", () => {
  const html = renderObservationFirstRecordDetailHtml({ ...detail, owner: true }, { ...perMediaBase, media: photoMedia("a1"), inlineEdit: true, inlineEditCorrection: false, inlineEditEnvironment: inlineEditEnv, observedLabel: "2026年12月2日（水）12:52" } as never);
  assert.match(html, /\.of-capture dl>div\{display:grid;grid-template-columns:84px minmax\(0,1fr\)/);
  assert.match(html, /\.of-capture \.of-ie-capture \.of-ie-text\{white-space:nowrap\}/);
  assert.match(html, /\.of-place-edit \.of-ie-tap\{display:flex;width:100%;/);
});


const REPLACE_RECORD = "replace-media-record";
const REPLACE_ORGANISM = "11111111-1111-4111-8111-111111111111";
const REPLACE_ORIGIN = "https://shadow.test";
const REPLACE_JPEG = Buffer.from(
  "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAACAAIDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDkqKKK4zwz/9k=",
  "base64"
);
const REPLACE_WEBP = Buffer.from(
  "UklGRjQAAABXRUJQVlA4ICgAAABwAQCdASoCAAIAAUAmJZgCdAF1AAD+8PorXFzZEUf/CtfytfytW+AA",
  "base64"
);

const replaceMigrationsRoot = new URL("../migrations/", import.meta.url);
const applyReplaceMigrations = (db: DatabaseSync, dir: string, only?: string[]) => {
  const root = new URL(`${dir}/`, replaceMigrationsRoot);
  for (const file of readdirSync(root).filter((name) => name.endsWith(".sql") && (!only || only.some((prefix) => name.startsWith(prefix)))).sort()) {
    db.exec(readFileSync(new URL(file, root), "utf8"));
  }
};

function replaceDbShim(db: DatabaseSync) {
  return {
    prepare(sql: string) {
      const make = (values: unknown[]) => {
        const params = values as Array<string | number | null>;
        return {
          sql,
          values: params,
          first: async () => db.prepare(sql).get(...params) ?? null,
          all: async () => ({ results: db.prepare(sql).all(...params) }),
          run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...params).changes) } }),
        };
      };
      return {
        ...make([]),
        bind(...values: unknown[]) {
          return make(values);
        },
      };
    },
    async batch(statements: Array<{ sql: string; values: Array<string | number | null> }>) {
      db.exec("BEGIN");
      try {
        const out = statements.map((statement) => ({ meta: { changes: Number(db.prepare(statement.sql).run(...statement.values).changes) } }));
        db.exec("COMMIT");
        return out;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
  };
}

function copyViewBytes(value: ArrayBufferView): Uint8Array<ArrayBuffer> {
  const copy = new Uint8Array(value.byteLength);
  copy.set(new Uint8Array(value.buffer, value.byteOffset, value.byteLength));
  return copy;
}

class ReplaceBucket {
  objects = new Map<string, { body: Uint8Array<ArrayBuffer>; contentType?: string }>();

  async put(key: string, value: unknown, options?: { httpMetadata?: { contentType?: string } }): Promise<void> {
    const bytes: Uint8Array<ArrayBuffer> = value instanceof ArrayBuffer
      ? new Uint8Array(value)
      : ArrayBuffer.isView(value)
        ? copyViewBytes(value)
        : new TextEncoder().encode(String(value));
    this.objects.set(key, { body: bytes, contentType: options?.httpMetadata?.contentType });
  }

  async get(key: string) {
    const object = this.objects.get(key);
    if (!object) return null;
    return { body: new Response(object.body).body, httpMetadata: { contentType: object.contentType } };
  }

  async head(key: string) {
    const object = this.objects.get(key);
    return object ? { size: object.body.byteLength, httpMetadata: { contentType: object.contentType } } : null;
  }

  async delete(key: string): Promise<void> {
    this.objects.delete(key);
  }
}

function replaceImages() {
  return {
    input(stream: ReadableStream) {
      const handle = {
        transform() {
          return handle;
        },
        async output(options: { format: string }) {
          await new Response(stream).arrayBuffer();
          return {
            response: () => new Response(Uint8Array.from(REPLACE_WEBP), { status: 200, headers: { "content-type": options.format } }),
          };
        },
      };
      return handle;
    },
    async info() {
      return { format: "webp", width: 2, height: 2, fileSize: REPLACE_WEBP.length };
    },
  };
}

async function setupReplaceMedia() {
  const obs = new DatabaseSync(":memory:");
  obs.exec("PRAGMA foreign_keys = ON;");
  applyReplaceMigrations(obs, "observations");
  const core = new DatabaseSync(":memory:");
  applyReplaceMigrations(core, "core", ["0002", "0003"]);
  obs.prepare("INSERT INTO observations (observation_id, draft_id, owner_user_id, observed_at, public_cell, visibility) VALUES (?, 'draft-replace', 'owner-1', '2026-11-20T00:00:00Z', 'cell-replace', 'private')").run(REPLACE_RECORD);
  obs.prepare("INSERT INTO record_observations (observation_id, record_runtime, record_id, owner_user_id, source_key, origin, subject_type) VALUES (?, 'cloudflare_d1', ?, 'owner-1', 'test:replace-organism', 'owner', 'organism')").run(REPLACE_ORGANISM, REPLACE_RECORD);
  const cookies = new Map<string, string>();
  for (const [user, role] of [["user-a", "Observer"], ["owner-1", "Observer"]] as const) {
    const token = `token-${user}-with-enough-entropy-1234567890`;
    const hash = await sha256Hex(textToArrayBuffer(token));
    core.prepare("INSERT INTO auth_sessions (token_hash, user_id, display_name, role_name, expires_at) VALUES (?, ?, ?, ?, '2099-01-01T00:00:00Z')").run(hash, user, `${user}の名前`, role);
    core.prepare("INSERT OR IGNORE INTO auth_users (user_id, email, display_name, password_hash) VALUES (?, ?, ?, 'x')").run(user, `${user}@example.com`, `${user}の名前`);
    cookies.set(user, `ikimon_v2_session=${token}`);
  }
  const bucket = new ReplaceBucket();
  const env = {
    OBS_DB: replaceDbShim(obs),
    CORE_DB: replaceDbShim(core),
    ASSET_BUCKET: bucket,
    IMAGES: replaceImages(),
    ENVIRONMENT: "shadow",
    OBSERVATION_DUAL_WRITE_MODE: "on",
    OBSERVATION_READ_CUTOVER_MODE: "on",
  } as never;
  const call = (user: string | null, pathname: string, init: { method?: string; form?: Record<string, string>; multipart?: FormData } = {}) =>
    worker.fetch(new Request(`${REPLACE_ORIGIN}${pathname}`, {
      method: init.method ?? (init.form || init.multipart ? "POST" : "GET"),
      headers: {
        ...(user ? { cookie: cookies.get(user)! } : {}),
        origin: REPLACE_ORIGIN,
        ...(init.form ? { "content-type": "application/x-www-form-urlencoded" } : {}),
      },
      body: init.form ? new URLSearchParams(init.form) : init.multipart ?? undefined,
    }), env);
  return { obs, call, bucket };
}

function seedReplacePhoto(obs: DatabaseSync, input: { assetId: string; linkId: string; owner?: string; position: number }): void {
  obs.prepare(
    "INSERT INTO asset_ledger (asset_id, draft_id, observation_id, owner_user_id, object_key, sha256, mime, bytes, processing_state, created_at) VALUES (?, 'draft-replace', ?, ?, ?, 'sha-old', 'image/jpeg', 10, 'uploaded', '2026-11-20T00:00:00Z')"
  ).run(input.assetId, REPLACE_RECORD, input.owner ?? "owner-1", `original/${input.assetId}.jpg`);
  obs.prepare(
    "INSERT INTO record_observation_media (link_id, observation_id, media_source_runtime, media_id, role, locator_kind, locator_json, origin, active, source_key) VALUES (?, ?, 'cloudflare_d1', ?, 'primary_evidence', 'full', '{}', 'owner', 1, ?)"
  ).run(input.linkId, REPLACE_ORGANISM, input.assetId, `seed:${input.assetId}`);
  obs.prepare("INSERT INTO record_media_order (record_runtime, record_id, asset_id, position) VALUES ('cloudflare_d1', ?, ?, ?)").run(REPLACE_RECORD, input.assetId, input.position);
}

function replaceMediaForm(mediaId: string, bytes: Uint8Array<ArrayBuffer>, type: string, filename: string): FormData {
  const form = new FormData();
  form.set("action", "replace_media");
  form.set("media_id", mediaId);
  form.set("operation_id", "replace-media-op-0001");
  form.set("photo", new File([bytes], filename, { type }));
  return form;
}

const activeReplaceLinks = (obs: DatabaseSync): Array<{ media_id: string }> =>
  obs.prepare("SELECT media_id FROM record_observation_media WHERE observation_id = ? AND active = 1 ORDER BY media_id").all(REPLACE_ORGANISM) as unknown as Array<{ media_id: string }>;

test("replace_media rejects non-owners and another user's asset while keeping the linked photo", async () => {
  const { obs, call } = await setupReplaceMedia();
  seedReplacePhoto(obs, { assetId: "asset-own", linkId: "11111111-1111-4111-8111-111111111111", position: 0 });
  seedReplacePhoto(obs, { assetId: "asset-other", linkId: "22222222-2222-4222-8222-222222222222", owner: "user-a", position: 1 });
  const before = activeReplaceLinks(obs);
  const asOtherUser = await call("user-a", `/api/v1/records/${REPLACE_RECORD}/observation-actions`, { multipart: replaceMediaForm("asset-own", REPLACE_JPEG, "image/jpeg", "photo.jpg") });
  assert.equal(asOtherUser.status, 403);
  assert.deepEqual(activeReplaceLinks(obs), before);
  const anotherOwnersAsset = await call("owner-1", `/api/v1/records/${REPLACE_RECORD}/observation-actions`, { multipart: replaceMediaForm("asset-other", REPLACE_JPEG, "image/jpeg", "photo.jpg") });
  assert.equal(anotherOwnersAsset.status, 400);
  assert.deepEqual(activeReplaceLinks(obs), before);
});

test("replace_media keeps the original photo linked when the new file is rejected", async () => {
  const { obs, call } = await setupReplaceMedia();
  seedReplacePhoto(obs, { assetId: "asset-own", linkId: "11111111-1111-4111-8111-111111111111", position: 0 });
  const before = activeReplaceLinks(obs);
  const oversized = await call("owner-1", `/api/v1/records/${REPLACE_RECORD}/observation-actions`, { multipart: replaceMediaForm("asset-own", new Uint8Array(OBSERVATION_PHOTO_MAX_BYTES + 1), "image/jpeg", "photo.jpg") });
  assert.equal(oversized.status, 413);
  assert.deepEqual(activeReplaceLinks(obs), before);
  const notAnImage = await call("owner-1", `/api/v1/records/${REPLACE_RECORD}/observation-actions`, { multipart: replaceMediaForm("asset-own", new TextEncoder().encode("not an image"), "text/plain", "notes.txt") });
  assert.equal(notAnImage.status, 415);
  assert.deepEqual(activeReplaceLinks(obs), before);
  assert.equal(Number((obs.prepare("SELECT COUNT(*) AS c FROM asset_ledger WHERE observation_id = ?").get(REPLACE_RECORD) as { c: number }).c), 1);
});

test("replace_media moves the record link and media order to the new photo", async () => {
  const { obs, call } = await setupReplaceMedia();
  seedReplacePhoto(obs, { assetId: "asset-own", linkId: "11111111-1111-4111-8111-111111111111", position: 0 });
  const response = await call("owner-1", `/api/v1/records/${REPLACE_RECORD}/observation-actions`, { multipart: replaceMediaForm("asset-own", REPLACE_JPEG, "image/jpeg", "new-photo.jpg") });
  assert.equal(response.status, 303, await response.clone().text());
  const active = activeReplaceLinks(obs);
  assert.equal(active.length, 1);
  assert.notEqual(active[0]!.media_id, "asset-own");
  const link = obs.prepare("SELECT origin FROM record_observation_media WHERE observation_id = ? AND media_id = ? AND active = 1").get(REPLACE_ORGANISM, active[0]!.media_id) as { origin: string };
  assert.equal(link.origin, "owner");
  const created = obs.prepare("SELECT mime, processing_state FROM asset_ledger WHERE asset_id = ?").get(active[0]!.media_id) as { mime: string; processing_state: string };
  assert.equal(created.mime, "image/jpeg");
  assert.equal(created.processing_state, "uploaded");
  const old = obs.prepare("SELECT processing_state FROM asset_ledger WHERE asset_id = 'asset-own'").get() as { processing_state: string };
  assert.equal(old.processing_state, "replaced");
  const order = (obs.prepare("SELECT asset_id, position FROM record_media_order WHERE record_id = ?").all(REPLACE_RECORD) as unknown as Array<{ asset_id: string; position: number }>)
    .map((row) => ({ asset_id: row.asset_id, position: row.position }));
  assert.deepEqual(order, [{ asset_id: active[0]!.media_id, position: 0 }]);
});

test("fourway band and another-era block render from the fourway presentation", () => {
  const rendered = renderObservationFirstRecordDetailHtml({ ...detail, owner: false }, {
    title: "庭の観察",
    observedLabel: "2026年12月10日",
    note: null,
    media: [],
    actionNonce: "nonce-fourway",
    fourway: {
      place: { name: "連理の木の下で", href: "/ja/places/plc_98aaae2aa4bd02fa", count: 47 },
      poster: { name: "YAMAKI", href: "/ja/u/user_69bc926c2eca4" },
      season: { label: "冬", count: 12, href: "/ja/places/plc_98aaae2aa4bd02fa/seasons" },
      anotherEra: {
        recordId: "record-spring",
        href: "/ja/observations/record-spring",
        photoUrl: "https://example.com/spring.jpg",
        heading: "同じ場所、春",
        title: "春の記録",
        observedAt: "2026-04-03T00:00:00.000Z",
        observedLabel: "2026年4月3日（金）",
      },
    },
  });
  assert.match(rendered, /class="of-fourway"/);
  assert.match(rendered, /data-of-fourway="where"[^>]*>[\s\S]*?連理の木の下で/);
  assert.match(rendered, /この場所の記録 47件/);
  assert.match(rendered, /data-of-fourway="who"[^>]*>[\s\S]*?YAMAKI/);
  assert.match(rendered, /href="\/ja\/u\/user_69bc926c2eca4"/);
  assert.match(rendered, /data-of-fourway="when"[^>]*>[\s\S]*?この場所の冬の記録 12件/);
  assert.match(rendered, /class="of-another-era"/);
  assert.match(rendered, /同じ場所、春/);
  assert.match(rendered, /href="\/ja\/observations\/record-spring"/);
  assert.doesNotMatch(rendered, /\/people\//);
});

test("fourway band shows an unidentified what-row as text and omits missing directions", () => {
  const rendered = renderObservationFirstRecordDetailHtml({ ...detail, owner: false }, {
    title: "近くの記録",
    titleIsFallback: true,
    observedLabel: "2026年12月10日",
    note: null,
    media: [],
    actionNonce: "nonce-fourway-text",
    fourway: {
      place: { name: "連理の木の下で", href: "/ja/places/plc_98aaae2aa4bd02fa", count: null },
      poster: null,
      season: null,
      anotherEra: null,
    },
  });
  assert.match(rendered, /data-of-fourway="what"[^>]*>[\s\S]*?未同定/);
  assert.doesNotMatch(rendered, /data-of-fourway="who"/);
  assert.doesNotMatch(rendered, /data-of-fourway="when"/);
  assert.doesNotMatch(rendered, /class="of-another-era"/);
});

test("fourway band is absent without fourway data", () => {
  const rendered = renderObservationFirstRecordDetailHtml({ ...detail, owner: false }, {
    title: "庭の観察",
    observedLabel: "2026年12月10日",
    note: null,
    media: [],
    actionNonce: "nonce-fourway-none",
  });
  assert.doesNotMatch(rendered, /class="of-fourway"/);
  assert.doesNotMatch(rendered, /class="of-another-era"/);
});

test("resolveLiveSignboardTitleReadOnly returns confirmed index or cache titles without OCR or writes", async () => {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(readFileSync(new URL("../migrations/observations/0142_record_title_index.sql", import.meta.url), "utf8"));
  let writes = 0;
  const db = {
    prepare(query: string) {
      let values: unknown[] = [];
      const stmt = {
        bind(...args: unknown[]) {
          values = args;
          return stmt;
        },
        async first<T>() {
          return (sqlite.prepare(query).get(...(values as never[])) as T | undefined) ?? null;
        },
        async all<T>() {
          return { results: sqlite.prepare(query).all(...(values as never[])) as T[] };
        },
        async run() {
          writes += 1;
          return { meta: { changes: Number(sqlite.prepare(query).run(...(values as never[])).changes) } };
        },
      };
      return stmt;
    },
  } as unknown as Parameters<typeof resolveLiveSignboardTitle>[2]["OBS_DB"];
  const bucket = new Map<string, string>();
  const putCalls: string[] = [];
  const env = {
    GEMINI_API_KEY: "test-key",
    ASSET_BUCKET: {
      async get(key: string) {
        const val = bucket.get(key);
        if (val === undefined) return null;
        return { body: new Response(val).body, httpMetadata: { contentType: "application/json" } };
      },
      async put(key: string, value: string) {
        putCalls.push(key);
        bucket.set(key, value);
      },
    },
    OBS_DB: db,
  } as unknown as Parameters<typeof resolveLiveSignboardTitle>[2];
  const origFetch = globalThis.fetch;
  let fetchCalls = 0;
  globalThis.fetch = (async () => {
    fetchCalls += 1;
    return new Response(
      JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ title: "OCRした看板" }) }] } }] }),
      { status: 200 },
    );
  }) as typeof fetch;
  try {
    assert.equal(await resolveLiveSignboardTitleReadOnly("visit-readonly-none", env), null);
    assert.equal(await resolveLiveSignboardTitle("visit-readonly-none", "asset-1", env), null);
    assert.equal(fetchCalls, 0);
    assert.equal(putCalls.length, 0);
    assert.equal(writes, 0);
    assert.equal(bucket.has("signboard-title/visit-readonly-none.json"), false);
    assert.equal((sqlite.prepare("SELECT COUNT(*) AS n FROM record_title_index").get() as { n: number }).n, 0);

    sqlite
      .prepare("INSERT INTO record_title_index (observation_id, custom_title, signboard_title, updated_at) VALUES (?, ?, ?, ?)")
      .run("visit-readonly-index", "記録の題名", "索引の看板", "2026-01-01T00:00:00.000Z");
    assert.equal(await resolveLiveSignboardTitleReadOnly("visit-readonly-index", env), "索引の看板");
    assert.equal(await resolveLiveSignboardTitle("visit-readonly-index", "asset-1", env), "索引の看板");

    bucket.set("signboard-title/visit-readonly-cache.json", JSON.stringify({ title: "キャッシュの看板", status: "ready", updatedAt: "2026-01-01T00:00:00.000Z" }));
    assert.equal(await resolveLiveSignboardTitleReadOnly("visit-readonly-cache", env), "キャッシュの看板");

    bucket.set("signboard-title/visit-readonly-both.json", JSON.stringify({ title: "キャッシュ側の看板", status: "ready", updatedAt: "2026-01-01T00:00:00.000Z" }));
    sqlite
      .prepare("INSERT INTO record_title_index (observation_id, custom_title, signboard_title, updated_at) VALUES (?, ?, ?, ?)")
      .run("visit-readonly-both", null, "索引優先の看板", "2026-01-01T00:00:00.000Z");
    assert.equal(await resolveLiveSignboardTitleReadOnly("visit-readonly-both", env), "索引優先の看板");

    bucket.set("signboard-title/visit-readonly-failed.json", JSON.stringify({ title: "", status: "failed", updatedAt: new Date().toISOString() }));
    assert.equal(await resolveLiveSignboardTitleReadOnly("visit-readonly-failed", env), null);
    assert.equal(fetchCalls, 0);
    assert.equal(putCalls.length, 0);
    assert.equal(writes, 0);
  } finally {
    globalThis.fetch = origFetch;
  }
});

async function setupSignboardUploadEnv() {
  const obs = new DatabaseSync(":memory:");
  obs.exec("PRAGMA foreign_keys = ON;");
  applyReplaceMigrations(obs, "observations");
  const core = new DatabaseSync(":memory:");
  applyReplaceMigrations(core, "core", ["0002", "0003"]);
  const bucket = new ReplaceBucket();
  const puts: string[] = [];
  const originalPut = bucket.put.bind(bucket);
  bucket.put = async (key, value, options) => {
    puts.push(key);
    await originalPut(key, value, options);
  };
  const env = {
    OBS_DB: replaceDbShim(obs),
    CORE_DB: replaceDbShim(core),
    ASSET_BUCKET: bucket,
    IMAGES: replaceImages(),
    ENVIRONMENT: "shadow",
    GEMINI_API_KEY: "test-key",
  } as never;
  const seedRecord = async (recordId: string, assetId: string) => {
    obs.prepare(
      "INSERT INTO observations (observation_id, draft_id, owner_user_id, observed_at, public_cell, visibility, taxon_label, note) VALUES (?, ?, 'owner-1', '2026-11-20T00:00:00Z', 'cell-1', 'public', '駅前の案内板', '案内板の記録')"
    ).run(recordId, `draft-${recordId}`);
    obs.prepare(
      `INSERT INTO asset_ledger (
         asset_id, draft_id, observation_id, owner_user_id, object_key, sha256, mime, bytes,
         visibility, processing_state, public_derivative_key, public_derivative_sha256,
         public_derivative_verified_at, public_derivative_metadata_json, exif_scrub_state,
         public_ready_at, uploaded_at, partition_month
       ) VALUES (?, ?, ?, 'owner-1', ?, 'sha', 'image/jpeg', 10, 'public', 'uploaded', ?, 'sha-pub', '2026-11-20T00:00:00Z', '{"contentType":"image/webp","scannedContainer":"webp","gpsExifPresent":false}', 'scrubbed', '2026-11-20T00:00:00Z', '2026-11-20T00:00:00Z', '2026-11')`
    ).run(assetId, `draft-${recordId}`, recordId, `original/${assetId}.jpg`, `derived/${assetId}.webp`);
    await originalPut(`derived/${assetId}.webp`, REPLACE_WEBP, { httpMetadata: { contentType: "image/webp" } });
  };
  const upload = async (recordId: string) => {
    const pending: Promise<unknown>[] = [];
    const ctx = { waitUntil(p: Promise<unknown>) { pending.push(p); } };
    const response = await worker.fetch(new Request(`https://shadow.test/api/v1/observations/${recordId}/photos/upload`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ filename: "photo.jpg", mimeType: "image/jpeg", base64Data: REPLACE_JPEG.toString("base64") }),
    }), env, ctx as never);
    return { response, pending };
  };
  return { obs, bucket, env, puts, seedRecord, upload, originalPut };
}

test("photo upload triggers signboard OCR only for unresolved records and skips confirmed titles", async () => {
  const { obs, bucket, env, puts, seedRecord, upload, originalPut } = await setupSignboardUploadEnv();
  const origFetch = globalThis.fetch;
  let fetchCalls = 0;
  globalThis.fetch = (async () => {
    fetchCalls += 1;
    return new Response(
      JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ title: "里山の案内板" }) }] } }] }),
      { status: 200 },
    );
  }) as typeof fetch;
  const readIndexRow = (id: string) => {
    const row = obs.prepare("SELECT custom_title, signboard_title FROM record_title_index WHERE observation_id = ?").get(id) as
      | { custom_title: string | null; signboard_title: string | null }
      | undefined;
    return row ? { custom_title: row.custom_title, signboard_title: row.signboard_title } : undefined;
  };
  const signboardPuts = () => puts.filter((key) => key.startsWith("signboard-title/"));
  try {
    await seedRecord("upload-signboard-unresolved", "asset-ready-unresolved");
    puts.length = 0;
    const first = await upload("upload-signboard-unresolved");
    assert.equal(first.response.status, 200, await first.response.clone().text());
    assert.equal(first.pending.length, 1);
    await Promise.all(first.pending);
    assert.equal(fetchCalls, 1);
    assert.deepEqual(signboardPuts(), ["signboard-title/upload-signboard-unresolved.json"]);
    assert.deepEqual(readIndexRow("upload-signboard-unresolved"), { custom_title: null, signboard_title: "里山の案内板" });
    const storedCache = bucket.objects.get("signboard-title/upload-signboard-unresolved.json");
    assert.ok(storedCache);
    assert.equal(new TextDecoder().decode(storedCache.body).includes("\"status\":\"ready\""), true);
    assert.equal(JSON.parse(new TextDecoder().decode(storedCache.body)).title, "里山の案内板");

    await seedRecord("upload-signboard-indexed", "asset-ready-indexed");
    obs.prepare("INSERT INTO record_title_index (observation_id, custom_title, signboard_title, updated_at) VALUES (?, ?, ?, ?)")
      .run("upload-signboard-indexed", "確定した題名", "確定した看板", "2026-01-01T00:00:00.000Z");
    puts.length = 0;
    const indexed = await upload("upload-signboard-indexed");
    assert.equal(indexed.response.status, 200, await indexed.response.clone().text());
    await Promise.all(indexed.pending);
    assert.equal(fetchCalls, 1);
    assert.deepEqual(signboardPuts(), []);
    assert.equal(bucket.objects.has("signboard-title/upload-signboard-indexed.json"), false);
    assert.deepEqual(readIndexRow("upload-signboard-indexed"), { custom_title: "確定した題名", signboard_title: "確定した看板" });

    await seedRecord("upload-signboard-cached", "asset-ready-cached");
    await originalPut(
      "signboard-title/upload-signboard-cached.json",
      JSON.stringify({ title: "キャッシュ確定の看板", status: "ready", updatedAt: "2026-01-01T00:00:00.000Z" }),
      { httpMetadata: { contentType: "application/json" } },
    );
    puts.length = 0;
    const cached = await upload("upload-signboard-cached");
    assert.equal(cached.response.status, 200, await cached.response.clone().text());
    await Promise.all(cached.pending);
    assert.equal(fetchCalls, 1);
    assert.deepEqual(signboardPuts(), []);
    assert.equal(readIndexRow("upload-signboard-cached"), undefined);
    const cachedRaw = bucket.objects.get("signboard-title/upload-signboard-cached.json");
    assert.equal(JSON.parse(new TextDecoder().decode(cachedRaw!.body)).title, "キャッシュ確定の看板");

    await seedRecord("upload-signboard-failed-cache", "asset-ready-failed");
    await originalPut(
      "signboard-title/upload-signboard-failed-cache.json",
      JSON.stringify({ title: "", status: "failed", updatedAt: new Date().toISOString() }),
      { httpMetadata: { contentType: "application/json" } },
    );
    puts.length = 0;
    const failed = await upload("upload-signboard-failed-cache");
    assert.equal(failed.response.status, 200, await failed.response.clone().text());
    await Promise.all(failed.pending);
    assert.equal(fetchCalls, 1);
    assert.deepEqual(signboardPuts(), []);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("record detail reads signboard titles read-only without OCR or writes", async () => {
  const obs = new DatabaseSync(":memory:");
  obs.exec("PRAGMA foreign_keys = ON;");
  applyReplaceMigrations(obs, "observations");
  const core = new DatabaseSync(":memory:");
  applyReplaceMigrations(core, "core");
  const recordId = "detail-readonly-signboard";
  obs.prepare(
    "INSERT INTO observations (observation_id, draft_id, owner_user_id, observed_at, public_cell, visibility, taxon_label, note) VALUES (?, 'draft-detail-readonly', 'owner-detail', '2026-11-20T00:00:00Z', 'cell-detail', 'public', '駅前の案内板', '案内板の記録')"
  ).run(recordId);
  obs.prepare(
    "INSERT INTO readmodel_public_observations (observation_id, public_cell, observed_at, taxon_label) VALUES (?, 'cell-detail', '2026-11-20T00:00:00Z', '駅前の案内板')"
  ).run(recordId);
  const bucket = new ReplaceBucket();
  const puts: string[] = [];
  const originalPut = bucket.put.bind(bucket);
  bucket.put = async (key, value, options) => {
    puts.push(key);
    await originalPut(key, value, options);
  };
  const env = {
    OBS_DB: replaceDbShim(obs),
    CORE_DB: replaceDbShim(core),
    ASSET_BUCKET: bucket,
    ENVIRONMENT: "shadow",
    GEMINI_API_KEY: "test-key",
    OBSERVATION_READ_CUTOVER_MODE: "on",
  } as never;
  const origFetch = globalThis.fetch;
  let fetchCalls = 0;
  globalThis.fetch = (async () => {
    fetchCalls += 1;
    return new Response(
      JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ title: "OCRした看板" }) }] } }] }),
      { status: 200 },
    );
  }) as typeof fetch;
  const fetchDetail = async () => {
    const pending: Promise<unknown>[] = [];
    const response = await worker.fetch(
      new Request(`https://shadow.test/ja/observations/${recordId}`),
      env,
      { waitUntil(p: Promise<unknown>) { pending.push(p); } } as never,
    );
    await Promise.all(pending);
    return { response, html: await response.text() };
  };
  try {
    const initial = await fetchDetail();
    assert.equal(initial.response.status, 200, initial.html);
    assert.equal(initial.response.headers.get("x-ikimon-record-reader"), "observation-first/v1");
    assert.match(initial.html, /まちの記録/);
    assert.equal(fetchCalls, 0);
    assert.equal(puts.length, 0);
    assert.equal((obs.prepare("SELECT COUNT(*) AS n FROM record_title_index").get() as { n: number }).n, 0);

    obs.prepare("INSERT INTO record_title_index (observation_id, custom_title, signboard_title, updated_at) VALUES (?, ?, ?, ?)")
      .run(recordId, null, "索引の看板", "2026-01-01T00:00:00.000Z");
    const indexed = await fetchDetail();
    assert.equal(indexed.response.status, 200, indexed.html);
    assert.match(indexed.html, /索引の看板/);
    assert.equal(fetchCalls, 0);
    assert.equal(puts.length, 0);

    obs.prepare("UPDATE record_title_index SET signboard_title = NULL WHERE observation_id = ?").run(recordId);
    await originalPut(
      `signboard-title/${recordId}.json`,
      JSON.stringify({ title: "キャッシュの看板", status: "ready", updatedAt: "2026-01-01T00:00:00.000Z" }),
      { httpMetadata: { contentType: "application/json" } },
    );
    puts.length = 0;
    const cached = await fetchDetail();
    assert.equal(cached.response.status, 200, cached.html);
    assert.match(cached.html, /キャッシュの看板/);
    assert.equal(fetchCalls, 0);
    assert.equal(puts.length, 0);
    assert.equal(
      (obs.prepare("SELECT signboard_title FROM record_title_index WHERE observation_id = ?").get(recordId) as { signboard_title: string | null }).signboard_title,
      null,
    );
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("photo upload before derivative writes nothing and OCR runs after derivative generation", async () => {
  const { obs, bucket, env, puts, upload } = await setupSignboardUploadEnv();
  const origFetch = globalThis.fetch;
  let fetchCalls = 0;
  globalThis.fetch = (async () => {
    fetchCalls += 1;
    return new Response(
      JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ title: "初回OCRの看板" }) }] } }] }),
      { status: 200 },
    );
  }) as typeof fetch;
  const recordId = "upload-signboard-first";
  const signboardPuts = () => puts.filter((key) => key.startsWith("signboard-title/"));
  try {
    obs.prepare(
      "INSERT INTO observations (observation_id, draft_id, owner_user_id, observed_at, public_cell, visibility, taxon_label, note) VALUES (?, ?, 'owner-1', '2026-11-20T00:00:00Z', 'cell-1', 'public', '駅前の案内板', '案内板の記録')"
    ).run(recordId, `draft-${recordId}`);
    puts.length = 0;
    const uploaded = await upload(recordId);
    assert.equal(uploaded.response.status, 200, await uploaded.response.clone().text());
    await Promise.all(uploaded.pending);
    assert.equal(fetchCalls, 0);
    assert.deepEqual(signboardPuts(), []);
    assert.equal(bucket.objects.has(`signboard-title/${recordId}.json`), false);
    assert.equal(
      (obs.prepare("SELECT COUNT(*) AS n FROM record_title_index WHERE observation_id = ?").get(recordId) as { n: number }).n,
      0,
    );
    const beforeDerivative = obs.prepare(
      "SELECT asset_id, public_derivative_key FROM asset_ledger WHERE observation_id = ? ORDER BY uploaded_at DESC LIMIT 1"
    ).get(recordId) as { asset_id: string; public_derivative_key: string | null } | undefined;
    assert.ok(beforeDerivative);
    assert.equal(beforeDerivative.public_derivative_key, null);

    await worker.queue({ messages: [{ body: { outboxId: "manual-media-first", topic: "media.process", targetId: recordId } }] }, env);
    assert.equal(fetchCalls, 1);
    const afterDerivative = obs.prepare(
      "SELECT public_derivative_key FROM asset_ledger WHERE asset_id = ?"
    ).get(beforeDerivative.asset_id) as { public_derivative_key: string | null };
    assert.ok(afterDerivative.public_derivative_key);
    assert.equal(bucket.objects.has(afterDerivative.public_derivative_key!), true);
    const storedCache = bucket.objects.get(`signboard-title/${recordId}.json`);
    assert.ok(storedCache);
    const cached = JSON.parse(new TextDecoder().decode(storedCache.body)) as { title: string; status: string };
    assert.equal(cached.status, "ready");
    assert.equal(cached.title, "初回OCRの看板");
    const indexed = obs.prepare(
      "SELECT custom_title, signboard_title FROM record_title_index WHERE observation_id = ?"
    ).get(recordId) as { custom_title: string | null; signboard_title: string | null };
    assert.equal(indexed.custom_title, null);
    assert.equal(indexed.signboard_title, "初回OCRの看板");
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("unreadable OCR on an existing derivative keeps 24h retry suppression", async () => {
  const bucket = new Map<string, string>();
  const env = {
    GEMINI_API_KEY: "test-key",
    ASSET_BUCKET: {
      async get(key: string) {
        const val = bucket.get(key);
        if (val === undefined) return null;
        return { body: new Response(val).body, httpMetadata: { contentType: "application/json" } };
      },
      async put(key: string, value: string) {
        bucket.set(key, value);
      },
    },
    OBS_DB: {
      prepare() {
        return {
          bind() {
            return {
              async first() {
                return { public_derivative_key: "photo/unreadable.webp", mime: "image/webp" };
              },
            };
          },
        };
      },
    },
  } as unknown as Parameters<typeof resolveLiveSignboardTitle>[2];
  bucket.set("photo/unreadable.webp", "fake-bytes");
  const origFetch = globalThis.fetch;
  let fetchCalls = 0;
  globalThis.fetch = (async () => {
    fetchCalls += 1;
    return new Response(
      JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ title: "" }) }] } }] }),
      { status: 200 },
    );
  }) as typeof fetch;
  const visitId = "visit-unreadable-suppressed";
  try {
    const pending: Promise<unknown>[] = [];
    const ctx = { waitUntil(p: Promise<unknown>) { pending.push(p); } } as unknown as Parameters<typeof resolveLiveSignboardTitle>[3];
    const first = await resolveLiveSignboardTitle(visitId, "asset-unreadable", env, ctx);
    assert.equal(first, null);
    assert.equal(pending.length, 1);
    await Promise.all(pending);
    assert.equal(fetchCalls, 1);
    const cachedRaw = bucket.get(`signboard-title/${visitId}.json`);
    assert.ok(cachedRaw);
    const cached = JSON.parse(cachedRaw) as { status: string; updatedAt: string };
    assert.equal(cached.status, "unreadable");

    const secondPending: Promise<unknown>[] = [];
    const secondCtx = { waitUntil(p: Promise<unknown>) { secondPending.push(p); } } as unknown as Parameters<typeof resolveLiveSignboardTitle>[3];
    const second = await resolveLiveSignboardTitle(visitId, "asset-unreadable", env, secondCtx);
    assert.equal(second, null);
    assert.equal(secondPending.length, 0);
    assert.equal(fetchCalls, 1);
    assert.equal(JSON.parse(bucket.get(`signboard-title/${visitId}.json`)!).updatedAt, cached.updatedAt);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("owner record detail carries the pending-photos notice hook; non-owner does not", () => {
  const base = {
    title: "庭の観察",
    observedLabel: "2026年7月22日 18:00",
    media: [{ mediaId: "asset-1", mediaKind: "photo", url: "https://media.example/safe.jpg" }],
    publicLocationLabel: "浜松市周辺",
    actionNonce: "nonce-pending",
    lang: "ja",
  } as never;
  const ownerHtml = renderObservationFirstRecordDetailHtml(detail, base);
  assert.match(ownerHtml, /data-pending-photos="visit-ui-contract"/);
  assert.match(ownerHtml, /data-pending-template="写真を送信中です（\{n\}枚）。この端末に残っています。"/);
  assert.match(ownerHtml, /indexedDB\.open\("ikimon-record-draft", 1\)/);
  assert.match(ownerHtml, /draft\.retryDetailId === recordId \|\| draft\.retryVisitId === recordId/);
  const guestHtml = renderObservationFirstRecordDetailHtml({ ...detail, owner: false }, base);
  assert.doesNotMatch(guestHtml, /data-pending-photos/);
  assert.doesNotMatch(guestHtml, /draft\.retryDetailId === recordId/);
});


test("record badges use three semantic labels and three border treatments", () => {
  const detailThree: ObservationFirstRecordDetail = {
    ...detail,
    owner: false,
    observations: [
      {
        ...detail.observations[0]!,
        observationId: "obs-confirmed",
        acceptedIdentification: { claimId: "acc-1", actorType: "owner", actorId: "u1", proposalActorType: "owner", proposedName: "ナミアゲハ", proposedScientificName: null, proposedRank: "species", humanDecision: true },
        communityIdentifications: [],
        aiSuggestions: [],
      },
      {
        ...detail.observations[0]!,
        observationId: "obs-proposed",
        acceptedIdentification: null,
        communityIdentifications: [{ claimId: "c-1", actorType: "community_member", proposedName: "キアゲハ", proposedScientificName: null, proposedRank: "species", stance: "support", accepted: false }],
        aiSuggestions: [],
      },
      {
        ...detail.observations[0]!,
        observationId: "obs-ai",
        acceptedIdentification: null,
        communityIdentifications: [],
        aiSuggestions: [{ suggestionId: "ai-1", proposedName: "モンキアゲハ", proposedScientificName: null, proposedRank: "species", visualEvidence: [], shootingAdvice: [], provisional: true }],
      },
    ],
  };
  const html = renderObservationFirstRecordDetailHtml(detailThree, {
    title: "チョウの記録",
    observedLabel: "2026年12月18日",
    note: null,
    media: [],
    actionNonce: "nonce-badges",
  });
  assert.match(html, /of-found-status is-confirmed">確認済み/);
  assert.match(html, /of-found-status is-proposed">未確認/);
  assert.match(html, /of-found-status is-ai">AIの候補・未確認/);
  assert.match(html, /\.of-found-status\.is-confirmed\{[^}]*border-color:#146C43;border-style:solid/);
  assert.match(html, /\.of-found-status\.is-proposed,\.of-found-status\.is-ai\{[^}]*border-color:#9AA59D;border-style:solid/);
  assert.match(html, /\.of-found-status\.is-unknown\{[^}]*border-color:#9AA59D;border-style:dashed/);

  const unknown = renderObservationFirstRecordDetailHtml({
    ...detail,
    owner: false,
    observations: [{
      ...detail.observations[0]!,
      subjectType: "unknown_subject",
      subjectLabel: "写っているもの",
      acceptedIdentification: null,
      communityIdentifications: [],
      aiSuggestions: [],
    }],
  }, { title: "名前のない記録", observedLabel: "2026年12月18日", note: null, media: [], actionNonce: "nonce-unknown-badge" });
  assert.match(unknown, /of-found-status is-unknown">名前は不明/);
});

test("a name confirmed by someone other than the recorder shows as another person's confirmation", () => {
  const html = renderObservationFirstRecordDetailHtml({
    ...detail,
    owner: false,
    observations: [{
      ...detail.observations[0]!,
      acceptedIdentification: { claimId: "acc-community", actorType: "community_member", actorId: "u2", proposalActorType: "community_member", proposedName: "ナミアゲハ", proposedScientificName: null, proposedRank: "species", humanDecision: true },
      communityIdentifications: [],
      aiSuggestions: [],
    }],
  }, { title: "チョウの記録", observedLabel: "2026年12月18日", note: null, media: [], actionNonce: "nonce-other-confirm" });
  assert.match(html, /of-found-status is-confirmed">確認済み/);
  assert.match(html, /ほかの人が確認/);
  assert.doesNotMatch(html, /ほかの人が確認[\s\S]*記録した人が確認/);
});

test("a collection-risk record withholds photos, species name and place across all sections", () => {
  const hiddenDetail: ObservationFirstRecordDetail = {
    ...detail,
    owner: false,
    observations: [{
      ...detail.observations[0]!,
      acceptedIdentification: { claimId: "acc-secret", actorType: "owner", actorId: "u1", proposalActorType: "owner", proposedName: "ヒミツ種", proposedScientificName: "Secretus sp.", proposedRank: "species", humanDecision: true },
      communityIdentifications: [],
      aiSuggestions: [],
    }],
  };
  const html = renderObservationFirstRecordDetailHtml(hiddenDetail, {
    title: "ヒミツ種",
    observedLabel: "2026年5月2日",
    note: "ヒミツ種が秘密の場所で咲いていた",
    publicLocationLabel: "浜松市中央区",
    locationProtectionLabel: "浜松市中央区",
    placeName: "秘密の場所",
    placeHref: "/ja/places/secret-place",
    media: [{ mediaId: "secret-photo", mediaKind: "photo", url: "https://media.example/secret-photo.jpg" }],
    related: [{ recordId: "near-secret", title: "ヒミツ種の近く", observedLabel: "2026年5月1日", photoUrl: "https://media.example/near.jpg" }],
    fourway: { place: { name: "秘密の場所", href: "/ja/places/secret-place", count: 3 }, poster: { name: "太郎", href: "/ja/profile/u1" }, anotherEra: { heading: "同じ場所", href: "/ja/places/secret-place", recordId: "era-secret", title: "ヒミツ種", photoUrl: "https://media.example/era.jpg", observedAt: "2026-04-01T00:00:00Z", observedLabel: "2026年4月1日" }, season: { label: "春", count: 2, href: "/ja/places/secret-place" } },
    aiFeedback: "ヒミツ種の花が咲いています。",
    aiCandidateInsights: [{ name: "ヒミツ種", scientificName: "Secretus sp.", supportingFeatures: ["秘密の場所の花"], missingFeatures: [], contradictions: [] }],
    aiNote: [{ slot: 1, text: "秘密の場所でヒミツ種が咲いています。" }],
    placeFactsHtml: "<section data-place-facts>秘密の場所の標高は75m</section>",
    humanExpertCommentsHtml: "<p>ヒミツ種の専門コメント</p>",
    countBand: { text: "秘密の場所の記録が3件になりました", href: "/ja/places/secret-place" },
    hiddenSpecies: true,
    actionNonce: "nonce-hidden-species",
    viewerAuthenticated: false,
  });
  assert.match(html, /写真は、種の保護のため公開していません/);
  assert.match(html, /（種の名前は伏せています）/);
  assert.match(html, /名前は不明/);
  assert.match(html, /この記録はここまで/);
  assert.match(html, /記録を残すには、アカウントが必要です/);
  for (const secret of ["ヒミツ種", "Secretus sp.", "秘密の場所", "浜松市中央区", "secret-photo.jpg", "ヒミツ種の花が咲いています", "秘密の場所の標高は75m"]) {
    assert.equal(html.includes(secret), false, secret);
  }
  assert.doesNotMatch(html, /data-of-fourway|data-place-facts|href="\/ja\/places\/secret-place"|data-media-withheld-species[^>]*>[\s\S]*<img/);
  assert.ok(html.indexOf("この記録はここまで") < html.indexOf("data-signup-band"));
});

test("audio-only records say 録音 instead of 撮影 for date and capture headings", () => {
  const html = renderObservationFirstRecordDetailHtml({ ...detail, owner: false, observations: [], observationCount: 0 }, {
    title: "鳥の声",
    observedLabel: "2026年12月18日 05:30",
    note: null,
    media: [{ mediaId: "audio-1", mediaKind: "audio", url: "/derived/voice.m4a" }],
    actionNonce: "nonce-audio-only",
  });
  assert.match(html, /録音情報/);
  assert.match(html, /録音日時/);
  assert.doesNotMatch(html, /撮影情報|撮影日時/);
});

test("the signup band appears only after the record closing for signed-out viewers", () => {
  const html = renderObservationFirstRecordDetailHtml({ ...detail, owner: false }, {
    title: "庭の記録",
    observedLabel: "2026年12月18日",
    note: null,
    media: [],
    actionNonce: "nonce-signup",
    viewerAuthenticated: false,
  });
  assert.match(html, /この記録はここまで/);
  assert.match(html, /href="\/ja\/register">アカウントを作る/);
  assert.equal((html.match(/data-signup-band="1"/g) ?? []).length, 1);
  assert.ok(html.indexOf("この記録はここまで") < html.indexOf("data-signup-band"));
  const signedIn = renderObservationFirstRecordDetailHtml({ ...detail, owner: true }, {
    title: "庭の記録",
    observedLabel: "2026年12月18日",
    note: null,
    media: [],
    actionNonce: "nonce-signup-in",
    viewerAuthenticated: true,
  });
  assert.doesNotMatch(signedIn, /data-signup-band/);
});
