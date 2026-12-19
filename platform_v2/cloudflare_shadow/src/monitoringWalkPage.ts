import { SEO_DEFAULT_ORIGIN, headBar, shell, tr } from "./invasiveMapV1";
import { MONITORING_SITE_CSS } from "./monitoringSitePage";
import type { MonitoringSite } from "./monitoringSites";

type Lang = "ja" | "en" | "es" | "pt-br";
const esc = (v: unknown): string => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

export const WALK_CLIENT_LIB = `var ZW={};
ZW.R=6371000;
ZW.dist=function(a,b){var r=Math.PI/180,dl=(b.latitude-a.latitude)*r,dg=(b.longitude-a.longitude)*r,x=Math.sin(dl/2)*Math.sin(dl/2)+Math.cos(a.latitude*r)*Math.cos(b.latitude*r)*Math.sin(dg/2)*Math.sin(dg/2);return 2*ZW.R*Math.asin(Math.min(1,Math.sqrt(x)));};
ZW.total=function(pts){var d=0;for(var i=1;i<pts.length;i++)d+=ZW.dist(pts[i-1],pts[i]);return Math.round(d);};
ZW.trackPayload=function(o){return{sessionId:o.sessionId,userId:o.userId,fieldId:o.siteId,startedAt:o.startedAt,updatedAt:o.updatedAt,distanceMeters:ZW.total(o.points),points:o.points,sourcePayload:{walk_v1:true,underwater:!!o.underwater,interval_sec:o.intervalSec||null,triggers:o.triggers||[],site_id:o.siteId}};};
ZW.audioPayload=function(o){return{sessionId:o.sessionId,userId:o.userId,externalId:o.sessionId+'-a'+o.seq,recordedAt:o.recordedAt,mimeType:o.mimeType,base64Data:o.base64Data,bytes:o.bytes,durationSec:o.durationSec,placeId:o.siteId,lat:o.lat,lng:o.lng,meta:{clientVadResult:o.vad,walk:{v:1,trigger:'onset',underwater:!!o.underwater}}};};
ZW.photoPayload=function(o){return{clientSubmissionId:o.sessionId+'-p'+o.seq,userId:o.userId,observedAt:o.observedAt,latitude:o.lat,longitude:o.lng,locationAccuracyM:o.accuracy,siteId:o.siteId,visibility:'private',civicContext:{contextKind:'monitoring',activityIntent:'discover',audienceScope:'private',publicPrecision:'mesh',fieldId:o.siteId,sourcePayload:{walk:{v:1,session:o.sessionId,trigger:o.trigger,underwater:!!o.underwater}}}};};
ZW.photoUploadPayload=function(o){return{filename:o.sessionId+'-p'+o.seq+'.jpg',mimeType:'image/jpeg',base64Data:o.base64Data,facePrivacy:'pending'};};
ZW.diff=function(a,b){if(!a||!b||a.length!==b.length)return 0;var s=0;for(var i=0;i<a.length;i+=4)s+=Math.abs(a[i]-b[i]);return s/(a.length/4)/255;};
ZW.decide=function(s){if(s.now-s.lastShotAt<s.cooldownMs)return null;if(s.onset)return 'onset';if(s.motion>=s.motionThreshold)return 'motion';if(s.scene>=s.sceneThreshold)return 'scene';return null;};
ZW.isOnset=function(rms,avg){return rms>0.03&&rms>avg*2.2;};
ZW.vad=function(voiceBandRatio){return{speechLikely:voiceBandRatio>=0.72,voiceBandRatio:voiceBandRatio,confidence:0.8,reason:'client_band_ratio'};};
ZW.fmt=function(sec){var m=Math.floor(sec/60);return m<1?'0分':m+'分';};
ZW.km=function(m){return m<1000?m+'m':(Math.round(m/100)/10)+'km';};
`;

const WALK_CLIENT_MAIN = `(function(){
var root=document.getElementById('zw');if(!root)return;
var cfg={siteId:root.getAttribute('data-site'),userId:root.getAttribute('data-user'),back:root.getAttribute('data-candidates')};
var st={on:false,sessionId:null,startedAt:null,points:[],photos:0,clips:0,seq:0,lastShotAt:0,lastClipAt:0,prev:null,base:null,baseAt:0,wake:null,stream:null,watch:null,timers:[],avg:0.01,pos:null,intervalSec:0,underwater:false};
function el(id){return document.getElementById(id);}
function opt(k){var b=document.querySelector('[data-zw-opt="'+k+'"]');return b&&b.getAttribute('aria-checked')==='true';}
Array.prototype.forEach.call(document.querySelectorAll('[data-zw-opt]'),function(b){b.addEventListener('click',function(){b.setAttribute('aria-checked',b.getAttribute('aria-checked')==='true'?'false':'true');});});
Array.prototype.forEach.call(document.querySelectorAll('[data-zw-int]'),function(b){b.addEventListener('click',function(){Array.prototype.forEach.call(document.querySelectorAll('[data-zw-int]'),function(x){x.classList.remove('on');});b.classList.add('on');st.intervalSec=Number(b.getAttribute('data-zw-int'))||0;});});
function post(url,body){return fetch(url,{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify(body)});}
function b64(blob){return new Promise(function(res){var r=new FileReader();r.onloadend=function(){res(String(r.result).split(',')[1]||'');};r.readAsDataURL(blob);});}
function pushTrack(){if(!st.points.length)return Promise.resolve();return post('/api/v1/tracks/upsert',ZW.trackPayload({sessionId:st.sessionId,userId:cfg.userId,siteId:cfg.siteId,startedAt:st.startedAt,updatedAt:new Date().toISOString(),points:st.points,underwater:st.underwater,intervalSec:st.intervalSec,triggers:trig()})).catch(function(){});}
function trig(){return['motion','onset','scene'].filter(opt);}
function addRow(kind,text){var li=document.createElement('div');li.className='zw-row';li.setAttribute('data-zw-cand',kind);li.textContent=text;var box=el('zw-list');box.insertBefore(li,box.firstChild);}
function stats(){var s=Math.round((Date.now()-st.startedAt)/1000);el('zw-time').textContent=ZW.fmt(s);el('zw-dist').textContent=ZW.km(ZW.total(st.points));el('zw-n').textContent=(st.photos+st.clips)+'件';}
function shoot(trigger){var v=el('zw-video');if(!v||!v.videoWidth)return;var c=document.createElement('canvas');c.width=Math.min(1280,v.videoWidth);c.height=Math.round(c.width*v.videoHeight/v.videoWidth);c.getContext('2d').drawImage(v,0,0,c.width,c.height);st.lastShotAt=Date.now();var seq=++st.seq;var p=st.pos||{};c.toBlob(function(blob){if(!blob)return;b64(blob).then(function(data){var o={sessionId:st.sessionId,userId:cfg.userId,siteId:cfg.siteId,seq:seq,observedAt:new Date().toISOString(),lat:p.latitude==null?null:p.latitude,lng:p.longitude==null?null:p.longitude,accuracy:p.accuracyMeters==null?null:p.accuracyMeters,trigger:trigger,underwater:st.underwater,base64Data:data};return post('/api/v1/observations/upsert',ZW.photoPayload(o)).then(function(r){return r.json();}).then(function(j){if(!j||!j.ok)return;st.photos++;addRow('photo','写真の候補（'+(trigger==='motion'?'動き':trigger==='scene'?'景色の変化':trigger==='interval'?'間隔':'音')+'）');stats();return post('/api/v1/observations/'+encodeURIComponent(j.visitId)+'/photos/upload',ZW.photoUploadPayload(o));});}).catch(function(){});},'image/jpeg',0.82);}
function sample(){var v=el('zw-video');if(!v||!v.videoWidth)return;var c=el('zw-cv');var x=c.getContext('2d',{willReadFrequently:true});x.drawImage(v,0,0,32,24);var d=x.getImageData(0,0,32,24).data;var now=Date.now();var motion=ZW.diff(st.prev,d);if(!st.base||now-st.baseAt>10000){st.base=d;st.baseAt=now;}var scene=ZW.diff(st.base,d);st.prev=d;if(!opt('photo'))return;var why=ZW.decide({now:now,lastShotAt:st.lastShotAt,cooldownMs:15000,onset:false,motion:opt('motion')?motion:0,motionThreshold:0.12,scene:opt('scene')?scene:0,sceneThreshold:0.3});if(why)shoot(why);}
function clip(){if(!st.stream||st.lastClipAt&&Date.now()-st.lastClipAt<15000)return;st.lastClipAt=Date.now();var as=new MediaStream(st.stream.getAudioTracks());var mr;try{mr=new MediaRecorder(as);}catch(e){return;}var chunks=[];var ratios=[];var seq=++st.seq;var an=st.an;var bins=new Uint8Array(an.frequencyBinCount);var iv=setInterval(function(){an.getByteFrequencyData(bins);var tot=0,vb=0,hz=st.ctx.sampleRate/an.fftSize;for(var i=0;i<bins.length;i++){tot+=bins[i];var f=i*hz;if(f>=85&&f<=1000)vb+=bins[i];}if(tot>0)ratios.push(vb/tot);},200);mr.ondataavailable=function(e){if(e.data&&e.data.size)chunks.push(e.data);};mr.onstop=function(){clearInterval(iv);var blob=new Blob(chunks,{type:mr.mimeType||'audio/webm'});var avg=ratios.length?ratios.reduce(function(a,b){return a+b;},0)/ratios.length:1;var p=st.pos||{};b64(blob).then(function(data){return post('/api/v1/fieldscan/audio/submit',ZW.audioPayload({sessionId:st.sessionId,userId:cfg.userId,siteId:cfg.siteId,seq:seq,recordedAt:new Date().toISOString(),mimeType:(blob.type||'audio/webm').split(';')[0],base64Data:data,bytes:blob.size,durationSec:8,lat:p.latitude==null?null:p.latitude,lng:p.longitude==null?null:p.longitude,vad:ZW.vad(avg),underwater:st.underwater}));}).then(function(r){return r&&r.json();}).then(function(j){if(j&&j.ok){st.clips++;addRow('audio','鳴き声かもしれない音');stats();}}).catch(function(){});};mr.start();setTimeout(function(){try{mr.stop();}catch(e){}},8000);}
function level(){if(!st.an||!opt('sound'))return;var buf=new Float32Array(st.an.fftSize);st.an.getFloatTimeDomainData(buf);var s=0;for(var i=0;i<buf.length;i++)s+=buf[i]*buf[i];var rms=Math.sqrt(s/buf.length);if(opt('onset')&&ZW.isOnset(rms,st.avg)){clip();if(opt('photo')&&ZW.decide({now:Date.now(),lastShotAt:st.lastShotAt,cooldownMs:15000,onset:true,motion:0,motionThreshold:1,scene:0,sceneThreshold:1}))shoot('onset');}st.avg=st.avg*0.95+rms*0.05;}
function start(){if(st.on)return;st.on=true;st.underwater=opt('underwater');st.sessionId='walk-'+Date.now().toString(36)+Math.random().toString(36).slice(2,7);st.startedAt=Date.now();el('zw-start').hidden=true;el('zw-active').hidden=false;el('zw-err').textContent='';
try{if(navigator.wakeLock)navigator.wakeLock.request('screen').then(function(w){st.wake=w;}).catch(function(){});}catch(e){}
if(opt('track')&&navigator.geolocation){st.watch=navigator.geolocation.watchPosition(function(p){var pt={latitude:p.coords.latitude,longitude:p.coords.longitude,accuracyMeters:p.coords.accuracy,altitudeMeters:p.coords.altitude,timestamp:new Date().toISOString()};st.pos=pt;var l=st.points[st.points.length-1];if(!l||ZW.dist(l,pt)>=3)st.points.push(pt);},function(){},{enableHighAccuracy:true,maximumAge:5000});}
var wantV=opt('photo'),wantA=opt('sound');
if((wantV||wantA)&&navigator.mediaDevices&&navigator.mediaDevices.getUserMedia){navigator.mediaDevices.getUserMedia({video:wantV?{facingMode:'environment'}:false,audio:wantA?{echoCancellation:false,noiseSuppression:false}:false}).then(function(s){st.stream=s;if(wantV){var v=el('zw-video');v.srcObject=s;v.play().catch(function(){});}if(wantA){var AC=window.AudioContext||window.webkitAudioContext;st.ctx=new AC();st.an=st.ctx.createAnalyser();st.an.fftSize=2048;st.ctx.createMediaStreamSource(s).connect(st.an);}}).catch(function(){el('zw-err').textContent='カメラやマイクが使えませんでした。軌跡と時間だけ記録します。';});}
st.timers.push(setInterval(sample,500),setInterval(level,200),setInterval(stats,1000),setInterval(pushTrack,30000));
if(st.underwater&&st.intervalSec>0)st.timers.push(setInterval(function(){if(opt('photo'))shoot('interval');},st.intervalSec*1000));
stats();}
function end(){if(!st.on)return;st.on=false;st.timers.forEach(clearInterval);if(st.watch!=null)navigator.geolocation.clearWatch(st.watch);if(st.stream)st.stream.getTracks().forEach(function(t){t.stop();});if(st.wake){try{st.wake.release();}catch(e){}}pushTrack().then(function(){location.href=cfg.back.replace('__SESSION__',encodeURIComponent(st.sessionId));});}
el('zw-go').addEventListener('click',start);el('zw-end').addEventListener('click',end);
})();`;

export const WALK_CLIENT_SCRIPT = `${WALK_CLIENT_LIB}${WALK_CLIENT_MAIN}`;

export const MONITORING_WALK_CSS = `${MONITORING_SITE_CSS}
.zw{--zw-accent:#B4492B;max-width:480px;margin:0 auto;padding:4px 16px 48px}
.zw h1{font-size:25px;font-weight:800;line-height:1.35;margin:6px 0 0}
.zw h2{font-size:17px;font-weight:800;margin:0 0 10px}
.zw section{margin-top:24px}
.zw-sub{color:#44546E;font-size:14px;margin:2px 0 0}
.zw-card{background:#fff;border:1px solid #DFE3DC;border-radius:16px;overflow:hidden}
.zw-opt{display:flex;gap:12px;padding:12px 16px;border:0;border-top:1px solid #DFE3DC;align-items:center;width:100%;background:#fff;text-align:left;min-height:56px;font:inherit;color:inherit}
.zw-card>.zw-opt:first-child{border-top:none}
.zw-opt .b{flex:1;min-width:0}
.zw-opt .n{font-weight:700;font-size:16px;display:block}
.zw-opt .f{color:#44546E;font-size:13.5px;display:block}
.zw-sw{flex:none;width:52px;height:30px;border-radius:999px;background:#C9CFC6;position:relative}
.zw-sw::after{content:"";position:absolute;left:3px;top:3px;width:24px;height:24px;border-radius:50%;background:#fff}
.zw-opt[aria-checked="true"] .zw-sw{background:#143F2E}
.zw-opt[aria-checked="true"] .zw-sw::after{left:auto;right:3px}
.zw-seg{display:flex;gap:6px;padding:0 16px 14px;flex-wrap:wrap}
.zw-seg button{border:1px solid #DFE3DC;border-radius:999px;padding:0 14px;min-height:44px;font-size:13px;font-weight:700;color:#44546E;background:#fff;white-space:nowrap}
.zw-seg button.on{background:#EDF1EA;color:#143F2E;border-color:#245C3A}
.zw-cta{margin-top:28px}
.zw-cta button{width:100%;min-height:52px;background:#143F2E;color:#fff;border:none;border-radius:14px;font-size:17px;font-weight:800;white-space:nowrap}
.zw-note{color:#44546E;font-size:13.5px;margin:9px 0 0}
.zw-head{display:flex;align-items:center;gap:10px;margin-top:10px}
.zw-rec{width:12px;height:12px;border-radius:50%;background:var(--zw-accent);flex:none}
.zw-stats{display:flex;gap:10px;margin-top:14px}
.zw-stat{flex:1;background:#fff;border:1px solid #DFE3DC;border-radius:14px;padding:12px 6px;text-align:center}
.zw-stat b{display:block;font-size:21px;font-weight:800}
.zw-stat span{color:#44546E;font-size:12.5px;font-weight:700}
.zw-row{padding:13px 16px;border-top:1px solid #DFE3DC;font-size:15px;font-weight:700}
.zw-row:first-child{border-top:none}
.zw-end{margin-top:26px;width:100%;min-height:52px;background:#fff;color:var(--zw-accent);border:2px solid var(--zw-accent);border-radius:14px;font-size:16.5px;font-weight:800;white-space:nowrap}
.zw-video{position:absolute;width:1px;height:1px;opacity:0;pointer-events:none}
.zw-err{color:var(--zw-accent);font-size:13.5px;margin:8px 0 0}
`;

const OPTIONS: ReadonlyArray<{ key: string; ja: string; en: string; fja: string; fen: string; on: boolean; group: "auto" | "photo" | "water" }> = [
  { key: "sound", ja: "周りの音", en: "Sounds around you", fja: "鳴き声かもしれない音を候補にします。", fen: "Sounds that may be calls become candidates.", on: true, group: "auto" },
  { key: "photo", ja: "写真の候補", en: "Photo candidates", fja: "写っているものの候補を後で確認できます。", fen: "Review what was captured afterwards.", on: true, group: "auto" },
  { key: "track", ja: "歩いた軌跡と時間", en: "Route and time", fja: "見守りを続けるための実績（努力量）になります。", fen: "Counts as continued observation effort.", on: true, group: "auto" },
  { key: "motion", ja: "動きがあったとき", en: "When something moves", fja: "画面の中で何かが動いたら、その瞬間だけ撮ります。", fen: "Shoots only at the moment something moves.", on: true, group: "photo" },
  { key: "onset", ja: "音が立ち上がったとき", en: "When a sound starts", fja: "鳴き声らしい音が始まったら、短く録って撮ります。", fen: "Records a short clip when a sound starts.", on: true, group: "photo" },
  { key: "scene", ja: "景色が変わったとき", en: "When the view changes", fja: "水際や植え込みなど、見え方が大きく変わったら撮ります。", fen: "Shoots when the view changes a lot.", on: true, group: "photo" },
  { key: "underwater", ja: "水中モード", en: "Underwater mode", fja: "始めてから沈めると、水の中の動きや音の変化を見て撮ります。", fen: "Start, then submerge. It shoots on changes.", on: false, group: "water" },
];

export function renderWalkPage(options: { site: MonitoringSite; userId: string; lang: Lang; authenticated: boolean; displayName?: string | null; cspNonce?: string | null; origin?: string }): string {
  const { site } = options;
  const L = options.lang;
  const prefix = `/${L}`;
  const siteHref = `${prefix}/sites/${encodeURIComponent(site.siteId)}`;
  const candidatesHref = `${prefix}/walks/__SESSION__/candidates`;
  const sw = (o: typeof OPTIONS[number]): string => `<button type="button" role="switch" class="zw-opt" data-zw-opt="${o.key}" aria-checked="${o.on ? "true" : "false"}"><span class="b"><span class="n">${tr(L, o.ja, o.en)}</span><span class="f">${tr(L, o.fja, o.fen)}</span></span><span class="zw-sw"></span></button>`;
  const group = (g: "auto" | "photo" | "water"): string => OPTIONS.filter((o) => o.group === g).map(sw).join("");
  const body = `<div class="iv-col">${headBar(siteHref, L)}</div><div class="zw" id="zw" data-monitoring-walk="1" data-site="${esc(site.siteId)}" data-user="${esc(options.userId)}" data-candidates="${esc(candidatesHref)}">
  <div id="zw-start">
    <a class="ms-link" href="${esc(siteHref)}">‹ ${esc(site.label)}</a>
    <h1>${tr(L, "歩くだけモード", "Walk mode")}</h1>
    <p class="zw-sub">${tr(L, "掲げて歩くと、音・写真・軌跡が自動で残ります", "Hold up your phone and walk. Sounds, photos and your route are kept.")}</p>
    <section><h2>${tr(L, "自動で取るもの", "What is collected")}</h2><div class="zw-card">${group("auto")}</div></section>
    <section><h2>${tr(L, "写真は「判断して」撮ります", "Photos are taken on judgement")}</h2><div class="zw-card">${group("photo")}</div>
      <p class="zw-note">${tr(L, "やみくもには撮りません。何もいない写真が大量にたまらず、電池と容量も節約できます。", "No blind shooting. Fewer empty photos, less battery and storage.")}</p></section>
    <section><h2>${tr(L, "水中で使う", "Underwater")}</h2><div class="zw-card">${group("water")}
      <div class="zw-seg" data-zw-intervals="1"><button type="button" class="on" data-zw-int="0">${tr(L, "間隔なし", "No interval")}</button><button type="button" data-zw-int="10">${tr(L, "10秒ごと", "10 s")}</button><button type="button" data-zw-int="30">${tr(L, "30秒ごと", "30 s")}</button><button type="button" data-zw-int="60">${tr(L, "1分ごと", "1 min")}</button></div></div>
      <p class="zw-note">${tr(L, "間隔で撮るのは、水位・濁り・植生の移り変わりを残す補助です（水中モードのときだけ）。", "Interval shots are only an aid for recording water level, turbidity and vegetation (underwater only).")}</p></section>
    <div class="zw-cta"><button type="button" id="zw-go" data-zw-go="1">${tr(L, "はじめる", "Start")}</button><p class="zw-note" style="text-align:center">${tr(L, "終わるときは「終わる」を押します。取れたものは後で一緒に確認できます。", "Press End when you finish. You review what was captured afterwards.")}</p></div>
  </div>
  <div id="zw-active" hidden>
    <div class="zw-head"><span class="zw-rec" data-zw-rec="1"></span><h1 style="margin:0;font-size:20px">${tr(L, "歩くだけモード・記録中", "Walk mode: recording")}</h1></div>
    <div class="zw-stats"><div class="zw-stat"><b id="zw-time">0分</b><span>${tr(L, "歩いた時間", "Time")}</span></div><div class="zw-stat"><b id="zw-dist">0m</b><span>${tr(L, "歩いた距離", "Distance")}</span></div><div class="zw-stat"><b id="zw-n">0件</b><span>${tr(L, "取れた候補", "Candidates")}</span></div></div>
    <section><h2>${tr(L, "いま取れた候補", "Captured so far")}</h2><div class="zw-card" id="zw-list"></div>
      <p class="zw-note">${tr(L, "取れたものは候補のまま残ります。記録になるのは、終わったあとに確認したものだけです。", "Everything stays a candidate until you review it.")}</p></section>
    <p class="zw-err" id="zw-err" role="status"></p>
    <button type="button" class="zw-end" id="zw-end" data-zw-end="1">${tr(L, "終わる（候補を確認する）", "End and review candidates")}</button>
  </div>
  <video id="zw-video" class="zw-video" playsinline muted></video><canvas id="zw-cv" width="32" height="24" hidden></canvas>
</div>`;
  return shell({
    seo: { title: `${tr(L, "歩くだけモード", "Walk mode")} | ${site.label} | ZUKAN`, description: tr(L, `${site.label}を歩くだけで、音・写真・軌跡を候補として残します。`, `Walk ${site.label} and keep sounds, photos and your route as candidates.`), origin: options.origin ?? SEO_DEFAULT_ORIGIN, suffix: `/sites/${encodeURIComponent(site.siteId)}/walk`, image: null },
    title: tr(L, "歩くだけモード", "Walk mode"),
    extraCss: MONITORING_WALK_CSS,
    lang: L,
    authenticated: options.authenticated,
    displayName: options.displayName,
    pathname: `${prefix}/sites/${encodeURIComponent(site.siteId)}/walk`,
    body,
    cspNonce: options.cspNonce,
    script: WALK_CLIENT_SCRIPT,
  });
}
