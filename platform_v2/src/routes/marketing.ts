import type { FastifyInstance } from "fastify";
import { getForwardedBasePath, withBasePath } from "../httpBasePath.js";
import { appendLangToHref, detectLangFromUrl, langFromPathPrefix, type SiteLang } from "../i18n.js";
import { getShortCopy, hasLocalizedLongform, renderLongformPage } from "../content/index.js";
import { buildLearnCatalog } from "../learn/catalog.js";
import { LEARN_CATALOG_STYLES, renderLearnCatalog } from "../learn/view.js";
import { createContactProof } from "../services/contactSubmit.js";
import { PRODUCTION_PUBLIC_ORIGIN } from "../services/trustedPublicOrigin.js";
import { escapeHtml, renderSiteDocument } from "../ui/siteShell.js";
import { getCspNonce } from "../services/cspNonce.js";
import {
  legacyRedirectEntries,
  listMarketingPages,
  listPagesByLane,
  localizedPageLangs,
  sitePageLabel,
  sitePageSummary,
  type RouteLane,
  type SitePageDefinition,
} from "../siteMap.js";

type MarketingPageMeta = {
  title: string;
  eyebrow: string;
  heading: string;
  lead: string;
  activeNav: "home" | "learn" | "business" | "explore" | "community";
  bodyPageId: string;
  footerNote?: string;
  afterActions?: Array<{ href: string; label: string }>;
};

type DocHeading = {
  id: string;
  level: number;
  text: string;
};

type DocTerm = {
  label: string;
  hint: string;
  href: string;
};

type ContactFormCopy = {
  categories: Array<{ value: string; label: string }>;
  fields: {
    category: string;
    message: string;
    messagePlaceholder: string;
    messageHint: string;
    name: string;
    namePlaceholder: string;
    organization: string;
    organizationPlaceholder: string;
    email: string;
    emailPlaceholder: string;
    emailHint: string;
  };
  submit: string;
  noscript: string;
  status: {
    loading: string;
    successPrefix: string;
    successSuffix: string;
    errorPrefix: string;
    network: string;
  };
};

function requestBasePath(request: { headers: Record<string, unknown> }): string {
  return getForwardedBasePath(request.headers);
}

function requestUrl(request: { url?: string; raw?: { url?: string; originalUrl?: string } }): string {
  return String(request.raw?.originalUrl ?? request.raw?.url ?? request.url ?? "");
}

function requestCurrentPath(request: { headers: Record<string, unknown>; url?: string; raw?: { url?: string; originalUrl?: string } }): string {
  return withBasePath(requestBasePath(request), requestUrl(request));
}

function isLanguagePrefixedRequest(url: string): boolean {
  const queryIndex = url.indexOf("?");
  const path = queryIndex >= 0 ? url.slice(0, queryIndex) : url;
  return Boolean(langFromPathPrefix(path));
}

function activeNavLabel(activeNav: MarketingPageMeta["activeNav"], lang: SiteLang): string {
  switch (activeNav) {
    case "business":
      return getShortCopy<string>(lang, "shared", "shell.nav.business");
    case "community":
      return getShortCopy<string>(lang, "shared", "shell.nav.community");
    case "explore":
      return getShortCopy<string>(lang, "shared", "shell.nav.explore");
    case "learn":
      return getShortCopy<string>(lang, "shared", "shell.nav.learn");
    default:
      return getShortCopy<string>(lang, "shared", "shell.nav.home");
  }
}

function localizeInternalLinks(html: string, basePath: string, lang: SiteLang): string {
  return html.replace(/href="([^"]+)"/g, (_match, href: string) => {
    if (!href.startsWith("/")) {
      return `href="${escapeHtml(href)}"`;
    }
    return `href="${escapeHtml(appendLangToHref(withBasePath(basePath, href), lang))}"`;
  });
}

function renderAfterActions(basePath: string, lang: SiteLang, actions?: Array<{ href: string; label: string }>): string {
  if (!actions || actions.length === 0) {
    return "";
  }
  return `<div class="doc-link-strip">${actions
    .map((action) => `<a class="inline-link" href="${escapeHtml(appendLangToHref(withBasePath(basePath, action.href), lang))}">${escapeHtml(action.label)}</a>`)
    .join("")}</div>`;
}

function renderContactForm(basePath: string, lang: SiteLang): string {
  const copy = getShortCopy<ContactFormCopy>(lang, "public", "contactForm");
  const submitEndpoint = withBasePath(basePath, "/api/v1/contact/submit");
  const proofEndpoint = withBasePath(basePath, "/api/v1/contact/proof");
  const contactProof = createContactProof();
  const homeHref = appendLangToHref(withBasePath(basePath, "/"), lang);
  const topicButtons = copy.categories
    .map((category) => `<button type="button" class="rp-choice" aria-pressed="false" data-topic="${escapeHtml(category.value)}">${escapeHtml(category.label)}</button>`)
    .join("");

  const cspNonce = getCspNonce();
  const scriptNonceAttr = cspNonce ? ` nonce="${escapeHtml(cspNonce)}"` : "";
  return `<section class="section rp-page" data-report-request>
    <style>
      .rp-page{max-width:560px;margin:0 auto}
      .rp-page .rp-intro{font-size:16px;margin:10px 0 18px;line-height:1.7}
      .rp-page .zk-h{margin:24px 0 8px;font-size:17px;font-weight:700}
      .rp-choice{display:block;width:100%;text-align:left;padding:15px 16px;border:1.5px solid #dde2dc;border-radius:10px;background:#fff;font-size:16.5px;font-weight:700;color:#17211B;margin:0 0 10px;cursor:pointer;font-family:inherit}
      .rp-choice.is-on{border-color:#143F2E;background:#E9F1EA}
      .rp-area{width:100%;min-height:110px;border:1.5px solid #dde2dc;border-radius:8px;padding:12px 14px;font-size:16px;font-family:inherit;background:#fff;color:#17211B}
      .rp-input{width:100%;height:48px;border:1px solid #dde2dc;border-radius:10px;padding:0 12px;font-size:16px;background:#fff;color:#17211B;font-family:inherit}
      .rp-err{font-size:14px;color:#a32920;margin:8px 0 0;line-height:1.6}
      .rp-guide{font-size:14px;color:#55615A;margin:4px 0 8px}
      .rp-note{font-size:13.5px;color:#55615A;margin:8px 0 0;line-height:1.7}
      .rp-submit{display:inline-flex;align-items:center;justify-content:center;min-height:48px;padding:10px 24px;border:0;border-radius:14px;background:#143F2E;color:#fff;font:inherit;font-weight:800;font-size:16px;cursor:pointer}
      .rp-submit:disabled{opacity:.55;cursor:wait}
      .rp-state-title{font-size:24px;line-height:1.4;margin:6px 0 10px}
      .rp-back{display:inline-flex;align-items:center;justify-content:center;min-height:48px;padding:10px 24px;border:0;border-radius:14px;background:#143F2E;color:#fff;font:inherit;font-weight:800;font-size:16px;cursor:pointer}
      .rp-page [hidden]{display:none}
    </style>
    <div data-report-panel="form">
      <p class="rp-intro">用件を選んでください。内容はIKIMON株式会社が確認します。</p>
      <form id="rp-form" class="rp-form" novalidate>
        <input name="contactProof" type="hidden" value="${escapeHtml(contactProof)}" data-rp-proof />
        <div class="rp-trap" aria-hidden="true" style="position:absolute;left:-10000px;width:1px;height:1px;overflow:hidden">
          <label>Website <input name="website" type="text" tabindex="-1" autocomplete="off" /></label>
        </div>
        <h2 class="zk-h"><span id="rp-topic-label">${escapeHtml(copy.fields.category)}</span></h2>
        <div role="group" aria-labelledby="rp-topic-label" data-rp-topics>${topicButtons}</div>
        <p class="rp-err" id="rp-topic-error" data-err="topic" role="alert" hidden>用件を選んでください。</p>
        <h2 class="zk-h"><label for="rp-email">${escapeHtml(copy.fields.email)}</label></h2>
        <input class="rp-input rp-email" id="rp-email" name="email" type="email" required autocomplete="email" placeholder="${escapeHtml(copy.fields.emailPlaceholder)}" aria-describedby="rp-email-hint rp-email-error" data-rp-email />
        <p class="rp-err" id="rp-email-error" data-err="email" role="alert" hidden>メールアドレスの形が正しくないようです。確認してください。</p>
        <p class="rp-note" id="rp-email-hint">${escapeHtml(copy.fields.emailHint)}</p>
        <h2 class="zk-h"><label for="rp-body">${escapeHtml(copy.fields.message)}</label></h2>
        <p class="rp-guide" id="rp-guide" data-rp-guide>用件を選ぶと、書く内容の案内が変わります。</p>
        <textarea class="rp-area rp-body" id="rp-body" name="message" required minlength="5" maxlength="8000" placeholder="用件を選んでください" aria-describedby="rp-guide rp-body-error" data-rp-body></textarea>
        <p class="rp-err" id="rp-body-error" data-err="body" role="alert" hidden>内容を書いてください。</p>
        <p class="rp-note" style="margin:14px 0 0">返信は、原則として3日以内にメールで届きます。</p>
        <p style="margin:10px 0 0"><button type="submit" class="rp-submit" id="rp-submit">${escapeHtml(copy.submit)}</button></p>
      </form>
    </div>
    <div data-report-panel="done" hidden>
      <h2 class="rp-state-title">受け付けました</h2>
      <p class="rp-intro">報告を受け付けました。内容はIKIMON株式会社が確認します。返信は、原則として3日以内に、記入いただいたメールアドレスへ届きます。</p>
      <p style="margin:20px 0 0"><a class="zk-link" href="${escapeHtml(homeHref)}" style="font-size:17px">地域のトップへ戻る</a></p>
    </div>
    <div data-report-panel="failed" hidden>
      <h2 class="rp-state-title">送れませんでした</h2>
      <p class="rp-intro">通信の状態がよくありませんでした。入力した内容は残っています。時間をおいて、もう一度送ってください。</p>
      <p style="margin:20px 0 0"><button type="button" class="rp-back" data-report-back>入力に戻る</button></p>
    </div>
    <script${scriptNonceAttr}>
      (function(){
        var root = document.querySelector('[data-report-request]');
        if (!root) return;
        var form = root.querySelector('#rp-form');
        var formPanel = root.querySelector('[data-report-panel="form"]');
        var donePanel = root.querySelector('[data-report-panel="done"]');
        var failedPanel = root.querySelector('[data-report-panel="failed"]');
        var topics = Array.prototype.slice.call(root.querySelectorAll('[data-topic]'));
        var guide = root.querySelector('[data-rp-guide]');
        var bodyEl = root.querySelector('[data-rp-body]');
        var emailEl = root.querySelector('[data-rp-email]');
        var submitBtn = root.querySelector('#rp-submit');
        var proofEl = root.querySelector('[data-rp-proof]');
        var selectedTopic = '';
        var guides = {
          species: '見つけた場所と様子を書いてください',
          rights: '対象のページと、気になる点を書いてください',
          other: '問い合わせたい内容を書いてください'
        };
        var errors = {
          topic: '用件を選んでください。',
          email: 'メールアドレスの形が正しくないようです。確認してください。',
          body: '内容を書いてください。',
          failed: '送れませんでした'
        };
        var submitEndpoint = ${JSON.stringify(submitEndpoint)};
        var proofEndpoint = ${JSON.stringify(proofEndpoint)};
        function errEl(name){ return root.querySelector('[data-err="' + name + '"]'); }
        function setErr(name, message){
          var el = errEl(name);
          if (el) { el.textContent = message || ''; el.hidden = !message; }
          var field = name === 'topic' ? null : (name === 'email' ? emailEl : bodyEl);
          if (field) {
            if (message) field.setAttribute('aria-invalid', 'true');
            else field.removeAttribute('aria-invalid');
          }
        }
        function topicValid(){ return Boolean(selectedTopic && guides[selectedTopic]); }
        function emailValid(){ return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(emailEl.value || '').trim()); }
        function bodyValid(){ return String(bodyEl.value || '').trim().length > 0; }
        function validateAll(){
          var firstInvalid = null;
          if (!topicValid()) { setErr('topic', errors.topic); firstInvalid = firstInvalid || topics[0] || null; }
          else setErr('topic', '');
          if (!emailValid()) { setErr('email', errors.email); firstInvalid = firstInvalid || emailEl; }
          else setErr('email', '');
          if (!bodyValid()) { setErr('body', errors.body); firstInvalid = firstInvalid || bodyEl; }
          else setErr('body', '');
          if (firstInvalid && typeof firstInvalid.focus === 'function') firstInvalid.focus();
          return !firstInvalid;
        }
        topics.forEach(function(btn){
          btn.addEventListener('click', function(){
            selectedTopic = btn.getAttribute('data-topic') || '';
            topics.forEach(function(x){ x.classList.remove('is-on'); x.setAttribute('aria-pressed', x === btn ? 'true' : 'false'); });
            btn.classList.add('is-on');
            var g = guides[selectedTopic];
            if (guide && g) guide.textContent = g + '。';
            if (bodyEl && g) bodyEl.setAttribute('placeholder', g);
            setErr('topic', '');
          });
        });
        emailEl.addEventListener('input', function(){ if (emailValid()) setErr('email', ''); });
        bodyEl.addEventListener('input', function(){ if (bodyValid()) setErr('body', ''); });
        function proofIssuedAt(proof){
          var parts = String(proof || '').split('.');
          return parts.length >= 4 && parts[0] === 'v1' ? Number(parts[1]) : 0;
        }
        function refreshProof(){
          return fetch(proofEndpoint, { headers: { accept: 'application/json' }, credentials: 'same-origin' })
            .then(function(r){ return r.json(); })
            .then(function(d){
              if (!d || !d.ok || !d.proof) return null;
              proofEl.value = d.proof;
              var wait = Math.max(0, 2800 - (Date.now() - (proofIssuedAt(d.proof) || Date.now())));
              return new Promise(function(resolve){ setTimeout(function(){ resolve(d.proof); }, wait); });
            }).catch(function(){ return null; });
        }
        function payload(){
          return {
            category: selectedTopic || 'other',
            message: String(bodyEl.value || '').trim(),
            email: String(emailEl.value || '').trim(),
            sourceUrl: location.href,
            contextLabel: document.title,
            website: '',
            contactProof: proofEl.value || ''
          };
        }
        function send(allowRefresh){
          submitBtn.disabled = true;
          fetch(submitEndpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'same-origin',
            body: JSON.stringify(payload())
          }).then(function(res){
            return res.json().catch(function(){ return {}; }).then(function(data){ return { res: res, data: data }; });
          }).then(function(result){
            var res = result.res, data = result.data;
            if (res.ok && data && data.ok) {
              formPanel.hidden = true;
              failedPanel.hidden = true;
              donePanel.hidden = false;
              return;
            }
            var code = data && data.error ? data.error : '';
            if (code === 'invalid_email') { setErr('email', errors.email); emailEl.focus(); return; }
            if (code === 'message_too_short') { setErr('body', errors.body); bodyEl.focus(); return; }
            if (code === 'invalid_category') { setErr('topic', errors.topic); return; }
            if (code === 'contact_antispam_failed' && allowRefresh) {
              refreshProof().then(function(fresh){
                if (fresh) send(false);
                else { showFailed(); }
              });
              return;
            }
            showFailed();
          }).catch(function(){ showFailed(); }).then(function(){ submitBtn.disabled = false; });
        }
        function showFailed(){
          formPanel.hidden = true;
          donePanel.hidden = true;
          failedPanel.hidden = false;
        }
        root.querySelector('[data-report-back]').addEventListener('click', function(){
          failedPanel.hidden = true;
          donePanel.hidden = true;
          formPanel.hidden = false;
        });
        form.addEventListener('submit', function(ev){
          ev.preventDefault();
          if (!validateAll()) return;
          send(true);
        });
      })();
    </script>
  </section>`;
}

const DOC_TERM_DEFINITIONS: DocTerm[] = [
  { label: "生物多様性", href: "/learn/terms/biodiversity", hint: "生態系、種、遺伝子の多様さを合わせて見る考え方。" },
  { label: "生態系サービス", href: "/learn/terms/ecosystem-services", hint: "自然が暮らしや社会を支える働き。" },
  { label: "ネイチャーポジティブ", href: "/learn/terms/nature-positive", hint: "自然の損失を止め、回復へ向ける考え方。" },
  { label: "30by30", href: "/learn/terms/30by30", hint: "2030年までに陸と海の30%以上を保全する国際目標。" },
  { label: "自然共生サイト", href: "/learn/terms/nature-symbiosis-site", hint: "民間や地域の保全管理地を国が認定する制度。" },
  { label: "OECM", href: "/learn/terms/oecm", hint: "保護区以外で生物多様性保全に貢献している地域を評価する考え方。" },
  { label: "TNFD", href: "/learn/terms/tnfd", hint: "自然関連のリスクや機会を企業が開示するための国際的な枠組み。" },
  { label: "自然資本", href: "/learn/terms/natural-capital", hint: "自然を社会や経済を支える資本として見る考え方。" },
  { label: "生物多様性クレジット", href: "/learn/terms/biodiversity-credits", hint: "自然の保全や回復を資金化する仕組みとして議論される考え方。" },
  { label: "昆明・モントリオール生物多様性枠組み", href: "/learn/terms/kunming-montreal-gbf", hint: "2030年へ向けた国際的な生物多様性目標の枠組み。" },
  { label: "市民科学", href: "/learn/terms/citizen-science", hint: "一般の人が観察、記録、確認に参加する科学の進め方。" },
  { label: "BioMonWeek", href: "/learn/terms/biomonweek", hint: "2026年に始まった欧州の生物多様性モニタリング会議。" },
  { label: "生物多様性モニタリング", href: "/learn/terms/biodiversity-monitoring", hint: "同じ場所や条件で記録を重ね、生きものの変化を見守ること。" },
  { label: "市民参加型モニタリング", href: "/learn/terms/participatory-monitoring", hint: "地域の人や参加者が継続的に観察を残す仕組み。" },
  { label: "定点観察", href: "/learn/terms/fixed-point-observation", hint: "同じ場所をくり返し見て、季節や年ごとの変化を残す観察。" },
  { label: "観察努力量", href: "/learn/terms/sampling-effort", hint: "時間、人数、距離、範囲など、どれくらい探したかを表す情報。" },
  { label: "ベースライン", href: "/learn/terms/baseline", hint: "あとで変化を比べるための基準時点の状態。" },
  { label: "同定", href: "/learn/terms/identification", hint: "見つけた生きものの名前や分類を、根拠と一緒に確かめること。" },
  { label: "AI候補", href: "/learn/terms/ai-candidate", hint: "AIが出す名前や見分け方のヒント。確定名ではありません。" },
  { label: "quick capture", href: "/learn/terms/quick-capture", hint: "散歩や旅先の発見を、まず写真・場所・時刻で残す軽い記録。" },
  { label: "survey", href: "/learn/terms/survey", hint: "対象、時間、努力量をそろえて残す、調査に近い記録。" },
  { label: "Evidence Tier", href: "/learn/terms/evidence-tier", hint: "記録をどの強さで研究・報告に使えるかを分ける信頼段階。" },
  { label: "open dispute", href: "/learn/terms/open-dispute", hint: "別分類、証拠不足、位置や日付の疑問など、未解決の反対意見。" },
  { label: "位置情報", href: "/learn/terms/location-data", hint: "観察した場所の情報。公開時は安全のため精度を落とす場合があります。" },
  { label: "希少種", href: "/learn/terms/rare-species", hint: "保護上、位置情報や公開範囲に配慮が必要な生きもの。" },
  { label: "環境DNA", href: "/learn/terms/environmental-dna", hint: "水、土、空気などに残る生物由来のDNAを調べる技術。" },
  { label: "GBIF", href: "/learn/terms/gbif", hint: "世界中の生物多様性データを共有する国際的な情報基盤。" },
  { label: "Darwin Core", href: "/learn/terms/darwin-core", hint: "生物多様性データを交換しやすくするための標準語彙。" },
  { label: "DwC-A", href: "/learn/terms/dwca", hint: "Darwin Core形式のデータをまとめて配布するためのアーカイブ形式。" },
  { label: "分類名", href: "/learn/terms/taxonomy-name", hint: "生きものを分類体系の中で扱うための名前。" },
  { label: "データセット", href: "/learn/terms/dataset", hint: "一定の目的や形式でまとめられた観察・標本などのデータ群。" },
  { label: "自然とのつながり", href: "/learn/terms/nature-connectedness", hint: "自分が自然の一部だと感じる主観的な関係性。" },
  { label: "注意回復理論", href: "/learn/terms/attention-restoration-theory", hint: "自然環境が疲れた注意の回復を助ける可能性を説明する理論。" },
  { label: "バイオフィリア仮説", href: "/learn/terms/biophilia-hypothesis", hint: "人には生命や自然へ向かう傾向があるとする考え方。" },
  { label: "One Health", href: "/learn/terms/one-health", hint: "人、動物、環境の健康をつながったものとして扱う考え方。" },
];

const DOC_TERM_LABELS_EN: Record<string, string> = {
  "/learn/terms/biodiversity": "Biodiversity",
  "/learn/terms/ecosystem-services": "Ecosystem services",
  "/learn/terms/nature-positive": "Nature positive",
  "/learn/terms/nature-symbiosis-site": "Nature Coexistence Sites",
  "/learn/terms/natural-capital": "Natural capital",
  "/learn/terms/biodiversity-credits": "Biodiversity credits",
  "/learn/terms/biodiversity-monitoring": "Biodiversity monitoring",
  "/learn/terms/nature-connectedness": "Nature connectedness",
  "/learn/terms/attention-restoration-theory": "Attention restoration theory",
  "/learn/terms/biophilia-hypothesis": "Biophilia hypothesis",
  "/learn/terms/sampling-effort": "Sampling effort",
  "/learn/terms/identification": "Identification",
  "/learn/terms/ai-candidate": "AI suggestion",
  "/learn/terms/location-data": "Location data",
  "/learn/terms/rare-species": "Rare species",
};

function docTermLabel(term: DocTerm, lang: SiteLang): string {
  return lang === "ja" ? term.label : DOC_TERM_LABELS_EN[term.href] ?? term.label;
}

function docTermJaOnlyNote(term: DocTerm, lang: SiteLang): string {
  if (lang === "ja") return "";
  const slug = term.href.split("/").pop() ?? "";
  return hasLocalizedLongform(lang, `term-${slug}`) ? "" : ` <small class="learn-term-ja-only">(Japanese)</small>`;
}

function stripHtmlTags(html: string): string {
  return html.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
}

function headingSlug(text: string, used: Set<string>): string {
  const ascii = text
    .normalize("NFKD")
    .replace(/[^\p{Letter}\p{Number}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase();
  const base = ascii || "section";
  let slug = base;
  let index = 2;
  while (used.has(slug)) {
    slug = `${base}-${index}`;
    index += 1;
  }
  used.add(slug);
  return slug;
}

function headingsFromHtml(html: string): DocHeading[] {
  const used = new Set<string>();
  const headings: DocHeading[] = [];
  const pattern = /<h([2-3])>(.*?)<\/h\1>/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(html)) !== null) {
    const text = stripHtmlTags(match[2] ?? "");
    if (!text) continue;
    headings.push({ id: headingSlug(text, used), level: Number(match[1] ?? 2), text });
  }
  return headings;
}

function withHeadingIds(html: string, headings: DocHeading[]): string {
  let index = 0;
  return html.replace(/<h([2-3])>(.*?)<\/h\1>/g, (match, level: string, content: string) => {
    const heading = headings[index];
    index += 1;
    if (!heading) return match;
    return `<h${level} id="${escapeHtml(heading.id)}">${content}</h${level}>`;
  });
}

function normalizeArticleHeading(html: string, meta: MarketingPageMeta, stripFirstHeading = false): string {
  if (stripFirstHeading || meta.bodyPageId === "learn-index") {
    return html.replace(/<h1>.*?<\/h1>\s*/, "");
  }
  return html.replace(/<h1>(.*?)<\/h1>/, (_match, content: string) =>
    `<p class="doc-entry-title">${content}</p><p class="doc-official-note">${escapeHtml(meta.lead)}</p>`,
  );
}

function shouldShowTermHints(meta: MarketingPageMeta): boolean {
  return meta.bodyPageId.startsWith("learn-") && meta.bodyPageId !== "learn-index" && meta.bodyPageId !== "learn-updates";
}

function applyTermHints(html: string, basePath: string, lang: SiteLang): string {
  const terms = DOC_TERM_DEFINITIONS.filter((term) => html.includes(term.label));
  if (terms.length === 0) return html;
  return `${html}<aside class="doc-term-notes" aria-label="関連用語">
    <strong>関連用語</strong>
    <dl>${terms.slice(0, 8).map((term) => `<div><dt><a href="${escapeHtml(appendLangToHref(withBasePath(basePath, term.href), lang))}">${escapeHtml(term.label)}</a></dt><dd>${escapeHtml(term.hint)}</dd></div>`).join("")}</dl>
  </aside>`;
}

function renderDocHeader(basePath: string, lang: SiteLang, meta: MarketingPageMeta): string {
  return `<header class="doc-page-header">
    <p class="doc-page-kicker">${escapeHtml(meta.eyebrow)}</p>
    <h1>${escapeHtml(meta.heading)}</h1>
    ${renderAfterActions(basePath, lang, meta.afterActions)}
  </header>`;
}

type LearnHubSection = {
  title: string;
  body: string;
  paths: string[];
};

type LearnHubCopy = {
  ariaLabel: string;
  summary: string;
  sections: LearnHubSection[];
  termsTitle: string;
  termsBody: string;
};

const LEARN_HUB_COPY: Record<SiteLang, LearnHubCopy> = {
  ja: {
    ariaLabel: "読み物ハブ",
    summary: "ZUKAN の読み物は、観察の始め方、名前の確かめ方、地域や研究で活かすための考え方を、1テーマ1ページで整理しています。",
    sections: [
      {
        title: "はじめて使う",
        body: "名前が分からなくても、写真・場所・時刻からあとで育つ記録にする。",
        paths: ["/learn/identification-basics", "/learn/field-loop", "/learn/biodiversity"],
      },
      {
        title: "記録を活かす",
        body: "一人の発見を、地域や研究で読み返せる材料へ近づける。",
        paths: ["/learn/citizen-science", "/learn/methodology", "/learn/biomonweek"],
      },
      {
        title: "社会と暮らしにつなぐ",
        body: "政策、企業活動、ウェルビーイング、技術を言いすぎず読む。",
        paths: ["/learn/policy-and-business", "/learn/wellbeing", "/learn/technology", "/learn/invasive-species-reporting"],
      },
    ],
    termsTitle: "用語から探す",
    termsBody: "記事が増えても、概念ページから戻れるように入口を分けておく。",
  },
  en: {
    ariaLabel: "Reading hub",
    summary: "ZUKAN reading pages are organized as one topic per page: how to start observing, how to check names, and how records can support places, research, and everyday learning.",
    sections: [
      {
        title: "Start here",
        body: "Make a record that can grow later, even before you know the name.",
        paths: ["/learn/identification-basics", "/learn/field-loop", "/learn/biodiversity"],
      },
      {
        title: "Use records",
        body: "Turn one person's find into material that a place or research team can read again.",
        paths: ["/learn/citizen-science", "/learn/methodology", "/learn/biomonweek"],
      },
      {
        title: "Connect to life and society",
        body: "Read policy, business, wellbeing, and technology without overclaiming.",
        paths: ["/learn/policy-and-business", "/learn/wellbeing", "/learn/technology"],
      },
    ],
    termsTitle: "Find by term",
    termsBody: "As the library grows, term pages stay as stable ways back into the ideas.",
  },
  es: {
    ariaLabel: "Centro de lectura",
    summary: "Las lecturas de ZUKAN están organizadas como un tema por página: cómo empezar a observar, cómo revisar nombres y cómo usar registros en lugares, investigación y aprendizaje cotidiano.",
    sections: [
      {
        title: "Empezar",
        body: "Crear un registro que pueda crecer después, incluso antes de saber el nombre.",
        paths: ["/learn/identification-basics", "/learn/field-loop", "/learn/biodiversity"],
      },
      {
        title: "Usar registros",
        body: "Convertir el hallazgo de una persona en material que una comunidad o un equipo de investigación pueda volver a leer.",
        paths: ["/learn/citizen-science", "/learn/methodology", "/learn/biomonweek"],
      },
      {
        title: "Conectar con la vida y la sociedad",
        body: "Leer política, empresas, bienestar y tecnología sin exagerar.",
        paths: ["/learn/policy-and-business", "/learn/wellbeing", "/learn/technology"],
      },
    ],
    termsTitle: "Buscar por término",
    termsBody: "A medida que crece la biblioteca, las páginas de términos mantienen entradas estables.",
  },
  "pt-BR": {
    ariaLabel: "Centro de leitura",
    summary: "As leituras de ZUKAN são organizadas como um tema por página: como começar a observar, como conferir nomes e como usar registros em lugares, pesquisa e aprendizagem cotidiana.",
    sections: [
      {
        title: "Começar",
        body: "Criar um registro que possa crescer depois, mesmo antes de saber o nome.",
        paths: ["/learn/identification-basics", "/learn/field-loop", "/learn/biodiversity"],
      },
      {
        title: "Usar registros",
        body: "Transformar o achado de uma pessoa em material que uma comunidade ou equipe de pesquisa possa ler de novo.",
        paths: ["/learn/citizen-science", "/learn/methodology", "/learn/biomonweek"],
      },
      {
        title: "Conectar com a vida e a sociedade",
        body: "Ler política, empresas, bem-estar e tecnologia sem exagerar.",
        paths: ["/learn/policy-and-business", "/learn/wellbeing", "/learn/technology"],
      },
    ],
    termsTitle: "Buscar por termo",
    termsBody: "À medida que a biblioteca cresce, as páginas de termos mantêm entradas estáveis.",
  },
};

const LEARN_HUB_TERM_PRIORITY = [
  "/learn/terms/nature-connectedness",
  "/learn/terms/biomonweek",
  "/learn/terms/biodiversity-monitoring",
  "/learn/terms/sampling-effort",
  "/learn/terms/attention-restoration-theory",
  "/learn/terms/biophilia-hypothesis",
  "/learn/terms/one-health",
  "/learn/terms/identification",
  "/learn/terms/ai-candidate",
  "/learn/terms/location-data",
  "/learn/terms/rare-species",
  "/learn/terms/tnfd",
];

const LEARN_HUB_TITLE_OVERRIDES: Partial<Record<SiteLang, Record<string, string>>> = {
  ja: {
    "/learn/methodology": "記録・データ・信頼性について",
  },
  es: {
    "/learn/identification-basics": "Cuando no sabes el nombre",
    "/learn/field-loop": "El ciclo de observación",
    "/learn/biodiversity": "Bases de biodiversidad",
    "/learn/citizen-science": "Ciencia ciudadana",
    "/learn/methodology": "Registros, datos y confianza",
    "/learn/biomonweek": "Leer BioMonWeek 2026",
    "/learn/policy-and-business": "Política, empresas y naturaleza",
    "/learn/wellbeing": "Naturaleza y bienestar",
    "/learn/technology": "Naturaleza y tecnología",
  },
  "pt-BR": {
    "/learn/identification-basics": "Quando você não sabe o nome",
    "/learn/field-loop": "O ciclo de observação",
    "/learn/biodiversity": "Bases de biodiversidade",
    "/learn/citizen-science": "Ciência cidadã",
    "/learn/methodology": "Registros, dados e confiança",
    "/learn/biomonweek": "Ler BioMonWeek 2026",
    "/learn/policy-and-business": "Política, empresas e natureza",
    "/learn/wellbeing": "Natureza e bem-estar",
    "/learn/technology": "Natureza e tecnologia",
  },
};

function learnHubPage(path: string): SitePageDefinition | null {
  return listMarketingPages().find((page) => page.path === path) ?? null;
}

function renderLearnWikiItem(basePath: string, lang: SiteLang, path: string): string {
  const page = learnHubPage(path);
  if (!page) return "";
  const href = appendLangToHref(withBasePath(basePath, page.path), lang);
  const title = LEARN_HUB_TITLE_OVERRIDES[lang]?.[path] ?? sitePageLabel(page, lang);
  return `<li>
    <a href="${escapeHtml(href)}">${escapeHtml(title)}</a>
    <span>${escapeHtml(sitePageSummary(page, lang))}</span>
  </li>`;
}

function renderLearnIndexHub(basePath: string, lang: SiteLang): string {
  const copy = LEARN_HUB_COPY[lang];
  const sections = copy.sections.map((section) => `<section class="learn-hub-section">
    <div class="learn-wiki-section-head">
      <h2>${escapeHtml(section.title)}</h2>
      <p>${escapeHtml(section.body)}</p>
    </div>
    <ul class="learn-wiki-list">
      ${section.paths.map((path) => renderLearnWikiItem(basePath, lang, path)).join("")}
    </ul>
  </section>`).join("");
  const prioritizedTerms = [
    ...LEARN_HUB_TERM_PRIORITY
      .map((href) => DOC_TERM_DEFINITIONS.find((term) => term.href === href))
      .filter((term): term is DocTerm => Boolean(term)),
    ...DOC_TERM_DEFINITIONS,
  ];
  const glossaryTerms = Array.from(new Map(prioritizedTerms.map((term) => [term.href, term])).values()).slice(0, 20)
    .map((term) => `<a href="${escapeHtml(appendLangToHref(withBasePath(basePath, term.href), lang))}">${escapeHtml(docTermLabel(term, lang))}${docTermJaOnlyNote(term, lang)}</a>`)
    .join("");

  return `<div class="learn-wiki" aria-label="${escapeHtml(copy.ariaLabel)}">
    <section class="learn-wiki-summary">
      <p>${escapeHtml(copy.summary)}</p>
    </section>
    ${sections}
    <section class="learn-hub-section learn-hub-terms">
      <div class="learn-wiki-section-head">
        <h2>${escapeHtml(copy.termsTitle)}</h2>
        <p>${escapeHtml(copy.termsBody)}</p>
      </div>
      <div class="learn-wiki-term-cloud">${glossaryTerms}</div>
    </section>
  </div>`;
}

const DOC_NAV_COPY: Record<SiteLang, { aria: string; source: string; toc: string; canonical: string }> = {
  ja: { aria: "読み物ナビゲーション", source: "公式解説", toc: "目次", canonical: "canonical" },
  en: { aria: "Reading navigation", source: "Official guide", toc: "Contents", canonical: "canonical" },
  es: { aria: "Navegación de lectura", source: "Guía oficial", toc: "Contenido", canonical: "canonical" },
  "pt-BR": { aria: "Navegação de leitura", source: "Guia oficial", toc: "Conteúdo", canonical: "canonical" },
};

function renderDocToc(headings: DocHeading[], meta: MarketingPageMeta, page: SitePageDefinition, lang: SiteLang, plainReader = false): string {
  const items = headings.slice(0, 12).map((heading) =>
    `<a class="doc-toc-link doc-toc-l${heading.level}" href="#${escapeHtml(heading.id)}">${escapeHtml(heading.text)}</a>`,
  ).join("");
  if (plainReader && !items) {
    return "";
  }
  const copy = DOC_NAV_COPY[lang];
  return `<aside class="doc-sidebar" aria-label="${escapeHtml(copy.aria)}">
    <div class="doc-sidebar-inner">
      ${plainReader ? "" : `<div class="doc-source-badge">
        <span>${escapeHtml(copy.source)}</span>
        <strong>${escapeHtml(meta.eyebrow)}</strong>
      </div>`}
      ${items ? `<nav class="doc-toc" aria-label="${escapeHtml(copy.toc)}"><span>${escapeHtml(copy.toc)}</span>${items}</nav>` : ""}
      ${plainReader || page.path === "/terms" ? "" : `<div class="doc-seo-note">
        <span>${escapeHtml(copy.canonical)}</span>
        <strong>${escapeHtml(page.path)}</strong>
      </div>`}
    </div>
  </aside>`;
}

function scriptJson(value: unknown): string {
  return JSON.stringify(value).replace(/</g, "\\u003c");
}

function renderStructuredData(meta: MarketingPageMeta, page: SitePageDefinition, lang: SiteLang, canonicalPath: string, headings: DocHeading[]): string {
  const url = `${PRODUCTION_PUBLIC_ORIGIN}${canonicalPath}`;
  const pageType = meta.bodyPageId === "faq" ? "FAQPage" : "Article";
  const graph = [
    {
      "@type": "WebSite",
      "@id": `${PRODUCTION_PUBLIC_ORIGIN}/#website`,
      name: "ZUKAN",
      url: `${PRODUCTION_PUBLIC_ORIGIN}/`,
      inLanguage: lang,
    },
    {
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "ZUKAN", item: `${PRODUCTION_PUBLIC_ORIGIN}/` },
        { "@type": "ListItem", position: 2, name: sitePageLabel(page, lang), item: url },
      ],
    },
    {
      "@type": pageType,
      "@id": `${url}#article`,
      headline: meta.heading,
      description: meta.lead,
      name: meta.title,
      url,
      inLanguage: lang,
      isPartOf: { "@id": `${PRODUCTION_PUBLIC_ORIGIN}/#website` },
      publisher: { "@type": "Organization", name: "ZUKAN", url: `${PRODUCTION_PUBLIC_ORIGIN}/` },
      about: headings.slice(0, 8).map((heading) => heading.text),
    },
  ];
  return `<script type="application/ld+json">${scriptJson({ "@context": "https://schema.org", "@graph": graph })}</script>`;
}

const LEGACY_LEARNING_REDIRECTS: Record<string, string> = {
  "01_fundamentals/intro": "/learn/biodiversity",
  "01_fundamentals/japan": "/learn/biodiversity",
  "01_fundamentals/three-levels": "/learn/biodiversity",
  "01_fundamentals/what-is-biodiversity": "/learn/biodiversity",
  "02_international-policy/30by30": "/learn/terms/30by30",
  "02_international-policy/cbd": "/learn/policy-and-business",
  "02_international-policy/gbf": "/learn/terms/kunming-montreal-gbf",
  "02_international-policy/kunming-montreal-gbf": "/learn/terms/kunming-montreal-gbf",
  "03_japan-policy/30by30": "/learn/terms/30by30",
  "03_japan-policy/nature-positive": "/learn/terms/nature-positive",
  "03_japan-policy/nature-symbiosis-sites": "/learn/terms/nature-symbiosis-site",
  "04_business-economy/biodiversity-credits": "/learn/terms/biodiversity-credits",
  "04_business-economy/nature-positive-business": "/learn/terms/nature-positive",
  "04_business-economy/esg-biodiversity": "/learn/policy-and-business",
  "04_business-economy/natural-capital": "/learn/terms/natural-capital",
  "04_business-economy/tnfd": "/learn/terms/tnfd",
  "05_citizen-science/citizen-science-intro": "/learn/terms/citizen-science",
  "05_citizen-science/existing-platforms": "/learn/citizen-science",
  "05_citizen-science/participatory-monitoring": "/learn/terms/participatory-monitoring",
  "06_wellbeing/attention-restoration": "/learn/terms/attention-restoration-theory",
  "06_wellbeing/biodiversity-subjective-wellbeing": "/learn/wellbeing",
  "06_wellbeing/biophilia-hypothesis": "/learn/terms/biophilia-hypothesis",
  "06_wellbeing/bird-watching-mental-health": "/learn/wellbeing",
  "06_wellbeing/citizen-science-wellbeing": "/learn/wellbeing",
  "06_wellbeing/nature-connectedness": "/learn/terms/nature-connectedness",
  "06_wellbeing/nature-wellbeing": "/learn/wellbeing",
  "07_technology/biodiversity-ai-dataset": "/learn/terms/dataset",
  "07_technology/gbif-backbone-taxonomy": "/learn/terms/gbif",
  "07_technology/edna-ai": "/learn/terms/environmental-dna",
};

function legacyLearningTarget(url: string): string {
  const parsed = new URL(url, PRODUCTION_PUBLIC_ORIGIN);
  const category = parsed.searchParams.get("category") ?? "";
  const slug = parsed.searchParams.get("slug") ?? "";
  return LEGACY_LEARNING_REDIRECTS[`${category}/${slug}`] ?? "/learn";
}

const LOWER_PAGE_STYLES = `
  .lower-page { display: grid; gap: 24px; }
  .lower-page.is-article { max-width: 1180px; margin: 0 auto; padding: 0 clamp(16px, 3vw, 28px) 54px; }
  .shell.shell-layout-reading:has(.doc-reading-layout) { --ikimon-shell-target-max: 1180px; }
  .doc-reading-layout { display: grid; grid-template-columns: minmax(0, 1fr) 248px; gap: clamp(22px, 4vw, 42px); align-items: start; }
  .doc-article { width: 100%; max-width: 760px; margin: 0 auto; }
  .doc-page-header { margin: 0 0 30px; padding: 22px 0 18px; border-bottom: 1px solid rgba(15,23,42,.12); }
  .doc-page-header h1 { margin: 0 0 10px; color: #0f172a; font-size: clamp(30px, 4vw, 42px); line-height: 1.22; letter-spacing: 0; font-weight: 900; }
  .doc-page-header p { max-width: 720px; margin: 0; color: #334155; font-size: 16px; line-height: 1.85; }
  .doc-page-header .doc-page-kicker { margin: 0 0 8px; color: #64748b; font-size: 14px; line-height: 1.4; font-weight: 900; letter-spacing: .08em; text-transform: uppercase; }
  .doc-prose { background: transparent; border: 0; box-shadow: none; padding: 0; }
  .doc-entry-title { margin: 0 0 10px; color: #0f172a; font-size: 17px; font-weight: 900; line-height: 1.55; }
  .doc-official-note { margin: 0 0 28px; padding: 14px 16px; border-left: 3px solid #10b981; background: #f8fafc; color: #334155; font-size: 14px; line-height: 1.85; }
  .doc-prose h1, .doc-prose h2, .doc-prose h3 { color: #0f172a; letter-spacing: 0; scroll-margin-top: 92px; }
  .doc-prose h1 { margin: 0 0 18px; font-size: 28px; line-height: 1.28; }
  .doc-prose h2 { margin: 40px 0 12px; padding-top: 10px; border-top: 1px solid rgba(15,23,42,.08); font-size: 23px; line-height: 1.35; }
  .doc-prose h3 { margin: 28px 0 10px; font-size: 18px; line-height: 1.45; }
  .doc-prose p, .doc-prose li { color: #334155; font-size: 16px; line-height: 2; }
  .doc-prose p { margin: 0 0 18px; }
  .doc-prose ul, .doc-prose ol { margin: 0 0 22px; padding-left: 1.45em; display: grid; gap: 8px; }
  .doc-prose strong { color: #0f172a; font-weight: 900; }
  .doc-prose a { color: #047857; font-weight: 850; text-underline-offset: 4px; text-decoration-thickness: 1px; }
  .doc-prose blockquote { margin: 24px 0; padding: 16px 18px; border-left: 3px solid #10b981; background: #f8fafc; color: #334155; }
  .doc-term-notes { margin-top: 34px; padding: 18px 0 0; border-top: 1px solid rgba(15,23,42,.08); }
  .doc-term-notes > strong { display: block; margin-bottom: 10px; color: #0f172a; font-size: 14px; }
  .doc-term-notes dl { display: grid; gap: 10px; margin: 0; }
  .doc-term-notes div { display: grid; gap: 2px; padding: 10px 12px; border-radius: 8px; background: #f8fafc; }
  .doc-term-notes dt { color: #065f46; font-size: 14px; font-weight: 900; }
  main a[href*="/terms/"] { display: inline-block; }
  .doc-term-notes dt a { display: inline-flex; align-items: center; min-height: 44px; color: inherit; text-decoration: none; }
  .doc-term-notes dt a:hover { text-decoration: underline; text-underline-offset: 3px; }
  .doc-term-notes dd { margin: 0; color: #475569; font-size: 14px; line-height: 1.7; }
  .doc-sidebar { position: sticky; top: 82px; }
  .doc-sidebar-inner { display: grid; gap: 18px; padding-left: 18px; border-left: 1px solid rgba(15,23,42,.1); }
  .doc-source-badge, .doc-seo-note { display: grid; gap: 4px; }
  .doc-source-badge span, .doc-seo-note span, .doc-toc > span { color: #64748b; font-size: 14px; font-weight: 900; letter-spacing: .08em; text-transform: uppercase; }
  .doc-source-badge strong, .doc-seo-note strong { color: #0f172a; font-size: 14px; line-height: 1.55; word-break: break-word; }
  .doc-toc { display: grid; gap: 3px; }
  .doc-toc-link { display: block; padding: 6px 0; color: #475569; font-size: 14px; line-height: 1.45; text-decoration: none; border-radius: 6px; }
  .doc-toc-link:hover { color: #047857; }
  .doc-toc-l3 { padding-left: 14px; font-size: 14px; color: #64748b; }
  .doc-link-strip { display: flex; flex-wrap: wrap; justify-content: flex-start; gap: 10px 14px; margin-top: 16px; }
  .doc-link-strip a { min-height: 44px; display: inline-flex; align-items: center; }
  .doc-link-strip .link-arrow { color: #047857; font-size: 14px; font-weight: 900; text-decoration: underline; text-underline-offset: 4px; }
  .doc-reading-layout.is-community-product { grid-template-columns: minmax(0, 760px); justify-content: center; }
  .community-product-actions { max-width: 760px; margin: 8px auto 0; }
  .community-product-actions > h2 { margin: 0 0 14px; font-size: clamp(22px, 4vw, 30px); }
  .community-product-actions > div { display: grid; gap: 10px; }
  .community-product-actions a { min-height: 72px; display: grid; align-content: center; gap: 4px; padding: 14px 16px; border: 1px solid rgba(15, 23, 42, .1); border-radius: 16px; background: #fff; color: #10251a; text-decoration: none; }
  .community-product-actions a strong { font-size: 15px; }
  .community-product-actions a span { color: #64748b; font-size: 14px; line-height: 1.6; }
  .community-product-actions a:focus-visible { outline: 3px solid #f5b842; outline-offset: 3px; }
  .field-program-demo { display: grid; gap: 18px; max-width: 1040px; margin: 0 auto 18px; padding: 20px 0 28px; border-bottom: 1px solid rgba(15,23,42,.08); }
  .field-program-demo-head { display: grid; gap: 8px; max-width: 760px; }
  .field-program-demo-head span { color: #047857; font-size: 14px; font-weight: 950; letter-spacing: .08em; text-transform: uppercase; }
  .field-program-demo-head h2 { margin: 0; color: #0f172a; font-size: clamp(24px, 3.4vw, 34px); line-height: 1.25; letter-spacing: 0; }
  .field-program-demo-head p { margin: 0; color: #475569; font-size: 15px; line-height: 1.8; font-weight: 720; }
  .field-program-demo-grid { display: grid; grid-template-columns: minmax(0, 1.12fr) minmax(300px, .88fr); gap: 14px; align-items: stretch; }
  .field-program-demo-map { position: relative; min-height: 320px; overflow: hidden; border-radius: 8px; border: 1px solid rgba(15,23,42,.08); background: #eef8f6; }
  .field-program-demo-map::before { content: ""; position: absolute; inset: 0; background-image: linear-gradient(0deg, rgba(15,23,42,.05) 1px, transparent 1px), linear-gradient(90deg, rgba(15,23,42,.05) 1px, transparent 1px); background-size: 34px 34px; }
  .field-program-demo-map::after { content: ""; position: absolute; inset: 0; background: linear-gradient(110deg, rgba(14,165,233,.12), transparent 34%), linear-gradient(30deg, transparent 58%, rgba(16,185,129,.14)); }
  .field-program-demo-map-label { position: absolute; left: 14px; top: 14px; z-index: 2; display: grid; gap: 3px; padding: 10px 12px; border-radius: 8px; background: rgba(255,255,255,.9); box-shadow: 0 10px 22px rgba(15,23,42,.08); }
  .field-program-demo-map-label strong { color: #0f172a; font-size: 14px; line-height: 1.35; }
  .field-program-demo-map-label span { color: #64748b; font-size: 14px; font-weight: 850; }
  .field-program-demo-point { position: absolute; z-index: 2; left: var(--x); top: var(--y); transform: translate(-50%, -50%); display: grid; gap: 5px; justify-items: center; }
  .field-program-demo-point b { display: grid; place-items: center; width: 32px; height: 32px; border-radius: 999px; background: #0f766e; color: #fff; border: 2px solid #fff; box-shadow: 0 12px 24px rgba(15,118,110,.26); font-size: 14px; }
  .field-program-demo-point span { max-width: 150px; padding: 5px 8px; border-radius: 8px; background: rgba(255,255,255,.92); color: #0f172a; font-size: 14px; line-height: 1.35; font-weight: 900; text-align: center; box-shadow: 0 10px 20px rgba(15,23,42,.08); }
  .field-program-demo-recap { display: grid; gap: 12px; padding: 16px; border-radius: 8px; border: 1px solid rgba(15,23,42,.08); background: #fff; box-shadow: 0 12px 30px rgba(15,23,42,.05); }
  .field-program-demo-recap header { display: grid; gap: 4px; padding-bottom: 10px; border-bottom: 1px solid rgba(15,23,42,.08); }
  .field-program-demo-recap header span { color: #047857; font-size: 14px; font-weight: 950; letter-spacing: .08em; text-transform: uppercase; }
  .field-program-demo-recap header strong { color: #0f172a; font-size: 16px; line-height: 1.35; }
  .field-program-demo-recap dl { display: grid; gap: 8px; margin: 0; }
  .field-program-demo-recap div { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 8px; align-items: baseline; padding: 9px 0; border-bottom: 1px solid rgba(15,23,42,.06); }
  .field-program-demo-recap dt { color: #475569; font-size: 14px; line-height: 1.5; font-weight: 820; }
  .field-program-demo-recap dd { margin: 0; color: #0f172a; font-size: 14px; font-weight: 950; }
  .field-program-demo-note { margin: 0; padding: 10px 12px; border-radius: 8px; background: #f8fafc; color: #475569; font-size: 14px; line-height: 1.65; font-weight: 760; }
  .field-program-demo-actions { display: flex; flex-wrap: wrap; gap: 10px; }
  .field-program-demo-actions a { min-height: 38px; display: inline-flex; align-items: center; justify-content: center; padding: 8px 12px; border-radius: 8px; background: #0f172a; color: #fff; font-size: 14px; font-weight: 900; text-decoration: none; }
  .field-program-demo-actions a + a { background: #fff; color: #0f172a; border: 1px solid rgba(15,23,42,.12); }
  html body .field-program-demo-actions a[href]:is(:link,:visited) { color: #fff; }
  html body .field-program-demo-actions a[href] + a:is(:link,:visited) { color: #0f172a; }
  .route-gateway { max-width: 760px; margin: 6px auto 0; border-top: 1px solid rgba(15,23,42,.08); padding-top: 24px; }
  .route-gateway .section-header p { max-width: 620px; }
  .route-gateway-grid { display: grid; gap: 10px; }
  .route-gateway-card { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 8px 16px; align-items: center; padding: 14px 0; border-bottom: 1px solid rgba(15,23,42,.07); text-decoration: none; }
  .route-gateway-card h3 { grid-column: 1; margin: 0; color: #0f172a; font-size: 16px; line-height: 1.45; }
  .route-gateway-card p { margin: 0; color: #64748b; font-size: 14px; line-height: 1.7; }
  .route-gateway-card .eyebrow { grid-column: 1 / -1; margin: 0; color: #047857; font-size: 14px; font-weight: 900; letter-spacing: .08em; text-transform: uppercase; }
  .route-gateway-card span:last-child { grid-column: 2; grid-row: 2 / span 2; color: #047857; font-weight: 900; font-size: 14px; }
  .is-learn-hub .doc-reading-layout { grid-template-columns: minmax(0, 1fr) 220px; }
  .is-learn-hub .doc-article { max-width: 900px; margin: 0; }
  .learn-wiki { display: grid; gap: 28px; }
  .learn-wiki-summary { padding: 12px 0 16px; border-top: 1px solid rgba(15,23,42,.12); border-bottom: 1px solid rgba(15,23,42,.12); }
  .learn-wiki-summary p { max-width: 760px; margin: 0; color: #334155; font-size: 15px; line-height: 1.9; }
  .learn-hub-section { display: grid; gap: 10px; }
  .learn-wiki-section-head { padding-bottom: 7px; border-bottom: 1px solid rgba(15,23,42,.12); }
  .learn-wiki-section-head h2 { margin: 0; color: #0f172a; font-size: 22px; line-height: 1.35; font-weight: 900; }
  .learn-wiki-section-head p { max-width: 720px; margin: 5px 0 0; color: #475569; font-size: 14px; line-height: 1.75; }
  .learn-wiki-list { list-style: none; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0 22px; margin: 0; padding: 0; }
  .learn-wiki-list li { min-width: 0; display: grid; gap: 3px; padding: 10px 0 11px; border-bottom: 1px solid rgba(15,23,42,.08); }
  .learn-wiki-list a { color: #047857; font-size: 15px; line-height: 1.45; font-weight: 850; text-decoration: none; word-break: keep-all; overflow-wrap: anywhere; }
  .learn-wiki-list a:hover { text-decoration: underline; text-underline-offset: 3px; }
  .learn-wiki-list span { color: #475569; font-size: 14px; line-height: 1.65; }
  .learn-wiki-term-cloud { column-count: 2; column-gap: 22px; }
  .learn-wiki-term-cloud a { display: block; break-inside: avoid; padding: 2px 0; color: #047857; font-size: 14px; line-height: 1.9; font-weight: 750; text-decoration: none; }
  .learn-wiki-term-cloud a:hover { text-decoration: underline; text-underline-offset: 3px; }
  @media (max-width: 820px) {
    .doc-reading-layout { grid-template-columns: 1fr; }
    .is-learn-hub .doc-reading-layout { grid-template-columns: 1fr; }
    .doc-page-header { padding-top: 10px; }
    .doc-sidebar { position: static; order: 2; }
    .doc-sidebar-inner { padding: 14px 0 0; border-left: 0; border-top: 1px solid rgba(15,23,42,.08); }
    .doc-toc { grid-template-columns: 1fr; }
    .route-gateway-card { grid-template-columns: 1fr; }
    .route-gateway-card span:last-child { grid-column: 1; grid-row: auto; }
    .field-program-demo { padding-top: 8px; }
    .field-program-demo-grid { grid-template-columns: 1fr; }
    .field-program-demo-map { min-height: 300px; }
    .field-program-demo-map-label { right: 14px; }
    .field-program-demo-point span { max-width: 124px; }
    .learn-wiki { gap: 26px; }
    .learn-wiki-list { grid-template-columns: 1fr; gap: 0; }
    .learn-wiki-term-cloud { column-count: 1; }
  }
`;

const CHANGELOG_EXTRA_STYLES = `
  .cl-wrap { padding: 0 0 80px; }
  .cl-hero { max-width: var(--ikimon-reading-max); margin: 0 auto; padding: 72px 24px 48px; }
  .cl-eyebrow { font-size: 14px; font-weight: 900; letter-spacing: .1em; text-transform: uppercase; color: #047857; margin: 0 0 16px; font-family: monospace; }
  .cl-h1 { font-size: clamp(26px, 4vw, 38px); font-weight: 900; letter-spacing: -.03em; color: #0f172a; margin: 0 0 14px; line-height: 1.15; }
  .cl-lead { color: #64748b; font-size: 16px; line-height: 1.75; max-width: 560px; margin: 0 0 28px; }
  .cl-latest { display: flex; align-items: flex-start; gap: 14px; padding: 18px 22px; border-radius: 18px; background: rgba(16,185,129,.05); border: 1px solid rgba(16,185,129,.18); max-width: 580px; }
  .cl-live { width: 10px; height: 10px; min-width: 10px; border-radius: 50%; background: #10b981; margin-top: 5px; animation: cl-pulse 2s ease-in-out infinite; }
  @keyframes cl-pulse { 0%,100%{box-shadow:0 0 0 3px rgba(16,185,129,.25)} 50%{box-shadow:0 0 0 5px rgba(16,185,129,.08)} }
  .cl-lm { display: flex; align-items: center; gap: 12px; margin-bottom: 6px; }
  .cl-lm-ver { font-size: 14px; font-weight: 800; color: #047857; font-family: monospace; }
  .cl-lm-date { font-size: 14px; color: #94a3b8; }
  .cl-ls { color: #0f172a; font-size: 14px; line-height: 1.6; margin: 0; }
  .cl-filter { position: sticky; top: 56px; z-index: 10; display: flex; gap: 8px; flex-wrap: wrap; padding: 11px 24px; background: rgba(249,255,254,.94); backdrop-filter: blur(18px); border-bottom: 1px solid rgba(15,23,42,.06); }
  .clf-btn { padding: 5px 13px; border-radius: 999px; font-size: 14px; font-weight: 700; border: 1px solid rgba(15,23,42,.12); background: transparent; color: #64748b; cursor: pointer; white-space: nowrap; transition: background .12s, color .12s, border-color .12s; }
  .clf-btn.is-active, .clf-btn:hover { background: #0f172a; color: #fff; border-color: #0f172a; }
  .clf-feature.is-active, .clf-feature:hover { background: #059669; border-color: #059669; }
  .clf-improvement.is-active, .clf-improvement:hover { background: #0284c7; border-color: #0284c7; }
  .clf-fix.is-active, .clf-fix:hover { background: #d97706; border-color: #d97706; }
  .clf-feature { color: #047857; border-color: rgba(16,185,129,.3); }
  .clf-improvement { color: #0369a1; border-color: rgba(59,130,246,.3); }
  .clf-fix { color: #b45309; border-color: rgba(234,88,12,.3); }
  .cl-list { max-width: var(--ikimon-reading-max); margin: 0 auto; padding: 0 24px; }
  .cl-entry { display: grid; grid-template-columns: 108px 1fr; gap: 36px; padding: 40px 0; border-bottom: 1px solid rgba(15,23,42,.06); }
  .cl-entry:last-child { border-bottom: 0; }
  .cl-date { font-size: 14px; font-family: monospace; color: #94a3b8; padding-top: 4px; text-align: right; line-height: 1.4; }
  .cl-head { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; margin-bottom: 10px; }
  .cl-ver { font-size: 14px; font-family: monospace; color: #94a3b8; }
  .cl-tag { padding: 2px 8px; border-radius: 999px; font-size: 14px; font-weight: 800; letter-spacing: .03em; }
  .cl-tf { background: #dcfce7; color: #15803d; }
  .cl-ti { background: #dbeafe; color: #1e40af; }
  .cl-tx { background: #fef3c7; color: #92400e; }
  .cl-title { margin: 0 0 14px; font-size: 17px; font-weight: 800; line-height: 1.38; letter-spacing: -.015em; color: #0f172a; }
  .cl-items { margin: 0; padding: 0; list-style: none; display: grid; gap: 10px; }
  .cl-items li { position: relative; padding-left: 16px; font-size: 14px; color: #475569; line-height: 1.75; }
  .cl-items li::before { content: "–"; position: absolute; left: 0; top: 0; color: rgba(15,23,42,.25); }
  .cl-items strong { color: #0f172a; font-weight: 700; }
  @media (max-width: 640px) {
    .cl-entry { grid-template-columns: 1fr; gap: 6px; }
    .cl-date { text-align: left; }
    .cl-hero { padding: 48px 18px 36px; }
    .cl-filter { padding: 10px 18px; }
    .cl-list { padding: 0 18px; }
  }
`;

type ChangelogEntry = {
  version: string;
  date: string;
  dateJa: string;
  summary?: string;
  title: string;
  tags: Array<"feature" | "improvement" | "fix">;
  items: Array<{ label: string; body: string }>;
};

const CHANGELOG_ENTRIES: ChangelogEntry[] = [
  {
    version: "v0.11.4", date: "2026-05-02", dateJa: "2026年5月2日",
    summary: "観察後の体験ループを接続し、位置情報の修正と日本語ラベルの統一を行いました。",
    title: "観察後の体験ループを接続、位置情報とラベルを修正",
    tags: ["feature", "fix"],
    items: [
      { label: "観察後の体験ループ", body: "ガイドセッション終了後に「今日の成果」を確認し、次の観察につながる流れを整えました。" },
      { label: "日本語表示を統一", body: "サイト全体の日本語ラベルをより自然に読めるよう揃え直しました。" },
      { label: "観察の位置情報を修正", body: "記録された場所のデータが正確に保存・表示されるよう直しました。" },
    ],
  },
  {
    version: "v0.11.3", date: "2026-04-30", dateJa: "2026年4月30日",
    title: "スマホで開きやすく、野外でも続けやすい土台を強化",
    tags: ["improvement"],
    items: [
      { label: "ホーム画面から使いやすく", body: "端末のホーム画面に追加した状態でも、記録・地図・読み物へ自然に進める動線に整えました。" },
      { label: "野外での途中再開", body: "通信が途切れても途中まで入力した内容を続けられる仕組みの基盤を整えました。" },
      { label: "ページ間のつながりを改善", body: "更新履歴・地図・記録ページが互いに見つかりやすいよう構成を調整しました。" },
    ],
  },
  {
    version: "v0.11.2", date: "2026-04-29", dateJa: "2026年4月29日",
    title: "地域ガイドと写真まわりを、野外で使いやすく",
    tags: ["improvement", "fix"],
    items: [
      { label: "今いる場所の文脈でガイドが話す", body: "地域の自然・歴史・環境の手がかりをもとに、ガイドがより文脈を持って語りかけるようになりました。" },
      { label: "長いセッションでも記録が途切れない", body: "通信が切れたり散歩が長くなっても記録が壊れにくくなりました。" },
      { label: "ガイド中のおすすめと振り返り", body: "セッション途中や終了後に「次に見るもの」と「今日の発見」が表示されるようになりました。" },
      { label: "写真の顔写り込みへの配慮", body: "人が写り込む可能性がある写真でも安全に扱えるよう処理を強化しました。" },
      { label: "カメラが使えないときの代替", body: "端末の制約でカメラが起動しない場合でも、写真選択から記録できる流れを用意しました。" },
    ],
  },
  {
    version: "v0.11.1", date: "2026-04-28", dateJa: "2026年4月28日",
    title: "観察記録を「大きさ・珍しさ・外来種」の視点で読み解けるように",
    tags: ["feature", "improvement"],
    items: [
      { label: "3つの視点で記録を読む", body: "ひとつの観察を、発見の大きさ・地域での希少さ・外来種情報の3つの角度から確認できるようになりました。" },
      { label: "外来種・管理対象種をすぐ確認", body: "記録した生きものが法令上注意が必要なものかどうか確認しやすくなりました。" },
      { label: "気になる種の通知準備", body: "特定の生きものやテーマを追いかけたい人向けの通知機能の基盤を整えました。" },
    ],
  },
  {
    version: "v0.11.0", date: "2026-04-27", dateJa: "2026年4月27日",
    title: "観察会・音声記録・投稿の安全性をまとめて前進",
    tags: ["feature", "fix"],
    items: [
      { label: "観察会を作れる", body: "複数人で同じ場所・テーマを調べる「観察会」の作成・参加・振り返りができるようになりました。" },
      { label: "鳴き声・環境音を独立した記録として残せる", body: "音声を写真とは別の発見として記録できるようになりました。" },
      { label: "重複投稿を防止", body: "連打や通信の揺れで観察が重複しないよう修正しました。" },
      { label: "野外からの投稿を安定化", body: "メディア処理と確認の流れを見直し、投稿に失敗しにくくなりました。" },
    ],
  },
  {
    version: "v0.10.1", date: "2026-04-08", dateJa: "2026年4月8日",
    title: "AI考察 全面強化 — 写真で即分析・見分け方まで表示",
    tags: ["feature", "improvement"],
    items: [
      { label: "AI自動提案が復活", body: "写真をアップロードするだけで、候補と考察がすぐ返ってくる流れを戻しました。複数枚も一度に扱えます。" },
      { label: "見分け方を表示", body: "「この種をどう見分けるか」のポイントと、似た種との違いがAI考察に追加されました。" },
      { label: "より踏み込んだ判定", body: "形質がはっきり写っている場合、属止まりでなく種レベルまで判定しやすくなりました。" },
      { label: "大きな写真でも止まらない", body: "AI考察の安定性を改善し、失敗しにくくなりました。" },
      { label: "デザインを整理", body: "サイト全体の配色を整理し、記録や考察が読みやすくなりました。" },
    ],
  },
  {
    version: "v0.10.0", date: "2026-04上旬", dateJa: "2026年4月上旬",
    title: "おすすめ調査エリア + 鳥の鳴き声AIを二重チェックに",
    tags: ["feature", "improvement"],
    items: [
      { label: "「ここ行くと見つかるかも」を地図で表示", body: "GBIFやiNaturalistのデータと比べて、発見チャンスが高いエリアを地図に出すようになりました。" },
      { label: "鳥の鳴き声を2つのAIで確認", body: "2つの音声AIが一致した検出だけを採用し、誤検出が大幅に減りました。" },
      { label: "スキャン後の結果レビュー", body: "終了後に今日の検出種・確信度・音声クリップをまとめて確認できます。" },
      { label: "検出候補をより多く表示", body: "閾値と地理フィルターを調整し、見逃しと誤検出を同時に減らしました。" },
    ],
  },
  {
    version: "v0.9.0", date: "2026-03-31", dateJa: "2026年3月31日",
    title: "散歩しながらAIが語りかける — AIレンズ",
    tags: ["feature", "improvement"],
    items: [
      { label: "AIレンズ", body: "散歩・自転車・ドライブ中に、近くで検出した生きものの生態・保全の話をAIが音声で語りかけます。" },
      { label: "散歩レポート", body: "セッション後に「今日の検出種・ルート・自然浴スコア」を一画面で振り返れます。" },
      { label: "観察詳細にAI豆知識", body: "生態・保全情報が観察詳細ページに自動表示されるようになりました。" },
      { label: "投稿後に写真を追加できる", body: "投稿済みの観察に後から写真を足せるようになりました。" },
    ],
  },
  {
    version: "v0.8.1", date: "2026-03下旬", dateJa: "2026年3月下旬",
    title: "サウンドアーカイブ — 聞いた鳴き声をみんなで同定",
    tags: ["feature"],
    items: [
      { label: "鳴き声をみんなで同定できる", body: "野外で録音した鳴き声を投稿し、コミュニティで種を確認できる機能を追加しました。写真がなくても記録できます。" },
      { label: "ウォーク中の検出がマイ図鑑に連動", body: "散歩中の音声検出がマイ図鑑の種ページから再生できるようになりました。" },
    ],
  },
  {
    version: "v0.8.0", date: "2026-03中旬", dateJa: "2026年3月中旬",
    title: "Androidアプリ公開 + 世界11,560種の鳴き声AI同定",
    tags: ["feature"],
    items: [
      { label: "Androidアプリ（ZUKAN Pocket）を公開", body: "カメラ検出・音声同定・ウォークモードをネイティブアプリとして使えます。" },
      { label: "世界11,560種の鳥を端末上で同定", body: "BirdNET V3.0搭載。Pixelではハードウェア加速で高速処理できます。" },
      { label: "カメラ・音声・環境センサーを同時動作", body: "3つのAIを並列で動かし、検出精度を高めます。" },
      { label: "音声ガイド話者を追加", body: "ずんだもん・もち子さん・青山龍星から選べます。Bluetooth出力にも対応しました。" },
      { label: "ガイドの雰囲気を選べる", body: "「自然探索」「歴史文化」「おまかせ」から選択できます。" },
    ],
  },
  {
    version: "v0.7.1", date: "2026-03中旬", dateJa: "2026年3月中旬",
    title: "AI考察に環境文脈を注入 + データを長期保存",
    tags: ["feature", "improvement"],
    items: [
      { label: "AI考察に環境情報が反映される", body: "気温・湿度・バイオーム・過去の検出履歴も考察の材料になりました。" },
      { label: "撮影地の地形・植生・気候も考慮", body: "場所の文脈からより正確な候補を出せるようになりました。" },
      { label: "スキャンデータを長期保存", body: "将来の研究に使える形で環境データを蓄積します。重要な瞬間だけを自動選別して保存します。" },
    ],
  },
  {
    version: "v0.7.0", date: "2026-03中旬", dateJa: "2026年3月中旬",
    title: "ライブスキャン・ウォーク・ライブマップ・マイ図鑑・クエスト",
    tags: ["feature"],
    items: [
      { label: "ライブスキャン", body: "カメラで見るだけでAIがリアルタイムに種を検出します。" },
      { label: "ウォークモード", body: "散歩のルートをGPSで記録しながら、マイクが鳴き声を自動検出します。" },
      { label: "ライブマップ（ログイン不要）", body: "アカウントなしで地域の生物多様性データを地図で見られます。" },
      { label: "マイ図鑑", body: "自分が観察・スキャン・音声検出で関わった種だけのコレクションになりました。" },
      { label: "クエスト", body: "「次に何を見るか」を動機づけるクエストシステムを再設計しました。" },
      { label: "写真をフルスクリーンで", body: "スワイプ・ピンチズームに対応しました。" },
      { label: "4種類のリアクション", body: "「足あと」「いいね」「すてき」「学び」を付けられます。" },
      { label: "和名で表示", body: "AIやGBIFの学名・英名を自動で日本語の和名に変換します。" },
    ],
  },
  {
    version: "v0.6.1", date: "2026-03", dateJa: "2026年3月",
    title: "「そうかも！」ワンタップ同定 + ナビゲーション整理",
    tags: ["feature", "improvement"],
    items: [
      { label: "AI考察から「そうかも！」でワンタップ同定", body: "AI提案をそのまま自分の同定票として送れるようになりました。" },
      { label: "自分の出会い方で種を解説", body: "場所・季節・見つけ方に応じたAI解説がマイ図鑑の種ページに生成されます。" },
      { label: "ナビゲーションをすっきり", body: "よく使う場所へすばやくたどり着けるようメニューを整理しました。" },
    ],
  },
  {
    version: "v0.6.0", date: "2026-03-14", dateJa: "2026年3月14日",
    title: "法人向け導線と図鑑をまとめて強化",
    tags: ["improvement"],
    items: [
      { label: "法人プランに応じた表示切り替え", body: "記録ボードやレポートを契約プランに応じた表示に整理しました。" },
      { label: "関連書籍の導線を追加", body: "種や観察に応じた関連書籍が表示されるようになりました。" },
    ],
  },
  {
    version: "v0.5.1–v0.5.9", date: "2026-03-11", dateJa: "2026年3月11日",
    title: "AIメモ・同定・料金・組織向けを一気に整理",
    tags: ["improvement"],
    items: [
      { label: "AIメモを読みやすく再構成", body: "「結論 → 手がかり → 次に確認すること」の順で読みやすくなりました。" },
      { label: "同定ステータスを2段階化", body: "「種まで確定」と「属・科レベルで安定」を区別して表示できるようになりました。" },
      { label: "料金体系を3プランに整理", body: "月額39,800円のスタンダードプランを設定しました。" },
      { label: "組織向け申込みをスムーズに", body: "招待リンク方式に変更し、申込み後すぐワークスペースへ入れるようにしました。" },
      { label: "AIの候補を同定作業につなげやすく", body: "候補名をタップすると近い記録を探せるリンクに変更しました。" },
      { label: "サイト全体の言葉を整理", body: "ナビゲーション・フッター・Aboutページのトーンを統一しました。" },
    ],
  },
  {
    version: "v0.5.0", date: "2026-03-10", dateJa: "2026年3月10日",
    title: "施設由来の記録に対応 + 投稿後にAI考察が自動生成",
    tags: ["feature"],
    items: [
      { label: "動物園・植物園の記録に対応", body: "施設で見た生きものを「施設由来」として投稿できます。野生記録とは区別して扱われます。" },
      { label: "投稿後にAI考察が自動生成", body: "写真・位置・季節をもとにAIが考察を自動で付けます。" },
      { label: "場所・季節も考慮した考察", body: "撮影地の都道府県・季節も補助証拠として参照されます。" },
    ],
  },
  {
    version: "v0.4.0", date: "2026-03-09", dateJa: "2026年3月9日",
    title: "みんなの同定をより賢く集計",
    tags: ["improvement"],
    items: [
      { label: "属・種レベルが混在しても集計できる", body: "複数人の同定から共通の分類群を自動で導き出せるようになりました。" },
      { label: "矛盾した同定を自動検知", body: "系統的に矛盾する同定が混在する場合、確定を自動で保留します。" },
    ],
  },
  {
    version: "v0.3.4", date: "2026-03-09", dateJa: "2026年3月9日",
    title: "個体数・環境情報の記録に対応",
    tags: ["feature"],
    items: [
      { label: "個体数を記録できる", body: "周辺の個体数をざっくり選べます。長期的な個体数変動の追跡に使われます。" },
      { label: "同定の根拠を記録できる", body: "体色・模様・形・行動・鳴き声などの根拠を残せます。" },
      { label: "環境バイオームと地面の状態", body: "森林・草地・湿地・都市など生息環境を記録できます。" },
    ],
  },
  {
    version: "v0.3.3", date: "2026-03-09", dateJa: "2026年3月9日",
    title: "ログイン復旧 & 表示バグ修正",
    tags: ["fix"],
    items: [
      { label: "Google・Xログインを復旧", body: "ボタンが一時的に表示されない問題を修正しました。" },
      { label: "投稿の表示順を修正", body: "過去の日付の写真がフィードに表示されない問題を直しました。" },
    ],
  },
  {
    version: "v0.3.1–v0.3.2", date: "2026-03-08", dateJa: "2026年3月8日",
    title: "AI同定・環境自動推定・ネイチャーポジティブガイド公開",
    tags: ["feature"],
    items: [
      { label: "「AIにきいてみる」機能", body: "写真から生きものの分類候補を返します。種の断定ではなく、参考情報として提案します。" },
      { label: "環境情報の自動入力", body: "写真の背景からバイオーム・野生/植栽・ライフステージをAIが推定し、フォームに反映します。" },
      { label: "ネイチャーポジティブガイドを公開", body: "散歩・生きもの観察・脳活性化の三位一体を科学的エビデンスで解説するページを新設しました。" },
    ],
  },
  {
    version: "v0.2.0–v0.3.0", date: "2026-03-04", dateJa: "2026年3月4日〜7日",
    title: "ダッシュボード刷新 + バッジ・スコア・ソーシャルログイン",
    tags: ["feature", "improvement", "fix"],
    items: [
      { label: "ダッシュボードを全面リニューアル", body: "ランクカード・デイリークエスト・カテゴリ探索を搭載した新デザインに。" },
      { label: "バッジ・スコアシステムが本格稼働", body: "記録数・同定貢献・連続投稿などでバッジが取得できます。" },
      { label: "Google・Xログイン対応", body: "ソーシャルログインでかんたんにアカウントを作れます。" },
      { label: "地域達成度をマイルストーン制に", body: "遠すぎる目標をやめ、次の一歩が手の届く距離に見えるようになりました。" },
      { label: "ヒートマップ・フィルターのバグ修正", body: "探索フィルターと地図表示の問題を修正しました。" },
    ],
  },
  {
    version: "v0.1.0–v0.1.2", date: "2025-11-01", dateJa: "2025年11月〜2026年1月",
    title: "プロトタイプ版スタート",
    tags: ["feature"],
    items: [
      { label: "記録", body: "写真から生きものを記録として残す入口を作りました。" },
      { label: "コミュニティ同定", body: "みんなで種の名前を提案・確認できます。" },
      { label: "地図探索", body: "周辺の生きものを地図で確認できます。" },
      { label: "企業向けレポート・地図埋め込み", body: "生物多様性レポートの自動生成と、自社サイトへの地図埋め込みに対応しました。" },
      { label: "PWA対応", body: "ホーム画面に追加できるようになりました。" },
    ],
  },
];

function renderChangelogBody(_basePath: string, _lang: SiteLang): string {
  const latest = CHANGELOG_ENTRIES[0];
  const tagLabel: Record<string, string> = { feature: "新機能", improvement: "改善", fix: "修正" };
  const tagClass: Record<string, string> = { feature: "cl-tf", improvement: "cl-ti", fix: "cl-tx" };
  const filterClass: Record<string, string> = { feature: "clf-feature", improvement: "clf-improvement", fix: "clf-fix" };

  const entriesHtml = CHANGELOG_ENTRIES.map((entry) => {
    const tagBadges = entry.tags
      .map((t) => `<span class="cl-tag ${tagClass[t] ?? ""}">${escapeHtml(tagLabel[t] ?? t)}</span>`)
      .join("");
    const itemsHtml = entry.items
      .map((item) => `<li><strong>${escapeHtml(item.label)}</strong> — ${escapeHtml(item.body)}</li>`)
      .join("");
    return `<article class="cl-entry" data-tags="${escapeHtml(entry.tags.join(","))}">
      <time class="cl-date">${escapeHtml(entry.date)}</time>
      <div>
        <div class="cl-head">
          <span class="cl-ver">${escapeHtml(entry.version)}</span>
          ${tagBadges}
        </div>
        <h2 class="cl-title">${escapeHtml(entry.title)}</h2>
        <ul class="cl-items">${itemsHtml}</ul>
      </div>
    </article>`;
  }).join("");

  const filterBtns = (["feature", "improvement", "fix"] as const)
    .map((t) => `<button class="clf-btn ${filterClass[t]}" data-f="${t}">${tagLabel[t]}</button>`)
    .join("");

  return `<div class="cl-wrap">
    <section class="cl-hero">
      <p class="cl-eyebrow">Changelog</p>
      <h1 class="cl-h1">ZUKAN に最近起きた変化</h1>
      <p class="cl-lead">使う人に関係する変化だけを記録します。内部の実装名ではなく、見える変化で書く方針です。</p>
      ${latest ? `<div class="cl-latest">
        <div class="cl-live"></div>
        <div>
          <div class="cl-lm">
            <span class="cl-lm-ver">最新 — ${escapeHtml(latest.version)}</span>
            <time class="cl-lm-date">${escapeHtml(latest.dateJa)}</time>
          </div>
          <p class="cl-ls">${escapeHtml(latest.summary ?? latest.title)}</p>
        </div>
      </div>` : ""}
    </section>
    <div class="cl-filter" id="clf">
      <button class="clf-btn is-active" data-f="all">すべて</button>
      ${filterBtns}
    </div>
    <section class="cl-list" id="cll">${entriesHtml}</section>
    <script>(function(){var f=document.getElementById("clf"),l=document.getElementById("cll");if(!f||!l)return;f.addEventListener("click",function(e){var btn=e.target.closest(".clf-btn");if(!btn)return;var filter=btn.dataset.f||"all";f.querySelectorAll(".clf-btn").forEach(function(b){b.classList.toggle("is-active",b===btn)});l.querySelectorAll(".cl-entry").forEach(function(entry){var tags=(entry.dataset.tags||"").split(",");entry.style.display=filter==="all"||tags.includes(filter)?"":"none"})})})();</script>
  </div>`;
}

function laneForMeta(meta: MarketingPageMeta): RouteLane {
  switch (meta.activeNav) {
    case "business":
      return "business";
    case "community":
      return "group";
    case "learn":
      return meta.bodyPageId === "privacy" || meta.bodyPageId === "terms" || meta.bodyPageId === "faq" || meta.bodyPageId === "contact"
        ? "trust"
        : "learn";
    default:
      return "start";
  }
}

function relatedLanesFor(lane: RouteLane): RouteLane[] {
  switch (lane) {
    case "business":
      return ["business", "research", "trust"];
    case "group":
      return ["group", "start", "business"];
    case "trust":
      return ["trust", "learn", "business"];
    case "research":
      return ["research", "learn", "trust"];
    default:
      return ["learn", "start", "trust"];
  }
}

function renderLaneIntro(meta: MarketingPageMeta): string {
  const lane = laneForMeta(meta);
  const tiles: Record<RouteLane, Array<{ label: string; title: string; body: string }>> = {
    start: [
      { label: "start", title: "まず1件記録する", body: "名前が分からなくても、写真・場所・時刻・メモから始められます。" },
      { label: "map", title: "次に歩く場所を見る", body: "地図と記録から、再訪しやすい場所を見つけます。" },
      { label: "trust", title: "あとから確かめる", body: "同定や公開範囲は、記録を残した後にも整えられます。" },
    ],
    learn: [
      { label: "guide", title: "使い方を先に読む", body: "操作説明ではなく、どんな記録が後から育つかをまとめています。" },
      { label: "identify", title: "名前は途中でよい", body: "候補、似た種類、見分けるヒントを残せる状態をつくります。" },
      { label: "method", title: "強い主張は確認つき", body: "AI と人の役割、信頼レーン、研究利用の線引きを明示します。" },
    ],
    trust: [
      { label: "privacy", title: "場所を見せすぎない", body: "希少種や個人の行動が読めすぎる情報は安全側に寄せます。" },
      { label: "terms", title: "自然と人に配慮する", body: "採集や立入を促さず、観察を残すための前提をそろえます。" },
      { label: "contact", title: "迷ったら相談する", body: "個人利用、団体利用、研究利用を同じ入口から整理します。" },
    ],
    group: [
      { label: "thin", title: "濃いSNSにしない", body: "主役は一人の観察。つながりは、場所を見直すために薄く置きます。" },
      { label: "walk", title: "同じ場所を歩く", body: "観察会やテーマ調査は、同じ場所を複数人で見るための入口です。" },
      { label: "record", title: "まず通常記録へ", body: "特別なイベント機能より先に、1件ずつ残せる導線を優先します。" },
    ],
    business: [
      { label: "small", title: "小さく始める", body: "最初から重い専用画面を作らず、対象場所と運用を先に決めます。" },
      { label: "school", title: "学校・地域で使う", body: "観察会、授業、地域調査に必要な準備を短く整理します。" },
      { label: "contact", title: "相談内容を具体化する", body: "場所、人数、期間、公開範囲が分かると始め方を設計できます。" },
    ],
    research: [
      { label: "scope", title: "研究目的を先に置く", body: "必要な粒度、対象地域、公開範囲を最初に確認します。" },
      { label: "method", title: "言いすぎない", body: "努力量や確認状態のない強い主張は避けます。" },
      { label: "contact", title: "相談から始める", body: "既存データの扱いと新しい記録設計を分けて考えます。" },
    ],
    specialist: [
      { label: "scope", title: "権限範囲で見る", body: "authority scope に合う観察だけを確認対象にします。" },
      { label: "review", title: "根拠を残す", body: "approve / reject / note の理由を記録に残します。" },
      { label: "public", title: "公開面から説明する", body: "制度の考え方は methodology に寄せ、権限画面だけで閉じません。" },
    ],
    ops: [
      { label: "qa", title: "導線を一巡する", body: "ページ、状態、redirect、health を分けて確認します。" },
      { label: "sitemap", title: "正準を固定する", body: "XML sitemap と QA sitemap を同じ定義から生成します。" },
      { label: "release", title: "本番は PR 経由", body: "直接デプロイではなく、main merge 後の CI に任せます。" },
    ],
  };
  return `<section class="section lower-route-intro">
    <div class="lower-route-grid">
      ${tiles[lane].map((tile) => `<div class="lower-route-tile">
        <span>${escapeHtml(tile.label)}</span>
        <strong>${escapeHtml(tile.title)}</strong>
        <p>${escapeHtml(tile.body)}</p>
      </div>`).join("")}
    </div>
  </section>`;
}

const ROUTE_GATEWAY_COPY: Record<SiteLang, { eyebrow: string; title: string; body: string; open: string }> = {
  ja: {
    eyebrow: "next route",
    title: "次に見るページ",
    body: "このページで終わらず、記録・信頼性・相談のどこへ進むべきかを近い順に置いています。",
    open: "開く",
  },
  en: {
    eyebrow: "next route",
    title: "Where to go next",
    body: "Continue from this page into recording, trust, or contact routes.",
    open: "Open",
  },
  es: {
    eyebrow: "siguiente ruta",
    title: "Dónde seguir",
    body: "Continúa desde esta página hacia registro, confianza o contacto.",
    open: "Abrir",
  },
  "pt-BR": {
    eyebrow: "próxima rota",
    title: "Para onde ir agora",
    body: "Continue desta página para registro, confiança ou contato.",
    open: "Abrir",
  },
};

function renderGatewayGrid(basePath: string, lang: SiteLang, meta: MarketingPageMeta, currentRoutePath: string): string {
  const pages = relatedLanesFor(laneForMeta(meta))
    .flatMap((lane) => listPagesByLane(lane, "footer"))
    .filter((page) => page.path !== currentRoutePath)
    .slice(0, 6);
  if (pages.length === 0) {
    return "";
  }
  const copy = ROUTE_GATEWAY_COPY[lang];
  return `<section class="section route-gateway">
    <div class="section-header">
      <div>
        <div class="eyebrow">${escapeHtml(copy.eyebrow)}</div>
        <h2>${escapeHtml(copy.title)}</h2>
        <p>${escapeHtml(copy.body)}</p>
      </div>
    </div>
    <div class="route-gateway-grid">
      ${pages.map((page) => `<a class="route-gateway-card" href="${escapeHtml(appendLangToHref(withBasePath(basePath, page.path), lang))}">
        <span class="eyebrow">${escapeHtml(page.lane)}</span>
        <h3>${escapeHtml(sitePageLabel(page, lang))}</h3>
        <p>${escapeHtml(sitePageSummary(page, lang))}</p>
        <span>${escapeHtml(copy.open)}</span>
      </a>`).join("")}
    </div>
  </section>`;
}

function renderFieldProgramBusinessDemo(basePath: string, lang: SiteLang): string {
  const participantHref = appendLangToHref(withBasePath(basePath, "/guide-programs/aikan-renri-guide-relay"), lang);
  const pricingHref = appendLangToHref(withBasePath(basePath, "/for-business/pricing"), lang);
  const contactHref = appendLangToHref(withBasePath(basePath, "/contact"), lang);
  return `<section class="field-program-demo" aria-label="企画マップと匿名recapデモ">
    <div class="field-program-demo-head">
      <span>導入前デモ</span>
      <h2>企画マップと匿名recapを、1画面で確認する</h2>
      <p>主催者は、参加者に見せる地点、守る位置情報、終了後に言える成果を先に確認できます。参加者向けの体験と、団体向けの振り返り資料を同じ企画から分けて扱います。</p>
    </div>
    <div class="field-program-demo-grid">
      <div class="field-program-demo-map" aria-label="企画マップサンプル">
        <div class="field-program-demo-map-label">
          <strong>企画マップ</strong>
          <span>来訪できるガイド地点だけを表示</span>
        </div>
        <div class="field-program-demo-point" style="--x:24%;--y:30%"><b>1</b><span>入口の見どころ</span></div>
        <div class="field-program-demo-point" style="--x:54%;--y:56%"><b>2</b><span>観察の起点</span></div>
        <div class="field-program-demo-point" style="--x:76%;--y:38%"><b>3</b><span>次回へつなぐ場所</span></div>
      </div>
      <aside class="field-program-demo-recap" aria-label="匿名recapサンプル">
        <header>
          <span>匿名recap</span>
          <strong>成果として言えることだけを残す</strong>
        </header>
        <dl>
          <div><dt>ガイド解放</dt><dd>12件</dd></div>
          <div><dt>参加者数</dt><dd>10名台</dd></div>
          <div><dt>再生率</dt><dd>building</dd></div>
          <div><dt>小人数内訳</dt><dd>k未満は抑制</dd></div>
        </dl>
        <p class="field-program-demo-note">個人別行動履歴、正確な来訪経路、希少種位置は出しません。次回企画、観察会、案内文の改善に使える粒度で返します。</p>
      </aside>
    </div>
    <div class="field-program-demo-actions">
      <a href="${escapeHtml(participantHref)}">参加者側の画面を見る</a>
      <a href="${escapeHtml(pricingHref)}">導入単位を見る</a>
      <a href="${escapeHtml(contactHref)}">相談する</a>
    </div>
  </section>`;
}

function renderCommunityProductActions(basePath: string, lang: SiteLang): string {
  const copy = lang === "ja"
    ? {
        title: "次にできること",
        items: [
          { href: "/record", title: "写真を1件残す", body: "名前が分からなくても、写真と場所から始められます。" },
          { href: "/community/events", title: "観察会を見る", body: "同じ場所をみんなで見直す活動を探せます。" },
          { href: "/community/fields", title: "場所から探す", body: "地域の活動や記録が集まる場所を見られます。" },
        ],
      }
    : {
        title: "What you can do next",
        items: [
          { href: "/record", title: "Create one record", body: "Start with a photo and place, even when you do not know the name." },
          { href: "/community/events", title: "View community events", body: "Find activities that revisit the same place together." },
          { href: "/community/fields", title: "Explore places", body: "See places where regional activity and records come together." },
        ],
      };
  return `<section class="section community-product-actions"><h2>${escapeHtml(copy.title)}</h2><div>${copy.items.map((item) => `<a href="${escapeHtml(appendLangToHref(withBasePath(basePath, item.href), lang))}"><strong>${escapeHtml(item.title)}</strong><span>${escapeHtml(item.body)}</span></a>`).join("")}</div></section>`;
}

function renderPageDocument(basePath: string, lang: SiteLang, currentPath: string, page: SitePageDefinition, prependHtml = ""): string {
  const pageKey = page.marketing?.pageKey;
  if (!pageKey) {
    throw new Error(`missing_marketing_page_key:${page.path}`);
  }
  const availableLangs = localizedPageLangs(page);
  const hasLocalizedSeoPage = availableLangs.includes(lang);
  const contentLang: SiteLang = pageKey === "about" && (lang === "es" || lang === "pt-BR") ? "en" : lang;
  const meta = getShortCopy<MarketingPageMeta>(contentLang, "public", `marketing.pages.${pageKey}`);
  const plainLearnReader = lang === "ja" && page.lane === "learn" && page.layout === "reading";
  const isLearnIndexHub = meta.bodyPageId === "learn-index";
  const isCommunityProductPage = page.path === "/community";

  const rawBodyHtml = isLearnIndexHub
    ? (lang === "ja"
      ? renderLearnCatalog(basePath, buildLearnCatalog(), renderLearnIndexHub(basePath, lang))
      : renderLearnIndexHub(basePath, lang))
    : localizeInternalLinks(renderLongformPage(contentLang, meta.bodyPageId), basePath, lang);
  const headings = headingsFromHtml(rawBodyHtml);
  const articleHtml = isLearnIndexHub
    ? withHeadingIds(rawBodyHtml, headings)
    : withHeadingIds(normalizeArticleHeading(rawBodyHtml, meta, plainLearnReader), headings);
  const bodyHtml = shouldShowTermHints(meta) ? applyTermHints(articleHtml, basePath, lang) : articleHtml;
  const canonicalPath = appendLangToHref(page.path, "ja");
  const structuredDataHtml = lang === "ja" ? renderStructuredData(meta, page, lang, canonicalPath, headings) : "";
  const heroConfig = plainLearnReader
    ? undefined
    : {
        eyebrow: meta.eyebrow,
        heading: meta.heading,
        lead: meta.lead,
        tone: "light" as const,
        align: "center" as const,
        afterActionsHtml: renderAfterActions(basePath, lang, meta.afterActions),
      };
  const fieldProgramDemoHtml = pageKey === "forBusinessFieldPrograms"
    ? renderFieldProgramBusinessDemo(basePath, lang)
    : "";
  return renderSiteDocument({
    basePath,
    title: meta.title,
    description: meta.lead,
    activeNav: activeNavLabel(meta.activeNav, lang),
    lang,
    currentPath,
    canonicalPath,
    alternateLangs: availableLangs,
    noindex: lang !== "ja" || !hasLocalizedSeoPage,
    structuredDataHtml,
    extraStyles: LOWER_PAGE_STYLES + (isLearnIndexHub && lang === "ja" ? LEARN_CATALOG_STYLES : ""),
    hero: heroConfig,
    body: `<div class="lower-page is-article${isLearnIndexHub ? " is-learn-hub" : ""}">
      ${prependHtml}
      ${fieldProgramDemoHtml}
      <div class="doc-reading-layout${isCommunityProductPage ? " is-community-product" : ""}">
        <section class="section doc-article">
          ${plainLearnReader ? renderDocHeader(basePath, lang, meta) : ""}
          <article class="doc-prose${isLearnIndexHub ? " learn-hub-prose" : ""}">${bodyHtml}</article>
        </section>
        ${isCommunityProductPage ? "" : renderDocToc(headings, meta, page, lang, plainLearnReader)}
      </div>
      ${isCommunityProductPage ? renderCommunityProductActions(basePath, lang) : renderGatewayGrid(basePath, lang, meta, page.path)}
    </div>`,
    footerNote: meta.footerNote ?? getShortCopy<string>(lang, "shared", "footerNotes.public"),
    siteFooter: true,
  });
}

export async function registerMarketingRoutes(app: FastifyInstance): Promise<void> {
  const redirectMap = new Map<string, string>([
    ...legacyRedirectEntries().map((entry) => [entry.source, entry.target] as const),
    ["/for-business/", "/for-business"],
    ["/explore/", "/records"],
    ["/learn/", "/learn"],
    ["/learn/binmonweek", "/learn/terms/biomonweek"],
    ["/learn/terms/binmonweek", "/learn/terms/biomonweek"],
    ["/home/", "/home"],
    ["/notes/", "/records"],
    ["/map/", "/map"],
    ["/sitemap", "/sitemap.xml"],
    ["/sitemap.php", "/sitemap.xml"],
  ]);

  for (const [legacyPath, targetPath] of redirectMap) {
    app.get(legacyPath, async (request, reply) => {
      const basePath = requestBasePath(request as { headers: Record<string, unknown> });
      const lang = detectLangFromUrl(requestUrl(request));
      return reply.redirect(appendLangToHref(withBasePath(basePath, targetPath), lang), 308);
    });
  }

  app.get("/learn/article.php", async (request, reply) => {
    const basePath = requestBasePath(request as { headers: Record<string, unknown> });
    const url = requestUrl(request);
    const lang = detectLangFromUrl(url);
    return reply.redirect(appendLangToHref(withBasePath(basePath, legacyLearningTarget(url)), lang), 308);
  });

  for (const page of listMarketingPages()) {
    app.get(page.path, async (request, reply) => {
      const basePath = requestBasePath(request as { headers: Record<string, unknown> });
      const url = requestUrl(request);
      const lang = detectLangFromUrl(url);
      const availableLangs = localizedPageLangs(page);
      if (isLanguagePrefixedRequest(url) && !availableLangs.includes(lang)) {
        return reply.redirect(appendLangToHref(withBasePath(basePath, "/"), lang), 302);
      }
      const hasContactForm = page.marketing?.prepend === "contactForm";
      const prependHtml = hasContactForm ? renderContactForm(basePath, lang) : "";
      reply.type("text/html; charset=utf-8");
      if (hasContactForm) {
        reply.header("Cache-Control", "no-store");
      }
      return renderPageDocument(
        basePath,
        lang,
        requestCurrentPath(request as { headers: Record<string, unknown>; url?: string; raw?: { url?: string; originalUrl?: string } }),
        page,
        prependHtml,
      );
    });
  }

  app.post<{ Body: { category?: string; name?: string; email?: string; organization?: string; message?: string; sourceUrl?: string } }>(
    "/contact",
    async (_request, reply) => {
      reply.code(400);
      reply.type("application/json");
      return { ok: false, error: "use_api_endpoint", hint: "POST /api/v1/contact/submit" };
    },
  );
}
