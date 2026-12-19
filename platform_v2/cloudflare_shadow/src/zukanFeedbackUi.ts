type Lang = "ja" | "en" | "es" | "pt-br";

const esc = (value: string): string =>
  value.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]!));

const FEEDBACK_CSS = `
.zt-fb-pill{position:fixed;right:14px;bottom:calc(76px + env(safe-area-inset-bottom));z-index:60;display:inline-flex;align-items:center;gap:6px;background:#fff;color:#143F2E;border:1.5px solid #143F2E;border-radius:999px;padding:9px 14px;font:inherit;font-weight:800;font-size:13px;box-shadow:0 4px 14px rgba(23,33,27,.18);cursor:pointer;transition:transform .28s ease,opacity .28s ease}
.zt-fb-pill.is-away{transform:translateY(160%);opacity:0;pointer-events:none}
@media (prefers-reduced-motion:reduce){.zt-fb-pill{transition:none}}
.zt-fb-back{position:fixed;inset:0;z-index:70;background:rgba(23,33,27,.45)}
.zt-fb-sheet{position:fixed;left:0;right:0;bottom:0;z-index:71;background:#fff;border-radius:22px 22px 0 0;padding:10px 20px calc(24px + env(safe-area-inset-bottom));max-height:88vh;overflow:auto}
@media (min-width:760px){.zt-fb-sheet{left:auto;right:18px;bottom:18px;width:420px;border-radius:22px}}
.zt-fb-grab{width:44px;height:5px;border-radius:3px;background:#cfd6cf;margin:2px auto 14px}
.zt-fb-sheet h2{font-size:19px;margin:0 0 12px;color:#17211B}
.zt-fb-ctx{background:#F7F7F3;border-radius:12px;padding:10px 12px;font-size:13px;line-height:1.6;margin-bottom:14px;color:#17211B}
.zt-fb-ctx small{color:#55615A;display:block}
.zt-fb-chips{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:14px}
.zt-fb-chip{border:1.5px solid #dde2dc;background:#fff;border-radius:999px;padding:8px 14px;font:inherit;font-size:14px;font-weight:700;color:#17211B;cursor:pointer}
.zt-fb-chip[aria-pressed="true"]{background:#143F2E;border-color:#143F2E;color:#fff}
.zt-fb-label{display:block;font-size:13px;font-weight:700;color:#17211B;margin:0 0 4px}
.zt-fb-msg{width:100%;min-height:110px;border:1px solid #b9c4ba;border-radius:12px;padding:12px;font:inherit;font-size:15px;resize:vertical;color:#17211B;background:#fff}
.zt-fb-email{width:100%;min-height:48px;border:1px solid #b9c4ba;border-radius:12px;padding:10px 12px;font:inherit;font-size:15px;margin-top:12px;color:#17211B;background:#fff}
.zt-fb-send{width:100%;min-height:52px;border:0;border-radius:16px;background:#143F2E;color:#fff;font:inherit;font-weight:800;font-size:16px;margin-top:16px;cursor:pointer}
.zt-fb-send:disabled{opacity:.55}
.zt-fb-fine{color:#55615A;font-size:12px;line-height:1.6;margin-top:10px;text-align:center}
.zt-fb-error{color:#a32920;font-size:13px;line-height:1.6;margin-top:10px}
.zt-fb-done{text-align:center;padding:10px 0 4px}
.zt-fb-circle{width:64px;height:64px;border-radius:50%;background:#143F2E;color:#fff;display:grid;place-items:center;font-size:30px;margin:0 auto 14px}
.zt-fb-done h2{margin-bottom:8px}
.zt-fb-done p{font-size:14px;line-height:1.7;color:#17211B}
.zt-fb-done .sub{color:#55615A;font-size:13px;margin-top:6px}
.zt-fb-close{margin-top:18px;width:100%;min-height:52px;border-radius:16px;border:1.5px solid #143F2E;background:#fff;color:#143F2E;font:inherit;font-weight:800;cursor:pointer}
.zt-fb-photo-row{display:flex;align-items:center;gap:10px;margin-top:12px;flex-wrap:wrap}
.zt-fb-photo-btn{border:1.5px solid #143F2E;color:#143F2E;border-radius:999px;padding:8px 14px;font-size:14px;font-weight:700;cursor:pointer;background:#fff}
.zt-fb-photo-name{font-size:13px;color:#17211B;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:180px}
.zt-fb-photo-clear{border:0;background:none;color:#55615A;font:inherit;font-size:13px;cursor:pointer;text-decoration:underline}
.zt-fb-photo-note{color:#55615A;font-size:12px;margin-top:6px}
`;

const MAP_PILL_CSS = `@media (min-width:960px){.zt-fb-pill--map{right:18px;bottom:176px}}`;

export function renderZukanFeedbackUi(options: { lang: Lang; authenticated: boolean; nonce?: string; variant?: "map" }): string {
  const pillClass = options.variant === "map" ? "zt-fb-pill zt-fb-pill--map" : "zt-fb-pill";
  const css = options.variant === "map" ? `${FEEDBACK_CSS}\n${MAP_PILL_CSS}` : FEEDBACK_CSS;
  const isEn = options.lang !== "ja";
  const nonceAttr = options.nonce ? ` nonce="${esc(options.nonce)}"` : "";
  const t = {
    pill: isEn ? "Report / Request" : "報告・要望",
    title: isEn ? "Send a report or request" : "報告・要望を送る",
    ctxLabel: isEn ? "This page (attached automatically)" : "いまのページ（自動で付きます）",
    cats: (isEn
      ? [["bug", "Problem"], ["improvement", "Request"], ["question", "Question"], ["other", "Other"]]
      : [["bug", "不具合"], ["improvement", "要望"], ["question", "質問"], ["other", "その他"]]) as Array<[string, string]>,
    placeholder: isEn
      ? "Short is fine. What happened, or what would you like?"
      : "短くて大丈夫です。何が起きたか、何がほしいかを書いてください。",
    emailPlaceholder: isEn ? "Email (only if you want a reply)" : "返信がほしい場合だけ、メールアドレス",
    send: isEn ? "Send" : "送る",
    fine: options.authenticated
      ? isEn
        ? "A receipt goes to your account email."
        : "ログイン中は、受付の控えがアカウントのメールに届きます。"
      : isEn
        ? "We read everything sent here."
        : "送られた内容はすべて確認します。",
    tooShort: isEn ? "Please write a little more (5 characters or more)." : "もう少しだけ書いてください（5文字以上）。",
    rateLimited: isEn ? "Many reports in a short time. Please wait a while and send again." : "短い間にたくさん送られました。少し待ってから送ってください。",
    failed: isEn ? "It did not send. Please try again." : "送れませんでした。もう一度試してください。",
    doneTitle: isEn ? "Sent" : "送りました",
    doneBody: isEn ? "Thank you. We will read it." : "ありがとうございます。内容を確認します。",
    doneSub: isEn
      ? "This page's information was sent with it."
      : "いまのページの情報も一緒に届いています。",
    photoAdd: isEn ? "Add a photo" : "写真を付ける",
    photoNote: isEn ? "One photo, up to 10MB." : "写真は1枚まで（10MBまで）",
    photoClear: isEn ? "Remove" : "外す",
    photoTooLarge: isEn ? "That photo is over 10MB." : "写真が大きすぎます（10MBまで）。",
    photoFailed: isEn
      ? "Your report was sent. The photo could not be attached."
      : "報告は送りました。写真は付けられませんでした。",
    close: isEn ? "Close" : "閉じる",
    messageLabel: isEn ? "Message" : "内容",
    emailLabel: isEn ? "Email address (optional)" : "返信先のメールアドレス（任意）",
  } as const;
  const chips = t.cats
    .map(
      ([value, label], index) =>
        `<button type="button" class="zt-fb-chip" data-fb-cat="${value}" aria-pressed="${index === 0 ? "true" : "false"}">${esc(label)}</button>`,
    )
    .join("");
  const emailHtml = options.authenticated
    ? ""
    : `<label class="zt-fb-label" for="zt-fb-email-input">${esc(t.emailLabel)}</label><input class="zt-fb-email" id="zt-fb-email-input" data-fb-email type="email" autocomplete="email" placeholder="${esc(t.emailPlaceholder)}" aria-describedby="zt-fb-error" aria-invalid="false">`;
  const script = `
(function(){
  var root=document.querySelector("[data-fb-root]");if(!root||root.dataset.fbReady)return;root.dataset.fbReady="1";
  var pill=root.querySelector("[data-fb-open]"),back=root.querySelector("[data-fb-back]"),sheet=root.querySelector("[data-fb-sheet]"),
      formView=root.querySelector("[data-fb-form]"),doneView=root.querySelector("[data-fb-done]"),
      msg=root.querySelector("[data-fb-msg]"),email=root.querySelector("[data-fb-email]"),
      send=root.querySelector("[data-fb-send]"),err=root.querySelector("[data-fb-error]"),
      photoInput=root.querySelector("[data-fb-photo]"),photoName=root.querySelector("[data-fb-photo-name]"),
      photoClear=root.querySelector("[data-fb-photo-clear]"),photoFailed=root.querySelector("[data-fb-photo-failed]"),
      ctxName=root.querySelector("[data-fb-ctx-name]"),cat="bug",proof=null,proofAt=0,busy=false,photoFile=null;
  var ctx=(document.title||"").replace(/\\s*[—–-]\\s*ZUKAN\\s*$/,"").trim()||document.title||"";
  if(ctxName)ctxName.textContent=ctx;
  function show(el,on){if(el)el.hidden=!on;}
  function openSheet(){show(back,true);show(sheet,true);show(formView,true);show(doneView,false);clearError();
    if(!proof){fetch("/api/v1/contact/proof",{headers:{accept:"application/json"}}).then(function(r){return r.json();}).then(function(d){if(d&&d.ok&&d.proof){proof=d.proof;proofAt=Date.now();}}).catch(function(){});}}
  function closeSheet(){show(back,false);show(sheet,false);}
  pill.addEventListener("click",openSheet);back.addEventListener("click",closeSheet);
  var lastY=window.scrollY||0,scrollTick=false;
  function onScroll(){var y=window.scrollY||0;var nearBottom=(window.innerHeight+y)>=(document.documentElement.scrollHeight-240);
    if(y<160||y<lastY-4||nearBottom){pill.classList.remove("is-away");}else if(y>lastY+4){pill.classList.add("is-away");}
    lastY=y;scrollTick=false;}
  window.addEventListener("scroll",function(){if(!scrollTick){scrollTick=true;window.requestAnimationFrame(onScroll);}},{passive:true});
  root.querySelectorAll("[data-fb-cat]").forEach(function(chip){chip.addEventListener("click",function(){
    cat=chip.getAttribute("data-fb-cat");root.querySelectorAll("[data-fb-cat]").forEach(function(c){c.setAttribute("aria-pressed",c===chip?"true":"false");});});});
  root.querySelectorAll("[data-fb-close]").forEach(function(btn){btn.addEventListener("click",closeSheet);});
  var T={tooShort:${JSON.stringify(t.tooShort)},rateLimited:${JSON.stringify(t.rateLimited)},failed:${JSON.stringify(t.failed)},photoTooLarge:${JSON.stringify(t.photoTooLarge)}};
  function setFieldError(field,on){if(field)field.setAttribute("aria-invalid",on?"true":"false");}
  function showError(message,invalidTarget){err.textContent=message;err.hidden=false;setFieldError(msg,invalidTarget==="msg");setFieldError(email,invalidTarget==="email");}
  function clearError(){if(err){err.hidden=true;err.textContent="";}setFieldError(msg,false);setFieldError(email,false);}
  function clearPhoto(){photoFile=null;if(photoInput)photoInput.value="";if(photoName)photoName.textContent="";if(photoClear)photoClear.hidden=true;}
  if(photoInput){photoInput.addEventListener("change",function(){
    var f=photoInput.files&&photoInput.files[0]?photoInput.files[0]:null;
    if(!f){clearPhoto();return;}
    if(f.size>10*1024*1024){clearPhoto();showError(T.photoTooLarge,"msg");return;}
    photoFile=f;clearError();if(photoName)photoName.textContent=f.name;if(photoClear)photoClear.hidden=false;});}
  if(photoClear){photoClear.addEventListener("click",clearPhoto);}
  function attachPhoto(submissionId,done){
    fetch("/api/v1/contact/proof",{headers:{accept:"application/json"}}).then(function(r){return r.json();}).then(function(d){
      if(!d||!d.ok||!d.proof){done(false);return;}
      var freshProof=d.proof,fetchedAt=Date.now();
      var post=function(){
        var fd=new FormData();fd.append("photo",photoFile);fd.append("contactProof",freshProof);
        fetch("/api/v1/contact/submissions/"+encodeURIComponent(submissionId)+"/attachment",{method:"POST",body:fd})
        .then(function(r){done(r.ok);}).catch(function(){done(false);});};
      var w=Math.max(0,2800-(Date.now()-fetchedAt));if(w>0){setTimeout(post,w);}else{post();}
    }).catch(function(){done(false);});}
  formView.addEventListener("submit",function(event){event.preventDefault();});
  send.addEventListener("click",function(){
    if(busy)return;var text=(msg.value||"").trim();
    if(text.length<5){showError(T.tooShort,"msg");return;}
    busy=true;send.disabled=true;clearError();
    var wait=Math.max(0,2800-(Date.now()-proofAt));
    var attempt=function(){
      if(!proof){showError(T.failed,"msg");busy=false;send.disabled=false;return;}
      var body={category:cat,message:text,sourceUrl:location.pathname,contextLabel:ctx,contactProof:proof};
      var em=email?(email.value||"").trim():"";if(em)body.email=em;
      fetch("/api/v1/contact/submit",{method:"POST",headers:{"content-type":"application/json",accept:"application/json"},body:JSON.stringify(body)})
      .then(function(r){return r.json().then(function(d){return{status:r.status,data:d};});})
      .then(function(res){
        if(res.data&&res.data.ok){
          var finish=function(photoOk){
            busy=false;send.disabled=false;
            if(photoFailed)photoFailed.hidden=photoOk;
            show(formView,false);show(doneView,true);msg.value="";proof=null;clearPhoto();};
          if(photoFile&&res.data.submissionId){attachPhoto(res.data.submissionId,finish);}
          else if(photoFile){finish(false);}
          else{finish(true);}
          return;}
        busy=false;send.disabled=false;
        showError((res.data&&res.data.error==="rate_limited")?T.rateLimited:T.failed,"msg");
        if(res.data&&res.data.error==="contact_antispam_failed"){proof=null;openSheet();}
      }).catch(function(){busy=false;send.disabled=false;showError(T.failed,"msg");});
    };
    if(wait>0){setTimeout(attempt,wait);}else{attempt();}
  });
})();`;
  return `<style>${css}</style>
<div data-fb-root>
  <button type="button" class="${pillClass}" data-fb-open aria-haspopup="dialog">${esc(t.pill)}</button>
  <div class="zt-fb-back" data-fb-back hidden></div>
  <section class="zt-fb-sheet" data-fb-sheet hidden role="dialog" aria-modal="true" aria-label="${esc(t.title)}">
    <form data-fb-form novalidate>
      <div class="zt-fb-grab"></div>
      <h2>${esc(t.title)}</h2>
      <p class="zt-fb-ctx"><small>${esc(t.ctxLabel)}</small><span data-fb-ctx-name></span></p>
      <div class="zt-fb-chips">${chips}</div>
      <label class="zt-fb-label" for="zt-fb-msg-input">${esc(t.messageLabel)}</label>
      <textarea class="zt-fb-msg" id="zt-fb-msg-input" data-fb-msg placeholder="${esc(t.placeholder)}" aria-describedby="zt-fb-error" aria-invalid="false"></textarea>
      <div class="zt-fb-photo-row">
        <label class="zt-fb-photo-btn">${esc(t.photoAdd)}<input type="file" data-fb-photo accept="image/*" hidden></label>
        <span class="zt-fb-photo-name" data-fb-photo-name></span>
        <button type="button" class="zt-fb-photo-clear" data-fb-photo-clear hidden>${esc(t.photoClear)}</button>
      </div>
      <p class="zt-fb-photo-note">${esc(t.photoNote)}</p>
      ${emailHtml}
      <button type="submit" class="zt-fb-send" data-fb-send>${esc(t.send)}</button>
      <p class="zt-fb-error" id="zt-fb-error" data-fb-error role="alert" hidden></p>
      <p class="zt-fb-fine">${esc(t.fine)}</p>
    </form>
    <div class="zt-fb-done" data-fb-done hidden>
      <div class="zt-fb-circle" aria-hidden="true">✓</div>
      <h2>${esc(t.doneTitle)}</h2>
      <p>${esc(t.doneBody)}</p>
      <p class="sub">${esc(t.doneSub)}</p>
      <p class="sub" data-fb-photo-failed hidden>${esc(t.photoFailed)}</p>
      <button type="button" class="zt-fb-close" data-fb-close>${esc(t.close)}</button>
    </div>
  </section>
</div>
<script${nonceAttr}>${script}</script>`;
}
