import { recordsDiscoveryDetailHref, recordsDiscoveryListHref, type RecordsDiscoveryContext } from "./recordsDiscoveryContext";
import { renderZukanFeedbackUi } from "./zukanFeedbackUi";
import { isWeakTaxonLabel } from "./taxonNameResolver";
import { observationDetailLinks } from "./observationDetailLinks";
import { renderObservationOwnerDeletePanel, renderObservationOwnerDeleteScript } from "../../src/ui/observationOwnerDelete";
import { APP_EXPERIENCE_STYLES, renderAppExperienceHeader, renderAppExperienceNavigation, renderAppExperienceQuickCamera } from "../../src/ui/appExperience";
import type { ObservationFirstCard, ObservationFirstRecordDetail } from "./cloudflareObservationReadModel";
import {
  decisivePhotoGuidanceForCoarseLabel,
  isCoarseAiClassification,
  isPublicObservationAiSubjectEligible,
} from "./publicObservationAiPresentation";
import { finalizeVisibleAiNoteSlots } from "./recordAiNote";
import { compatibleEnvironmentRecordRawValues, isCompatibleEnvironmentRecordMultiField } from "./environmentRecordMulti";
import { buildRecordPageSections, type RecordPageFoundItem, type RecordPageMediaSection, type RecordPagePlaceField } from "./recordPageSections";
import type { ReadingState, RecordReading } from "./recordReading";
import {
  observationFirstRecordDetailCopy,
  type ObservationFirstRecordDetailCopy,
  type ObservationRecordLang,
} from "./observationFirstRecordDetailI18n";
import { sizedImageUrl, sizedImgAttrs } from "./derivedImageUrl";
import type { RecordFourwayData } from "./recordFourway";
import { RECORD_READER_MODES_STYLES, renderRecordReaderModesHtml, renderRecordReaderModesScript, resolveRecordReaderGroup } from "./recordReaderModes";
import { renderSpeciesReaderLayerHtml, type LoadedSpeciesReaderLayer } from "./speciesReaderLayer";
import { PRODUCTION_PUBLIC_ORIGIN } from "../../src/services/trustedPublicOrigin";
import { FACE_PRIVACY_CLIENT_SCRIPT } from "../../src/ui/facePrivacyScript";
import type {
  OwnerPublicationExclusionCode,
  OwnerPublicationReturn,
  OwnerPublicationReviewState,
} from "../../src/services/publicationSyndication";

export type ObservationFirstMediaPresentation = {
  mediaId: string;
  mediaKind: "photo" | "video" | "audio";
  url: string | null;
};

export type ObservationFirstRelatedPresentation = {
  recordId: string;
  title: string;
  observedLabel: string;
  photoUrl: string | null;
};

export type ObservationFirstDetectionState = "detected" | "not_detected" | "not_assessable";

export function isObservationDetectionEvidence(item: ObservationFirstCard): boolean {
  if (item.state !== "active") return false;
  return item.assertionStatus === "human_asserted"
    || item.acceptedIdentification !== null
    || item.communityIdentifications.length > 0
    || item.aiSuggestions.length > 0;
}

export function resolveObservationFirstDetectionState(
  activeEvidenceObservationCount: number,
  aiAssessmentStatus: string | null | undefined,
  aiRequestStatus: string | null | undefined,
): ObservationFirstDetectionState | null {
  if (aiAssessmentStatus === "completed_no_candidate") return "not_detected";
  if (aiAssessmentStatus === "completed_not_assessable") return "not_assessable";
  if (activeEvidenceObservationCount > 0) return "detected";
  if (aiRequestStatus === "failed") return "not_assessable";
  return null;
}

export type ObservationFirstComparisonPresentation = {
  summary: string;
  comparedRecordId: string;
  comparedObservedLabel: string;
};

export type ObservationFirstAiCandidateInsight = {
  name: string;
  scientificName: string | null;
  supportingFeatures: string[];
  missingFeatures: string[];
  contradictions: string[];
  probability?: number | null;
  howToTell?: string | null;
};

export type ObservationFirstRecordPresentation = {
  lang?: ObservationRecordLang;
  recordsDiscoveryContext?: RecordsDiscoveryContext | null;
  title: string;
  titleIsFallback?: boolean;
  titleStatus?: "confirmed" | "proposed";
  recordClass?: string | null;
  observedLabel: string;
  note: string | null;
  publicLocationLabel?: string | null;
  locationProtectionLabel?: string | null;
  detectionState?: ObservationFirstDetectionState | null;
  sceneElements?: string[];
  media: ObservationFirstMediaPresentation[];
  environment?: Record<string, string> | null;
  nocosilUsageHtml?: string;
  humanExpertCommentsHtml?: string;
  comparison?: ObservationFirstComparisonPresentation | null;
  aiCandidateInsights?: ObservationFirstAiCandidateInsight[];
  /** Server-only primary identity mapping, never serialized into this page. */
  aiPersonPrimaryNames?: readonly string[];
  aiCandidateLabel?: string | null;
  aiCandidateRank?: string | null;
  aiGenericCandidateOnly?: boolean;
  aiFeedback?: string | null;
  customTitle?: string | null;
  signboardTitle?: string | null;
  aiNextPhoto?: string | null;
  aiNote?: ReadonlyArray<{ slot: 1 | 2 | 3; text: string }> | null;
  mediaDedup?: {
    sourcePhotoCount: number;
    representativePhotoCount: number;
    excludedPhotoCount: number;
  } | null;
  related?: ObservationFirstRelatedPresentation[];
  canonicalUrl?: string;
  shareUrl?: string;
  actionNonce: string;
  processingMessage?: string | null;
  processingStatusPanel?: string | null;
  savedControlHtml?: string;
  savedScriptHtml?: string;
  navRouterHtml?: string;
  notice?: string | null;
  ownerPublicMediaWithheld?: boolean;
  ownerFacePrivacyPending?: boolean;
  facePrivacyPhotos?: Array<{ assetId: string; url: string }>;
  viewerAuthenticated?: boolean;
  publicationReturn?: OwnerPublicationReturn | null;
  countBand?: { text: string; href: string | null } | null;
  placeFactsHtml?: string;
  recordPage?: { reading: RecordReading | null; protectedRecord: boolean } | null;
  posterName?: string | null;
  fourway?: RecordFourwayData | null;
  placeHref?: string | null;
  placeName?: string | null;
  placeRecordCount?: number | null;
  recordNoLocation?: boolean;
  hiddenSpecies?: boolean;
  detailLinks?: { speciesOn?: boolean; regionOn?: boolean; areaLabel?: string | null; place?: { id: string; name: string } | null } | null;
  inlineEdit?: boolean;
  inlineEditCorrection?: boolean;
  observedAtIso?: string | null;
  inlineEditEnvironment?: { fields: Array<{ field: string; label: string; options: Array<{ value: string; label: string }> }> } | null;
  recordReaderModes?: boolean;
  observationGuide?: string | null;
  speciesReaderLayer?: LoadedSpeciesReaderLayer | null;
};

const escapeHtml = (value: unknown): string => String(value ?? "")
  .replaceAll("&", "&amp;")
  .replaceAll("<", "&lt;")
  .replaceAll(">", "&gt;")
  .replaceAll('"', "&quot;")
  .replaceAll("'", "&#039;");

const hidden = (name: string, value: string): string => `<input type="hidden" name="${escapeHtml(name)}" value="${escapeHtml(value)}">`;
const forbiddenPublicMediaLocator = /(?:[?&#/]|^)(?:lat|lng|longitude|latitude|cell(?:id)?|mesh|geohash|coordinate|h3)[=_:/-]|[-+]?\d{1,2}\.\d{4,}\s*[,/]\s*[-+]?\d{2,3}\.\d{4,}/iu;
const forbiddenEmptyCopy = /対象はまだ分けられていません|人から記録された同定候補はまだありません|名前は未決定|割り当てられたメディアはありません|確認待ち|みんなの確認はまだありません|名前の提案を募集中|みんなに聞く|(?:^|\D)0件/u;

const template = (value: string, name: string): string => value.replace("{name}", name);
const mediaLabel = (kind: ObservationFirstMediaPresentation["mediaKind"], copy: ObservationFirstRecordDetailCopy): string => kind === "photo" ? copy.photo : kind === "video" ? copy.video : copy.audio;
const langPrefix = (lang: ObservationRecordLang): string => `/${lang}`;
const publicSubjectName = (value: string | null | undefined): string | null => {
  const normalized = value?.trim();
  return normalized && !isWeakTaxonLabel(normalized) ? normalized : null;
};

const displayAiSuggestions = (card: ObservationFirstCard, personPrimaryNames?: readonly string[]): ObservationFirstCard["aiSuggestions"] => card.aiSuggestions
  .filter((item) => isPublicObservationAiSubjectEligible(item.proposedName, personPrimaryNames, item.proposedScientificName));

const isHumanOnlyAiCard = (card: ObservationFirstCard, personPrimaryNames?: readonly string[]): boolean => card.aiSuggestions
  .some((item) => !isPublicObservationAiSubjectEligible(item.proposedName, personPrimaryNames, item.proposedScientificName))
  && !displayAiSuggestions(card, personPrimaryNames).some((item) => publicSubjectName(item.proposedName) || publicSubjectName(item.proposedScientificName));

const subjectTypeName = (card: ObservationFirstCard, copy: ObservationFirstRecordDetailCopy): string => {
  if (card.subjectType === "pet") return copy.subjectTypes.pet;
  if (card.subjectType === "group") return copy.subjectTypes.group;
  if (card.subjectType === "trace") return copy.subjectTypes.trace;
  if (card.subjectType === "sound") return copy.subjectTypes.sound;
  if (card.subjectType === "unknown_subject") return copy.subjectTypes.unknown_subject;
  return copy.subjectTypes.organism;
};

const safeMedia = (items: ObservationFirstMediaPresentation[]): ObservationFirstMediaPresentation[] => {
  const seen = new Set<string>();
  return items.flatMap((item) => {
    if (seen.has(item.mediaId) || !item.url || forbiddenPublicMediaLocator.test(item.url)) return [];
    seen.add(item.mediaId);
    return [item];
  });
};

function renderRecordMedia(items: ObservationFirstMediaPresentation[], title: string, copy: ObservationFirstRecordDetailCopy, overlay = ""): string {
  if (items.length === 0) return "";
  const slides = items.map((item, index) => {
    const label = `${title} — ${mediaLabel(item.mediaKind, copy)} ${index + 1}`;
    if (item.mediaKind === "photo") {
      return `<figure class="of-media-slide" id="record-media-${index + 1}"><a href="${escapeHtml(item.url)}" target="_blank" rel="noopener" data-of-photo-trigger data-of-photo-src="${escapeHtml(item.url)}" data-of-photo-alt="${escapeHtml(label)}" aria-label="${escapeHtml(copy.enlargePhoto)}"><img ${sizedImgAttrs(item.url, 680, [680, 1020, 1360], "(max-width: 899px) 100vw, 60vw", escapeHtml)} alt="${escapeHtml(label)}" loading="${index === 0 ? "eager" : "lazy"}" decoding="async"${index === 0 ? ' fetchpriority="high"' : ""}></a></figure>`;
    }
    if (item.mediaKind === "video") {
      return `<figure class="of-media-slide" id="record-media-${index + 1}"><video controls preload="metadata" aria-label="${escapeHtml(label)}" src="${escapeHtml(item.url)}"><a href="${escapeHtml(item.url)}">${escapeHtml(copy.openVideo)}</a></video></figure>`;
    }
    return `<figure class="of-media-slide is-audio" id="record-media-${index + 1}"><div class="of-audio-mark" aria-hidden="true">♪</div><audio controls preload="metadata" aria-label="${escapeHtml(label)}" src="${escapeHtml(item.url)}"><a href="${escapeHtml(item.url)}">${escapeHtml(copy.openAudio)}</a></audio></figure>`;
  }).join("");
  return `<section class="of-media-stage" aria-label="${escapeHtml(copy.media)}"><div class="of-media-frame"><div class="of-media-gallery" tabindex="0">${slides}</div>${overlay}</div></section>`;
}

function renderMediaSwitcher(items: ObservationFirstMediaPresentation[], copy: ObservationFirstRecordDetailCopy): string {
  if (items.length < 2) return "";
  return `<nav class="of-media-switch" aria-label="${escapeHtml(copy.mediaNavigation)}">${items.map((item, index) => {
    const inner = item.mediaKind === "photo" && item.url
      ? `<img src="${escapeHtml(sizedImageUrl(item.url, 320))}" alt="" loading="lazy" decoding="async">`
      : `<span>${escapeHtml(mediaLabel(item.mediaKind, copy))}</span>`;
    return `<a class="of-thumb" href="#record-media-${index + 1}" data-of-thumb="${index}" aria-label="${escapeHtml(`${mediaLabel(item.mediaKind, copy)} ${index + 1}`)}"${index === 0 ? ' aria-current="true"' : ""}>${inner}</a>`;
  }).join("")}</nav>`;
}

const deleteDialogScript = `<script data-of-delete-script>
(function(){
  var dlg = document.querySelector('[data-of-delete-dialog]');
  var open = document.querySelector('[data-of-delete-open]');
  if (!dlg || !open) return;
  var go = dlg.querySelector('[data-of-delete-go]');
  var cancel = dlg.querySelector('[data-of-delete-cancel]');
  var st = dlg.querySelector('[data-of-delete-status]');
  function close() { dlg.hidden = true; document.documentElement.style.overflow = ''; open.focus(); }
  open.addEventListener('click', function() { st.textContent = ''; go.disabled = false; dlg.hidden = false; document.documentElement.style.overflow = 'hidden'; cancel.focus(); });
  cancel.addEventListener('click', close);
  dlg.addEventListener('click', function(e) { if (e.target === dlg) close(); });
  document.addEventListener('keydown', function(e) { if (!dlg.hidden && e.key === 'Escape') close(); });
  go.addEventListener('click', function() {
    go.disabled = true;
    st.textContent = '消しています...';
    fetch(go.getAttribute('data-endpoint'), { method: 'POST', headers: { accept: 'application/json' }, cache: 'no-store', credentials: 'same-origin' })
      .then(function(r) { return r.json().catch(function(){ return {}; }).then(function(j) { if (!r.ok || (j && j.ok === false)) throw new Error('failed'); st.textContent = '消しました。'; setTimeout(function(){ window.location.href = go.getAttribute('data-next'); }, 600); }); })
      .catch(function() { st.textContent = '消せませんでした。もう一度お試しください。'; go.disabled = false; });
  });
})();
</script>`;

function renderPhotoLightbox(hasPhotos: boolean, copy: ObservationFirstRecordDetailCopy, owner = false, lang: ObservationRecordLang = "ja"): string {
  if (!hasPhotos) return "";
  return `<div class="of-lightbox" data-of-lightbox role="dialog" aria-modal="true" aria-label="${escapeHtml(copy.enlargePhoto)}" hidden><button type="button" class="of-lightbox-toggle" data-of-lightbox-toggle data-zoom-actual="${escapeHtml(copy.zoomActual)}" data-zoom-fit="${escapeHtml(copy.zoomFit)}" aria-pressed="false">${escapeHtml(copy.zoomActual)}</button><button type="button" class="of-lightbox-close" data-of-lightbox-close aria-label="${escapeHtml(copy.closeZoom)}">✕ ${escapeHtml(copy.closeZoom)}</button><button type="button" class="of-lb-nav of-lb-prev" data-of-lb-prev aria-label="${escapeHtml(copy.previousPhoto)}" hidden>‹</button><button type="button" class="of-lb-nav of-lb-next" data-of-lb-next aria-label="${escapeHtml(copy.nextPhoto)}" hidden>›</button><div class="of-lb-foot" data-of-lb-foot><span data-of-lb-count></span>${owner && lang === "ja" ? `<a class="of-lb-edit" href="#of-manage-body" data-of-open="manage" data-of-lb-edit>編集</a>` : ""}</div><div class="of-lightbox-inner" data-of-lightbox-inner><img class="of-lightbox-img is-fit" data-of-lightbox-img alt=""></div></div>`;
}

function renderPhotoLightboxScript(hasPhotos: boolean): string {
  if (!hasPhotos) return "";
  return `<script data-of-lightbox-script>
(function(){
  var lb = document.querySelector('[data-of-lightbox]');
  if (!lb) return;
  var inner = lb.querySelector('[data-of-lightbox-inner]');
  var img = lb.querySelector('[data-of-lightbox-img]');
  var toggle = lb.querySelector('[data-of-lightbox-toggle]');
  var closeBtn = lb.querySelector('[data-of-lightbox-close]');
  if (!inner || !img || !toggle || !closeBtn) return;
  var lastTrigger = null;
  var prevBtn = lb.querySelector('[data-of-lb-prev]');
  var nextBtn = lb.querySelector('[data-of-lb-next]');
  var countEl = lb.querySelector('[data-of-lb-count]');
  var editLink = lb.querySelector('[data-of-lb-edit]');
  var list = [];
  var idx = 0;
  function collect() {
    var seen = {};
    list = [];
    Array.prototype.forEach.call(document.querySelectorAll('[data-of-photo-trigger]'), function(t) {
      var u = t.getAttribute('data-of-photo-src') || t.getAttribute('href');
      if (!u || seen[u]) return;
      seen[u] = 1;
      list.push({ src: u, alt: t.getAttribute('data-of-photo-alt') || '', el: t });
    });
  }
  function show(i) {
    if (!list.length) return;
    idx = (i + list.length) % list.length;
    img.src = list[idx].src;
    img.alt = list[idx].alt;
    setActual(false);
    var multi = list.length > 1;
    if (prevBtn) prevBtn.hidden = !multi;
    if (nextBtn) nextBtn.hidden = !multi;
    if (countEl) countEl.textContent = multi ? (idx + 1) + ' / ' + list.length : '';
  }
  var drag = null;
  var dragged = false;
  function setActual(actual) {
    img.classList.toggle('is-actual', actual);
    img.classList.toggle('is-fit', !actual);
    toggle.setAttribute('aria-pressed', actual ? 'true' : 'false');
    toggle.textContent = actual ? (toggle.getAttribute('data-zoom-fit') || '') : (toggle.getAttribute('data-zoom-actual') || '');
  }
  function open(src, alt, trigger) {
    lastTrigger = trigger || null;
    collect();
    var at = -1;
    for (var k = 0; k < list.length; k++) { if (list[k].src === src) { at = k; break; } }
    if (at < 0) { list.unshift({ src: src, alt: alt || '', el: trigger }); at = 0; }
    show(at);
    lb.hidden = false;
    document.documentElement.style.overflow = 'hidden';
    closeBtn.focus();
  }
  function close() {
    lb.hidden = true;
    img.removeAttribute('src');
    document.documentElement.style.overflow = '';
    if (lastTrigger && typeof lastTrigger.focus === 'function') lastTrigger.focus();
    lastTrigger = null;
  }
  document.addEventListener('click', function(e) {
    var trigger = e.target && e.target.closest ? e.target.closest('[data-of-photo-trigger]') : null;
    if (!trigger) return;
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    var src = trigger.getAttribute('data-of-photo-src') || trigger.getAttribute('href');
    if (!src) return;
    e.preventDefault();
    open(src, trigger.getAttribute('data-of-photo-alt') || '', trigger);
  });
  toggle.addEventListener('click', function() { setActual(!img.classList.contains('is-actual')); });
  closeBtn.addEventListener('click', close);
  if (prevBtn) prevBtn.addEventListener('click', function(e) { e.stopPropagation(); show(idx - 1); });
  if (nextBtn) nextBtn.addEventListener('click', function(e) { e.stopPropagation(); show(idx + 1); });
  if (editLink) editLink.addEventListener('click', function() { lastTrigger = null; close(); });
  var sx = null;
  lb.addEventListener('touchstart', function(e) { sx = e.touches.length === 1 && !img.classList.contains('is-actual') ? e.touches[0].clientX : null; }, { passive: true });
  lb.addEventListener('touchend', function(e) {
    if (sx === null || list.length < 2) return;
    var dx = e.changedTouches[0].clientX - sx;
    sx = null;
    if (Math.abs(dx) > 48) show(dx < 0 ? idx + 1 : idx - 1);
  }, { passive: true });
  lb.addEventListener('click', function(e) {
    if (e.target === lb || e.target === inner) close();
  });
  img.addEventListener('click', function() {
    if (dragged) { dragged = false; return; }
    setActual(!img.classList.contains('is-actual'));
  });
  img.addEventListener('pointerdown', function(e) {
    if (!img.classList.contains('is-actual') || e.button !== 0) return;
    dragged = false;
    drag = { x: e.clientX, y: e.clientY, sl: lb.scrollLeft, st: lb.scrollTop };
    img.classList.add('is-dragging');
    try { img.setPointerCapture(e.pointerId); } catch (_) {}
  });
  img.addEventListener('pointermove', function(e) {
    if (!drag) return;
    var dx = e.clientX - drag.x;
    var dy = e.clientY - drag.y;
    if (Math.abs(dx) > 4 || Math.abs(dy) > 4) dragged = true;
    lb.scrollLeft = drag.sl - dx;
    lb.scrollTop = drag.st - dy;
  });
  function endDrag(e) {
    if (!drag) return;
    drag = null;
    img.classList.remove('is-dragging');
    try { img.releasePointerCapture(e.pointerId); } catch (_) {}
  }
  img.addEventListener('pointerup', endDrag);
  img.addEventListener('pointercancel', endDrag);
  document.addEventListener('keydown', function(e) {
    if (lb.hidden) return;
    if (e.key === 'Escape') { e.preventDefault(); close(); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); show(idx - 1); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); show(idx + 1); }
  });
})();
</script>`;
}

const observationName = (card: ObservationFirstCard, copy: ObservationFirstRecordDetailCopy, personPrimaryNames?: readonly string[]): { text: string; ai: boolean } => {
  const acceptedName = publicSubjectName(card.acceptedIdentification?.proposedName);
  if (acceptedName) return { text: acceptedName, ai: false };
  const suggestedName = displayAiSuggestions(card, personPrimaryNames)
    .map((item) => publicSubjectName(item.proposedName) ?? publicSubjectName(item.proposedScientificName))
    .find((item): item is string => item !== null);
  if (suggestedName) return { text: template(copy.candidateTemplate, suggestedName), ai: true };
  const genericLabels = new Set(["名前を決めていない対象", "観察した生きもの", "飼育されている生きもの"]);
  const hasHumanClaim = card.assertionStatus === "human_asserted" || card.acceptedIdentification || card.communityIdentifications.length > 0;
  const subjectLabel = hasHumanClaim || isPublicObservationAiSubjectEligible(card.subjectLabel, personPrimaryNames)
    ? publicSubjectName(card.subjectLabel) : null;
  return { text: !subjectLabel || genericLabels.has(subjectLabel) ? subjectTypeName(card, copy) : subjectLabel, ai: false };
};

const japaneseAiProse = /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u;
const englishAiProse = /\b[A-Za-z]{3,}(?:[ -]+[A-Za-z]{3,}){2,}\b/u;

function aiProseForLang(value: string, lang: ObservationRecordLang): string | null {
  if (lang !== "ja") return value;
  return japaneseAiProse.test(value) && !englishAiProse.test(value) ? value : null;
}

function aiProseListForLang(values: string[], lang: ObservationRecordLang): string[] {
  return values.flatMap((value) => {
    const localized = aiProseForLang(value, lang);
    return localized ? [localized] : [];
  });
}

function renderFacePrivacyCompletionScript(
  detail: ObservationFirstRecordDetail,
  presentation: ObservationFirstRecordPresentation,
  media: ObservationFirstMediaPresentation[],
  lang: ObservationRecordLang,
): string {
  if (!detail.owner || !presentation.ownerFacePrivacyPending) return "";
  const photos = presentation.facePrivacyPhotos ?? media
    .filter((item) => item.mediaKind === "photo" && item.url)
    .map((item) => ({ assetId: item.mediaId, url: item.url as string }));
  if (photos.length === 0) return "";
  const ja = lang === "ja";
  const config = JSON.stringify({
    endpoint: `/api/v1/records/${encodeURIComponent(detail.recordId)}/observation-actions`,
    photos,
    checking: ja ? "写真の顔を確認しています…" : "Checking the photos for faces…",
    done: ja ? "確認が終わりました。公開の準備をしています。" : "Check complete. Preparing publication.",
    failed: ja ? "確認を終えられませんでした。次に開いたときにまた試します。" : "The check could not be completed. It will be retried next time you open this page.",
    stageNames: ja
      ? { load: "読み込み", detect: "判定", encode: "画像の書き出し", send: "保存", complete: "完了の送信" }
      : { load: "loading", detect: "detection", encode: "image export", send: "saving", complete: "completion" },
  }).replace(/</g, "\\u003c");
  return `<script>window.ikimonFacePrivacyAssetBase="/assets/face-privacy";</script><script>${FACE_PRIVACY_CLIENT_SCRIPT}</script><script>(()=>{const cfg=${config};const progress=document.querySelector("[data-face-privacy-progress]");let stage="load";const say=(m)=>{if(progress)progress.textContent=m;};let lastStatus=0;const fail=()=>{const name=cfg.stageNames[stage]||stage;if(progress){progress.textContent=cfg.failed+" ("+name+(lastStatus?" "+lastStatus:"")+")";progress.setAttribute("data-face-privacy-stage",stage);}};const api=window.ikimonFacePrivacy;if(!api||typeof api.redactCanvasFaces!=="function"||typeof api.summarizeFacePrivacy!=="function"){stage="detect";fail();return;}say(cfg.checking);const loadImage=(url)=>new Promise((resolve,reject)=>{const img=new Image();img.onload=()=>resolve(img);img.onerror=()=>reject(new Error("load"));img.src=url;});const opId=()=> "face-privacy-"+Math.random().toString(36).slice(2);const encodeCanvas=(canvas)=>new Promise((resolve)=>{const types=["image/webp","image/jpeg","image/png"];let i=0;const attempt=()=>{if(i>=types.length){try{const url=canvas.toDataURL("image/jpeg",0.92);fetch(url).then((r)=>r.blob()).then((b)=>resolve(b||null)).catch(()=>resolve(null));}catch(_){resolve(null);}return;}const type=types[i];i+=1;if(typeof canvas.toBlob!=="function"){attempt();return;}try{canvas.toBlob((blob)=>{if(blob)resolve(blob);else attempt();},type,0.92);}catch(_){attempt();}};attempt();});const postForm=async(fd,manual)=>{let last=null;for(let n=0;n<2;n+=1){try{const res=await fetch(cfg.endpoint,manual?{method:"POST",body:fd,credentials:"same-origin",redirect:"manual"}:{method:"POST",body:fd,credentials:"same-origin"});if(manual&&(res.status===303||res.ok||res.type==="opaqueredirect"))return{ok:true,data:null};const data=await res.json().catch(()=>({}));if(res.ok&&data&&data.ok)return{ok:true,data};last={ok:false,data,status:res.status};}catch(_){last=null;}if(n===0)await new Promise((r)=>setTimeout(r,1200));}return last||{ok:false,data:null};};const sniffType=async(blob)=>{try{const buf=new Uint8Array(await blob.slice(0,12).arrayBuffer());if(buf.length>=3&&buf[0]===0xff&&buf[1]===0xd8&&buf[2]===0xff)return"image/jpeg";if(buf.length>=8&&buf[0]===0x89&&buf[1]===0x50&&buf[2]===0x4e&&buf[3]===0x47)return"image/png";if(buf.length>=12&&buf[0]===0x52&&buf[1]===0x49&&buf[2]===0x46&&buf[3]===0x46&&buf[8]===0x57&&buf[9]===0x45&&buf[10]===0x42&&buf[11]===0x50)return"image/webp";}catch(_){}return null;};const replaceWithRedacted=async(assetId,canvas)=>{const blob=await encodeCanvas(canvas);if(!blob)return"encode";const sniffed=await sniffType(blob);if(!sniffed)return"encode";const ext=sniffed==="image/png"?"png":sniffed==="image/jpeg"?"jpg":"webp";const fd=new FormData();fd.set("action","replace_media");fd.set("media_id",assetId);fd.set("operation_id",opId());fd.set("photo",new Blob([blob],{type:sniffed}),"photo."+ext);const res=await postForm(fd,true);if(!res.ok&&res.status)lastStatus=res.status;return res.ok?"":"send";};(async()=>{const results=[];let replaced=0;let stageError="";for(const photo of cfg.photos){try{stage="load";const img=await loadImage(photo.url);const scale=Math.min(1,2048/Math.max(img.naturalWidth||1,img.naturalHeight||1));const canvas=document.createElement("canvas");canvas.width=Math.max(1,Math.round((img.naturalWidth||1)*scale));canvas.height=Math.max(1,Math.round((img.naturalHeight||1)*scale));const ctx=canvas.getContext("2d");if(!ctx){stageError=stageError||"load";continue;}ctx.drawImage(img,0,0,canvas.width,canvas.height);stage="detect";const summary=api.summarizeFacePrivacy(await api.redactCanvasFaces(canvas,{}));if(!summary||!summary.status){stageError=stageError||"detect";continue;}if(summary.status==="redacted"){stage="encode";const err=await replaceWithRedacted(photo.assetId,canvas);if(err){stageError=stageError||err;}else{replaced+=1;}}else{results.push({assetId:photo.assetId,status:summary.status});}}catch(_){stageError=stageError||stage;}}let updated=replaced;if(results.length){stage="complete";const fd=new FormData();fd.set("action","complete_face_privacy");fd.set("face_results",JSON.stringify(results));fd.set("operation_id",opId());const res=await postForm(fd,false);if(res.ok&&res.data)updated+=Number(res.data.updated||0);else{if(!stageError)stageError="complete";if(res.status)lastStatus=res.status;}}if(updated>0){say(cfg.done);setTimeout(()=>location.reload(),1500);}else{stage=stageError||stage;fail();}})();})();</script>`;
}

function renderLearning(
  card: ObservationFirstCard,
  copy: ObservationFirstRecordDetailCopy,
  lang: ObservationRecordLang,
  personPrimaryNames?: readonly string[],
  excludedEvidence: ReadonlySet<string> = new Set(),
  nextPhotoItem: string | null = null,
): string {
  const suggestion = displayAiSuggestions(card, personPrimaryNames).map((item) => ({
    visualEvidence: aiProseListForLang(item.visualEvidence, lang).filter((text) => !excludedEvidence.has(text)),
    shootingAdvice: aiProseListForLang(item.shootingAdvice, lang).filter((text) => {
      if (!nextPhotoItem) return true;
      const concise = conciseNextPhotoItem(text);
      return concise !== nextPhotoItem && !text.includes(nextPhotoItem) && !nextPhotoItem.includes(concise) && !/実物の生体詳細/.test(text);
    }),
  })).find((item) => item.visualEvidence.length > 0 || item.shootingAdvice.length > 0);
  if (!suggestion) return "";
  const visible = suggestion.visualEvidence.slice(0, 2);
  const advice = suggestion.shootingAdvice.slice(0, 2);
  return `<section class="of-learning" aria-labelledby="of-learning-title"><h3 id="of-learning-title">${escapeHtml(copy.learning)}</h3>
    ${visible.length ? `<section><h4>${escapeHtml(copy.distinguishingPoints)}</h4><ul>${visible.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul></section>` : ""}
    ${advice.length ? `<section><h4>${escapeHtml(copy.shootingAdvice)}</h4><ul>${advice.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul></section>` : ""}
  </section>`;
}

function renderAiCandidateComparison(
  card: ObservationFirstCard,
  presentation: ObservationFirstRecordPresentation,
  copy: ObservationFirstRecordDetailCopy,
  nextPhotoItem: string | null = null,
): string {
  if (card.acceptedIdentification || !presentation.aiCandidateInsights?.length) return "";
  const candidates = presentation.aiCandidateInsights
    .filter((candidate) => isPublicObservationAiSubjectEligible(candidate.name, presentation.aiPersonPrimaryNames, candidate.scientificName)).slice(0, 3);
  if (candidates.length === 0) return "";
  return `<section class="of-candidate-comparison" aria-labelledby="of-candidate-comparison-title"><h3 id="of-candidate-comparison-title">${escapeHtml(copy.compareCandidates)}</h3><ul>${candidates.map((candidate) => {
    const scientificName = candidate.scientificName && candidate.scientificName !== candidate.name
      ? `<small><i>${escapeHtml(candidate.scientificName)}</i></small>`
      : "";
    const lang = presentation.lang ?? "ja";
    const supporting = aiProseListForLang(candidate.supportingFeatures, lang).slice(0, 2);
    const uncertainty = aiProseListForLang([...candidate.missingFeatures, ...candidate.contradictions], lang)
      .filter((text) => {
        if (!nextPhotoItem) return true;
        const concise = conciseNextPhotoItem(text);
        return concise !== nextPhotoItem && !text.includes(nextPhotoItem) && !nextPhotoItem.includes(concise) && !/実物の生体詳細/.test(text);
      })
      .slice(0, 1);
    const p = typeof candidate.probability === "number" ? candidate.probability : null;
    const likely = p === null ? "" : `<em class="of-likely" data-likely="${p >= 0.6 ? "high" : p >= 0.2 ? "mid" : "low"}">${escapeHtml(p >= 0.6 ? copy.likelyHigh : p >= 0.2 ? copy.likelyMid : copy.likelyLow)}</em>`;
    const how = candidate.howToTell ? aiProseListForLang([candidate.howToTell], lang)[0] : undefined;
    return `<li><strong>${escapeHtml(candidate.name)}</strong>${scientificName}${likely}${how ? `<span><b>${escapeHtml(copy.distinguishingPoints)}</b> ${escapeHtml(how)}</span>` : ""}${supporting.length ? `<span><b>${escapeHtml(copy.candidateEvidence)}</b> ${escapeHtml(supporting.join("、"))}</span>` : ""}${uncertainty.length ? `<span><b>${escapeHtml(copy.candidateUncertainty)}</b> ${escapeHtml(uncertainty[0])}</span>` : ""}</li>`;
  }).join("")}</ul></section>`;
}

function conciseNextPhotoItem(value: string): string {
  return value
    .trim()
    .replace(/の詳細(?:が|の)(?:わかる|分かる)部位・角度.*$/u, "")
    .replace(/(?:が|の)(?:わかる|分かる)部位・角度.*$/u, "")
    .replace(/(?:が|の)(?:わかる|分かる)角度からの?(?:撮影(?:してください)?)?。?$/u, "")
    .replace(/(?:を撮影すると|が撮れると|の撮影をおすすめします)[^。]*。?$/u, "")
    .trim() || value.trim();
}

const SIGNBOARD_CANDIDATE_PATTERN = /案内板|看板|イラスト|パノラマ図|案内図|標柱|掲示板|ポスター|パンフレット|signboard|illustration|diagram/u;

export function isSignboardRecord(detail: ObservationFirstRecordDetail, presentation: Pick<ObservationFirstRecordPresentation, "title" | "note" | "aiFeedback" | "aiCandidateInsights" | "recordClass">): boolean {
  const hasHumanAccepted = detail.observations.some((card) => card.state === "active" && Boolean(publicSubjectName(card.acceptedIdentification?.proposedName)));
  if (hasHumanAccepted) return false;
  if (presentation.recordClass === "document") return true;
  if (SIGNBOARD_CANDIDATE_PATTERN.test(presentation.title)) return true;
  if (presentation.note && SIGNBOARD_CANDIDATE_PATTERN.test(presentation.note)) return true;
  if (presentation.aiFeedback && SIGNBOARD_CANDIDATE_PATTERN.test(presentation.aiFeedback)) return true;
  for (const c of presentation.aiCandidateInsights ?? []) {
    if (SIGNBOARD_CANDIDATE_PATTERN.test(c.name)) return true;
    if (c.howToTell && SIGNBOARD_CANDIDATE_PATTERN.test(c.howToTell)) return true;
    if (c.supportingFeatures.some((f) => SIGNBOARD_CANDIDATE_PATTERN.test(f))) return true;
  }
  for (const card of detail.observations) {
    if (card.state !== "active") continue;
    for (const s of card.aiSuggestions) {
      if (s.proposedName && SIGNBOARD_CANDIDATE_PATTERN.test(s.proposedName)) return true;
      if (s.visualEvidence?.some((v) => SIGNBOARD_CANDIDATE_PATTERN.test(v))) return true;
    }
  }
  return false;
}

const NON_BIOTA_RECORD_CLASSES = new Set(["document", "object", "food", "person"]);

function nonBiotaFallbackTitle(recordClass: string | null | undefined, lang: ObservationRecordLang): string | null {
  switch (recordClass) {
    case "document":
    case "object":
      return lang === "ja" ? "まちの記録" : lang === "es" ? "Registro urbano" : lang === "pt-br" ? "Registro urbano" : "Town record";
    case "food":
      return lang === "ja" ? "食の記録" : lang === "es" ? "Registro de comida" : lang === "pt-br" ? "Registro alimentar" : "Food record";
    case "person":
      return lang === "ja" ? "活動の記録" : lang === "es" ? "Registro de actividad" : lang === "pt-br" ? "Registro de atividade" : "Activity record";
    default:
      return null;
  }
}

function nonBiotaKindLabel(recordClass: string | null | undefined, lang: ObservationRecordLang): string | null {
  switch (recordClass) {
    case "object":
      return lang === "ja" ? "建物・人工物" : lang === "es" ? "Edificio / objeto" : lang === "pt-br" ? "Edifício / objeto" : "Building / object";
    case "food":
      return lang === "ja" ? "料理・食" : lang === "es" ? "Comida" : lang === "pt-br" ? "Comida" : "Food";
    case "person":
      return lang === "ja" ? "人の集まり・活動" : lang === "es" ? "Personas / actividad" : lang === "pt-br" ? "Pessoas / atividade" : "People / activity";
    default:
      return null;
  }
}

// The AI review payload does not cover every record: imported and
// reading-only records carry their classification only in the reading
// items. When the payload has no record class, a reading that found
// features but no organism still positively says the subject is not a
// living thing, so the region wildlife link stays off those records too.
function readingDerivedRecordClass(reading: RecordReading | null | undefined): string | null {
  if (!reading) return null;
  const found = [...reading.recordLevel.found, ...reading.media.flatMap((media) => media.found)];
  if (found.length === 0) return null;
  if (found.some((item) => item.kind === "organism")) return null;
  return found.some((item) => item.kind === "feature") ? "object" : null;
}

function resolveCoarseAiAssessment(
  detail: ObservationFirstRecordDetail,
  presentation: ObservationFirstRecordPresentation,
  confirmedSummaryName: string | null,
  signboard: boolean,
): { label: string; guidance: string } | null {
  if (signboard || confirmedSummaryName || presentation.titleStatus === "proposed") return null;
  if (presentation.recordClass && NON_BIOTA_RECORD_CLASSES.has(presentation.recordClass)) return null;
  const activeCards = detail.observations.filter((card) => card.state === "active");
  if (activeCards.some((card) => card.acceptedIdentification || card.communityIdentifications.some((claim) => !claim.accepted && publicSubjectName(claim.proposedName)))) {
    return null;
  }
  const primaryNames = presentation.aiPersonPrimaryNames;
  const cardCandidate = activeCards
    .flatMap((card) => displayAiSuggestions(card, primaryNames))
    .map((suggestion) => ({
      name: publicSubjectName(suggestion.proposedName) ?? publicSubjectName(suggestion.proposedScientificName),
      rank: suggestion.proposedRank ?? null,
      advice: suggestion.shootingAdvice.find((text) => Boolean(aiProseForLang(text, presentation.lang ?? "ja"))) ?? null,
    }))
    .find((entry) => entry.name !== null);
  const label = publicSubjectName(presentation.aiCandidateLabel) ?? cardCandidate?.name ?? null;
  if (!label || !isPublicObservationAiSubjectEligible(label, primaryNames)) return null;
  const rank = presentation.aiCandidateRank ?? cardCandidate?.rank ?? null;
  if (!isCoarseAiClassification({ rank, genericCandidateOnly: Boolean(presentation.aiGenericCandidateOnly), label })) {
    return null;
  }
  return {
    label,
    guidance: decisivePhotoGuidanceForCoarseLabel(label, presentation.aiNextPhoto ?? cardCandidate?.advice ?? null),
  };
}

function renderAiCoarseAssessment(
  coarse: { label: string; guidance: string } | null,
  lang: ObservationRecordLang,
): string {
  if (!coarse || lang !== "ja") return "";
  return `<section class="of-note of-ai-coarse" data-ai-coarse-assessment aria-label="AIの見立て"><p class="of-ai-coarse-head"><strong>AIの見立て：${escapeHtml(coarse.label)}（ここまで）</strong></p><p class="of-ai-coarse-advice">${escapeHtml(coarse.guidance)}</p></section>`;
}

function renderAiFeedback(
  detail: ObservationFirstRecordDetail,
  presentation: ObservationFirstRecordPresentation,
  copy: ObservationFirstRecordDetailCopy,
  allowObjectClass = false,
): string {
  if (isSignboardRecord(detail, presentation)) return "";
  if (presentation.recordClass && NON_BIOTA_RECORD_CLASSES.has(presentation.recordClass) && !(allowObjectClass && presentation.recordClass === "object")) return "";
  const lang = presentation.lang ?? "ja";
  const subjects = detail.observations.filter((card) => card.state === "active").flatMap((card) => [
    ...card.aiSuggestions,
    ...(card.acceptedIdentification ? [card.acceptedIdentification] : []),
    ...card.communityIdentifications,
  ]).map((subject) => [subject.proposedName, subject.proposedScientificName]);
  subjects.push(...(presentation.aiCandidateInsights ?? []).map((candidate) => [candidate.name, candidate.scientificName]));
  const eligible = (names: Array<string | null>) => isPublicObservationAiSubjectEligible(names[0], presentation.aiPersonPrimaryNames, names[1]);
  const humanOnly = subjects.some((names) => !eligible(names))
    && !subjects.some((names) => eligible(names) && names.some((name) => publicSubjectName(name)));
  if (humanOnly) return "";
  const slots = lang === "ja" ? finalizeVisibleAiNoteSlots(presentation.aiNote ?? [], detail.owner) : [];
  if (slots.length === 0) return "";
  const feedbackAiNote = presentation.customTitle?.trim() ? copy.aiGeneratedNote : copy.aiGeneratedTitleAndNote;
  return `<section class="of-note" data-ai-feedback data-ai-note aria-label="${escapeHtml(copy.aiFeedbackTitle)}"><p class="of-ai-note-text">${slots.map((slot) => `<span data-ai-note-slot="${slot.slot}">${escapeHtml(slot.text)}</span>`).join("")}</p><p class="of-ai-note">${escapeHtml(feedbackAiNote)}</p></section>`;
}

function renderIdentificationForm(
  card: ObservationFirstCard,
  index: number,
  detail: ObservationFirstRecordDetail,
  presentation: ObservationFirstRecordPresentation,
  action: string,
  copy: ObservationFirstRecordDetailCopy,
): string {
  const allowed = card.state === "active" && (detail.owner || detail.proposalPolicy.identification);
  if (!allowed) return "";
  if (!detail.owner && !presentation.viewerAuthenticated) {
    const lang = presentation.lang ?? "ja";
    const continuation = recordsDiscoveryDetailHref(detail.recordId, lang, presentation.recordsDiscoveryContext ?? null);
    return `<a class="of-login-proposal" href="${escapeHtml(`${langPrefix(lang)}/login?redirect=${encodeURIComponent(continuation)}`)}">${escapeHtml(copy.loginToPropose)}</a>`;
  }
  const common = hidden("observation_id", card.observationId) + hidden("return_lang", presentation.lang ?? "ja");
  return `<details class="of-propose"><summary>${escapeHtml(copy.proposeName)}</summary><form method="post" action="${escapeHtml(action)}">${common}${hidden("action", "identify")}${hidden("operation_id", `${presentation.actionNonce}-${index}-identify`)}<label>${escapeHtml(copy.proposedName)}<input name="proposed_name" required maxlength="160" autocomplete="off"></label><label>${escapeHtml(copy.proposalNote)}<textarea name="note" rows="2" maxlength="500"></textarea></label><button type="submit">${escapeHtml(copy.saveProposal)}</button></form></details>`;
}

function renderObservationDetail(
  card: ObservationFirstCard,
  index: number,
  detail: ObservationFirstRecordDetail,
  presentation: ObservationFirstRecordPresentation,
  action: string,
  copy: ObservationFirstRecordDetailCopy,
  options: { omitHeading?: boolean; omitAiSuggestions?: boolean; omitLoginLink?: boolean } = {},
): string {
  const display = observationName(card, copy, presentation.aiPersonPrimaryNames);
  const common = hidden("observation_id", card.observationId) + hidden("return_lang", presentation.lang ?? "ja");
  const acceptedName = publicSubjectName(card.acceptedIdentification?.proposedName);
  const acceptedRole = card.acceptedIdentification?.actorType && card.acceptedIdentification.actorType !== "owner"
    ? copy.roleOtherConfirmed
    : copy.roleRecorderConfirmed;
  const accepted = acceptedName
    ? `<div class="of-record-name"><span>${escapeHtml(acceptedRole)}</span><strong>${escapeHtml(acceptedName)}</strong></div>`
    : "";
  const aiNames = options.omitAiSuggestions
    ? []
    : displayAiSuggestions(card, presentation.aiPersonPrimaryNames).flatMap((item) => {
        const name = publicSubjectName(item.proposedName) ?? publicSubjectName(item.proposedScientificName);
        return name ? [name] : [];
      });
  const ai = aiNames.length > 0
    ? `<section class="of-ai-detail"><h4>${escapeHtml(copy.aiFound)}</h4><ul>${aiNames.map((name) => `<li><strong>${escapeHtml(name)}</strong><span>${escapeHtml(copy.photoCandidate)}</span></li>`).join("")}</ul></section>`
    : "";
  const proposals = card.communityIdentifications.filter((item) => !item.accepted && publicSubjectName(item.proposedName));
  const groupedProposals = [...proposals.reduce((map, item) => {
    const entry = map.get(item.proposedName) ?? { first: item, count: 0 };
    entry.count += 1;
    map.set(item.proposedName, entry);
    return map;
  }, new Map<string, { first: (typeof proposals)[number]; count: number }>()).values()];
  const proposalList = groupedProposals.length > 0
    ? `<section class="of-proposals"><h4>${escapeHtml(copy.proposals)}</h4><ul>${groupedProposals.map(({ first, count }, claimIndex) => {
        const roleLabel = count > 1 ? copy.roleOtherPeopleCount.replace("{count}", String(count)) : copy.roleOtherPerson;
        return `<li><span>${escapeHtml(first.proposedName)} <small>(${escapeHtml(roleLabel)})</small></span>${detail.owner ? `<form method="post" action="${escapeHtml(action)}">${common}${hidden("action", "accept_identification")}${hidden("identification_id", first.claimId)}${hidden("operation_id", `${presentation.actionNonce}-${index}-accept-${claimIndex}`)}<button type="submit">${escapeHtml(copy.acceptName)}</button></form>` : ""}</li>`;
      }).join("")}</ul></section>`
    : "";
  const form = options.omitLoginLink && !detail.owner && !presentation.viewerAuthenticated
    ? ""
    : renderIdentificationForm(card, index, detail, presentation, action, copy);
  const heading = options.omitHeading ? "" : `<h3>${escapeHtml(display.text)}</h3>`;
  if (!heading && !accepted && !ai && !proposalList && !form) return "";
  return `<article class="of-observation-detail">${heading}${accepted}${ai}${proposalList}${form}</article>`;
}

type RowWhy = { evidence: string[]; reason: string[] };
type FoundRow = { name: string; label: string; tone: "confirmed" | "proposed" | "ai" | "unknown"; observationId?: string; why?: RowWhy };
type WhyContext = { sectionObservationIds: ReadonlySet<string>; fallbackShown: boolean };

const SPECIES_OR_BELOW_RANKS = new Set(["species", "subspecies", "variety", "form", "forma", "cultivar", "hybrid"]);
const rankAboveSpecies = (rank: string | null | undefined): boolean => {
  const normalized = rank?.trim().toLowerCase();
  return Boolean(normalized) && !SPECIES_OR_BELOW_RANKS.has(normalized!);
};

function whyForCard(
  card: ObservationFirstCard,
  rank: string | null | undefined,
  lang: ObservationRecordLang,
  personPrimaryNames: readonly string[] | undefined,
  nextPhotoItem: string | null,
): RowWhy | null {
  const clean = (values: string[]): string[] => aiProseListForLang(values, lang).filter((text) => !SIGNBOARD_CANDIDATE_PATTERN.test(text));
  for (const item of displayAiSuggestions(card, personPrimaryNames)) {
    const evidence = clean(item.visualEvidence).slice(0, 2);
    const reason = rankAboveSpecies(rank)
      ? clean(item.shootingAdvice).filter((text) => {
          if (!nextPhotoItem) return true;
          const concise = conciseNextPhotoItem(text);
          return concise !== nextPhotoItem && !text.includes(nextPhotoItem) && !nextPhotoItem.includes(concise) && !/実物の生体詳細/.test(text);
        }).slice(0, 1)
      : [];
    if (evidence.length > 0 || reason.length > 0) return { evidence, reason };
  }
  return null;
}

function renderWhyBody(why: RowWhy, copy: ObservationFirstRecordDetailCopy): string {
  const block = (label: string, items: string[]): string => items.length > 0
    ? `<span class="of-why-label">${escapeHtml(label)}</span>${items.map((item) => `<span class="of-why-item">${escapeHtml(item)}</span>`).join("")}`
    : "";
  return `<span class="of-why-body">${block(copy.whyDistinguishing, why.evidence)}${block(copy.whyStoppedAtRank, why.reason)}</span>`;
}

type InlineEditCtx = {
  action: string;
  lang: ObservationRecordLang;
  nonce: string;
  recordId: string;
  correction: boolean;
  observedAtIso: string | null;
  envEdit: NonNullable<ObservationFirstRecordPresentation["inlineEditEnvironment"]> | null;
};
const jstLocalInput = (iso: string | null | undefined): string => {
  const time = Date.parse(iso ?? "");
  return Number.isNaN(time) ? "" : new Date(time + 9 * 3600000).toISOString().slice(0, 16);
};
const INLINE_EDIT_PEN = `<svg class="of-ie-pen" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M4 20h4L19 9l-4-4L4 16v4Z"/><path d="m13.5 6.5 4 4"/></svg>`;

function renderInlineEdit(ctx: InlineEditCtx, spec: { key: string; id?: string; label: string; display: string; op?: string; hiddenFields?: string; control: string; wrap?: (tap: string) => string; trail?: string; className?: string; json?: { url: string; kind: string; field?: string }; extraActions?: string; extraForms?: string }): string {
  const tap = `<button type="button" class="of-ie-tap" data-of-ie-open aria-label="${escapeHtml(spec.label)}を編集" aria-expanded="false"><span class="of-ie-text">${spec.display}</span>${INLINE_EDIT_PEN}</button>`;
  const lead = spec.json ? "" : `${hidden("action", spec.op ?? "")}${hidden("return_lang", ctx.lang)}${spec.hiddenFields ?? ""}`;
  const form = `<form class="of-ie-form" method="post" action="${escapeHtml(spec.json ? spec.json.url : ctx.action)}"${spec.json ? ` data-of-ie-json="${escapeHtml(spec.json.kind)}"${spec.json.field ? ` data-of-ie-field="${escapeHtml(spec.json.field)}"` : ""}` : ""} hidden>${lead}${spec.control}<div class="of-ie-actions"><button type="submit" class="of-ie-save">保存</button><button type="button" class="of-ie-cancel" data-of-ie-cancel>やめる</button>${spec.extraActions ?? ""}</div>${spec.json ? `<p class="of-ie-msg" role="status" aria-live="polite" hidden></p>` : ""}</form>`;
  return `<div class="of-ie${spec.className ? ` ${spec.className}` : ""}" data-of-ie="${escapeHtml(spec.key)}"${spec.id ? ` id="${escapeHtml(spec.id)}"` : ""}>${spec.wrap ? spec.wrap(tap) : tap}${spec.trail ?? ""}${form}${spec.extraForms ?? ""}</div>`;
}

const ENV_EXCLUSIVE_VALUES = new Set(["unknown", "none_visible"]);

function inlineEditEnvironmentField(field: { field: string; label: string; options: Array<{ value: string; label: string }> }, environment: Record<string, string>): string {
  const multi = isCompatibleEnvironmentRecordMultiField(field.field);
  if (!multi && field.field !== "place_type") {
    const current = environment[field.field];
    const selected = field.options.some((option) => option.value === current) ? current : "unknown";
    return `<label class="of-ie-field"><span>${escapeHtml(field.label)}</span><select name="${escapeHtml(field.field)}">${field.options.map((option) => `<option value="${escapeHtml(option.value)}"${option.value === selected ? " selected" : ""}>${escapeHtml(option.label)}</option>`).join("")}</select></label>`;
  }
  const valid = new Set(field.options.map((option) => option.value));
  const picked = new Set(compatibleEnvironmentRecordRawValues(environment, field.field).filter((value) => valid.has(value)));
  if (picked.size === 0) picked.add("unknown");
  const options = field.options.map((option) => `<label class="of-ie-opt"><input type="${multi ? "checkbox" : "radio"}" name="${escapeHtml(field.field)}" value="${escapeHtml(option.value)}"${picked.has(option.value) ? " checked" : ""}${multi && ENV_EXCLUSIVE_VALUES.has(option.value) ? " data-of-ie-excl" : ""}><span>${escapeHtml(option.label)}</span></label>`).join("");
  return `<fieldset class="of-ie-group" data-of-ie-group="${escapeHtml(field.field)}" data-of-ie-pick="${multi ? "many" : "one"}"><legend>${escapeHtml(field.label)}</legend><div class="of-ie-opts">${options}</div></fieldset>`;
}

function environmentFieldDisplayLabels(field: { field: string; label: string; options: Array<{ value: string; label: string }> }, environment: Record<string, string>): string[] {
  const multi = isCompatibleEnvironmentRecordMultiField(field.field);
  if (!multi && field.field !== "place_type") {
    const current = environment[field.field];
    const selected = field.options.find((option) => option.value === current) ?? field.options.find((option) => option.value === "unknown");
    return selected ? [selected.label] : [];
  }
  const valid = new Map(field.options.map((option) => [option.value, option.label]));
  const picked = compatibleEnvironmentRecordRawValues(environment, field.field).filter((value) => valid.has(value));
  const labels = (picked.length > 0 ? picked : ["unknown"]).map((value) => valid.get(value) ?? value);
  return labels;
}

function environmentFieldHasRealValue(field: { field: string; options: Array<{ value: string; label: string }> }, environment: Record<string, string>): boolean {
  const valid = new Set(field.options.map((option) => option.value));
  return compatibleEnvironmentRecordRawValues(environment, field.field).some((value) => value !== "unknown" && valid.has(value));
}

function environmentFieldIsAiDerived(environment: Record<string, string>, slot: string): boolean {
  const source = environment[`${slot}_source`];
  if (source === "user") return false;
  if (source) return true;
  return environment.environment_record_status === "auto_draft";
}

function inlineEditPlace(ctx: InlineEditCtx, environment: Record<string, string>, chips: readonly string[]): string {
  const fields = ctx.envEdit?.fields ?? [];
  if (fields.length === 0) {
    return `<span class="of-ie-chips">${chips.map((label) => `<span class="of-ie-chip">${escapeHtml(label)}</span>`).join("")}</span>`;
  }
  const rows = fields.map((field) => {
    const labels = environmentFieldDisplayLabels(field, environment);
    return renderInlineEdit(ctx, {
      key: `place-${field.field}`,
      label: field.label,
      display: `<span class="of-ie-chips">${labels.map((label) => `<span class="of-ie-chip">${escapeHtml(label)}</span>`).join("")}</span>`,
      json: { url: `/api/v1/occurrences/${encodeURIComponent(ctx.recordId)}/environment-field`, kind: "environment-field", field: field.field },
      control: inlineEditEnvironmentField(field, environment),
      wrap: (tap) => `<div class="of-env-row"><span class="of-env-label">${escapeHtml(field.label)}</span>${tap}</div>`,
      className: "of-ie-env-field",
    });
  }).join("");
  return `<div class="of-env-fields">${rows}</div>`;
}

function inlineEditNameRow(ctx: InlineEditCtx, observationId: string, name: string, trail: string): string {
  return renderInlineEdit(ctx, {
    key: "name",
    label: name,
    display: escapeHtml(name),
    op: "identify",
    hiddenFields: hidden("observation_id", observationId) + hidden("operation_id", `${ctx.nonce}-ie-name-${observationId}`),
    control: `<input name="proposed_name" value="${escapeHtml(name)}" maxlength="160" required autocomplete="off" aria-label="名前">`,
    wrap: (tap) => `<span class="of-found-name">${tap}</span>`,
    trail,
    className: "of-ie-row",
  });
}

function renderFoundRowLi(attrs: string, inner: string, why: RowWhy | null | undefined, copy: ObservationFirstRecordDetailCopy): string {
  if (!why || (why.evidence.length === 0 && why.reason.length === 0)) return `<li${attrs}>${inner}</li>`;
  const peekLabel = why.evidence.length > 0 ? copy.whyDistinguishing : copy.whyStoppedAtRank;
  const peekText = (why.evidence.length > 0 ? why.evidence : why.reason).map((t) => t.replace(/[。．.]\s*$/u, "")).join("。") + "。";
  return `<li${attrs} class="of-has-why"><div class="of-why-row">${inner}</div><details class="of-why"><summary><span class="of-why-peek">${escapeHtml(peekLabel)}：${escapeHtml(peekText)}</span>${renderWhyBody(why, copy)}<span class="of-why-more">${escapeHtml(copy.whyMore)}</span><span class="of-why-less">${escapeHtml(copy.whyLess)}</span></summary></details></li>`;
}
type ObservationSummary = { rows: FoundRow[]; reading: string };

function renderObservationSummary(
  detail: ObservationFirstRecordDetail,
  presentation: ObservationFirstRecordPresentation,
  action: string,
  copy: ObservationFirstRecordDetailCopy,
  whyContext: WhyContext | null = null,
): ObservationSummary {
  const empty: ObservationSummary = { rows: [], reading: "" };
  if (isSignboardRecord(detail, presentation)) {
    return empty;
  }
  const active = detail.observations.filter((card) => card.state === "active"
    && (card.assertionStatus === "human_asserted" || card.acceptedIdentification || card.communityIdentifications.length > 0 || !isHumanOnlyAiCard(card, presentation.aiPersonPrimaryNames)));
  if (active.length === 0) return empty;
  const hasCardInsights = Boolean(presentation.aiCandidateInsights?.length);
  const resolved = active.map((card) => ({
    card,
    ...observationName(card, copy, presentation.aiPersonPrimaryNames),
    accepted: Boolean(publicSubjectName(card.acceptedIdentification?.proposedName)),
    communityProposal: card.communityIdentifications.some((item) => !item.accepted && publicSubjectName(item.proposedName)),
  }));
  const meaningful = resolved.filter((item) => item.accepted || item.ai || item.communityProposal);
  const summaryItems = meaningful.length > 0 ? meaningful.slice(0, 3) : [];
  const seenNames = new Set<string>();
  const rows = summaryItems.flatMap((item): FoundRow[] => {
    const acceptedName = publicSubjectName(item.card.acceptedIdentification?.proposedName);
    const proposalName = item.card.communityIdentifications
      .filter((proposal) => !proposal.accepted)
      .map((proposal) => publicSubjectName(proposal.proposedName))
      .find((name): name is string => name !== null) ?? null;
    const aiName = displayAiSuggestions(item.card, presentation.aiPersonPrimaryNames)
      .map((suggestion) => publicSubjectName(suggestion.proposedName) ?? publicSubjectName(suggestion.proposedScientificName))
      .find((name): name is string => name !== null) ?? null;
    const acceptedRank = item.card.acceptedIdentification?.proposedRank ?? null;
    const proposalRank = item.card.communityIdentifications.find((proposal) => !proposal.accepted && publicSubjectName(proposal.proposedName) === proposalName)?.proposedRank ?? null;
    const aiRank = displayAiSuggestions(item.card, presentation.aiPersonPrimaryNames).find((suggestion) => (publicSubjectName(suggestion.proposedName) ?? publicSubjectName(suggestion.proposedScientificName)) === aiName)?.proposedRank ?? null;
    const row: FoundRow | null = acceptedName
      ? { name: acceptedName, label: copy.statusConfirmed, tone: "confirmed", observationId: item.card.observationId }
      : proposalName
        ? { name: proposalName, label: copy.statusProposed, tone: "proposed", observationId: item.card.observationId }
        : aiName
          ? { name: aiName, label: copy.statusAiRead, tone: "ai", observationId: item.card.observationId }
          : null;
    if (!row || seenNames.has(row.name)) return [];
    seenNames.add(row.name);
    if (whyContext) {
      const why = whyForCard(item.card, acceptedName ? acceptedRank : proposalName ? proposalRank : aiRank, presentation.lang ?? "ja", presentation.aiPersonPrimaryNames, presentation.aiNextPhoto ? conciseNextPhotoItem(presentation.aiNextPhoto) : null);
      if (why) row.why = why;
    }
    return [row];
  });
  if (rows.length === 0 && active.length > 0) {
    const unknownCard = active[0]!;
    const unknownDisplay = observationName(unknownCard, copy, presentation.aiPersonPrimaryNames);
    rows.push({ name: unknownDisplay.text, label: copy.statusUnknown, tone: "unknown", observationId: unknownCard.observationId });
  }
  const nextPhotoItem = presentation.aiNextPhoto ? conciseNextPhotoItem(presentation.aiNextPhoto) : null;
  const rowEvidence = new Set<string>();
  if (whyContext) {
    const learningCard = active[0]!;
    const shown = whyContext.sectionObservationIds.has(learningCard.observationId)
      || (whyContext.fallbackShown && rows.some((row) => row.observationId === learningCard.observationId && row.why));
    if (shown) for (const text of whyForCard(learningCard, null, presentation.lang ?? "ja", presentation.aiPersonPrimaryNames, nextPhotoItem)?.evidence ?? []) rowEvidence.add(text);
  }
  const comparison = renderAiCandidateComparison(active[0]!, presentation, copy, nextPhotoItem);
  const comparisonEvidence = new Set(
    (presentation.aiCandidateInsights ?? []).flatMap((candidate) => aiProseListForLang(candidate.supportingFeatures, presentation.lang ?? "ja")),
  );
  const learning = renderLearning(active[0]!, copy, presentation.lang ?? "ja", presentation.aiPersonPrimaryNames, new Set([...(comparison ? comparisonEvidence : []), ...rowEvidence]), nextPhotoItem);
  const detailCards = (meaningful.length > 0 ? meaningful.map((item) => item.card) : active.slice(0, 1))
    .map((card, index) => renderObservationDetail(card, index, detail, presentation, action, copy, {
      omitHeading: meaningful.length > 0 || seenNames.size > 0 || rows.some((row) => row.tone === "unknown"),
      omitAiSuggestions: hasCardInsights || summaryItems.some((item) => item.ai),
      omitLoginLink: true,
    }))
    .filter(Boolean);
  const detailsBlock = detailCards.length > 0 ? `<div class="of-observation-details">${detailCards.join("")}</div>` : "";
  const summaryIsAi = Boolean(presentation.aiCandidateInsights?.length)
    || active.some((card) => !publicSubjectName(card.acceptedIdentification?.proposedName) && displayAiSuggestions(card, presentation.aiPersonPrimaryNames).length > 0);
  const aiNote = summaryIsAi ? `<p class="of-ai-note">${escapeHtml(copy.aiGeneratedExplanationNote)}</p>` : "";
  return { rows, reading: `${learning}${comparison}${aiNote}${detailsBlock}` };
}

const sceneElementKeys = new Set(["water", "low_grass", "trees_shrubs", "bare_ground", "built_surface", "soil", "plant", "rock", "artificial", "urban", "coast", "wetland"]);

function derivedSceneElements(environment: Record<string, string> | null | undefined): string[] {
  if (!environment) return [];
  const mappings: Array<[string, Record<string, string>]> = [
    ["place_type", { water_edge: "water", wetland: "wetland", coast: "coast", woodland: "trees_shrubs", urban: "urban", grassland_urban_edge: "low_grass" }],
    ["contact_surface", { water: "water", soil_gravel_litter: "soil", soil: "soil", plant: "plant", rock: "rock", artificial: "artificial" }],
    ["surrounding_cover", { water: "water", low_grass: "low_grass", trees_shrubs: "trees_shrubs", bare_ground: "bare_ground", built_surface: "built_surface" }],
  ];
  const found = mappings.flatMap(([field, values]) => {
    if (environment[`${field}_source`] !== "derived") return [];
    const key = values[environment[field] ?? ""];
    return key ? [key] : [];
  });
  return [...new Set(found)].slice(0, 8);
}

type SceneFound = { rows: FoundRow[]; stateMessage: string | null; state: ObservationFirstDetectionState | null };

function sceneFoundRows(presentation: ObservationFirstRecordPresentation, copy: ObservationFirstRecordDetailCopy, signboard = false): SceneFound {
  const lang = presentation.lang ?? "ja";
  const aiRow = (name: string): FoundRow => ({ name, label: copy.statusAiRead, tone: "ai" });
  if (signboard) {
    const signLabel = lang === "ja" ? "案内板" : lang === "es" ? "Cartel informativo" : lang === "pt-br" ? "Placa informativa" : "Signboard";
    return { rows: [aiRow(signLabel)], stateMessage: null, state: null };
  }
  const nonBiotaLabel = nonBiotaKindLabel(presentation.recordClass, lang);
  if (nonBiotaLabel) return { rows: [aiRow(nonBiotaLabel)], stateMessage: null, state: null };
  const rawElements = presentation.sceneElements ?? derivedSceneElements(presentation.environment);
  const elements = [...new Set(rawElements)].filter((item) => sceneElementKeys.has(item) && copy.sceneElements[item]).slice(0, 8);
  const state = presentation.detectionState ?? null;
  const stateMessage = state === "not_detected" ? copy.notDetected : state === "not_assessable" ? copy.notAssessable : null;
  return { rows: elements.map((item) => aiRow(copy.sceneRowLabels[item] ?? copy.sceneElements[item]!)), stateMessage, state };
}

function renderFoundSection(
  summary: ObservationSummary,
  scene: SceneFound,
  copy: ObservationFirstRecordDetailCopy,
  headingLink: string,
  ie: InlineEditCtx | null = null,
): string {
  const seen = new Set<string>();
  const rows = [...summary.rows, ...scene.rows].filter((row) => {
    if (seen.has(row.name)) return false;
    seen.add(row.name);
    return true;
  }).slice(0, 6);
  const list = rows.length > 0
    ? `<ul class="of-found-list">${rows.map((row) => {
      const status = `<span class="of-found-status is-${row.tone}">${escapeHtml(row.label)}</span>`;
      const editable = ie !== null && Boolean(row.observationId);
      return renderFoundRowLi(`${row.tone === "ai" ? ' data-ai-candidate="true"' : ""}${editable ? " data-of-ie-row" : ""}`, editable ? inlineEditNameRow(ie!, row.observationId!, row.name, status) : `<span class="of-found-name">${escapeHtml(row.name)}</span>${status}`, row.why, copy);
    }).join("")}</ul>`
    : "";
  if (rows.length === 0 && !scene.stateMessage) return "";
  const empty = scene.stateMessage
    ? `<p class="of-found-empty" data-detection-state="${escapeHtml(scene.state ?? "")}">${escapeHtml(scene.stateMessage)}</p>`
    : "";
  return `<section class="of-found" aria-labelledby="of-summary-title"><div class="of-found-head"><h2 id="of-summary-title">${escapeHtml(copy.foundTitle)}</h2>${headingLink}</div>${list}${empty}</section>`;
}

type ReadingProposalTarget = { observationId: string; label: string };
function readingProposalTargets(reading: RecordReading | null | undefined): ReadingProposalTarget[] {
  if (!reading) return [];
  const found = [...reading.recordLevel.found, ...reading.media.flatMap((media) => media.found)];
  const seen = new Set<string>();
  const out: ReadingProposalTarget[] = [];
  for (const item of found) {
    if (item.kind !== "organism" || !item.observationId || seen.has(item.observationId)) continue;
    seen.add(item.observationId);
    out.push({ observationId: item.observationId, label: item.labelJa ?? "" });
  }
  return out.slice(0, 5);
}

const readingProposalCss = `.of-rp{margin-top:20px;border-top:1px solid #dce2dc;padding-top:16px;color:#17211B}.of-rp h2{margin:0 0 8px;font-size:16px}.of-rp-status{margin:8px 0;font-size:14px;color:#55615A;min-height:1.4em}.of-rp-status.is-error{color:#a32920}.of-rp-item{margin:12px 0;padding:0;list-style:none}.of-rp-item h3{margin:0 0 4px;font-size:14px;display:flex;gap:8px;align-items:center;flex-wrap:wrap}.of-rp-state{font-size:12px;font-weight:700;color:#143F2E;background:#EEF1EC;border-radius:6px;padding:3px 7px}.of-rp-current-name{font-weight:700}.of-rp-revs{margin:0;padding:0;list-style:none}.of-rp-revs li{display:flex;flex-wrap:wrap;gap:4px 10px;align-items:center;padding:8px 0;border-bottom:1px solid #eef1ec;font-size:13px;color:#55615A}.of-rp-revs li.is-void{opacity:.55;text-decoration:line-through}.of-rp-revs strong{color:#17211B}.of-rp button{min-height:44px;min-width:44px;padding:0 14px;border-radius:8px;font:inherit;font-size:14px;cursor:pointer;border:1px solid #143F2E;background:#fff;color:#143F2E}.of-rp button:focus-visible,.of-rp input:focus-visible,.of-rp select:focus-visible{outline:3px solid #143F2E;outline-offset:2px}.of-rp button.is-primary{background:#143F2E;color:#F7F7F3}.of-rp button:disabled{opacity:.5;cursor:default}.of-rp-form{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:12px}.of-rp-form label{font-size:13px;color:#55615A;width:100%}.of-rp-form input,.of-rp-form select{min-height:44px;box-sizing:border-box;border:1px solid #9aa59d;border-radius:8px;padding:0 10px;font:inherit;flex:1;min-width:160px;background:#fff;color:#17211B}`;

function renderReadingProposalPanel(detail: ObservationFirstRecordDetail, presentation: ObservationFirstRecordPresentation, lang: ObservationRecordLang, copy: ObservationFirstRecordDetailCopy): string {
  if (lang !== "ja" || !/^[A-Za-z0-9:_-]{1,180}$/u.test(detail.recordId)) return "";
  const targets = readingProposalTargets(presentation.recordPage?.reading);
  const viewer = Boolean(presentation.viewerAuthenticated);
  const accepts = !detail.owner && viewer && detail.proposalPolicy.identification;
  return `<section class="of-rp" data-of-rp data-record="${escapeHtml(detail.recordId)}" data-owner="${detail.owner ? "1" : "0"}" data-viewer="${viewer ? "1" : "0"}" data-accepts="${accepts ? "1" : "0"}" data-targets="${escapeHtml(JSON.stringify(targets))}" data-label-confirmed="${escapeHtml(copy.statusConfirmed)}" data-label-proposed="${escapeHtml(copy.statusProposed)}" data-label-ai="${escapeHtml(copy.statusAiRead)}"><style>${readingProposalCss}</style><h2>読みの提案と履歴</h2><p class="of-rp-status" role="status" aria-live="polite" data-of-rp-status></p><ul class="of-rp-list" data-of-rp-list style="margin:0;padding:0"></ul>${accepts && targets.length > 0 ? `<form class="of-rp-form" data-of-rp-form><label for="of-rp-name">名前の提案</label>${targets.length > 1 ? `<select aria-label="対象" data-of-rp-target>${targets.map((target, index) => `<option value="${escapeHtml(target.observationId)}">${escapeHtml(target.label || `対象${index + 1}`)}</option>`).join("")}</select>` : ""}<input id="of-rp-name" type="text" maxlength="160" autocomplete="off" data-of-rp-name><button type="submit" class="is-primary">提案する</button></form>` : ""}</section>`;
}

const readingProposalScript = `<script data-of-rp-script>
(function(){
  var root=document.querySelector('[data-of-rp]'); if(!root) return;
  var details=document.getElementById('of-reading');
  var rid=root.getAttribute('data-record'), owner=root.getAttribute('data-owner')==='1', viewer=root.getAttribute('data-viewer')==='1', accepts=root.getAttribute('data-accepts')==='1';
  var targets=[]; try{targets=JSON.parse(root.getAttribute('data-targets')||'[]');}catch(e){}
  var stateLabel={confirmed:root.getAttribute('data-label-confirmed'),proposed:root.getAttribute('data-label-proposed')};
  var aiLabel=root.getAttribute('data-label-ai');
  var list=root.querySelector('[data-of-rp-list]'), st=root.querySelector('[data-of-rp-status]'), form=root.querySelector('[data-of-rp-form]');
  var base='/api/v1/records/'+encodeURIComponent(rid);
  var actionLabel={read:'AIの読み',propose:'提案',agree:'賛成',object:'異議',set:'本人が決定',remove:'外した',revert:'戻した'};
  function label(state){return stateLabel[state]||aiLabel;}
  function say(text,err){st.textContent=text||'';st.className='of-rp-status'+(err?' is-error':'');}
  function reqId(){return 'rp-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,10);}
  function fail(res,body){
    if(res&&res.status===429&&body&&body.messageJa) return body.messageJa;
    if(res&&res.status===401) return 'ログインすると提案できます';
    return 'うまくいきませんでした。もう一度お試しください';
  }
  function post(payload){
    payload.requestId=reqId();
    return fetch(base+'/reading-proposals',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify(payload)})
      .then(function(res){return res.json().catch(function(){return {};}).then(function(body){return {res:res,body:body};});});
  }
  function act(payload,done){
    say('送っています…');
    post(payload).then(function(r){
      if(!r.res.ok||!r.body.ok){if(r.res.status===409&&r.body&&r.body.error==='already_withdrawn'){say('すでに取り下げられています',true);load(true);return;}say(fail(r.res,r.body),true);return;}
      say(done+'（いまの状態：'+label(r.body.current&&r.body.current.state)+'）');
      load(true);
    }).catch(function(){say(fail(null,null),true);});
  }
  function btn(text,fn,primary){var b=document.createElement('button');b.type='button';b.textContent=text;if(primary)b.className='is-primary';b.addEventListener('click',function(){b.disabled=true;fn();});return b;}
  function when(v){if(!v)return '';var s=String(v).replace(/Z$/,'').replace(' ','T');var d=new Date(s+'Z');if(isNaN(d.getTime()))return String(v).slice(0,16);return d.toLocaleString('ja-JP',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'});}
  function render(data){
    list.textContent='';
    var items=(data.items||[]).filter(function(i){return (i.revisions||[]).some(function(r){return r.actorKind!=='ai';});});
    if(!items.length){var p=document.createElement('li');p.className='of-rp-item';p.textContent='まだ提案はありません';list.appendChild(p);return;}
    items.forEach(function(item){
      var reverted={};(item.revisions||[]).forEach(function(r){if(r.action==='revert'&&r.revertsRevisionId)reverted[r.revertsRevisionId]=true;});
      var li=document.createElement('li');li.className='of-rp-item';
      var h=document.createElement('h3');h.appendChild(document.createTextNode(item.kind==='organism'?'名前':(item.kind==='feature'?'見つけたもの':'場所の読み')));
      var s=document.createElement('span');s.className='of-rp-state';s.textContent=label(item.current&&item.current.state);h.appendChild(s);
      if(item.current&&item.current.labelJa){h.appendChild(document.createTextNode(item.current.labelJa));}
      if(item.kind==='organism'&&item.current&&item.current.name&&(item.current.name.vernacular||item.current.name.scientific)){var cn=document.createElement('span');cn.className='of-rp-current-name';cn.textContent=item.current.name.vernacular||item.current.name.scientific;h.appendChild(cn);}
      li.appendChild(h);
      var ul=document.createElement('ul');ul.className='of-rp-revs';
      (item.revisions||[]).forEach(function(r){
        var row=document.createElement('li');if(r.voided)row.className='is-void';
        var who=r.actorKind==='ai'?'AIの読み':(r.mine?'あなた':(r.fieldName||(r.actorKind==='owner'?'記録した人':'利用者')));
        var value=r.name||r.labelJa||'';
        var strong=document.createElement('strong');strong.textContent=who;row.appendChild(strong);
        row.appendChild(document.createTextNode((actionLabel[r.action]||r.action)+(value?'：'+value:'')+(r.voided?(r.voidReason==='self_withdrawn'?'（取り下げました）':'（無効）'):'')+(reverted[r.revisionId]?'（戻されました）':'')));
        var t=document.createElement('span');t.textContent=when(r.createdAt);row.appendChild(t);
        var live=!r.voided&&!reverted[r.revisionId]&&r.actorKind==='community'&&r.action==='propose';
        var key=item.kind==='organism'?{name:r.name}:{valueCode:r.valueCode};
        if(live&&viewer&&!owner&&accepts&&!r.mine&&(r.name||r.valueCode)){
          row.appendChild(btn('賛成',function(){var p={op:'agree',itemId:item.itemId};for(var k in key)p[k]=key[k];act(p,'賛成しました');}));
          row.appendChild(btn('異議',function(){act({op:'object',itemId:item.itemId},'異議を付けました');}));
        }
        if(live&&owner){row.appendChild(btn('戻す',function(){act({op:'revert',itemId:item.itemId,targetRevisionId:r.revisionId},'戻しました');}));}
        var withdrawable=viewer&&r.mine&&!r.voided&&!reverted[r.revisionId]&&(r.action==='propose'||r.action==='agree'||r.action==='object');
        if(withdrawable){var wlabel=r.action==='propose'?'取り下げる':(r.action==='agree'?'賛成を取り消す':'異議を取り消す');var wdone=r.action==='propose'?'提案を取り下げました':(r.action==='agree'?'賛成を取り消しました':'異議を取り消しました');row.appendChild(btn(wlabel,function(){act({op:'withdraw',revisionId:r.revisionId},wdone);}));}
        ul.appendChild(row);
      });
      li.appendChild(ul);list.appendChild(li);
    });
  }
  var loaded=false;
  function load(force){
    if(loaded&&!force) return; loaded=true;
    fetch(base+'/reading-history',{credentials:'same-origin'}).then(function(res){return res.json().then(function(b){return {res:res,body:b};});})
      .then(function(r){if(!r.res.ok||!r.body.ok){say('履歴を読み込めませんでした',true);loaded=false;return;}render(r.body);})
      .catch(function(){say('履歴を読み込めませんでした',true);loaded=false;});
  }
  if(form){form.addEventListener('submit',function(ev){
    ev.preventDefault();
    var input=form.querySelector('[data-of-rp-name]'), sel=form.querySelector('[data-of-rp-target]');
    var name=(input.value||'').trim(); if(!name){say('名前を入力してください',true);return;}
    var obs=sel?sel.value:(targets[0]&&targets[0].observationId); if(!obs) return;
    var submit=form.querySelector('button');submit.disabled=true;say('送っています…');
    post({op:'propose',observationId:obs,name:name}).then(function(r){
      submit.disabled=false;
      if(!r.res.ok||!r.body.ok){say(fail(r.res,r.body),true);return;}
      input.value='';say('提案を送りました（いまの状態：'+label(r.body.current&&r.body.current.state)+'）');load(true);
    }).catch(function(){submit.disabled=false;say(fail(null,null),true);});
  });}
  if(details){details.addEventListener('toggle',function(){if(details.open)load(false);});if(details.open)load(false);}else load(false);
})();
</script>`;

const readingTone = (state: ReadingState): FoundRow["tone"] => state === "confirmed" ? "confirmed" : state === "proposed" ? "proposed" : "ai";
const readingStateLabel = (state: ReadingState, copy: ObservationFirstRecordDetailCopy): string => state === "confirmed" ? copy.statusConfirmed : state === "proposed" ? copy.statusProposed : copy.statusAiRead;
const clock = (ms: number): string => `${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, "0")}`;
const panelAttrs = (index: number): string => `data-of-media-panel="${index}"${index === 0 ? "" : " hidden"}`;

function renderPanelFoundList(items: readonly RecordPageFoundItem[], copy: ObservationFirstRecordDetailCopy, whyOf: (item: RecordPageFoundItem) => RowWhy | null, ie: InlineEditCtx | null = null): string {
  return `<ul class="of-found-list">${items.slice(0, 8).map((item) => {
    const trail = `${item.timeRange ? `<span class="of-found-time">${escapeHtml(`${clock(item.timeRange.startMs)}–${clock(item.timeRange.endMs)}`)}</span>` : ""}<span class="of-found-status is-${readingTone(item.state)}">${escapeHtml(readingStateLabel(item.state, copy))}</span>`;
    const editable = ie !== null && item.kind === "organism" && Boolean(item.observationId);
    return renderFoundRowLi(` data-found-kind="${item.kind}"${item.state === "ai_read" ? ' data-ai-candidate="true"' : ""}${editable ? " data-of-ie-row" : ""}`, editable ? inlineEditNameRow(ie!, item.observationId!, item.label, trail) : `<span class="of-found-name">${escapeHtml(item.label)}</span>${trail}`, item.kind === "organism" ? whyOf(item) : null, copy);
  }).join("")}</ul>`;
}

function renderPerMediaFound(
  sections: readonly RecordPageMediaSection[],
  fallback: string,
  copy: ObservationFirstRecordDetailCopy,
  headingLink: string,
  whyOf: (item: RecordPageFoundItem) => RowWhy | null,
  ie: InlineEditCtx | null = null,
): string {
  return sections.map((section, index) => {
    if (!section.fromReading || section.found.length === 0) {
      return fallback ? fallback.replace('<section class="of-found" aria-labelledby="of-summary-title">', `<section class="of-found" aria-labelledby="of-summary-title${index === 0 ? "" : `-${index}`}" ${panelAttrs(index)}>`).replace('id="of-summary-title"', `id="of-summary-title${index === 0 ? "" : `-${index}`}"`) : "";
    }
    const heading = section.kind === "video" ? copy.sceneFoundVideo : section.kind === "photo" ? copy.sceneFound : copy.foundTitle;
    const id = `of-summary-title${index === 0 ? "" : `-${index}`}`;
    return `<section class="of-found" aria-labelledby="${id}" ${panelAttrs(index)}><div class="of-found-head"><h2 id="${id}">${escapeHtml(heading)}</h2>${headingLink}</div>${renderPanelFoundList(section.found, copy, whyOf, ie)}</section>`;
  }).join("");
}

function renderPlaceFieldRows(fields: readonly RecordPagePlaceField[], copy: ObservationFirstRecordDetailCopy): string {
  const labelOf = (slot: RecordPagePlaceField["slot"]): string => slot === "place_type" ? copy.placeTypeField : copy.environmentFields[slot];
  return `<dl class="of-place-fields">${fields.map((field) => `<div data-place-slot="${field.slot}"><dt>${escapeHtml(labelOf(field.slot))}</dt><dd><span class="of-place-value">${escapeHtml(field.label)}</span><span class="of-found-status is-${readingTone(field.state)}">${escapeHtml(readingStateLabel(field.state, copy))}</span></dd></div>`).join("")}</dl>`;
}

function renderPlaceFieldRowsEditable(
  fields: readonly RecordPagePlaceField[],
  environment: Record<string, string>,
  copy: ObservationFirstRecordDetailCopy,
  ie: InlineEditCtx,
  sectionIndex: number,
): string {
  const labelOf = (slot: RecordPagePlaceField["slot"]): string => slot === "place_type" ? copy.placeTypeField : copy.environmentFields[slot];
  const rows = fields.map((field) => {
    const fieldDef = (ie.envEdit?.fields ?? []).find((f) => f.field === field.slot);
    if (!fieldDef) {
      return `<div data-place-slot="${field.slot}"><dt>${escapeHtml(labelOf(field.slot))}</dt><dd><span class="of-place-value">${escapeHtml(field.label)}</span><span class="of-found-status is-${readingTone(field.state)}">${escapeHtml(readingStateLabel(field.state, copy))}</span></dd></div>`;
    }
    const labels = environmentFieldDisplayLabels(fieldDef, environment);
    const aiDerived = environmentFieldIsAiDerived(environment, field.slot);
    const displayLabel = aiDerived && !environmentFieldHasRealValue(fieldDef, environment) ? field.label : labels.length > 0 ? labels.join("、") : field.label;
    const badge = aiDerived ? `<span class="of-found-status is-${readingTone(field.state)}">${escapeHtml(readingStateLabel(field.state, copy))}</span>` : "";
    const tap = renderInlineEdit(ie, {
      key: `place-media-${sectionIndex}-${field.slot}`,
      label: fieldDef.label,
      display: `<span class="of-place-value">${escapeHtml(displayLabel)}</span>${badge}`,
      json: { url: `/api/v1/occurrences/${encodeURIComponent(ie.recordId)}/environment-field`, kind: "environment-field", field: field.slot },
      control: inlineEditEnvironmentField(fieldDef, environment),
      className: "of-ie-place-media",
    });
    return `<div data-place-slot="${field.slot}"><dt>${escapeHtml(labelOf(field.slot))}</dt><dd>${tap}</dd></div>`;
  }).join("");
  return `<dl class="of-place-fields">${rows}</dl>`;
}

function renderPerMediaPlace(
  sections: readonly RecordPageMediaSection[],
  environment: Record<string, string> | null | undefined,
  copy: ObservationFirstRecordDetailCopy,
  ie: InlineEditCtx | null = null,
): string {
  const fallback = renderEnvironment(environment, copy, ie);
  return sections.map((section, index) => {
    const id = `of-environment-title${index === 0 ? "" : `-${index}`}`;
    if (!section.place) {
      return fallback ? fallback.replace('<section class="of-environment" aria-labelledby="of-environment-title">', `<section class="of-environment" aria-labelledby="${id}" ${panelAttrs(index)}>`).replace('id="of-environment-title"', `id="${id}"`) : "";
    }
    const inferred = section.place.some((field) => field.state === "ai_read");
    const editable = Boolean(ie?.envEdit && environment);
    const rows = editable
      ? renderPlaceFieldRowsEditable(section.place, environment as Record<string, string>, copy, ie as InlineEditCtx, index)
      : renderPlaceFieldRows(section.place, copy);
    const showNote = editable ? section.place.some((field) => environmentFieldIsAiDerived(environment as Record<string, string>, field.slot)) : inferred;
    return `<section class="of-environment" aria-labelledby="${id}" ${panelAttrs(index)}><h2 id="${id}">${escapeHtml(copy.placeSummary)}</h2>${rows}${showNote ? `<p class="of-ai-note">${escapeHtml(copy.aiGeneratedEnvironmentNote)}</p>` : ""}</section>`;
  }).join("");
}

const PER_MEDIA_STYLES = `.of-place-fields{display:grid;gap:8px;margin:10px 0 0}.of-place-fields>div{display:grid;grid-template-columns:minmax(0,9em) 1fr;gap:4px 12px;align-items:baseline}.of-place-fields dt{margin:0;font-size:13px;color:var(--muted)}.of-place-fields dd{margin:0;display:flex;flex-wrap:wrap;gap:6px 8px;align-items:center}.of-found-time{font-size:12px;color:var(--muted)}.of-found-list li.of-has-why{display:block;padding:0}.of-found-status.is-ai{color:#55615A;border-color:#9AA59D;border-style:solid}.of-place-fields{grid-template-columns:max-content minmax(0,1fr);column-gap:14px}.of-place-fields>div{display:contents}.of-place-fields dt{white-space:nowrap;align-self:center}.of-place-fields dd{align-self:center}.of-place-fields dd{flex-wrap:nowrap;justify-content:space-between;gap:10px}.of-place-value{flex:1;min-width:0}.of-place-fields .of-ie-place-media{flex:1;min-width:0}.of-place-fields .of-ie-place-media .of-ie-tap{display:inline-flex;align-items:center;gap:8px;min-height:44px}.of-why-row{display:flex;align-items:center;gap:12px;padding:11px 0 4px}.of-why>summary{display:block;min-height:44px;box-sizing:border-box;padding:0 0 10px;list-style:none;cursor:pointer;font-size:12.5px;line-height:1.6;color:var(--muted)}.of-why>summary::-webkit-details-marker{display:none}.of-why-peek{display:block;max-height:2.4em;overflow:hidden;-webkit-mask-image:linear-gradient(to bottom,#000 50%,transparent);mask-image:linear-gradient(to bottom,#000 50%,transparent)}.of-why-more,.of-why-less{display:inline-block;margin-top:2px;font-weight:700;color:#0b5cad}.of-why-less{display:none}.of-why[open]>summary .of-why-peek,.of-why[open]>summary .of-why-more{display:none}.of-why[open]>summary .of-why-less{display:inline-block}.of-why[open]>summary{padding-bottom:4px}.of-why-body{display:none}.of-why[open]>summary .of-why-body{display:block}.of-why-label{display:block;margin:2px 0;font-weight:700;color:var(--ink)}.of-why-item{display:block;position:relative;padding-left:1em}.of-why-item::before{content:"・";position:absolute;left:0}.of-why-item+.of-why-label{margin-top:8px}`;

function renderComparison(comparison: ObservationFirstComparisonPresentation | null | undefined, lang: ObservationRecordLang, copy: ObservationFirstRecordDetailCopy): string {
  if (!comparison?.summary.trim() || !comparison.comparedObservedLabel.trim() || !/^[A-Za-z0-9:_-]{1,180}$/u.test(comparison.comparedRecordId)) return "";
  return `<section class="of-comparison" aria-labelledby="of-comparison-title"><h2 id="of-comparison-title">${escapeHtml(copy.previousChange)}</h2><p>${escapeHtml(comparison.summary.trim())}</p><a href="${escapeHtml(`${langPrefix(lang)}/observations/${encodeURIComponent(comparison.comparedRecordId)}`)}">${escapeHtml(template(copy.comparedWith, comparison.comparedObservedLabel.trim()))}</a></section>`;
}

function renderEnvironment(environment: Record<string, string> | null | undefined, copy: ObservationFirstRecordDetailCopy, ie: InlineEditCtx | null = null): string {
  if (!environment) return "";
  const chipLabel = (value: string | undefined): string | null => value && value !== "unknown" ? copy.environmentChipValues[value] ?? copy.environmentValues[value] ?? null : null;
  const placeType = environment.place_type;
  const labels = [
    placeType && placeType !== "unknown" ? copy.environmentHeadlines[placeType] ?? null : null,
    ...(["contact_surface", "surrounding_cover", "environment_condition", "human_change"] as const).flatMap((field) => compatibleEnvironmentRecordRawValues(environment, field).map((value) => chipLabel(value))),
  ].filter((label): label is string => Boolean(label));
  const chips = [...new Set(labels)];
  if (chips.length === 0) return "";
  const inferred = environment.environment_record_status === "auto_draft"
    || Object.keys(environment).some((key) => key.endsWith("_source") && environment[key] === "derived");
  return `<section class="of-environment" aria-labelledby="of-environment-title"><h2 id="of-environment-title">${escapeHtml(copy.placeSummary)}</h2>${ie?.envEdit && environment ? inlineEditPlace(ie, environment, chips) : `<ul class="of-chips">${chips.map((label) => `<li>${escapeHtml(label)}</li>`).join("")}</ul>`}${inferred ? `<p class="of-ai-note">${escapeHtml(copy.aiGeneratedEnvironmentNote)}</p>` : ""}</section>`;
}

function renderCountBand(band: { text: string; href: string | null } | null | undefined): string {
  if (!band?.text.trim()) return "";
  const icon = `<svg class="of-band-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21v-8"/><path d="M12 13c0-3.5-2.5-6-6-6 0 3.5 2.5 6 6 6Z"/><path d="M12 13c0-3 2-5.5 6-5.5 0 3.5-2.5 5.5-6 5.5Z"/></svg>`;
  const body = `${icon}<span class="of-band-text">${escapeHtml(band.text)}</span>`;
  return band.href
    ? `<a class="of-band" data-count-band href="${escapeHtml(band.href)}">${body}<svg class="of-band-chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg></a>`
    : `<div class="of-band" data-count-band>${body}</div>`;
}

function selectOptions(values: Record<string, string>, selected?: string): string {
  return Object.entries(values).map(([value, label]) => `<option value="${escapeHtml(value)}"${selected === value ? " selected" : ""}>${escapeHtml(label)}</option>`).join("");
}

function renderOwnerManagement(
  detail: ObservationFirstRecordDetail,
  presentation: ObservationFirstRecordPresentation,
  media: ObservationFirstMediaPresentation[],
  action: string,
  copy: ObservationFirstRecordDetailCopy,
  titleSection = "",
): string {
  if (!detail.owner) return "";
  const lang = presentation.lang ?? "ja";
  const returnLang = hidden("return_lang", lang);
  if (isSignboardRecord(detail, presentation)) {
    return titleSection
      ? `<details class="of-manage is-linked" id="manage"><summary>${escapeHtml(copy.manage)}</summary><div class="of-manage-body" id="of-manage-body">${titleSection}</div></details>`
      : "";
  }
  const active = detail.observations.filter((card) => card.state === "active");
  const subjectTypes = {
    unknown_subject: copy.subjectTypes.unknown_subject,
    organism: copy.subjectTypes.organism,
    group: copy.subjectTypes.group,
    trace: copy.subjectTypes.trace,
    sound: copy.subjectTypes.sound,
  };
  const add = `<section><h3>${escapeHtml(copy.addSubject)}</h3><form method="post" action="${escapeHtml(action)}">${returnLang}${hidden("action", "add")}${hidden("operation_id", `${presentation.actionNonce}-add`)}<label>${escapeHtml(copy.subjectName)}<input name="display_name" maxlength="160" autocomplete="off" placeholder="${escapeHtml(copy.subjectNameExample)}"></label><label>${escapeHtml(copy.subjectType)}<select name="subject_type">${selectOptions(subjectTypes)}</select></label><label>${escapeHtml(copy.context)}<select name="captive_context">${selectOptions(copy.contexts)}</select></label><button type="submit">${escapeHtml(copy.add)}</button></form></section>`;
  const cards = detail.observations.map((card, index) => {
    const common = returnLang + hidden("observation_id", card.observationId);
    if (card.state === "excluded") {
      return `<section class="of-manage-subject"><h3>${escapeHtml(observationName(card, copy, presentation.aiPersonPrimaryNames).text)}</h3><form method="post" action="${escapeHtml(action)}">${common}${hidden("action", "restore")}${hidden("operation_id", `${presentation.actionNonce}-${index}-restore`)}<button type="submit">${escapeHtml(copy.restore)}</button></form></section>`;
    }
    const mergeTargets = active.filter((candidate) => candidate.observationId !== card.observationId);
    return `<section class="of-manage-subject"><h3>${escapeHtml(observationName(card, copy, presentation.aiPersonPrimaryNames).text)}</h3>
      <form method="post" action="${escapeHtml(action)}">${common}${hidden("action", "split")}${hidden("operation_id", `${presentation.actionNonce}-${index}-split`)}<label>${escapeHtml(copy.separateName)}<input name="display_name" maxlength="160" autocomplete="off"></label><label>${escapeHtml(copy.subjectType)}<select name="subject_type">${selectOptions(subjectTypes)}</select></label><button type="submit">${escapeHtml(copy.separate)}</button></form>
      ${mergeTargets.length ? `<form method="post" action="${escapeHtml(action)}">${common}${hidden("action", "merge")}${hidden("operation_id", `${presentation.actionNonce}-${index}-merge`)}<label>${escapeHtml(copy.combineWith)}<select name="target_observation_id">${mergeTargets.map((candidate) => `<option value="${escapeHtml(candidate.observationId)}">${escapeHtml(observationName(candidate, copy, presentation.aiPersonPrimaryNames).text)}</option>`).join("")}</select></label><button type="submit">${escapeHtml(copy.combine)}</button></form>` : ""}
      <form method="post" action="${escapeHtml(action)}">${common}${hidden("action", "exclude")}${hidden("reason", "not_visible_in_record")}${hidden("operation_id", `${presentation.actionNonce}-${index}-exclude`)}<button class="is-secondary" type="submit">${escapeHtml(copy.notVisible)}</button></form>
    </section>`;
  }).join("");
  const mediaAssignment = media.length > 0 && active.length > 0
    ? `<section><h3>${escapeHtml(copy.assignMedia)}</h3><p>${escapeHtml(copy.assignMediaLead)}</p>${media.map((item, index) => `<form method="post" action="${escapeHtml(action)}">${returnLang}${hidden("action", "media_reassign")}${hidden("media_id", item.mediaId)}${hidden("operation_id", `${presentation.actionNonce}-media-${index}`)}<label>${escapeHtml(mediaLabel(item.mediaKind, copy))}<select name="target_observation_id">${active.map((card) => `<option value="${escapeHtml(card.observationId)}">${escapeHtml(observationName(card, copy, presentation.aiPersonPrimaryNames).text)}</option>`).join("")}</select></label><button type="submit">${escapeHtml(copy.assign)}</button></form>`).join("")}</section>`
    : "";
  const photoItems = media.filter((item) => item.mediaKind === "photo" && item.url);
  const orientation = photoItems.length > 0
    ? `<section data-photo-orientation><h3>${escapeHtml(copy.photoOrientation)}</h3>${photoItems.map((item, index) => `<form class="of-rotate-row" method="post" action="${escapeHtml(action)}">${returnLang}${hidden("action", "rotate_media")}${hidden("media_id", item.mediaId)}${hidden("operation_id", `${presentation.actionNonce}-rotate-${index}`)}<span>${escapeHtml(`${copy.photo} ${index + 1}`)}</span><button class="is-secondary" type="submit" name="degrees" value="270">${escapeHtml(copy.rotatePhotoLeft)}</button><button class="is-secondary" type="submit" name="degrees" value="90">${escapeHtml(copy.rotatePhotoRight)}</button></form><form class="of-replace-row" method="post" enctype="multipart/form-data" action="${escapeHtml(action)}" data-replacing-label="${escapeHtml(copy.replacingPhoto)}">${returnLang}${hidden("action", "replace_media")}${hidden("media_id", item.mediaId)}${hidden("operation_id", `${presentation.actionNonce}-replace-${index}`)}<span>${escapeHtml(`${copy.photo} ${index + 1}`)}</span><input type="file" name="photo" accept="image/*" required aria-label="${escapeHtml(copy.replacePhoto)}"><button class="is-secondary" type="submit">${escapeHtml(copy.replacePhoto)}</button></form>`).join("")}<p class="of-replace-note">${escapeHtml(copy.replacePhotoNote)}</p></section>`
    : "";
  const visibilitySettings = `<section><h3>${escapeHtml(copy.visibilitySettings)}</h3><p>${escapeHtml(copy.visibilityLead)}</p><form method="post" action="${escapeHtml(action)}">${returnLang}${hidden("action", "set_visibility")}${hidden("operation_id", `${presentation.actionNonce}-visibility-${detail.visibility}`)}<label>${escapeHtml(copy.visibilitySettings)}<select name="visibility">${selectOptions({ public: copy.visibility.public, private: copy.visibility.private }, detail.visibility === "public" ? "public" : "private")}</select></label><button type="submit">${escapeHtml(copy.saveVisibility)}</button></form></section>`;
  const noLocation = presentation.recordNoLocation && lang === "ja"
    ? `<section class="of-nolocation" data-of-no-location><p><strong>場所が入っていません。</strong>写真に位置の情報がなかったためです。場所を選ぶと、地図や近くの記録に出るようになります。</p><button type="button" class="is-secondary" data-of-pick-place>場所を選ぶ</button><div data-of-place-picker hidden><button type="button" data-of-use-current>現在地を使う</button><label>名前で探す<input type="search" data-of-place-q autocomplete="off" placeholder="場所の名前"></label><ul data-of-place-results></ul><p data-of-place-status role="status" aria-live="polite"></p></div></section>`
    : "";
  const policy = detail.visibility !== "private"
    ? `<section><form method="post" action="${escapeHtml(action)}">${returnLang}${hidden("action", "set_proposal_policy")}${hidden("accepts_identification_proposals", detail.proposalPolicy.identification ? "0" : "1")}${hidden("operation_id", `${presentation.actionNonce}-policy-${detail.proposalPolicy.identification ? "off" : "on"}`)}<button class="is-secondary" type="submit">${escapeHtml(detail.proposalPolicy.identification ? copy.pauseProposals : copy.receiveProposals)}</button></form></section>`
    : "";
  return `<details class="of-manage is-linked" id="manage"><summary>${escapeHtml(copy.manage)}</summary><p class="of-manage-lead">${escapeHtml(copy.manageLead)}</p><div class="of-manage-body" id="of-manage-body">${noLocation}${visibilitySettings}${titleSection}${add}${cards}${mediaAssignment}${orientation}${policy}${renderObservationOwnerDeletePanel({basePath:"",visitId:detail.recordId,isOwner:detail.owner,lang:presentation.lang === "pt-br" ? "pt-BR" : presentation.lang ?? "ja"})}</div></details>`;
}

function renderCapturePlaceEdit(detail: ObservationFirstRecordDetail, placeLabel: string): string {
  return `<div class="of-place-edit" data-of-place-edit data-record="${escapeHtml(detail.recordId)}"><button type="button" class="of-ie-tap" data-of-place-open aria-label="場所を編集" aria-expanded="false"><span class="of-ie-text">${escapeHtml(placeLabel)}</span>${INLINE_EDIT_PEN}</button><div class="of-place-picker" data-of-place-picker hidden><button type="button" class="of-place-current" data-of-use-current>現在地を使う</button><label class="of-place-search">名前で探す<input type="search" data-of-place-q autocomplete="off"></label><ul class="of-place-results" data-of-place-results></ul><p class="of-place-status" data-of-place-status role="status" aria-live="polite"></p></div></div>`;
}

function renderPlaceEditScript(): string {
  return `<script>(()=>{const root=document.querySelector("[data-of-place-edit]");if(!root)return;const recordId=root.getAttribute("data-record")||"";const status=root.querySelector("[data-of-place-status]");const say=(m)=>{if(status)status.textContent=m;};const post=async(lat,lng)=>{say("場所を入れています。");try{const res=await fetch("/api/v1/occurrences/"+encodeURIComponent(recordId)+"/location",{method:"POST",headers:{"content-type":"application/json"},credentials:"same-origin",body:JSON.stringify({latitude:lat,longitude:lng})});if(!res.ok)throw new Error("failed");location.reload();}catch{say("場所を入れられませんでした。もう一度試してください。");}};const open=root.querySelector("[data-of-place-open]");const picker=root.querySelector("[data-of-place-picker]");if(open&&picker)open.addEventListener("click",()=>{picker.hidden=!picker.hidden;open.setAttribute("aria-expanded",picker.hidden?"false":"true");});const cur=root.querySelector("[data-of-use-current]");if(cur)cur.addEventListener("click",()=>{if(!navigator.geolocation){say("この端末では現在地が使えません。");return;}say("現在地を取っています。");navigator.geolocation.getCurrentPosition((pos)=>{void post(pos.coords.latitude,pos.coords.longitude);},()=>{say("現在地が取れませんでした。");},{timeout:10000});});const q=root.querySelector("[data-of-place-q]");const list=root.querySelector("[data-of-place-results]");let timer=null;if(q&&list){q.addEventListener("input",()=>{if(timer)clearTimeout(timer);timer=setTimeout(async()=>{const word=q.value.trim();list.innerHTML="";if(!word)return;try{const res=await fetch("/api/v1/record/places/nearby?q="+encodeURIComponent(word),{credentials:"same-origin"});const data=await res.json();(data.places||[]).forEach((place)=>{if(typeof place.centerLat!=="number"||typeof place.centerLng!=="number")return;const li=document.createElement("li");const b=document.createElement("button");b.type="button";b.textContent=place.name+(place.localityLabel?"（"+place.localityLabel+"）":"");b.addEventListener("click",()=>{void post(place.centerLat,place.centerLng);});li.appendChild(b);list.appendChild(li);});if(!list.children.length)say("見つかりませんでした。");}catch{say("探せませんでした。");}},350);});}})();</script>`;
}

function renderCaptureInfo(
  detail: ObservationFirstRecordDetail,
  presentation: ObservationFirstRecordPresentation,
  media: ObservationFirstMediaPresentation[],
  copy: ObservationFirstRecordDetailCopy,
  ie: InlineEditCtx | null = null,
  audioOnly = false,
): string {
  const capturedLabel = audioOnly ? copy.capturedAtAudio : copy.capturedAt;
  const observedLabel = presentation.observedLabel.trim() || (presentation.lang === "ja" || !presentation.lang ? "日時不明" : presentation.lang === "es" ? "Fecha desconocida" : presentation.lang === "pt-br" ? "Data desconhecida" : "Date unknown");
  const counts = (["photo", "video", "audio"] as const).flatMap((kind) => {
    const count = media.filter((item) => item.mediaKind === kind).length;
    return count > 0 ? [`${copy[kind]} ${count}`] : [];
  }).join(" · ");
  const placeLabel = presentation.publicLocationLabel ?? detail.privacy.publicLocationLabel;
  const observedCell = ie
    ? renderInlineEdit(ie, {
        key: "observed-at-capture",
        label: capturedLabel,
        display: escapeHtml(observedLabel),
        json: { url: `/api/v1/occurrences/${encodeURIComponent(detail.recordId)}/observed-at`, kind: "observed-at" },
        control: `<input type="datetime-local" name="observedAtLocal" value="${escapeHtml(jstLocalInput(ie.observedAtIso))}" required aria-label="${escapeHtml(capturedLabel)}（日本時間）">`,
        className: "of-ie-capture",
      })
    : escapeHtml(observedLabel);
  const placeCell = ie ? renderCapturePlaceEdit(detail, placeLabel) : escapeHtml(placeLabel);
  return `<details class="of-capture" open><summary>${escapeHtml(audioOnly ? copy.captureInfoAudio : copy.captureInfo)}</summary><dl><div><dt>${escapeHtml(capturedLabel)}</dt><dd>${observedCell}</dd></div><div><dt>${escapeHtml(copy.place)}</dt><dd>${placeCell}</dd></div><div><dt>${escapeHtml(copy.scope)}</dt><dd>${escapeHtml(copy.visibility[detail.visibility])}</dd></div>${counts ? `<div><dt>${escapeHtml(copy.mediaCount)}</dt><dd>${escapeHtml(counts)}</dd></div>` : ""}</dl></details>`;
}

function publicationReviewLabel(state: OwnerPublicationReviewState, copy: ObservationFirstRecordDetailCopy): string {
  switch (state) {
    case "approved": return copy.publicationReviewApproved;
    case "changes_requested": return copy.publicationReviewChangesRequested;
    case "held": return copy.publicationReviewHeld;
    case "rejected": return copy.publicationReviewRejected;
    case "withdrawn": return copy.publicationReviewWithdrawn;
    default: return copy.publicationReviewNotReviewed;
  }
}

function publicationExclusionLabel(code: OwnerPublicationExclusionCode | null, copy: ObservationFirstRecordDetailCopy): string | null {
  switch (code) {
    case "record_not_public": return copy.publicationExclusionRecordNotPublic;
    case "review_not_approved": return copy.publicationExclusionReviewNotApproved;
    case "destination_not_configured": return copy.publicationExclusionDestinationNotConfigured;
    case "destination_not_consented": return copy.publicationExclusionConsentRequired;
    case "minor_status_unresolved": return copy.publicationExclusionMinorUnknown;
    case "guardian_authority_unresolved": return copy.publicationExclusionGuardianUnknown;
    case "guardian_authority_withdrawn": return copy.publicationExclusionGuardianWithdrawn;
    case "record_withdrawn":
    case "syndication_consent_withdrawn": return copy.publicationExclusionWithdrawn;
    case null:
    case undefined: return null;
    default: return copy.publicationExclusionDefault;
  }
}

function publicationStateLabel(state: OwnerPublicationReturn["publication"]["state"], copy: ObservationFirstRecordDetailCopy): string {
  switch (state) {
    case "eligible": return copy.publicationEligible;
    case "published": return copy.publicationPublished;
    case "excluded": return copy.publicationExcluded;
    default: return copy.publicationNotReady;
  }
}

function renderOwnerPublicationReturn(
  detail: ObservationFirstRecordDetail,
  presentation: ObservationFirstRecordPresentation,
  copy: ObservationFirstRecordDetailCopy,
): string {
  const publicationReturn = presentation.publicationReturn;
  if (!detail.owner || !publicationReturn) return "";
  const destinationItems = publicationReturn.publication.destinations.map((destination) => {
    const label = destination.feedKey === "miyakoda-renri-area"
      ? copy.publicationDestinationMiyakoda
      : destination.label;
    const status = destination.status === "published"
      ? copy.publicationReadBack
      : destination.status === "eligible"
        ? copy.publicationConfigured
        : copy.publicationExcluded;
    const exclusion = publicationExclusionLabel(destination.exclusionCode, copy);
    return `<li data-publication-destination-status="${escapeHtml(destination.status)}"><strong>${escapeHtml(label)}</strong><span>${escapeHtml(status)}</span><small>${escapeHtml(copy.publicationProductionReadonly)} · ${escapeHtml(copy.publicationPolicyVersion)}: ${escapeHtml(destination.sourceVersion)}${exclusion ? ` · ${escapeHtml(exclusion)}` : ""}</small></li>`;
  }).join("");
  const exclusion = publicationExclusionLabel(publicationReturn.publication.exclusionCode, copy);
  return `<section class="of-publication-return" data-publication-return="owner-only" aria-labelledby="of-publication-return-title"><h2 id="of-publication-return-title">${escapeHtml(copy.publicationReturnTitle)}</h2><dl><div><dt>${escapeHtml(copy.publicationReview)}</dt><dd data-publication-review-state="${escapeHtml(publicationReturn.review.state)}">${escapeHtml(publicationReviewLabel(publicationReturn.review.state, copy))}</dd></div><div><dt>${escapeHtml(copy.publicationEligibility)}</dt><dd data-publication-state="${escapeHtml(publicationReturn.publication.state)}">${escapeHtml(publicationStateLabel(publicationReturn.publication.state, copy))}</dd></div></dl>${destinationItems ? `<h3>${escapeHtml(copy.publicationDestinations)}</h3><ul>${destinationItems}</ul>` : ""}${exclusion ? `<p class="of-publication-exclusion" data-publication-exclusion><strong>${escapeHtml(copy.publicationExclusion)}</strong> ${escapeHtml(exclusion)}</p>` : ""}</section>`;
}

export function extractSignboardQuote(
  detail: ObservationFirstRecordDetail,
  presentation: Pick<ObservationFirstRecordPresentation, "note" | "aiFeedback" | "aiCandidateInsights" | "signboardTitle">,
): string | null {
  const direct = presentation.signboardTitle?.trim();
  if (direct) return direct;
  const candidates: Array<string | null | undefined> = [
    presentation.note,
    presentation.aiFeedback,
    ...(presentation.aiCandidateInsights ?? []).flatMap((item) => item.supportingFeatures),
    ...detail.observations.filter((card) => card.state === "active").flatMap((card) => card.aiSuggestions.flatMap((s) => s.visualEvidence)),
  ];
  for (const text of candidates) {
    if (!text) continue;
    const match = text.match(/[「『]([^」』]{2,60})[」』]/u);
    if (match?.[1]) return match[1].trim();
  }
  return null;
}

function resolveSignboardTitle(
  detail: ObservationFirstRecordDetail,
  presentation: ObservationFirstRecordPresentation,
  copy: ObservationFirstRecordDetailCopy,
  lang: ObservationRecordLang,
): string {
  if (!presentation.titleIsFallback && !SIGNBOARD_CANDIDATE_PATTERN.test(presentation.title) && !forbiddenEmptyCopy.test(presentation.title) && presentation.title !== copy.natureRecord) {
    return presentation.title;
  }
  const extracted = extractSignboardQuote(detail, presentation);
  if (extracted) return extracted;
  return lang === "ja" ? "まちの記録" : lang === "es" ? "Registro urbano" : lang === "pt-br" ? "Registro urbano" : "Town record";
}

function renderRelated(items: ObservationFirstRelatedPresentation[] | undefined, lang: ObservationRecordLang, copy: ObservationFirstRecordDetailCopy): string {
  if (!items?.length) return "";
  const cards = items.slice(0, 6).map((item) => {
    const safePhoto = item.photoUrl && !forbiddenPublicMediaLocator.test(item.photoUrl) ? item.photoUrl : null;
    const quoted = item.title.match(/[「『]([^」』]{2,60})[」』]/u)?.[1]?.trim();
    const title = quoted
      ? quoted
      : forbiddenEmptyCopy.test(item.title) || SIGNBOARD_CANDIDATE_PATTERN.test(item.title)
        ? copy.relatedRecord
        : item.title;
    return `<a class="of-related-card${safePhoto ? "" : " has-no-photo"}" href="${escapeHtml(`${langPrefix(lang)}/observations/${encodeURIComponent(item.recordId)}`)}">${safePhoto ? `<img src="${escapeHtml(sizedImageUrl(safePhoto, 320))}" alt="" loading="lazy" decoding="async">` : ""}<span><strong>${escapeHtml(title)}</strong><small>${escapeHtml(item.observedLabel)}</small></span></a>`;
  }).join("");
  return `<section class="of-related" aria-labelledby="of-related-title"><h2 id="of-related-title">${escapeHtml(copy.related)}</h2><div>${cards}</div></section>`;
}

const GENERIC_SCENE_WORD = /不明|未決定|記録|候補|可能性|自然|生きもの|対象|AI/u;

function fallbackRecordTitle(rows: FoundRow[], observedLabel: string, lang: ObservationRecordLang, copy: ObservationFirstRecordDetailCopy): string {
  if (lang === "ja") {
    const nouns = [...new Set(rows.map((row) => row.name.trim()))]
      .filter((name) => name.length >= 1 && name.length <= 9 && !GENERIC_SCENE_WORD.test(name) && !forbiddenEmptyCopy.test(name));
    const first = nouns[0];
    if (first) {
      const second = nouns[1];
      const joined = second && first.length + 1 + second.length <= 9 ? `${first}と${second}` : first;
      return `${joined}の記録`;
    }
  }
  const date = observedLabel.match(/(\d{1,2})月(\d{1,2})日/u) ?? observedLabel.match(/(\d{1,2})\/(\d{1,2})/u);
  if (date) return copy.recordOfDate.replace("{m}", String(Number(date[1]))).replace("{d}", String(Number(date[2])));
  return copy.recordUntitled;
}

const RECORD_PAGE_STYLES = `
  .of-page{font-family:"Hiragino Kaku Gothic ProN","Hiragino Sans","Noto Sans JP",-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;color:#17211B}
  .of-media-frame{position:relative;min-width:0}
  .of-fab,.of-chip{position:absolute;z-index:3}
  .of-page a.of-fab,.of-page a.of-fab:visited{top:16px;display:flex;align-items:center;justify-content:center;width:37px;height:37px;min-height:0;border-radius:50%;background:rgba(255,255,255,.95);color:#17211B;box-shadow:0 1px 5px rgba(9,18,12,.28);text-decoration:none}
  .of-fab::before{content:"";position:absolute;inset:-4px}
  .of-fab svg{width:19px;height:19px;stroke:currentColor;fill:none;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
  .of-fab-back{left:16px}.of-fab-share{right:16px}
  .of-chip{display:inline-flex;align-items:center;gap:5px;min-height:0;padding:6px 11px;border-radius:999px;font-size:12.5px;font-weight:700;line-height:1.3}
  .of-chip svg{width:14px;height:14px;stroke:currentColor;fill:none;stroke-width:1.9;stroke-linecap:round;stroke-linejoin:round}
  .of-chip-blur,.of-chip-counter{background:rgba(8,18,12,.72);color:#fff}
  .of-chip-blur{left:16px;bottom:16px}
  .of-page .of-chip-visibility,.of-page a.of-chip-visibility:visited{right:16px;bottom:16px;min-height:0;background:rgba(255,255,255,.94);color:#17211B;text-decoration:none}
  .of-chip-counter{right:16px;bottom:16px}
  .of-chip-visibility+.of-chip-counter{bottom:56px}
  body[data-zukan-app-experience] .of-record-info .of-meta{display:block;margin:7px 0 0;color:#55615A;font-size:13.5px;font-weight:600;line-height:1.5}
  body[data-zukan-app-experience] .of-record-info .of-meta p{display:block;margin:0;font-size:13.5px;line-height:1.5}
  body[data-zukan-app-experience] .of-record-info .of-meta p+p{margin-top:3px}
  body[data-zukan-app-experience] .of-record-info h1{margin:0;font-size:23px;font-weight:800;letter-spacing:-.01em;line-height:1.35}
  .of-title-row{display:flex;flex-wrap:wrap;align-items:flex-start;gap:8px 10px}
  .of-title-row h1{flex:1 1 0;min-width:0}
  .of-title-edit{flex:none}
  .of-title-edit[open]{flex:0 0 100%;order:3}
  .of-title-edit summary{width:36px;height:36px;min-height:36px;padding:0;justify-content:center;border:1.5px solid #DDE2DC;border-radius:50%;color:#143F2E}
  .of-title-edit summary svg{width:18px;height:18px;stroke:currentColor;fill:none;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
  .of-title-edit-text{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
  .of-record-info .of-actions{margin:14px 0 0}
  body[data-zukan-app-experience] .of-panel .of-photo-note{margin:18px 0 0;padding:0;border:0;background:none}
  .of-photo-note h2{margin:0 0 4px;font-size:13px;color:#55615A}
  .of-found{margin:26px 0 0}
  .of-found-head{display:flex;align-items:center;gap:12px}
  .of-found-head h2{flex:1;margin:0;font-size:17.5px;font-weight:800;letter-spacing:-.01em;line-height:1.3}
  .of-page a.of-found-link,.of-page a.of-found-link:visited{flex:none;display:inline-flex;align-items:center;min-height:0;padding:12px 0;margin:-12px 0;font-size:13px;font-weight:700;color:#143F2E;text-decoration:none}
  .of-found-list{margin:6px 0 0;padding:0;list-style:none}
  .of-found-list li{display:flex;align-items:center;gap:12px;padding:11px 0;border-bottom:1px solid #EDF0EA}
  .of-found-list li:last-child{border-bottom:0}
  .of-found-name{flex:1;min-width:0;font-size:15px;font-weight:600;line-height:1.5}
  .of-found-status{flex:none;display:inline-flex;align-items:center;min-height:24px;padding:2px 9px;border:1.5px solid #9AA59D;border-radius:999px;font-size:12px;font-weight:700;line-height:1.3;color:#55615A;background:#fff;white-space:nowrap}
  .of-found-status.is-confirmed{color:#146C43;border-color:#146C43;border-style:solid;font-weight:800}
  .of-found-status.is-proposed,.of-found-status.is-ai{color:#55615A;border-color:#9AA59D;border-style:solid}
  .of-found-status.is-unknown{color:#68746C;border-color:#9AA59D;border-style:dashed}
  .of-found-empty{margin:8px 0 0;font-size:14px;color:#55615A}
  body[data-zukan-app-experience] .of-panel .of-note[data-ai-feedback]{margin:26px 0 0;padding:17px 18px;border:0;border-radius:18px;background:#F7F7F3;background-image:none}
  .of-note[data-ai-feedback] .of-ai-note-text{margin:0;font-size:15px;line-height:1.85}
  .of-note[data-ai-feedback] .of-ai-note{margin:11px 0 0;font-size:12px;line-height:1.45;color:#68746C}
  .of-page .of-band{display:flex;align-items:flex-start;gap:10px;min-height:0;margin:22px 0 0;padding:14px 16px;border-radius:14px;background:#EFF4EC;color:#17211B;font-size:14px;font-weight:600;line-height:1.65;text-decoration:none}
  .of-page a.of-band:visited{color:#17211B}
  .of-band-icon,.of-band-chevron{flex:none;stroke:#146C43;fill:none;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
  .of-band-icon{width:22px;height:22px;margin-top:2px}
  .of-band-chevron{width:20px;height:20px;margin-top:3px;stroke:#55615A}
  .of-band-text{flex:1;min-width:0}
  .of-panel .of-environment{margin:34px 0 0;padding:0;border:0;background:none}
  .of-environment h2{margin:0 0 14px;font-size:17.5px;font-weight:800;letter-spacing:-.01em}
  .of-environment .of-chips{display:flex;flex-wrap:wrap;gap:8px;margin:0;padding:0;list-style:none}
  .of-environment .of-chips li{display:inline-flex;padding:7px 12px;border:1.5px solid #DDE2DC;border-radius:999px;background:#fff;font-size:13.5px;font-weight:600;color:#17211B}
  .of-environment .of-ai-note{margin:10px 0 0}
  .of-panel .of-capture{margin:28px 0 0}
  .of-panel .of-related{margin:34px 0 0;padding:0;border:0;background:none}
  .of-panel .of-related h2{margin:0 0 14px;font-size:17.5px;font-weight:800;letter-spacing:-.01em}
  .of-panel .of-related>div{display:flex;gap:12px;overflow-x:auto;padding-bottom:4px;scroll-snap-type:x proximity}
  .of-panel .of-related-card{display:block;flex:0 0 150px;min-height:0;overflow:visible;border:0;border-radius:0;background:none;scroll-snap-align:start}
  .of-panel .of-related-card img{display:block;width:150px;height:105px;border-radius:14px;object-fit:cover}
  .of-panel .of-related-card span{display:block;padding:0}
  .of-panel .of-related-card strong{display:block;margin-top:7px;font-size:12px;font-weight:600;line-height:1.4;color:#55615A}
  .of-panel .of-related-card small{display:block;margin-top:2px;font-size:13px;font-weight:700;color:#17211B}
  .of-panel .of-related-card.has-no-photo{padding:12px;border:1.5px solid #DDE2DC;border-radius:14px}
  .of-bottom-actions{margin:26px 0 0}
  .of-identify-link{margin:14px 0 0;text-align:center}
  .of-page .of-identify-link a,.of-page .of-identify-link a:visited{display:inline-flex;align-items:center;justify-content:center;min-height:44px;padding:0 16px;font-size:14px;font-weight:700;color:#143F2E;text-decoration:none;white-space:nowrap}
  .of-page a.of-cta,.of-page a.of-cta:visited,.of-page a.of-login-proposal,.of-page a.of-login-proposal:visited{display:flex;align-items:center;justify-content:center;min-height:52px;padding:15px;border-radius:14px;background:#143F2E;color:#fff;font-size:15.5px;font-weight:700;text-align:center;text-decoration:none}
  .of-settings-link{margin:14px 0 0;text-align:center}
  .of-title-edit{margin:-4px 0 8px}.of-page .of-title-edit a,.of-page .of-title-edit a:visited{display:inline-flex;align-items:center;min-height:44px;font-size:14px;font-weight:700;color:#143F2E;text-decoration:none}
  .of-page .of-settings-link a,.of-page .of-settings-link a:visited{display:inline-flex;align-items:center;font-size:14px;font-weight:700;color:#143F2E;text-decoration:none}
  .of-cta-note{margin:10px 0 0;font-size:12.5px;line-height:1.5;color:#68746C;text-align:center}
  .of-panel .of-reading,.of-panel .of-manage{margin:18px 0 0;padding:0;border:0;border-radius:0;background:none}
  .of-panel .of-reading[open],.of-panel .of-manage[open]{padding:16px;border:1px solid #DDE2DC;border-radius:14px;background:#fff}
  .of-reading>summary{display:flex;align-items:center;cursor:pointer;font-size:14px;font-weight:700;color:#143F2E}
  .of-reading.is-linked:not([open])>summary,.of-manage.is-linked:not([open])>summary{display:none}
  .of-reading-body>:first-child{margin-top:0}
  #of-reading,#manage{scroll-margin-top:88px}
  .of-ai-footer-note{margin:24px 0 0;font-size:12px;line-height:1.5;color:#68746C}
  .of-media-withheld{display:grid;place-items:center;min-height:min(52vh,420px);padding:28px 20px;background:#101713;color:#fff;text-align:center;font-size:15px;font-weight:700;line-height:1.7}
  .of-closing{margin:24px 0 0;padding-top:16px;border-top:1px solid var(--line);font-size:13.5px;color:var(--muted);text-align:center}
  .of-signup-band{display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:4px 14px;margin:12px 0 0;padding:8px 0 0;border-top:1px solid var(--line);color:var(--muted)}
  .of-signup-band p{margin:0;font-size:14.5px;font-weight:400}
  .of-signup-band a,.of-signup-band a:visited{display:inline-flex;align-items:center;min-height:44px;font-size:15px;font-weight:600;color:var(--green);text-decoration:underline;text-underline-offset:3px}
  .of-lang-foot{display:none}
  .of-media-switch{display:flex;gap:10px;margin:14px 0 0;padding:4px 3px;overflow-x:auto}
  .of-page a.of-thumb,.of-page a.of-thumb:visited{flex:none;display:block;width:64px;height:48px;min-height:48px;padding:0;overflow:hidden;border-radius:10px;background:var(--zukan-surface-subtle);color:var(--zukan-text-primary);opacity:.75;text-decoration:none;font-size:12px;font-weight:700}
  .of-thumb img{display:block;width:64px;height:48px;object-fit:cover}
  .of-thumb span{display:grid;place-items:center;height:100%}
  .of-page a.of-thumb[aria-current=true]{opacity:1;outline:2.5px solid var(--zukan-action-primary);outline-offset:2px}
  .of-fab-save{position:absolute;top:16px;right:60px;z-index:3}
  body[data-zukan-app-experience] .of-fab-save .of-saved-control{display:block}
  body[data-zukan-app-experience] .of-fab-save .zs-control{position:relative;display:flex;align-items:center;justify-content:center;width:37px;height:37px;min-width:0;min-height:0;padding:0;border:0;border-radius:50%;background:rgba(255,255,255,.95);color:#17211B;box-shadow:0 1px 5px rgba(9,18,12,.28)}
  body[data-zukan-app-experience] .of-fab-save .zs-control[aria-pressed="true"]{color:#146C43}
  .of-fab-save .zs-control::before{content:"";position:absolute;inset:-4px}
  .of-fab-save .zs-control svg{width:19px;height:19px}
  .of-fab-save .zs-control span{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
  .zs-status:empty{display:none}
  .of-status.zs-status:not(:empty){position:fixed;left:16px;right:16px;bottom:calc(96px + env(safe-area-inset-bottom,0px));z-index:80;margin:0;box-shadow:0 2px 10px rgba(9,18,12,.2)}
  body[data-zukan-app-experience] :is(.of-page,.of-header) a:not([class],[aria-current]):visited{color:var(--zukan-link)}
  body[data-zukan-app-experience] .of-page :is(a.of-related-card,a.of-action:not(.is-primary)):visited{color:var(--zukan-text-primary)}
  @media(min-width:900px){.of-page a.of-fab{display:none}body[data-zukan-app-experience] .of-record-info h1{font-size:28px}}
  @media(max-width:899px){
    body.of-has-hero .of-header,body.of-has-hero .zukan-app-header{display:none}
    body[data-zukan-app-experience] .of-layout{display:block}
    body[data-zukan-app-experience] .of-media-column{position:relative;top:auto;padding:0}
    body[data-zukan-app-experience] .of-media-stage{min-height:0;border-radius:0}
    body[data-zukan-app-experience] .of-media-slide{min-height:0;height:clamp(320px,52vw,460px)}
    body[data-zukan-app-experience] .of-media-slide a{min-height:0;height:100%}
    body[data-zukan-app-experience] .of-media-slide :is(img,video){width:100%;height:100%;max-height:none;object-fit:cover}
    body[data-zukan-app-experience] .of-panel{display:block;width:100%;max-width:680px;min-height:0;margin:0 auto;padding:0 20px 24px;border:0;background:transparent}
    body[data-zukan-app-experience] main.of-page .of-panel>*{margin-left:0;margin-right:0}
    body[data-zukan-app-experience] .of-record-info{padding:20px 0 0}
    body[data-zukan-app-experience]:not(.of-has-hero) .of-record-info{padding-top:20px}
    body[data-zukan-app-experience] .of-panel .of-reading[open],body[data-zukan-app-experience] .of-panel .of-manage[open]{position:static;inset:auto;z-index:auto;overflow:visible;margin:18px 0 0;padding:16px;border-radius:14px;background:#fff}
    body[data-zukan-app-experience] .of-manage[open]>summary{position:static;padding:0;border-bottom:0}
    .of-lang-foot{display:flex;flex-wrap:wrap;gap:4px;margin:8px 0 0}
    .of-lang-foot a{display:inline-flex;align-items:center;min-height:44px;padding:0 10px;font-size:13px;font-weight:700;text-decoration:none}
  }
`;

const INLINE_EDIT_STYLES = `
  .of-ie{min-width:0}
  .of-ie-form[hidden]{display:none}
  .of-ie-tap{appearance:none;display:block;width:100%;margin:0;padding:0;border:0;border-radius:6px;background:none;font:inherit;color:inherit;letter-spacing:inherit;text-align:left;cursor:pointer}
  .of-ie-pen{display:inline-block;flex:none;width:14px;height:14px;margin-left:6px;vertical-align:-1px;fill:none;stroke:#8a8f8a;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
  .of-ie-tap:hover .of-ie-text,.of-ie-tap:focus-visible .of-ie-text{text-decoration:underline dotted;text-decoration-color:#8a8f8a;text-decoration-thickness:1px;text-underline-offset:4px}
  .of-ie-form{display:flex;flex-wrap:wrap;align-items:center;gap:8px;flex:1 1 100%;min-width:0;margin:6px 0 8px;font-size:16px;font-weight:400;letter-spacing:0;line-height:1.5}
  .of-ie-form input,.of-ie-form select{flex:1 1 200px;min-width:0;min-height:44px;padding:8px 12px;border:1px solid #aebfb5;border-radius:10px;background:#fff;color:var(--ink);font:inherit;font-size:16px}
  .of-ie-actions{display:flex;align-items:center;gap:8px}
  .of-ie-save{min-height:44px;padding:0 20px;border:0;border-radius:10px;background:var(--green);color:var(--zukan-on-action-primary,#fff);font:inherit;font-size:15px;font-weight:800;cursor:pointer}
  .of-ie-cancel{min-height:44px;padding:0 12px;border:0;background:none;color:var(--muted);font:inherit;font-size:15px;font-weight:700;cursor:pointer}
  .of-ie.is-editing>:not(.of-ie-form){display:none!important}
  .of-ie-row{display:flex;flex:1;flex-wrap:wrap;align-items:center;gap:0 12px;min-width:0}
  .of-ie-row .of-found-name{flex:1;min-width:0}
  .of-ie-row .of-ie-tap{display:flex;align-items:center;min-height:44px}
  .of-found-list li[data-of-ie-row]{padding:0}
  .of-ie-meta{margin:3px 0 0}
  .of-ie-meta-line{display:flex;align-items:center;gap:8px;margin:0;color:#55615A;font-size:13.5px;font-weight:600;line-height:1.5}
  .of-ie-meta .of-ie-tap{display:inline-flex;align-items:center;width:auto;min-height:44px;font-weight:700}
  .of-ie-msg{flex:1 1 100%;margin:0;font-size:13px;color:var(--muted)}
  .of-ie-msg.is-error{color:#b42318;font-weight:700}
  .of-ie-save:disabled{opacity:.45;cursor:default}
  .of-ie-reset{min-height:44px;padding:0 8px;border:0;background:none;color:var(--muted);font:inherit;font-size:13px;text-decoration:underline;cursor:pointer}
  .of-ie-saved{display:block;margin:2px 0;font-size:13px;font-weight:700;color:var(--green)}
  .of-ie-bar{flex:1 1 100%;height:4px;border-radius:999px;background:#dde2dc;overflow:hidden;margin-top:2px}
  .of-ie-bar span{display:block;width:40%;height:100%;border-radius:999px;background:var(--green);animation:of-ie-slide 1.1s ease-in-out infinite}
  @keyframes of-ie-slide{0%{transform:translateX(-110%)}100%{transform:translateX(260%)}}
  .of-ie-meta-date .of-ie-tap{display:inline-block;width:auto;min-height:0;padding:10px 0;margin:-10px 0}
  .of-env-fields{display:grid;gap:2px}
  .of-env-row{display:flex;align-items:center;gap:10px;min-height:44px}
  .of-env-label{flex:0 0 112px;color:var(--muted);font-size:14px}
  .of-env-row .of-ie-tap{display:inline-flex;align-items:center;min-height:44px}
  .of-ie-capture .of-ie-tap{display:inline-flex;align-items:center;min-height:44px;font-weight:750}
  .of-place-edit .of-ie-tap{display:flex;width:100%;align-items:center;min-height:44px;font-weight:750}.of-place-edit .of-ie-text{min-width:0}
  .of-place-picker{display:grid;gap:8px;margin-top:8px}
  .of-place-current{min-height:44px;padding:0 14px;border:1px solid var(--line);border-radius:10px;background:#fff;color:var(--ink);font:inherit;font-weight:700;cursor:pointer;justify-self:start}
  .of-place-search{display:grid;gap:4px;font-size:14px;color:var(--muted)}
  .of-place-search input{min-height:44px;padding:8px 12px;border:1px solid #aebfb5;border-radius:10px;background:#fff;color:var(--ink);font:inherit}
  .of-place-results{display:grid;gap:6px;margin:0;padding:0;list-style:none}
  .of-place-results button{width:100%;min-height:44px;padding:8px 12px;border:1px solid var(--line);border-radius:10px;background:#fff;color:var(--ink);font:inherit;font-weight:700;text-align:left;cursor:pointer}
  .of-place-status{margin:0;font-size:13px;color:var(--muted)}
  .of-ie-note .of-ie-tap{min-height:44px}
  .of-ie-note .of-ie-text{white-space:pre-wrap}
  .of-ie-placeholder{color:var(--muted)}
  .of-ie-chips{display:inline-flex;flex-wrap:wrap;gap:8px;vertical-align:middle}
  .of-ie-chip{display:inline-flex;padding:7px 12px;border:1.5px solid #DDE2DC;border-radius:999px;background:#fff;font-size:13.5px;font-weight:600;color:#17211B}
  .of-ie-place .of-ie-tap{display:flex;align-items:center}
  .of-ie-fields{display:grid;gap:14px;flex:1 1 100%}
  .of-ie-field{display:grid;gap:4px;font-size:13px;font-weight:700;color:var(--muted)}
  .of-ie-field select{width:100%}
  .of-ie-group{display:block;min-width:0;margin:0;padding:0;border:0}
  .of-ie-group legend{padding:0;margin:0 0 6px;font-size:13px;font-weight:700;color:var(--muted)}
  .of-ie-opts{display:flex;flex-wrap:wrap;gap:8px}
  .of-ie-opt{position:relative;display:inline-flex}
  .of-ie-form .of-ie-opt input{position:absolute;inset:0;flex:none;width:100%;height:100%;min-height:0;margin:0;padding:0;border:0;opacity:0;cursor:pointer}
  .of-ie-opt span{display:inline-flex;align-items:center;min-height:44px;padding:0 14px;border:1.5px solid #DDE2DC;border-radius:999px;background:var(--paper);font-size:14px;font-weight:600;color:var(--ink)}
  .of-ie-opt input:checked+span{border-color:var(--green);background:var(--soft);font-weight:800}
  .of-ie-opt input:checked+span::before{content:"✓";margin-right:6px;font-weight:900;color:var(--green)}
  .of-ie-opt input:focus-visible+span{outline:3px solid var(--focus);outline-offset:2px}
`;

const INLINE_EDIT_SCRIPT = `
  function ieCheck(f){var s=f.querySelector('.of-ie-save');if(!s)return;var ok=true,c=f.querySelectorAll('[required]');for(var q=0;q<c.length;q++){if(!String(c[q].value||'').trim())ok=false;}s.disabled=!ok;}
  function ieBusy(f,on){var bar=f.querySelector('.of-ie-bar');if(on){if(!bar){bar=document.createElement('div');bar.className='of-ie-bar';bar.setAttribute('role','progressbar');bar.setAttribute('aria-label','処理中');bar.innerHTML='<span></span>';f.appendChild(bar);}}else if(bar){bar.parentNode.removeChild(bar);}}
  function ieJson(f,w){var k=f.getAttribute('data-of-ie-json'),m=f.querySelector('.of-ie-msg'),b=f.querySelector('.of-ie-save'),body;
    function say(t,bad){if(!m)return;m.textContent=t;m.hidden=false;m.className='of-ie-msg'+(bad?' is-error':'');}
    if(k==='note'){body={field:'note',nextValue:String(f.elements.nextValue.value||'').trim()};if(!body.nextValue){say('メモを入れてください。',1);return;}}
    else if(k==='observed-at'){var s=String(f.elements.observedAtLocal.value||'');if(s.length===16)s+=':00';var d=new Date(s+'+09:00');if(!s||isNaN(d.getTime())){say('日時を入れてください。',1);return;}body={observedAt:d.toISOString()};}
    else if(k==='environment-field'){var fn=f.getAttribute('data-of-ie-field')||'';var sel=f.querySelector('select[name="'+fn+'"]');if(sel){body={field:fn,value:sel.value};}else{var g=f.querySelector('[data-of-ie-group]');var ck=g?g.querySelectorAll('input:checked'):[],ar=[];for(var z2=0;z2<ck.length;z2++)ar.push(ck[z2].value);body={field:fn,value:g&&g.getAttribute('data-of-ie-pick')==='many'?(ar.length?ar:['unknown']):(ar.length?ar[0]:'unknown')};}}
    else{var vals={},gs=f.querySelectorAll('[data-of-ie-group]'),sel=f.querySelectorAll('select[name]');for(var q=0;q<gs.length;q++){var ck=gs[q].querySelectorAll('input:checked'),ar=[];for(var z=0;z<ck.length;z++)ar.push(ck[z].value);vals[gs[q].getAttribute('data-of-ie-group')]=gs[q].getAttribute('data-of-ie-pick')==='many'?(ar.length?ar:['unknown']):(ar.length?ar[0]:'unknown');}for(q=0;q<sel.length;q++)vals[sel[q].name]=sel[q].value;body={values:vals};}
    if(b)b.disabled=true;say('保存しています…',0);ieBusy(f,true);
    fetch(f.getAttribute('action')||'',{method:'POST',headers:{'content-type':'application/json',accept:'application/json'},credentials:'same-origin',body:JSON.stringify(body)}).then(function(r){return r.json().catch(function(){return {};}).then(function(p){if(!r.ok||!p||!p.ok){var er=p&&p.error?String(p.error):'';throw new Error(r.status===401?'ログインが必要です。':r.status===403?'この記録の持ち主だけが変えられます。':er==='invalid_observed_at'?'この日時は保存できません。未来の日時は選べません。':er==='occurrence_location_required'?'位置の情報がない記録では保存できません。':'保存できませんでした。もう一度ためしてください。');}try{sessionStorage.setItem('of-ie-return',w.getAttribute('data-of-ie')||'');sessionStorage.setItem('of-ie-saved','1');}catch(x){}location.reload();});}).catch(function(err){if(b)b.disabled=false;ieBusy(f,false);say(err&&err.message?err.message:'保存できませんでした。',1);});}
  document.addEventListener('input',function(e){var f=e.target&&e.target.closest?e.target.closest('.of-ie-form'):null;if(f)ieCheck(f);});
  document.addEventListener('change',function(e){var t=e.target;if(!t||!t.matches||!t.matches('.of-ie-opt input[type=checkbox]')||!t.checked)return;var g=t.closest('[data-of-ie-group]');if(!g)return;var all=g.querySelectorAll('input[type=checkbox]');for(var i=0;i<all.length;i++){if(all[i]!==t&&(t.hasAttribute('data-of-ie-excl')||all[i].hasAttribute('data-of-ie-excl')))all[i].checked=false;}});
  function ieSet(w,on){var f=w.querySelector('.of-ie-form'),t=w.querySelector('[data-of-ie-open]');if(!f)return;f.hidden=!on;w.classList.toggle('is-editing',on);if(t)t.setAttribute('aria-expanded',on?'true':'false');if(on){var i=f.querySelector('input:not([type=hidden]),select,textarea');ieCheck(f);if(i){i.focus();if(i.tagName!=='SELECT'&&i.type!=='radio'&&i.type!=='checkbox'&&i.select)i.select();}}else if(t)t.focus();}
  document.addEventListener('click',function(e){var t=e.target&&e.target.closest?e.target.closest('[data-of-ie-open],[data-of-ie-cancel]'):null;if(!t)return;var w=t.closest('[data-of-ie]');if(!w)return;e.preventDefault();ieSet(w,t.hasAttribute('data-of-ie-open'));});
  document.addEventListener('keydown',function(e){if(e.key!=='Escape')return;var w=e.target&&e.target.closest?e.target.closest('[data-of-ie]'):null;if(w&&w.classList.contains('is-editing')){e.preventDefault();ieSet(w,false);}});
  document.addEventListener('submit',function(e){var w=e.target&&e.target.closest?e.target.closest('[data-of-ie]'):null;if(!w)return;if(e.target.hasAttribute&&e.target.hasAttribute('data-of-ie-json')){e.preventDefault();ieJson(e.target,w);return;}try{sessionStorage.setItem('of-ie-return',w.getAttribute('data-of-ie')||'');}catch(x){}var f=e.target,s=f.querySelector?f.querySelector('.of-ie-save'):null,c=f.querySelector?f.querySelector('[data-of-ie-cancel]'):null;if(s){s.disabled=true;s.textContent='保存しています…';}if(c)c.disabled=true;ieBusy(f,true);});
  try{var rk=sessionStorage.getItem('of-ie-return');if(rk){sessionStorage.removeItem('of-ie-return');var rt=document.querySelector('[data-of-ie="'+rk+'"]');if(rt){rt.scrollIntoView({block:'center'});if(sessionStorage.getItem('of-ie-saved')){sessionStorage.removeItem('of-ie-saved');var sp=document.createElement('span');sp.className='of-ie-saved';sp.setAttribute('role','status');sp.textContent='保存しました';rt.appendChild(sp);setTimeout(function(){if(sp.parentNode)sp.parentNode.removeChild(sp);},3500);}}}}catch(x){}`;

function renderPendingPhotosScript(owner: boolean): string {
  if (!owner) return "";
  return `<script>(function(){
  var el = document.querySelector("[data-pending-photos]");
  if (!el || !("indexedDB" in window)) return;
  var recordId = el.getAttribute("data-pending-photos") || "";
  var template = el.getAttribute("data-pending-template") || "";
  if (!recordId || !template) return;
  var request;
  try { request = indexedDB.open("ikimon-record-draft", 1); } catch (error) { return; }
  request.onupgradeneeded = function(){
    var db = request.result;
    if (!db.objectStoreNames.contains("drafts")) db.createObjectStore("drafts");
  };
  request.onerror = function(){};
  request.onsuccess = function(){
    var db = request.result;
    if (!db.objectStoreNames.contains("drafts")) { db.close(); return; }
    var getAll;
    try { getAll = db.transaction("drafts", "readonly").objectStore("drafts").getAll(); }
    catch (error) { db.close(); return; }
    getAll.onerror = function(){ db.close(); };
    getAll.onsuccess = function(){
      var drafts = Array.isArray(getAll.result) ? getAll.result : [];
      for (var i = 0; i < drafts.length; i++) {
        var draft = drafts[i];
        if (!draft || !Array.isArray(draft.files) || draft.files.length === 0) continue;
        if (draft.retryDetailId === recordId || draft.retryVisitId === recordId) {
          el.textContent = template.replace("{n}", String(draft.files.length));
          el.hidden = false;
          break;
        }
      }
      db.close();
    };
  };
})();</script>`;
}

function renderNoLocationScript(visitId: string): string {
  return `<script>(()=>{const root=document.querySelector("[data-of-no-location]");if(!root)return;const visitId=${JSON.stringify(visitId)};const status=root.querySelector("[data-of-place-status]");const say=(m)=>{if(status)status.textContent=m;};const post=async(lat,lng)=>{say("場所を入れています。");try{const res=await fetch("/api/v1/occurrences/"+encodeURIComponent(visitId)+"/location",{method:"POST",headers:{"content-type":"application/json"},credentials:"same-origin",body:JSON.stringify({latitude:lat,longitude:lng})});if(!res.ok)throw new Error("failed");location.reload();}catch{say("場所を入れられませんでした。もう一度試してください。");}};const pick=root.querySelector("[data-of-pick-place]");if(pick)pick.addEventListener("click",()=>{const p=root.querySelector("[data-of-place-picker]");if(p)p.hidden=!p.hidden;});const cur=root.querySelector("[data-of-use-current]");if(cur)cur.addEventListener("click",()=>{if(!navigator.geolocation){say("この端末では現在地が使えません。");return;}say("現在地を取っています。");navigator.geolocation.getCurrentPosition((pos)=>{void post(pos.coords.latitude,pos.coords.longitude);},()=>{say("現在地が取れませんでした。");},{timeout:10000});});const q=root.querySelector("[data-of-place-q]");const list=root.querySelector("[data-of-place-results]");let timer=null;if(q&&list){q.addEventListener("input",()=>{if(timer)clearTimeout(timer);timer=setTimeout(async()=>{const word=q.value.trim();list.innerHTML="";if(!word)return;try{const res=await fetch("/api/v1/record/places/nearby?q="+encodeURIComponent(word),{credentials:"same-origin"});const data=await res.json();(data.places||[]).forEach((place)=>{if(typeof place.centerLat!=="number"||typeof place.centerLng!=="number")return;const li=document.createElement("li");const b=document.createElement("button");b.type="button";b.textContent=place.name+(place.localityLabel?"（"+place.localityLabel+"）":"");b.addEventListener("click",()=>{void post(place.centerLat,place.centerLng);});li.appendChild(b);list.appendChild(li);});if(!list.children.length)say("見つかりませんでした。");}catch{say("探せませんでした。");}},350);});}})();</script>`;
}

function renderRecordPageScript(panels = false, inlineEdit = false): string {
  return `<script data-of-page-script>
(function(){
  function reveal(id){var el=document.getElementById(id);if(!el)return false;for(var n=el;n;n=n.parentElement){if(n.tagName==='DETAILS')n.open=true;}el.scrollIntoView({block:'start',behavior:'smooth'});return true;}
  document.addEventListener('click',function(e){var a=e.target&&e.target.closest?e.target.closest('[data-of-open]'):null;if(!a)return;if(reveal(a.getAttribute('data-of-open')))e.preventDefault();});
  document.addEventListener('click',function(e){var a=e.target&&e.target.closest?e.target.closest('[data-of-share]'):null;if(!a||!navigator.share)return;e.preventDefault();navigator.share({title:a.getAttribute('data-share-title')||'',url:a.getAttribute('data-share-url')||location.href}).catch(function(){});});
  var g=document.querySelector('.of-media-gallery'),c=document.querySelector('[data-of-counter]'),th=document.querySelectorAll('[data-of-thumb]');
  if(g&&th.length){
    var mark=function(i){for(var k=0;k<th.length;k++){if(k===i)th[k].setAttribute('aria-current','true');else th[k].removeAttribute('aria-current');}${panels ? "var pn=document.querySelectorAll('[data-of-media-panel]');for(var q=0;q<pn.length;q++){pn[q].hidden=Number(pn[q].getAttribute('data-of-media-panel'))!==i;}" : ""}};
    g.addEventListener('scroll',function(){mark(Math.round(g.scrollLeft/Math.max(1,g.clientWidth)));},{passive:true});
    for(var j=0;j<th.length;j++){(function(a,i){a.addEventListener('click',function(e){e.preventDefault();g.scrollTo({left:i*g.clientWidth,behavior:'smooth'});});})(th[j],j);}
  }
  if(g&&c){var t=c.getAttribute('data-template')||'';g.addEventListener('scroll',function(){var i=Math.round(g.scrollLeft/Math.max(1,g.clientWidth))+1;c.textContent=t.replace('{n}',String(i));},{passive:true});}
  if(location.hash.length>1){var h=document.getElementById(decodeURIComponent(location.hash.slice(1)));for(var n=h;n;n=n.parentElement){if(n.tagName==='DETAILS')n.open=true;}}
  document.querySelectorAll('form.of-replace-row').forEach(function(f){f.addEventListener('submit',function(){var b=f.querySelector('button[type="submit"]');if(b){b.disabled=true;var l=f.getAttribute('data-replacing-label');if(l)b.textContent=l;}});});${inlineEdit ? INLINE_EDIT_SCRIPT : ""}
})();
</script>`;
}

export function renderObservationFirstRecordDetailHtml(
  detail: ObservationFirstRecordDetail,
  presentation: ObservationFirstRecordPresentation,
): string {
  const lang = presentation.lang ?? "ja";
  const copy = observationFirstRecordDetailCopy(lang);
  const hiddenSpecies = Boolean(presentation.hiddenSpecies);
  const originalMedia = safeMedia(presentation.media);
  const audioOnly = !originalMedia.some((item) => item.mediaKind === "photo" || item.mediaKind === "video")
    && originalMedia.some((item) => item.mediaKind === "audio");
  const media = hiddenSpecies ? [] : originalMedia;
  const signboard = isSignboardRecord(detail, presentation);
  const customTitle = presentation.customTitle?.trim() || null;
  const action = `/api/v1/records/${encodeURIComponent(detail.recordId)}/observation-actions`;
  const ie: InlineEditCtx | null = presentation.inlineEdit && detail.owner && lang === "ja" ? { action, lang, nonce: presentation.actionNonce, recordId: detail.recordId, correction: Boolean(presentation.inlineEditCorrection), observedAtIso: presentation.observedAtIso ?? null, envEdit: presentation.inlineEditEnvironment ?? null } : null;
  const recordPageSections = presentation.recordPage && media.length > 0
    ? buildRecordPageSections({ reading: presentation.recordPage.reading, media, protectedRecord: presentation.recordPage.protectedRecord }).media
    : null;
  const whyContext: WhyContext | null = recordPageSections
    ? {
        sectionObservationIds: new Set(recordPageSections.flatMap((section) => section.found).flatMap((item) => item.kind === "organism" && item.observationId ? [item.observationId] : [])),
        fallbackShown: recordPageSections.some((section) => !section.fromReading || section.found.length === 0),
      }
    : null;
  const summary: ObservationSummary = hiddenSpecies
    ? { rows: [{ name: copy.subjectTypes.unknown_subject, label: copy.statusUnknown, tone: "unknown" }], reading: "" }
    : renderObservationSummary(detail, { ...presentation, lang }, action, copy, whyContext);
  const whyNextPhoto = presentation.aiNextPhoto ? conciseNextPhotoItem(presentation.aiNextPhoto) : null;
  const whyOf = (item: RecordPageFoundItem): RowWhy | null => {
    if (!item.observationId) return null;
    const card = detail.observations.find((candidate) => candidate.state === "active" && candidate.observationId === item.observationId);
    return card ? whyForCard(card, item.rank, lang, presentation.aiPersonPrimaryNames, whyNextPhoto) : null;
  };
  const scene = hiddenSpecies ? { rows: [] as FoundRow[], stateMessage: null, state: null } : sceneFoundRows({ ...presentation, lang }, copy, signboard);
  const normalTitle = customTitle
    ? customTitle
    : signboard
      ? resolveSignboardTitle(detail, presentation, copy, lang)
      : presentation.titleIsFallback || forbiddenEmptyCopy.test(presentation.title)
        ? (nonBiotaFallbackTitle(presentation.recordClass, lang) ?? fallbackRecordTitle([...summary.rows, ...scene.rows], presentation.observedLabel, lang, copy))
        : lang === "ja" && !/記録$/u.test(presentation.title) ? `${presentation.title}の記録` : presentation.title;
  const title = hiddenSpecies ? copy.hiddenSpeciesLabel : normalTitle;
  const canonicalUrl = presentation.canonicalUrl ?? `${PRODUCTION_PUBLIC_ORIGIN}/${lang}/observations/${encodeURIComponent(detail.recordId)}`;
  const shareUrl = presentation.shareUrl ?? canonicalUrl;
  const prefix = langPrefix(lang);
  const cleanStatus = presentation.processingMessage && !forbiddenEmptyCopy.test(presentation.processingMessage) ? presentation.processingMessage : null;
  const processingStatusPanel = presentation.processingStatusPanel?.trim() ?? "";
  const duplicateNotice = detail.owner && presentation.mediaDedup && presentation.mediaDedup.excludedPhotoCount > 0
    ? copy.similarPhotosHidden.replace("{count}", String(presentation.mediaDedup.excludedPhotoCount))
    : null;
  const languageLinks = (["ja", "en", "es", "pt-br"] as const).map((item) => `<a href="${escapeHtml(recordsDiscoveryDetailHref(detail.recordId, item, presentation.recordsDiscoveryContext ?? null))}" lang="${escapeHtml(item)}"${item === lang ? ' aria-current="page"' : ""}>${escapeHtml(item === "ja" ? "JP" : item === "pt-br" ? "PT" : item.toUpperCase())}</a>`).join("");
  const menu = `<details class="of-menu"><summary aria-label="${escapeHtml(copy.menu)}"><span aria-hidden="true">•••</span></summary><nav aria-label="${escapeHtml(copy.menu)}"><a href="${prefix}/">${escapeHtml(copy.home)}</a><a href="${escapeHtml(recordsDiscoveryListHref(lang, presentation.recordsDiscoveryContext ?? null))}">${escapeHtml(copy.records)}</a>${detail.owner && lang === "ja" ? `<a href="${prefix}/library/link/share?observation=${encodeURIComponent(detail.recordId)}" data-owner-share-link>共有リンクを作る</a>` : ""}<div aria-label="${escapeHtml(copy.language)}">${languageLinks}</div></nav></details>`;
  const hasPhotos = media.some((item) => item.mediaKind === "photo");
  const mailto = `mailto:?subject=${encodeURIComponent(title)}&body=${encodeURIComponent(shareUrl)}`;
  const publicLocation = hiddenSpecies ? copy.exactLocationPrivate : (presentation.publicLocationLabel ?? detail.privacy.publicLocationLabel);
  const locationProtection = hiddenSpecies ? copy.exactLocationPrivate : (presentation.locationProtectionLabel?.trim()
    || (detail.visibility === "public" ? copy.locationBlurred : copy.exactLocationPrivate));
  const shareIcon = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15V4"/><path d="m8 8 4-4 4 4"/><path d="M5 12v7a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-7"/></svg>`;
  const lockIcon = `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>`;
  const showSavedFab = !detail.owner && media.length > 0 && Boolean(presentation.savedControlHtml);
  const savedFab = showSavedFab ? `<div class="of-fab-save">${presentation.savedControlHtml}</div>` : "";
  const heroOverlay = media.length > 0
    ? `<a class="of-fab of-fab-back" href="${escapeHtml(recordsDiscoveryListHref(lang, presentation.recordsDiscoveryContext ?? null))}" aria-label="${escapeHtml(copy.back)}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 6-6 6 6 6"/></svg></a><a class="of-fab of-fab-share" href="${escapeHtml(mailto)}" data-of-share data-share-url="${escapeHtml(shareUrl)}" data-share-title="${escapeHtml(title)}" aria-label="${escapeHtml(copy.share)}">${shareIcon}</a>${savedFab}<span class="of-chip of-chip-blur" data-location-blur>${lockIcon}${escapeHtml(locationProtection)}</span>${detail.owner ? `<a class="of-chip of-chip-visibility" data-owner-visibility href="#of-manage-body" data-of-open="manage">${escapeHtml(copy.visibility[detail.visibility])}</a>` : `<span class="of-chip of-chip-visibility" data-record-visibility>${escapeHtml(copy.visibility[detail.visibility])}</span>`}${media.length > 1 ? `<span class="of-chip of-chip-counter" data-of-counter data-template="${escapeHtml(copy.photoCounter.replace("{total}", String(media.length)))}">${escapeHtml(copy.photoCounter.replace("{n}", "1").replace("{total}", String(media.length)))}</span>` : ""}`
    : "";

  const withheldNotice = audioOnly ? copy.audioWithheldSpecies : copy.photoWithheldSpecies;
  const mediaStage = hiddenSpecies
    ? `<section class="of-media-withheld" data-media-withheld-species="1"><p>${escapeHtml(withheldNotice)}</p></section>`
    : renderRecordMedia(media, title, copy, heroOverlay);
  const photoLightbox = renderPhotoLightbox(hasPhotos, copy, detail.owner, lang);
  const photoLightboxScript = renderPhotoLightboxScript(hasPhotos);
  const aiFeedback = hiddenSpecies ? "" : renderAiFeedback(detail, presentation, copy, Boolean(recordPageSections?.some((section) => section.found.some((item) => item.kind === "feature"))));
  const environment = hiddenSpecies ? "" : (recordPageSections ? renderPerMediaPlace(recordPageSections, presentation.environment, copy, ie) : renderEnvironment(presentation.environment, copy, ie));
  const resetTitleForm = customTitle
    ? `<form method="post" action="${escapeHtml(action)}">${hidden("action", "reset_title")}${hidden("return_lang", lang)}${hidden("operation_id", `${presentation.actionNonce}-title-reset`)}<button type="submit" class="is-secondary">${escapeHtml(copy.resetTitle)}</button></form>`
    : "";
  const titleSection = detail.owner
    ? `<section data-title-edit><h3>${escapeHtml(copy.editTitle)}</h3><form method="post" action="${escapeHtml(action)}">${hidden("action", "set_title")}${hidden("return_lang", lang)}${hidden("operation_id", `${presentation.actionNonce}-title`)}<label><span class="of-title-edit-text">${escapeHtml(copy.editTitle)}</span><input name="title" value="${escapeHtml(title)}" maxlength="120" required></label><button type="submit">${escapeHtml(copy.saveTitle)}</button></form>${resetTitleForm}</section>`
    : "";
  const visibilityEdit = ie
    ? renderInlineEdit(ie, {
        key: "visibility",
        id: "ie-visibility",
        label: "公開範囲",
        display: escapeHtml(copy.visibility[detail.visibility]),
        op: "set_visibility",
        hiddenFields: hidden("operation_id", `${presentation.actionNonce}-ie-visibility-${detail.visibility}`),
        control: `<select name="visibility" aria-label="公開範囲">${selectOptions({ public: copy.visibility.public, private: copy.visibility.private }, detail.visibility === "public" ? "public" : "private")}</select>`,
        wrap: (tap) => `<p class="of-ie-meta-line"><span class="of-ie-meta-label">公開範囲</span>${tap}</p>`,
        className: "of-ie-meta",
      })
    : "";
  const titleBlock = ie
    ? renderInlineEdit(ie, {
        key: "title",
        id: "ie-title",
        label: "題名",
        display: escapeHtml(title),
        op: "set_title",
        hiddenFields: hidden("operation_id", `${presentation.actionNonce}-ie-title`),
        control: `<input name="title" value="${escapeHtml(title)}" maxlength="120" required autocomplete="off" aria-label="題名">`,
        wrap: (tap) => `<h1>${tap}</h1>`,
        className: "of-ie-title",
        extraActions: customTitle ? `<button type="submit" form="ie-title-reset" formnovalidate class="of-ie-reset">${escapeHtml(copy.resetTitle)}</button>` : "",
        extraForms: customTitle ? `<form id="ie-title-reset" method="post" action="${escapeHtml(action)}">${hidden("action", "reset_title")}${hidden("return_lang", lang)}${hidden("operation_id", `${presentation.actionNonce}-ie-title-reset`)}</form>` : "",
      })
    : `<h1>${escapeHtml(title)}</h1>${titleSection ? `<p class="of-title-edit"><a href="#of-manage-body" data-of-open="manage">${escapeHtml(copy.editTitle)}</a></p>` : ""}`;
  const comparison = hiddenSpecies ? "" : renderComparison(presentation.comparison, lang, copy);
  const noteText = hiddenSpecies ? "" : presentation.note?.trim() ?? "";
  const note = hiddenSpecies ? "" : ie?.correction
    ? `<section class="of-note of-photo-note" aria-labelledby="of-note-title"><h2 id="of-note-title">${escapeHtml(copy.note)}</h2>${renderInlineEdit(ie, {
        key: "note",
        label: "メモ",
        display: noteText ? escapeHtml(noteText) : `<span class="of-ie-placeholder">メモを追加</span>`,
        json: { url: `/api/v1/observations/${encodeURIComponent(detail.recordId)}/corrections`, kind: "note" },
        control: `<textarea name="nextValue" rows="4" maxlength="1000" required aria-label="メモ">${escapeHtml(noteText)}</textarea>`,
        wrap: (tap) => `<p>${tap}</p>`,
        className: "of-ie-note",
      })}</section>`
    : presentation.note?.trim() ? `<section class="of-note of-photo-note" aria-labelledby="of-note-title"><h2 id="of-note-title">${escapeHtml(copy.note)}</h2><p>${escapeHtml(presentation.note.trim())}</p></section>` : "";
  const publicationReturn = hiddenSpecies ? "" : renderOwnerPublicationReturn(detail, { ...presentation, lang }, copy);
  const management = hiddenSpecies ? "" : renderOwnerManagement(detail, { ...presentation, lang }, media, action, copy, ie ? "" : titleSection);
  const capture = renderCaptureInfo(detail, hiddenSpecies ? { ...presentation, publicLocationLabel: copy.exactLocationPrivate } : presentation, media, copy, ie, audioOnly);
  const related = hiddenSpecies ? "" : renderRelated(presentation.related, lang, copy);
  const observedLabel = presentation.observedLabel.trim() || (lang === "ja" ? "日時不明" : lang === "es" ? "Fecha desconocida" : lang === "pt-br" ? "Data desconhecida" : "Date unknown");
  const readingHasNames = summary.reading !== "";
  const readingTarget = readingHasNames ? "of-reading" : detail.owner && management ? "manage" : null;
  const canEditNames = !signboard && readingTarget !== null
    && (detail.owner || (Boolean(presentation.viewerAuthenticated) && detail.proposalPolicy.identification && readingHasNames));
  const openLink = (className: string, label: string): string => readingTarget
    ? `<a class="${className}" href="#${readingTarget === "manage" ? "of-manage-body" : "of-reading-body"}" data-of-open="${readingTarget}">${escapeHtml(label)}</a>`
    : "";
  const foundLink = canEditNames ? openLink("of-found-link", detail.owner ? copy.fixName : copy.proposeName) : "";
  const identifiedName = !hiddenSpecies && !signboard && !presentation.titleIsFallback && summary.rows.length === 0 && !forbiddenEmptyCopy.test(presentation.title) && presentation.title !== copy.natureRecord
    ? publicSubjectName(presentation.title)
    : null;
  const readerModesEnabled = Boolean(presentation.recordReaderModes && lang === "ja" && !signboard && !hiddenSpecies);
  const confirmedSummaryName = summary.rows.find((row) => row.tone === "confirmed")?.name ?? (presentation.titleStatus !== "proposed" ? identifiedName : null);
  const coarseAiAssessment = hiddenSpecies ? null : resolveCoarseAiAssessment(detail, presentation, confirmedSummaryName, signboard);
  const aiCoarseBlock = renderAiCoarseAssessment(coarseAiAssessment, lang);
  const readerModesGroup = resolveRecordReaderGroup({ taxonName: confirmedSummaryName });
  const readerModesHtml = renderRecordReaderModesHtml({
    enabled: readerModesEnabled,
    group: readerModesGroup,
    speciesHeading: confirmedSummaryName,
    guideText: presentation.observationGuide ?? null,
    aiNote: copy.aiGeneratedNote,
  });
  const speciesLayerActive = Boolean(presentation.speciesReaderLayer && lang === "ja" && !signboard && !hiddenSpecies);
  const speciesReaderLayerHtml = renderSpeciesReaderLayerHtml({
    enabled: speciesLayerActive,
    layer: presentation.speciesReaderLayer,
  });
  const speciesLayerToggleScript = speciesLayerActive
    ? `<script>(()=>{document.querySelectorAll('[data-species-reader-layer]').forEach((root)=>{const tabs=[...root.querySelectorAll('[data-reader-mode-tab]')];const panels=[...root.querySelectorAll('[data-reader-mode-panel]')];const setMode=(next)=>{tabs.forEach((tab)=>{const active=tab.getAttribute('data-reader-mode-tab')===next;tab.classList.toggle('is-active',active);tab.setAttribute('aria-selected',active?'true':'false');});panels.forEach((panel)=>{panel.hidden=panel.getAttribute('data-reader-mode-panel')!==next;});};tabs.forEach((tab)=>tab.addEventListener('click',()=>setMode(tab.getAttribute('data-reader-mode-tab')||'child')));});})();</script>`
    : "";
  const readerModesScript = renderRecordReaderModesScript(readerModesEnabled) + speciesLayerToggleScript;
  const identifiedRows: FoundRow[] = identifiedName
    ? [presentation.titleStatus === "proposed"
        ? { name: identifiedName, label: copy.statusProposed, tone: "proposed" }
        : { name: identifiedName, label: copy.statusConfirmed, tone: "confirmed" }]
    : [];
  const recordFound = renderFoundSection(identifiedRows.length > 0 ? { ...summary, rows: identifiedRows } : summary, scene, copy, foundLink, ie);
  const found = recordPageSections ? renderPerMediaFound(recordPageSections, recordFound, copy, foundLink, whyOf, ie) : recordFound;
  const loginHref = `${langPrefix(lang)}/login?redirect=${encodeURIComponent(recordsDiscoveryDetailHref(detail.recordId, lang, presentation.recordsDiscoveryContext ?? null))}`;
  const actionsBlock = hiddenSpecies ? "" : detail.owner
    ? (canEditNames || management
        ? `<div class="of-bottom-actions">${canEditNames ? openLink("of-cta", copy.editReading) : ""}${management ? `<p class="of-settings-link"><a href="#of-manage-body" data-of-open="manage">${escapeHtml(copy.recordSettings)}</a></p>` : ""}</div>`
        : "")
    : presentation.viewerAuthenticated
      ? (canEditNames ? `<div class="of-bottom-actions">${openLink("of-cta", copy.suggestReading)}</div>` : "")
      : `<div class="of-bottom-actions"><a class="of-login-proposal" href="${escapeHtml(loginHref)}">${escapeHtml(copy.loginCta)}</a><p class="of-cta-note">${escapeHtml(copy.loginCtaNote)}</p></div>`;
  const identifyLinkBlock = !hiddenSpecies && (detail.owner || presentation.viewerAuthenticated)
    ? `<p class="of-identify-link"><a href="${escapeHtml(`${langPrefix(lang)}/identify`)}" data-of-link="identify">${lang === "ja" ? "同定ページへ" : "Go to identification"}</a></p>`
    : "";
  const deleteEntry = detail.owner && lang === "ja"
    ? `<div class="of-delete-entry"><button type="button" class="of-delete-open" data-of-delete-open>この記録を消す</button></div><div class="of-delete-dialog" data-of-delete-dialog hidden><div class="of-delete-card" role="alertdialog" aria-modal="true" aria-labelledby="of-delete-title" aria-describedby="of-delete-desc"><h2 id="of-delete-title">この記録を消しますか?</h2><p id="of-delete-desc">この記録は一覧と公開ページから見えなくなります。あとから「自分の記録」で元に戻せます。写真は監査のために保管され、ほかの人には表示されません。</p><p class="of-delete-status" data-of-delete-status role="status" aria-live="polite"></p><button type="button" class="of-delete-go" data-of-delete-go data-endpoint="${escapeHtml(`/api/v1/observations/${encodeURIComponent(detail.recordId)}/hide`)}" data-next="/ja/records?view=mine">消す</button><button type="button" class="of-delete-cancel" data-of-delete-cancel>やめる</button></div></div>`
    : "";
  const posterName = presentation.posterName?.trim() ?? "";
  const placeCardInner = `<small>場所</small><strong>${escapeHtml(presentation.placeName?.trim() ? presentation.placeName : publicLocation)}</strong>${typeof presentation.placeRecordCount === "number" ? `<small>記録 ${presentation.placeRecordCount}件</small>` : ""}`;
  const otherHeader = hiddenSpecies
    ? (!detail.owner && lang === "ja" && posterName
        ? `<div class="of-other-head"><p class="of-poster" data-recorder-name-unlinked="1"><span class="of-poster-avatar" aria-hidden="true">${escapeHtml(Array.from(posterName)[0] ?? "")}</span><span>記録した人：</span><strong>${escapeHtml(posterName)}</strong></p></div>`
        : "")
    : (!detail.owner && lang === "ja" && (posterName || presentation.placeHref)
        ? `<div class="of-other-head">${posterName ? `<p class="of-poster" data-recorder-name-unlinked="1"><span class="of-poster-avatar" aria-hidden="true">${escapeHtml(Array.from(posterName)[0] ?? "")}</span><span>記録した人：</span><strong>${escapeHtml(posterName)}</strong></p>` : ""}${presentation.placeHref ? `<a class="of-place-card" href="${escapeHtml(presentation.placeHref)}">${placeCardInner}<span aria-hidden="true">›</span></a>` : ""}</div>`
        : "");
  const readingProposalPanel = !hiddenSpecies && summary.reading !== "" ? renderReadingProposalPanel(detail, presentation, lang, copy) : "";
  const namePageLink = !hiddenSpecies && lang === "ja" && detail.visibility === "public"
    ? `<p class="of-identify-link"><a href="/ja/observations/${encodeURIComponent(detail.recordId)}/name" data-of-link="name-page">名前について（候補・賛成・提案）</a></p>`
    : "";
  const readingInner = hiddenSpecies ? "" : `${summary.reading}${comparison}${publicationReturn}${presentation.nocosilUsageHtml ?? ""}${readingProposalPanel}${namePageLink}`;
  const reading = readingInner
    ? `<details class="of-reading${canEditNames ? " is-linked" : ""}" id="of-reading"><summary>${escapeHtml(copy.readingDetails)}</summary><div class="of-reading-body" id="of-reading-body">${readingInner}</div></details>`
    : "";
  const shareLink = media.length === 0
    ? `<a class="of-action" href="${escapeHtml(mailto)}" data-of-share data-share-url="${escapeHtml(shareUrl)}" data-share-title="${escapeHtml(title)}">${escapeHtml(copy.share)}</a>`
    : "";
  const inlineSaved = !detail.owner && !showSavedFab ? presentation.savedControlHtml ?? "" : "";
  const savedBlock = shareLink || inlineSaved ? `<div class="of-actions">${shareLink}${inlineSaved}</div>` : "";
  const detailLinks = !hiddenSpecies && presentation.detailLinks && detail.visibility === "public"
    ? observationDetailLinks({ lang, speciesName: presentation.titleStatus === "proposed" || presentation.titleIsFallback ? null : confirmedSummaryName, ...presentation.detailLinks, recordClass: presentation.recordClass ?? readingDerivedRecordClass(presentation.recordPage?.reading) })
    : null;
  const linksBlock = detailLinks && (detailLinks.species || detailLinks.region || detailLinks.place)
    ? `<nav class="of-links" aria-label="${escapeHtml(copy.linksLabel)}">${detailLinks.species ? `<a href="${escapeHtml(detailLinks.species.href)}" data-of-link="species">${escapeHtml(copy.linkSpecies.replace("{name}", detailLinks.species.name))}</a>` : ""}${detailLinks.region ? `<a href="${escapeHtml(detailLinks.region.href)}" data-of-link="region">${escapeHtml(copy.linkRegion.replace("{area}", detailLinks.region.area))}</a>` : ""}${detailLinks.place ? `<a href="${escapeHtml(detailLinks.place.href)}" data-of-link="place">${escapeHtml(copy.linkPlace.replace("{place}", detailLinks.place.name))}</a>` : ""}</nav>`
    : "";
  const fourway = !hiddenSpecies && lang === "ja" && detail.visibility === "public" ? presentation.fourway ?? null : null;
  const anotherEraBlock = !hiddenSpecies && fourway?.anotherEra
    ? `<section class="of-another-era" aria-label="同じ場所の別の時代の記録"><h2>${escapeHtml(fourway.anotherEra.heading)}</h2><a class="of-another-era-card" href="${escapeHtml(fourway.anotherEra.href)}"><img src="${escapeHtml(sizedImageUrl(fourway.anotherEra.photoUrl, 680))}" alt="" loading="lazy" decoding="async"><span><strong>${escapeHtml(fourway.anotherEra.title)}</strong>${fourway.anotherEra.observedLabel ? `<small>${escapeHtml(fourway.anotherEra.observedLabel)}</small>` : ""}</span></a></section>`
    : "";
  const fourwayRows: string[] = [];
  if (fourway) {
    const speciesRow = detailLinks?.species
      ? `<a class="of-fourway-row" href="${escapeHtml(detailLinks.species.href)}" data-of-fourway="what"><span class="of-fourway-dir">なに</span><span class="of-fourway-main"><strong>${escapeHtml(detailLinks.species.name)}</strong><small>種・分類のページへ</small></span><span class="of-fourway-chev" aria-hidden="true">›</span></a>`
      : presentation.titleIsFallback
        ? `<div class="of-fourway-row is-text" data-of-fourway="what"><span class="of-fourway-dir">なに</span><span class="of-fourway-main"><strong>未同定</strong><small>名前はまだ決まっていません</small></span></div>`
        : "";
    const placeRow = fourway.place
      ? `<a class="of-fourway-row" href="${escapeHtml(fourway.place.href)}" data-of-fourway="where"><span class="of-fourway-dir">どこ</span><span class="of-fourway-main"><strong>${escapeHtml(fourway.place.name)}</strong>${typeof fourway.place.count === "number" ? `<small>この場所の記録 ${fourway.place.count}件</small>` : ""}</span><span class="of-fourway-chev" aria-hidden="true">›</span></a>`
      : "";
    const posterRow = fourway.poster
      ? `<a class="of-fourway-row" href="${escapeHtml(fourway.poster.href)}" data-of-fourway="who"><span class="of-fourway-dir">だれ</span><span class="of-fourway-main"><strong>${escapeHtml(fourway.poster.name)}</strong><small>記録した人の公開プロフィール</small></span><span class="of-fourway-chev" aria-hidden="true">›</span></a>`
      : "";
    const seasonRow = fourway.season
      ? `<a class="of-fourway-row" href="${escapeHtml(fourway.season.href)}" data-of-fourway="when"><span class="of-fourway-dir">いつ</span><span class="of-fourway-main"><strong>${escapeHtml(fourway.season.label)}</strong><small>この場所の${escapeHtml(fourway.season.label)}の記録 ${fourway.season.count}件</small></span><span class="of-fourway-chev" aria-hidden="true">›</span></a>`
      : "";
    if (posterRow || seasonRow || speciesRow) {
      fourwayRows.push(placeRow, posterRow, speciesRow, seasonRow);
    }
  }
  const fourwayBand = fourwayRows.length > 0
    ? `<nav class="of-fourway" aria-label="この記録から広げる">${fourwayRows.join("")}</nav>`
    : "";
  const placeText = publicLocation.trim();
  const placeIsBlurNotice = !hiddenSpecies && (placeText === "" || [copy.locationBlurred, locationProtection].some((item) => item.trim() === placeText) || /^(?:位置[をは]ぼかして(?:います|表示)|Location (?:is )?(?:blurred|generalized))$/iu.test(placeText));
  const photoCountText = media.length > 1 ? ` ・ ${copy.photoCountSuffix.replace("{total}", String(media.length))}` : "";
  const mediaSwitcher = renderMediaSwitcher(media, copy);
  const observedFieldLabel = audioOnly ? copy.capturedAtAudio : copy.capturedAt;
  const observedBlock = ie
    ? renderInlineEdit(ie, {
        key: "observed-at",
        label: observedFieldLabel,
        display: escapeHtml(observedLabel),
        json: { url: `/api/v1/occurrences/${encodeURIComponent(detail.recordId)}/observed-at`, kind: "observed-at" },
        control: `<input type="datetime-local" name="observedAtLocal" value="${escapeHtml(jstLocalInput(ie.observedAtIso))}" required aria-label="${escapeHtml(observedFieldLabel)}（日本時間）">`,
        wrap: (tap) => `<p class="of-meta-date">${tap}${escapeHtml(photoCountText)}</p>`,
        className: "of-ie-meta-date",
      })
    : `<p class="of-meta-date">${escapeHtml(observedLabel + photoCountText)}</p>`;
  const closingBlock = `<p class="of-closing" data-record-closing="1">${escapeHtml(copy.recordClosing)}</p>${!presentation.viewerAuthenticated ? `<div class="of-signup-band" data-signup-band="1"><p>${escapeHtml(copy.signupBandText)}</p><a class="of-link" href="${escapeHtml(`${prefix}/register`)}">${escapeHtml(copy.signupBandLink)}</a></div>` : ""}`;
  const languageFooter = `<nav class="of-lang-foot" aria-label="${escapeHtml(copy.language)}">${languageLinks}</nav>`;
  return `<!doctype html><html lang="${escapeHtml(lang)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)} | ${escapeHtml(copy.documentSuffix)}</title>
  <style>
    :root{color-scheme:light;--ink:#16231c;--muted:#607067;--line:#dce7e0;--paper:#fff;--wash:#f4f8f5;--green:#0a7b57;--soft:#edf7f2;--focus:#f59e0b}*{box-sizing:border-box}html{overflow-x:hidden;scroll-behavior:smooth}body{margin:0;background:var(--wash);color:var(--ink);font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;font-size:16px;line-height:1.65;overflow-wrap:anywhere}a,a:visited{color:#0b6f61}button,input,select,textarea{font:inherit;max-width:100%;min-width:0}a,button,input,select,textarea,summary{min-height:44px}:focus-visible{outline:3px solid var(--focus);outline-offset:3px}.of-header{position:sticky;top:0;z-index:20;display:flex;align-items:center;justify-content:space-between;min-height:58px;padding:6px max(12px,calc((100vw - 1320px)/2));background:rgba(255,255,255,.96);border-bottom:1px solid var(--line);backdrop-filter:blur(12px)}.of-back,.of-back:visited{display:inline-flex;align-items:center;gap:7px;padding:0 10px;color:var(--ink);font-weight:800;text-decoration:none}.of-menu{position:relative}.of-menu>summary{display:grid;place-items:center;width:48px;cursor:pointer;list-style:none;border-radius:999px;font-weight:900}.of-menu>summary::-webkit-details-marker{display:none}.of-menu nav{position:absolute;right:0;top:50px;display:grid;width:min(270px,calc(100vw - 24px));padding:10px;border:1px solid var(--line);border-radius:16px;background:#fff;box-shadow:0 20px 50px rgba(15,35,25,.18)}.of-menu:not([open]) nav{display:none}.of-menu nav>a{display:flex;align-items:center;padding:8px 10px;border-radius:10px;font-weight:800;text-decoration:none}.of-menu nav div{display:grid;grid-template-columns:repeat(4,1fr);gap:4px;padding-top:8px;border-top:1px solid var(--line)}.of-menu nav div a{display:grid;place-items:center;border-radius:9px;text-decoration:none}.of-menu [aria-current="page"]{background:var(--soft);font-weight:900}.of-page{width:min(1320px,100%);margin:0 auto 56px}.of-layout{display:grid;grid-template-columns:minmax(0,1fr) minmax(360px,440px);align-items:start}.of-layout.has-no-media{grid-template-columns:minmax(0,700px);justify-content:center}.of-layout.has-no-media .of-media-column{display:none}.of-media-column{position:sticky;top:58px;min-width:0}.of-media-stage{position:relative;display:grid;align-items:center;min-height:calc(100vh - 58px);background:#101713;color:#fff}.of-media-gallery{display:flex;width:100%;overflow-x:auto;scroll-snap-type:x mandatory;scrollbar-width:thin;overscroll-behavior-x:contain}.of-media-slide{display:grid;place-items:center;flex:0 0 100%;min-width:0;min-height:min(74vw,calc(100vh - 96px));margin:0;scroll-snap-align:start}.of-media-slide a{display:grid;place-items:center;width:100%;min-height:inherit}.of-media-slide img{display:block;width:auto;max-width:100%;height:auto;max-height:calc(100vh - 96px);object-fit:contain}.of-media-slide video{display:block;width:100%;height:auto;max-height:calc(100vh - 96px);object-fit:contain}.of-media-slide.is-audio{align-content:center;gap:22px;padding:32px}.of-media-slide audio{width:min(520px,100%)}.of-audio-mark{font-size:72px;line-height:1;color:#9be7c9}.of-media-nav{display:flex;justify-content:center;gap:8px;padding:10px 12px;background:#101713}.of-media-nav a{display:grid;place-items:center;min-width:44px;min-height:44px;padding:0 12px;border-radius:999px;background:rgba(255,255,255,.16);color:#fff;font-weight:800;text-decoration:none}.of-media-nav a:hover,.of-media-nav a:focus-visible{background:rgba(255,255,255,.3)}.of-panel{min-width:0;padding:28px 24px 48px;background:#fff;min-height:calc(100vh - 58px);border-left:1px solid var(--line)}.of-layout.has-no-media .of-panel{border-left:0}.of-record-info h1{margin:0;font-size:clamp(27px,3vw,38px);line-height:1.22;letter-spacing:-.02em}.of-meta{display:grid;gap:5px;margin:14px 0 18px;color:var(--muted)}.of-meta p{display:flex;align-items:flex-start;gap:8px;margin:0}.of-meta p span:first-child{font-weight:800;color:var(--ink)}.of-meta .of-location-protection{color:#365848;font-weight:750}.of-location-note{margin:0 0 14px;color:var(--muted);font-size:13.5px;line-height:1.7}.of-actions{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:22px}.of-action{display:inline-flex;align-items:center;justify-content:center;padding:9px 15px;border:1px solid var(--line);border-radius:999px;background:#fff;color:var(--ink);font-weight:850;text-decoration:none}.of-action.is-primary{border-color:var(--green);background:var(--green);color:#fff}.of-status{margin:0 0 14px;padding:10px 12px;border-radius:12px;background:var(--soft)}.of-summary,.of-scene,.of-environment,.of-comparison,.of-note,.of-manage,.of-capture,.of-publication-return{margin-top:14px;padding:17px;border:1px solid var(--line);border-radius:17px;background:#fff}.of-summary{background:linear-gradient(150deg,#effaf5,#fff 55%)}.of-summary h2,.of-scene h2,.of-environment h2,.of-comparison h2,.of-note h2,.of-publication-return h2{margin:0 0 9px;font-size:19px;line-height:1.35}.of-summary-list{display:grid;gap:7px;margin:0;padding:0;list-style:none}.of-summary-list li{position:relative;display:grid;padding-left:18px;font-size:17px}.of-summary-list li:before{content:"";position:absolute;left:1px;top:.72em;width:7px;height:7px;border-radius:50%;background:var(--green)}.of-summary-list li strong{font-weight:850}.of-summary-list li small{color:var(--muted);font-size:13px}.of-learning{display:grid;gap:10px;margin-top:13px;padding-top:13px;border-top:1px solid var(--line)}.of-learning>h3{margin:0;font-size:17px}.of-learning h4{margin:0 0 5px;font-size:15px}.of-learning ul{margin:0;padding-left:20px;color:#33473c}.of-scene{background:#f5f8fb}.of-scene ul{display:flex;flex-wrap:wrap;gap:7px;margin:0;padding:0;list-style:none}.of-scene li{padding:5px 10px;border:1px solid #cbd8df;border-radius:999px;background:#fff;font-weight:750}.of-detection-state{margin:11px 0 0;color:#33473c}.of-comparison p{margin:0 0 6px}.of-comparison a{display:inline-flex;align-items:center;font-weight:800}.of-publication-return{background:#f7faf0}.of-publication-return dl{display:grid;gap:8px;margin:0}.of-publication-return dl>div{display:grid;grid-template-columns:minmax(100px,.8fr) minmax(0,1.2fr);gap:10px}.of-publication-return dt{color:var(--muted)}.of-publication-return dd{margin:0;font-weight:800}.of-publication-return h3{margin:13px 0 5px;font-size:16px}.of-publication-return ul{display:grid;gap:7px;margin:0;padding:0;list-style:none}.of-publication-return li{display:grid;gap:1px;padding:9px 10px;border:1px solid var(--line);border-radius:11px;background:#fff}.of-publication-return li span{font-weight:800}.of-publication-return li small,.of-publication-exclusion{color:var(--muted);font-size:14px}.of-publication-exclusion{margin:12px 0 0}.of-observation-details,.of-propose{margin-top:12px}.of-observation-details>summary,.of-propose>summary,.of-manage>summary,.of-capture>summary{display:flex;align-items:center;cursor:pointer;color:var(--green);font-weight:900;list-style-position:inside}.of-observation-detail{margin-top:12px;padding:14px;border-radius:13px;background:var(--wash)}.of-observation-detail h3{margin:0 0 8px;font-size:17px}.of-record-name{display:grid;margin-bottom:9px}.of-record-name span,.of-ai-detail span{color:var(--muted);font-size:13px}.of-ai-detail h4,.of-proposals h4{margin:10px 0 5px;font-size:14px}.of-ai-detail ul,.of-proposals ul{display:grid;gap:6px;margin:0;padding:0;list-style:none}.of-ai-detail li{display:grid}.of-proposals li{display:flex;align-items:center;justify-content:space-between;gap:8px}.of-proposals form{margin:0}.of-proposals button{padding:7px 11px}.of-propose form,.of-manage form{display:grid;gap:8px;margin-top:9px}.of-propose label,.of-manage label{display:grid;gap:4px;font-weight:800}.of-propose input,.of-propose textarea,.of-manage input,.of-manage select{width:100%;padding:9px 10px;border:1px solid #aebfb5;border-radius:10px;background:#fff}.of-propose button,.of-manage button{border:0;border-radius:11px;background:var(--green);color:#fff;font-weight:900;padding:10px 13px}.of-manage button.is-secondary{border:1px solid var(--line);background:#fff;color:var(--ink)}.of-login-proposal{display:inline-flex;align-items:center;margin-top:10px;font-weight:850}.of-environment{background:#f7faf0}.of-environment-headline{margin:0 0 8px;font-weight:850}.of-environment ul{display:grid;gap:5px;margin:0;padding:0;list-style:none}.of-environment li{display:grid;grid-template-columns:minmax(112px,.75fr) minmax(0,1.25fr);gap:10px}.of-environment li span{color:var(--muted)}.of-environment small{display:block;margin-top:9px;color:var(--muted)}.of-note p{margin:0;white-space:pre-wrap}.of-manage>summary,.of-capture>summary{color:var(--ink)}.of-manage-lead{margin:3px 0 0;color:var(--muted);font-size:14px}.of-manage-body{display:grid;gap:14px;padding-top:11px}.of-manage-body>section{padding-top:12px;border-top:1px solid var(--line)}.of-manage-body>section:first-child{padding-top:0;border-top:0}.of-manage h3{margin:0;font-size:16px}.of-manage p{margin:5px 0;color:var(--muted);font-size:14px}.of-capture dl{display:grid;gap:8px;margin:11px 0 0}.of-capture dl>div{display:grid;grid-template-columns:84px minmax(0,1fr);gap:10px}.of-capture dt{color:var(--muted)}.of-capture dd{margin:0;font-weight:750}.of-capture .of-ie-capture .of-ie-text{white-space:nowrap}.of-related{padding:24px}.of-related h2{margin:0 0 12px;font-size:21px}.of-related>div{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:10px}.of-related-card{display:grid;grid-template-columns:76px minmax(0,1fr);align-items:center;min-height:76px;overflow:hidden;border:1px solid var(--line);border-radius:14px;background:#fff;color:var(--ink);text-decoration:none}.of-related-card.has-no-photo{grid-template-columns:minmax(0,1fr)}.of-related-card img{width:76px;height:76px;object-fit:cover}.of-related-card span{display:grid;padding:8px 10px}.of-related-card small{color:var(--muted)}@media(max-width:899px){.of-layout{display:flex;flex-direction:column}.of-media-column{position:static;width:100%}.of-media-stage{min-height:0}.of-media-slide{min-height:min(82vh,133vw)}.of-media-slide img,.of-media-slide video{max-height:min(82vh,133vw)}.of-panel{width:100%;min-height:0;padding:22px 16px 38px;border-left:0}.of-related{padding:18px 16px}.of-related>div{display:flex;overflow-x:auto;gap:10px;scroll-snap-type:x proximity;padding-bottom:8px}.of-related-card{flex:0 0 min(76vw,300px);scroll-snap-align:start}.of-record-info h1{font-size:29px}.of-observation-details[open],.of-manage[open]{position:fixed;inset:58px 0 0;z-index:60;margin:0;padding:16px;overflow-y:auto;border-radius:0;background:#fff}.of-observation-details[open]>summary,.of-manage[open]>summary{position:sticky;top:0;z-index:2;padding:8px 0;background:#fff;border-bottom:1px solid var(--line)}}@media(max-width:390px){.of-header{padding-inline:6px}.of-panel{padding:19px 12px 34px}.of-summary,.of-scene,.of-environment,.of-comparison,.of-note,.of-manage,.of-capture,.of-publication-return{padding:14px;border-radius:14px}.of-related{padding-inline:12px}.of-environment li{grid-template-columns:1fr;gap:0}.of-capture dl>div{grid-template-columns:72px minmax(0,1fr)}.of-publication-return dl>div{grid-template-columns:92px minmax(0,1fr)}}@media(prefers-reduced-motion:reduce){html{scroll-behavior:auto}.of-media-gallery,.of-related>div{scroll-behavior:auto}}
    .of-candidate-comparison{display:grid;gap:10px;margin-top:13px;padding-top:13px;border-top:1px solid var(--line)}.of-candidate-comparison>h3{margin:0;font-size:17px}.of-candidate-comparison>p{margin:0;color:var(--muted);font-size:14px}.of-candidate-comparison>ul{display:grid;gap:8px;margin:0;padding:0;list-style:none}.of-candidate-comparison li{display:grid;gap:3px;padding:10px;border-radius:11px;background:#fff}.of-candidate-comparison li small{color:var(--muted)}.of-candidate-comparison li span{font-size:14px;color:#33473c}.of-candidate-comparison li b{font-size:12px;color:var(--muted)}.of-likely{justify-self:start;font-style:normal;font-size:12px;padding:1px 8px;border-radius:99px;background:#e8ece9;color:#33473c}.of-likely[data-likely="high"]{background:#2f6f4a;color:#fff}
  .of-manage .of-rotate-row{display:flex;align-items:center;gap:12px;margin-top:9px}.of-rotate-row span{flex:1;font-weight:700}
  .of-manage .of-replace-row{display:flex;align-items:center;gap:12px;margin-top:9px;flex-wrap:wrap}.of-replace-row span{flex:1;font-weight:700}.of-replace-row input[type=file]{max-width:100%;font:inherit}.of-replace-note{margin:10px 0 0;color:#55615a}
  #of-manage-body{scroll-margin-top:88px}.of-manage .obs-owner-delete{display:flex;flex-wrap:wrap;align-items:center;gap:12px;border-top:1px solid #dce2dc;padding-top:20px}.of-manage .obs-owner-delete-button{color:#a32920;background:#fff;border:1px solid currentColor;min-height:44px}.of-manage .obs-owner-delete-status{font-size:14px}.of-manage .obs-owner-tool-label{font-weight:700}
  ${APP_EXPERIENCE_STYLES}
  :root{--ink:var(--zukan-text-primary);--muted:var(--zukan-text-secondary);--line:var(--zukan-border-decorative);--paper:var(--zukan-surface-base);--wash:var(--zukan-surface-subtle);--green:var(--zukan-action-primary);--soft:var(--zukan-surface-subtle);--focus:var(--zukan-focus-yellow-300)}
  .of-header{background:var(--paper)}.of-menu nav,.of-panel,.of-action,.of-summary,.of-scene,.of-environment,.of-comparison,.of-note,.of-manage,.of-capture,.of-publication-return,.of-scene li,.of-publication-return li,.of-candidate-comparison li,.of-propose input,.of-propose textarea,.of-manage input,.of-manage select,.of-manage button.is-secondary,.of-related-card{background:var(--paper);color:var(--ink)}
  .of-summary,.of-scene,.of-environment,.of-publication-return{background:var(--paper)}.of-learning ul,.of-detection-state,.of-candidate-comparison li span,.of-meta .of-location-protection{color:var(--muted)}
  .of-action.is-primary,.of-propose button,.of-manage button{color:var(--zukan-on-action-primary,#fff)}
  [data-ai-feedback]{border-color:var(--green);background:var(--soft)}
  body[data-zukan-app-experience] .of-note[data-ai-feedback]{margin-top:14px;padding:17px;border:1px solid var(--green);border-radius:17px;background:var(--soft);background-image:linear-gradient(150deg,rgba(36,92,58,.08),transparent 70%)}
  .of-ai-box{margin-top:14px;padding:17px;border:1px solid var(--green);border-radius:17px;background:var(--soft)}.of-ai-box>h2{margin:0 0 10px;font-size:19px}
  .of-media-nav{display:flex;justify-content:center;gap:8px;padding:10px 12px;background:var(--paper);border-top:1px solid var(--line)}.of-media-nav a{display:grid;place-items:center;min-width:44px;min-height:44px;padding:0 14px;border:1px solid var(--line);border-radius:999px;background:var(--soft);color:var(--ink);font-weight:800;text-decoration:none}.of-media-nav a:hover,.of-media-nav a:focus-visible{background:var(--green);color:var(--zukan-on-action-primary,#fff)}
  @media(min-width:900px){body[data-zukan-app-experience] .of-media-stage{min-height:0}body[data-zukan-app-experience] .of-media-slide{min-height:calc(100vh - 96px);aspect-ratio:auto}body[data-zukan-app-experience] .of-media-slide a{min-height:calc(100vh - 96px)}body[data-zukan-app-experience] .of-media-slide :is(img,video){width:100%;height:calc(100vh - 96px);max-height:calc(100vh - 96px);object-fit:contain}}
  @media(max-width:899px){.of-page{margin-bottom:calc(88px + env(safe-area-inset-bottom,0px))}.of-observation-details[open],.of-manage[open],.of-observation-details[open]>summary,.of-manage[open]>summary{background:var(--paper)}}
  .of-related-card img{display:block;width:76px;height:76px;object-fit:cover;flex-shrink:0}
  .of-meta-visibility{display:inline-flex;align-items:center;width:fit-content;padding:2px 10px;border:1px solid var(--line);border-radius:999px;background:var(--soft);color:var(--ink);font-size:13px;font-weight:800}
  :focus-visible{outline:2px solid var(--zukan-focus-outline);outline-offset:2px;box-shadow:0 0 0 4px var(--zukan-focus-yellow-300)}
  .of-media-slide a{cursor:zoom-in}.of-lightbox[hidden]{display:none}.of-lightbox{position:fixed;inset:0;z-index:120;background:rgba(8,12,20,.94);overflow:auto;padding:72px 16px 56px;overscroll-behavior:contain;-webkit-overflow-scrolling:touch}.of-lightbox-inner{min-height:100%;width:100%;display:flex;align-items:center;justify-content:center}.of-lightbox-img{display:block;border-radius:8px;box-shadow:0 24px 60px rgba(0,0,0,.6);user-select:none;cursor:zoom-in}.of-lightbox-img.is-fit{max-width:calc(100vw - 32px);max-height:calc(100vh - 140px);width:auto;height:auto}.of-lightbox-img.is-actual{max-width:none;max-height:none;cursor:zoom-out}.of-lightbox-img.is-dragging{cursor:grabbing}.of-lightbox-toggle,.of-lightbox-close{position:fixed;top:16px;z-index:130;display:inline-flex;align-items:center;gap:6px;padding:10px 18px;border-radius:999px;border:0;font-weight:800;font-size:14px;cursor:pointer}.of-lightbox-toggle{left:16px;background:rgba(15,23,42,.82);color:#fff;border:1px solid rgba(255,255,255,.22)}.of-lightbox-close{right:16px;background:#fff;color:#0f172a;box-shadow:0 8px 24px rgba(0,0,0,.45)}
  .of-ai-note{margin:8px 0 0;font-size:13px;line-height:1.45;color:#55635b;text-align:left}.of-title-row{display:flex;flex-wrap:wrap;align-items:baseline;gap:8px 12px}.of-title-edit{display:inline-block}.of-title-edit summary{display:inline-flex;align-items:center;min-height:44px;padding:0 10px;border:1px solid var(--line);border-radius:999px;font-size:14px;font-weight:750;color:var(--green);cursor:pointer;list-style:none}.of-title-edit summary::-webkit-details-marker{display:none}.of-title-edit form{display:flex;flex-wrap:wrap;gap:8px;margin-top:8px}.of-title-edit input{flex:1 1 220px;min-height:44px;padding:8px 12px;border:1px solid #aebfb5;border-radius:10px;background:#fff}.of-title-edit button{min-height:44px;padding:0 14px;border:0;border-radius:10px;background:var(--green);color:#fff;font-weight:800;cursor:pointer}
  ${RECORD_PAGE_STYLES}${recordPageSections ? PER_MEDIA_STYLES : ""}${ie ? INLINE_EDIT_STYLES : ""}${(readerModesEnabled || speciesLayerActive) ? RECORD_READER_MODES_STYLES : ""}
.of-lb-nav{position:absolute;top:50%;transform:translateY(-50%);z-index:3;min-width:44px;min-height:44px;width:48px;height:48px;border-radius:50%;border:0;background:rgba(0,0,0,.5);color:#fff;font-size:28px;line-height:1;cursor:pointer}.of-lb-nav[hidden]{display:none}.of-lb-prev{left:8px}.of-lb-next{right:8px}.of-lb-foot{position:fixed;left:0;right:0;bottom:0;z-index:3;display:flex;justify-content:center;align-items:center;gap:16px;padding:12px 16px calc(12px + env(safe-area-inset-bottom));color:#fff;font-size:14px;pointer-events:none}.of-lb-edit{pointer-events:auto;display:inline-flex;align-items:center;justify-content:center;min-height:44px;min-width:44px;padding:0 18px;border-radius:999px;background:#fff;color:#143F2E;font-weight:700;text-decoration:none;white-space:nowrap}
  .of-other-head{display:grid;gap:10px;margin:12px 0}.of-poster{display:flex;align-items:center;gap:10px;margin:0}.of-poster-avatar{width:32px;height:32px;border-radius:50%;background:#143F2E;color:#fff;display:inline-flex;align-items:center;justify-content:center;font-size:14px}.of-place-card{display:flex;justify-content:space-between;align-items:center;gap:12px;min-height:56px;padding:8px 14px;border:1px solid #dfe4dd;border-radius:12px;background:#F7F7F3;color:#17211B;text-decoration:none}.of-place-card small{display:block;color:#55615A;font-size:12px}.of-place-card strong{font-size:14px}
  .of-links{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 12px}.of-links a,.of-links a:visited{display:inline-flex;align-items:center;min-height:44px;padding:0 14px;border:1px solid #dfe4dd;border-radius:999px;background:#F7F7F3;color:#143F2E;font-size:14px;text-decoration:none;white-space:nowrap;max-width:100%;overflow:hidden;text-overflow:ellipsis}
  .of-another-era{margin:26px 0 0}.of-another-era h2{margin:0 0 12px;font-size:19px;line-height:1.4;color:#17211B}.of-another-era-card{display:block;border:1px solid #dfe4dd;border-radius:16px;overflow:hidden;background:#fff;color:#17211B;text-decoration:none}.of-another-era-card img{display:block;width:100%;aspect-ratio:16/9;object-fit:cover}.of-another-era-card span{display:grid;gap:1px;padding:12px 14px}.of-another-era-card strong{font-size:16px}.of-another-era-card small{color:#55615A;font-size:13px}
  .of-fourway{display:grid;margin:26px 0 0;border:1px solid #dfe4dd;border-radius:16px;overflow:hidden;background:#fff}.of-fourway-row{display:flex;align-items:center;gap:12px;min-height:56px;padding:10px 14px;color:#17211B;text-decoration:none}.of-fourway-row+.of-fourway-row{border-top:1px solid #dfe4dd}.of-fourway-row.is-text{color:#55615A}.of-fourway-dir{flex:none;width:34px;font-size:12px;font-weight:800;color:#143F2E}.of-fourway-main{display:grid;gap:1px;flex:1;min-width:0}.of-fourway-main strong{font-size:15px;overflow-wrap:anywhere}.of-fourway-main small{color:#55615A;font-size:12.5px}.of-fourway-chev{flex:none;color:#55615A;font-size:18px}
  .of-delete-entry{margin:20px 0 8px;text-align:center}.of-delete-open{min-height:44px;padding:0 16px;border:0;background:none;color:#a32920;font-size:14px;text-decoration:underline;cursor:pointer;white-space:nowrap}.of-delete-dialog[hidden]{display:none}.of-delete-dialog{position:fixed;inset:0;z-index:130;background:rgba(8,12,20,.6);display:flex;align-items:flex-end;justify-content:center;padding:16px}.of-delete-card{width:100%;max-width:420px;background:#fff;color:#17211B;border-radius:16px;padding:20px;display:grid;gap:12px}.of-delete-card h2{margin:0;font-size:18px}.of-delete-card p{margin:0;font-size:14px;color:#55615A;line-height:1.7}.of-delete-go,.of-delete-cancel{min-height:48px;border-radius:12px;font-size:16px;font-weight:700;cursor:pointer;white-space:nowrap}.of-delete-go{border:0;background:#a32920;color:#fff}.of-delete-cancel{border:1px solid #cfd6cf;background:#fff;color:#17211B}.of-delete-go:disabled{opacity:.6}
  </style></head><body data-zukan-app-experience="v1" data-record-owner="${detail.owner ? "1" : "0"}"${mediaStage ? ' class="of-has-hero"' : ""}>${renderAppExperienceHeader(lang, 1, Boolean(presentation.viewerAuthenticated), "record-detail")}<header class="of-header"><a class="of-back" href="${escapeHtml(recordsDiscoveryListHref(lang, presentation.recordsDiscoveryContext ?? null))}" aria-label="${escapeHtml(copy.back)}">← <span>${escapeHtml(copy.back)}</span></a>${menu}</header><main id="record-detail" tabindex="-1" class="of-page" data-observation-first-record-detail="1"><div class="of-layout${mediaStage ? "" : " has-no-media"}"><div class="of-media-column">${mediaStage}</div><aside class="of-panel"><section class="of-record-info">${presentation.notice ? `<p class="of-status" role="status">${escapeHtml(presentation.notice)}</p>` : ""}${detail.owner && presentation.ownerPublicMediaWithheld ? `<p class="of-status" data-owner-public-media-withheld="1">${lang === "ja" ? "公開先では写真は出ていません" : "Photos are not shown on public pages."}</p>` : ""}${detail.owner && presentation.ownerFacePrivacyPending ? `<p class="of-status" data-owner-face-privacy-pending="1">${lang === "ja" ? "顔の確認が終わっていない写真があるため、この記録はまだ公開されていません。" : "This record is not public yet, because some photos still need a face check."} <span data-face-privacy-progress role="status" aria-live="polite"></span></p>` : ""}${detail.owner ? `<p class="of-status" data-pending-photos="${escapeHtml(detail.recordId)}" data-pending-template="${escapeHtml(copy.pendingPhotos)}" role="status" hidden></p>` : ""}${titleBlock}<div class="of-meta">${observedBlock}${placeIsBlurNotice ? "" : `<p class="of-meta-place">${escapeHtml(publicLocation)}</p>`}${mediaStage ? "" : `<p class="of-location-protection">${escapeHtml(locationProtection)}</p>`}</div>${detail.owner ? "" : `<p class="of-location-note">${escapeHtml(copy.locationCustodyNote)}</p>`}${linksBlock}${otherHeader}${visibilityEdit}${mediaSwitcher}${savedBlock}${cleanStatus ? `<p class="of-status" role="status" aria-live="polite">${escapeHtml(cleanStatus)}</p>` : ""}${processingStatusPanel}${duplicateNotice ? `<p class="of-status" data-media-dedup-notice>${escapeHtml(duplicateNotice)}</p>` : ""}</section>${note}${found}${readerModesHtml}${speciesReaderLayerHtml}${aiCoarseBlock}${aiFeedback}${hiddenSpecies ? "" : presentation.humanExpertCommentsHtml ?? ""}${hiddenSpecies ? "" : renderCountBand(presentation.countBand)}${hiddenSpecies ? "" : presentation.placeFactsHtml ?? ""}${environment}${capture}${anotherEraBlock}${fourwayBand}${related}${actionsBlock}${identifyLinkBlock}${deleteEntry}${reading}${management}${closingBlock}<p class="of-ai-footer-note">${escapeHtml(copy.aiPageFooterNote)}</p>${languageFooter}</aside></div></main>${photoLightbox}${renderAppExperienceNavigation(lang, 1, "bottom", Boolean(presentation.viewerAuthenticated))}${renderAppExperienceQuickCamera(lang)}${detail.owner ? "" : presentation.savedScriptHtml ?? ""}${presentation.navRouterHtml ?? ""}${renderObservationOwnerDeleteScript(detail.owner, lang === "pt-br" ? "pt-BR" : lang)}${photoLightboxScript}${deleteEntry ? deleteDialogScript : ""}${renderRecordPageScript(Boolean(recordPageSections), ie !== null)}${readingProposalPanel ? readingProposalScript : ""}${readerModesScript}${detail.owner && presentation.recordNoLocation && lang === "ja" ? renderNoLocationScript(detail.recordId) : ""}${ie ? renderPlaceEditScript() : ""}${renderFacePrivacyCompletionScript(detail, presentation, media, lang)}${renderPendingPhotosScript(detail.owner)}${renderZukanFeedbackUi({ lang, authenticated: Boolean(presentation.viewerAuthenticated) || detail.owner })}</body></html>`;
}
