import { escapeHtml } from "./core/http";
import type { Env } from "./core/env";
import type { SessionSnapshot } from "./core/shared";
import { renderZukanCommonShell } from "./zukanLibraryAndProfile";
import { readReadingHistory, type ProposalDb } from "./recordProposals";

export type RecordNamePageItem = {
  itemId: string;
  observationId: string | null;
  currentName: string | null;
  currentNameFromAi: boolean;
  state: string;
  agreeCount: number;
  confirmers: string[];
  aiCandidates: string[];
  communityCandidates: Array<{ name: string; proposer: string | null; mine: boolean; agreeCount: number; liveRevisionId: string | null }>;
  revisions: Array<{ revisionId: string; action: string; actorLabel: string; value: string | null; createdAt: string | null; voided: boolean; voidReason: string | null; reverted: boolean; mine: boolean; actorKind: string }>;
};

export type RecordNamePageData = {
  recordId: string;
  owner: boolean;
  viewer: boolean;
  placeLabel: string | null;
  observedLabel: string | null;
  items: RecordNamePageItem[];
};

type HistoryItem = {
  itemId: string;
  kind: string;
  observationId: string | null;
  current: { state?: string; name?: { vernacular?: string | null; scientific?: string | null } | null } | null;
  revisions: Array<{
    revisionId: string; action: string; actorKind: string; fieldName: string | null; mine: boolean;
    name: string | null; voided: boolean; voidReason: string | null; revertsRevisionId: string | null; createdAt: string | null;
  }>;
};

const stateLabel = (state: string): string => (state === "confirmed" ? "確認済み" : state === "proposed" ? "提案あり" : "AIの読み取り");
const actionLabel = (action: string): string =>
  ({ read: "読み取り", propose: "提案", agree: "賛成", object: "異議", set: "本人が決定", remove: "外した", revert: "戻した" })[action] ?? action;

function actorLabel(rev: { actorKind: string; fieldName: string | null; mine: boolean }): string {
  if (rev.actorKind === "ai") return "AI";
  if (rev.mine) return "あなた";
  if (rev.fieldName) return rev.fieldName;
  return rev.actorKind === "owner" ? "記録した人" : "利用者";
}

export async function loadRecordNamePageData(
  obsDb: Env["OBS_DB"],
  coreDb: Env["CORE_DB"],
  recordId: string,
  session: SessionSnapshot | null
): Promise<RecordNamePageData | null> {
  const row = await obsDb
    .prepare(`SELECT owner_user_id AS user_id, visibility, emergency_hidden, public_area_label, observed_at FROM observations WHERE observation_id = ?`)
    .bind(recordId)
    .first<{ user_id: string; visibility: string; emergency_hidden: number; public_area_label: string | null; observed_at: string | null }>()
    .catch(() => null);
  if (!row) return null;
  const viewerUserId = session && !session.banned ? session.userId : null;
  const owner = Boolean(viewerUserId && row.user_id === viewerUserId);
  if (row.emergency_hidden && !owner) return null;
  if (row.visibility !== "public" && !owner) return null;

  const fieldNames = async (userIds: string[]) => {
    if (userIds.length === 0) return new Map<string, string>();
    let publicIds: string[] = [];
    try {
      publicIds = (await obsDb
        .prepare(`SELECT user_id FROM zukan_profile_visibility WHERE user_id IN (${userIds.map(() => "?").join(", ")}) AND is_public = 1`)
        .bind(...userIds)
        .all<{ user_id: string }>()).results.map((r) => r.user_id);
    } catch {
      return new Map<string, string>();
    }
    if (publicIds.length === 0) return new Map<string, string>();
    const rows = (await coreDb
      .prepare(`SELECT user_id, display_name FROM auth_users WHERE user_id IN (${publicIds.map(() => "?").join(", ")})`)
      .bind(...publicIds)
      .all<{ user_id: string; display_name: string }>()
      .catch(() => ({ results: [] as Array<{ user_id: string; display_name: string }> }))).results;
    return new Map(rows.map((r) => [r.user_id, r.display_name]));
  };
  const history = await readReadingHistory({ db: obsDb as unknown as ProposalDb, fieldNames }, recordId, { userId: viewerUserId }).catch(() => null);
  if (!history || history.status !== 200) return null;
  const body = history.body as { items?: HistoryItem[] };
  const organismItems = (body.items ?? []).filter((item) => item.kind === "organism");
  const aiNamesByObservation = new Map<string, string[]>();
  for (const item of organismItems) {
    if (!item.observationId) continue;
    const rows = (await obsDb
      .prepare(`SELECT proposed_name FROM observation_ai_suggestions WHERE observation_id = ? AND suggestion_status = 'active'`)
      .bind(item.observationId)
      .all<{ proposed_name: string | null }>()
      .catch(() => ({ results: [] as Array<{ proposed_name: string | null }> }))).results;
    aiNamesByObservation.set(item.observationId, rows.map((r) => r.proposed_name).filter((n): n is string => Boolean(n)));
  }
  const items: RecordNamePageItem[] = organismItems
    .map((item) => {
      const currentName = item.current?.name?.vernacular ?? item.current?.name?.scientific ?? null;
      const live = item.revisions.filter((rev) => !rev.voided);
      const currentNameFromAi = (item.current?.state ?? "ai_read") === "ai_read";
      const agreeCount = currentName ? live.filter((rev) => rev.action === "agree" && rev.name === currentName).length : 0;
      const confirmers = [
        ...new Set(
          live
            .filter((rev) => (rev.action === "agree" || rev.action === "set") && rev.name === currentName && rev.actorKind !== "ai")
            .map((rev) => actorLabel(rev))
        ),
      ];
      const aiCandidates = [
        ...new Set([
          ...live.filter((rev) => rev.actorKind === "ai" && rev.action === "read" && rev.name && rev.name !== currentName).map((rev) => rev.name as string),
          ...(item.observationId ? (aiNamesByObservation.get(item.observationId) ?? []).filter((name) => name !== currentName) : []),
        ]),
      ];
      const proposedNames = [
        ...new Set(live.filter((rev) => rev.action === "propose" && rev.actorKind !== "ai" && rev.name && rev.name !== currentName).map((rev) => rev.name as string)),
      ];
      const communityCandidates = proposedNames.map((name) => {
        const proposes = live.filter((rev) => rev.action === "propose" && rev.name === name);
        const first = proposes[0]!;
        return {
          name,
          proposer: actorLabel(first),
          mine: Boolean(first.mine),
          agreeCount: live.filter((rev) => rev.action === "agree" && rev.name === name).length,
          liveRevisionId: first.revisionId,
        };
      });
      return {
        itemId: item.itemId,
        observationId: item.observationId,
        currentName,
        currentNameFromAi,
        state: item.current?.state ?? "ai_read",
        agreeCount,
        confirmers,
        aiCandidates,
        communityCandidates,
        revisions: item.revisions.map((rev) => ({
          revisionId: rev.revisionId,
          action: rev.action,
          actorLabel: actorLabel(rev),
          value: rev.name,
          createdAt: rev.createdAt,
          voided: rev.voided,
          voidReason: rev.voidReason ?? null,
          reverted: item.revisions.some((other) => other.action === "revert" && other.revertsRevisionId === rev.revisionId),
          mine: rev.mine,
          actorKind: rev.actorKind,
        })),
      };
    });

  const observedLabel = (() => {
    if (!row.observed_at) return null;
    const d = new Date(row.observed_at.replace(" ", "T") + (row.observed_at.includes("T") ? "" : "Z"));
    if (Number.isNaN(d.getTime())) return row.observed_at.slice(0, 10);
    return d.toLocaleDateString("ja-JP", { year: "numeric", month: "long", day: "numeric", timeZone: "Asia/Tokyo" });
  })();

  return {
    recordId,
    owner,
    viewer: Boolean(viewerUserId),
    placeLabel: row.public_area_label,
    observedLabel,
    items,
  };
}

const CSS = `
.np-wrap{max-width:640px;margin:0 auto;padding:16px 16px 48px;display:grid;gap:20px}
.np-back{color:#143F2E;font-weight:700;text-decoration:none}
.np-context{color:#55615A;font-size:.9rem}
.np-current{background:#fff;border:1px solid #DDE2DC;border-radius:14px;padding:16px;display:grid;gap:8px}
.np-name{font-size:1.5rem;font-weight:800;color:#17211B}
.np-chip{display:inline-block;padding:2px 10px;border-radius:999px;background:#EEF3EE;color:#143F2E;font-size:.8rem;font-weight:700}
.np-agree{color:#17211B}
.np-actions{display:flex;gap:8px;flex-wrap:wrap}
.np-btn{min-height:40px;padding:8px 16px;border-radius:999px;border:1px solid #143F2E;background:#143F2E;color:#fff;font-weight:700;cursor:pointer}
.np-btn.sub{background:#fff;color:#143F2E}
.np-btn:disabled{opacity:.5}
.np-sec h2{font-size:1rem;color:#17211B;margin:0 0 8px}
.np-row{display:flex;justify-content:space-between;align-items:center;gap:8px;background:#fff;border:1px solid #DDE2DC;border-radius:12px;padding:10px 14px;margin-bottom:8px}
.np-row small{color:#55615A;display:block}
.np-form{display:grid;gap:8px;background:#fff;border:1px solid #DDE2DC;border-radius:14px;padding:16px}
.np-form input{min-height:44px;border:1px solid #B9C4BA;border-radius:10px;padding:8px 12px;font-size:1rem}
.np-status{color:#55615A;min-height:1.2em}
.np-status.is-error{color:#a32920}
.np-history{list-style:none;margin:0;padding:0;display:grid;gap:6px}
.np-history li{background:#fff;border:1px solid #DDE2DC;border-radius:10px;padding:8px 12px;font-size:.9rem}
.np-history li.is-void{opacity:.55}
.np-history time{color:#55615A;margin-left:8px;font-size:.8rem}
`;

function script(recordId: string): string {
  return `<script>(function(){
var base='/api/v1/records/${encodeURIComponent(recordId)}';
var st=document.querySelector('[data-np-status]');
function say(t,err){if(st){st.textContent=t||'';st.className='np-status'+(err?' is-error':'');}}
function reqId(){return 'rp-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,10);}
function post(payload){payload.requestId=reqId();return fetch(base+'/reading-proposals',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify(payload)}).then(function(res){return res.json().catch(function(){return {};}).then(function(body){return {res:res,body:body};});});}
function act(payload,done){say('送っています…');post(payload).then(function(r){if(!r.res.ok||!r.body.ok){if(r.res.status===409&&r.body&&r.body.error==='already_withdrawn'){say('すでに取り下げられています',true);setTimeout(function(){location.reload();},900);return;}say('うまくいきませんでした。もう一度お試しください',true);return;}say(done);setTimeout(function(){location.reload();},600);}).catch(function(){say('うまくいきませんでした。もう一度お試しください',true);});}
document.querySelectorAll('[data-np-agree]').forEach(function(b){b.addEventListener('click',function(){b.disabled=true;act({op:'agree',itemId:b.getAttribute('data-item'),name:b.getAttribute('data-name')},'賛成しました');});});
document.querySelectorAll('[data-np-object]').forEach(function(b){b.addEventListener('click',function(){b.disabled=true;act({op:'object',itemId:b.getAttribute('data-item')},'異議を付けました');});});
document.querySelectorAll('[data-np-revert]').forEach(function(b){b.addEventListener('click',function(){b.disabled=true;act({op:'revert',itemId:b.getAttribute('data-item'),targetRevisionId:b.getAttribute('data-rev')},'戻しました');});});
document.querySelectorAll('[data-np-withdraw]').forEach(function(b){b.addEventListener('click',function(){b.disabled=true;var a=b.getAttribute('data-action');var done=a==='propose'?'提案を取り下げました':a==='agree'?'賛成を取り消しました':'異議を取り消しました';act({op:'withdraw',revisionId:b.getAttribute('data-rev')},done);});});
var form=document.querySelector('[data-np-form]');
if(form){form.addEventListener('submit',function(ev){ev.preventDefault();var input=form.querySelector('input[name="name"]');var name=(input.value||'').trim();if(!name){say('名前を入力してください',true);return;}var obs=form.getAttribute('data-observation');if(!obs){say('うまくいきませんでした。もう一度お試しください',true);return;}var btn=form.querySelector('button');btn.disabled=true;act({op:'propose',observationId:obs,name:name},'提案を送りました');});}
})();</script>`;
}

export function renderRecordNamePageBody(options: { prefix: string; data: RecordNamePageData }): string {
  const { prefix, data } = options;
  const recordHref = `${prefix}/observations/${encodeURIComponent(data.recordId)}`;
  const context = [data.placeLabel, data.observedLabel].filter(Boolean).join(" ・ ");
  const sections = data.items
    .map((item) => {
      const canAct = data.viewer && !data.owner;
      const agreeLine =
        item.agreeCount > 0 ? `<p class="np-agree">${item.agreeCount}人が「合っている」と言っています</p>` : "";
      const confirmersLine =
        item.confirmers.length > 0 ? `<p class="np-context">確認した人：${item.confirmers.map(escapeHtml).join("、")}</p>` : "";
      const actions = canAct
        ? `<div class="np-actions">
<button class="np-btn" type="button" data-np-agree data-item="${escapeHtml(item.itemId)}" data-name="${escapeHtml(item.currentName ?? "")}">合っている</button>
<button class="np-btn sub" type="button" data-np-object data-item="${escapeHtml(item.itemId)}">別の名前だと思う</button>
</div>`
        : "";
      const aiSection =
        item.aiCandidates.length > 0
          ? `<section class="np-sec"><h2>AIの候補</h2>${item.aiCandidates
              .map((name) => `<div class="np-row"><span><strong>${escapeHtml(name)}</strong><small>AIの読み取り</small></span></div>`)
              .join("")}</section>`
          : "";
      const communitySection =
        item.communityCandidates.length > 0
          ? `<section class="np-sec"><h2>人からの候補</h2>${item.communityCandidates
              .map((cand) => {
                const agreeBtn =
                  canAct && !cand.mine
                    ? `<button class="np-btn sub" type="button" data-np-agree data-item="${escapeHtml(item.itemId)}" data-name="${escapeHtml(cand.name)}">賛成</button>`
                    : "";
                const agreeText = cand.agreeCount > 0 ? `<small>賛成 ${cand.agreeCount}人</small>` : "";
                return `<div class="np-row"><span><strong>${escapeHtml(cand.name)}</strong><small>${escapeHtml(cand.proposer ?? "")}の提案</small>${agreeText}</span>${agreeBtn}</div>`;
              })
              .join("")}</section>`
          : "";
      const form = data.viewer
        ? `<form class="np-form" data-np-form data-observation="${escapeHtml(item.observationId ?? "")}">
<h2 style="margin:0;font-size:1rem">名前を提案する</h2>
<input type="text" name="name" placeholder="名前" autocomplete="off">
<button class="np-btn" type="submit">提案する</button>
</form>`
        : `<p class="np-context"><a href="${prefix}/login">ログインして名前を提案する</a></p>`;
      const history =
        item.revisions.length > 0
          ? `<section class="np-sec"><h2>履歴</h2><ul class="np-history">${item.revisions
              .map((rev) => {
                const revertBtn =
                  data.owner && !rev.voided && !rev.reverted && rev.actorKind === "community" && rev.action === "propose"
                    ? `<button class="np-btn sub" type="button" data-np-revert data-item="${escapeHtml(item.itemId)}" data-rev="${escapeHtml(rev.revisionId)}">戻す</button>`
                    : "";
                const withdrawLabel =
                  rev.action === "propose" ? "取り下げる" : rev.action === "agree" ? "賛成を取り消す" : rev.action === "object" ? "異議を取り消す" : null;
                const withdrawBtn =
                  data.viewer && rev.mine && !rev.voided && !rev.reverted && withdrawLabel
                    ? `<button class="np-btn sub" type="button" data-np-withdraw data-rev="${escapeHtml(rev.revisionId)}" data-action="${escapeHtml(rev.action)}">${withdrawLabel}</button>`
                    : "";
                const stateNote = rev.voided
                  ? rev.voidReason === "self_withdrawn"
                    ? "（取り下げました）"
                    : "（無効）"
                  : rev.reverted
                    ? "（戻されました）"
                    : "";
                const when = rev.createdAt ? `<time>${escapeHtml(rev.createdAt.slice(0, 16).replace("T", " "))}</time>` : "";
                return `<li class="${rev.voided ? "is-void" : ""}"><strong>${escapeHtml(rev.actorLabel)}</strong> ${escapeHtml(actionLabel(rev.action))}${rev.value ? `：${escapeHtml(rev.value)}` : ""}${stateNote}${when} ${revertBtn}${withdrawBtn}</li>`;
              })
              .join("")}</ul></section>`
          : "";
      return `<section class="np-current">
<div><span class="np-chip">${escapeHtml(stateLabel(item.state))}</span></div>
<div class="np-name">${escapeHtml(item.currentName ?? "名前は未確認")}</div>
${item.currentNameFromAi ? `<p class="np-context">AIの候補から入れました。違うと思ったら直せます。</p>` : ""}
${confirmersLine}${agreeLine}${actions}
</section>
${aiSection}${communitySection}${form}${history}`;
    })
    .join("");
  const empty = data.items.length === 0 ? `<p class="np-context">この記録には、まだ名前の読み取りがありません。</p>` : "";
  return `<style>${CSS}</style><main class="np-wrap" data-record-name-page="${escapeHtml(data.recordId)}">
<a class="np-back" href="${recordHref}">← 記録に戻る</a>
<h1 style="margin:0;font-size:1.25rem">名前について</h1>
${context ? `<p class="np-context" style="margin:0">${escapeHtml(context)}</p>` : ""}
${sections}${empty}
<p class="np-status" data-np-status role="status" aria-live="polite"></p>
</main>
${script(data.recordId)}`;
}

export function handleRecordNamePage(options: {
  lang: "ja";
  session: SessionSnapshot | null;
  data: RecordNamePageData;
}): Response {
  const prefix = "/ja";
  const authenticated = Boolean(options.session && !options.session.banned);
  const bodyHtml = renderRecordNamePageBody({ prefix, data: options.data });
  return new Response(
    renderZukanCommonShell({
      lang: "ja",
      title: "名前について",
      activeNav: "library",
      authenticated,
      displayName: authenticated ? options.session?.displayName ?? null : null,
      avatarUrl: options.session?.hasAvatar ? "/api/v1/profile/avatar/me" : null,
      pathname: `${prefix}/observations/${encodeURIComponent(options.data.recordId)}/name`,
      bodyHtml,
    }),
    { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "private, no-store" } }
  );
}
