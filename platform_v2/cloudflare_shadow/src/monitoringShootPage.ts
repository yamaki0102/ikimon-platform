import { MONITORING_CONTEXT_KIND, pointHasPosition, type MonitoringPoint, type MonitoringShotType, type MonitoringSite } from "./monitoringSites";
import { SHOT_LABEL, esc, pageShell } from "./monitoringStamps";

export type GhostMode = "photo" | "lines" | "off";
export type OverlapResult = "matched" | "other_angle" | "scene_changed";
export type ShootInput = {
  userId: string; site: MonitoringSite; point: MonitoringPoint; shotType: MonitoringShotType; observedAt: string;
  latitude: number | null; longitude: number | null; accuracyM: number | null; clientSubmissionId: string;
  revisitOfVisitId: string | null; ghostMode: GhostMode; overlap: OverlapResult; headingDeg: number | null;
};

export function buildMonitoringUpsert(i: ShootInput): Record<string, unknown> {
  return {
    userId: i.userId,
    clientSubmissionId: i.clientSubmissionId,
    observedAt: i.observedAt,
    latitude: i.latitude,
    longitude: i.longitude,
    locationAccuracyM: i.accuracyM,
    siteId: i.site.siteId,
    visibility: "public",
    civicContext: {
      contextKind: MONITORING_CONTEXT_KIND,
      activityIntent: i.revisitOfVisitId ? "revisit" : "discover",
      participantRole: "photographer",
      audienceScope: "public",
      publicPrecision: "mesh",
      riskLane: "normal",
      fieldId: i.site.siteId,
      plotId: i.point.id,
      revisitOfVisitId: i.revisitOfVisitId,
      sourcePayload: {
        monitoring: { v: 1, siteId: i.site.siteId, pointId: i.point.id, shotType: i.shotType, headingDeg: i.headingDeg, ghostMode: i.ghostMode, overlap: i.overlap },
      },
    },
  };
}

export type ShootPageData = { site: MonitoringSite; point: MonitoringPoint; shotType: MonitoringShotType; userId: string; referenceUrl: string | null; revisitOfVisitId: string | null; remaining: readonly MonitoringShotType[]; allTypes: readonly MonitoringShotType[] };

const SHOOT_CSS = `body{background:#000;color:#fff;overflow:hidden}.app{position:fixed;inset:0;max-width:480px;margin:0 auto;background:#17211B;min-height:0}
video,#refimg,#refcanvas{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}#refimg,#refcanvas{opacity:.48;pointer-events:none;transition:opacity .25s}
.top{position:absolute;top:0;left:0;right:0;display:flex;justify-content:space-between;align-items:center;padding:12px 16px;z-index:5}
.x{min-width:44px;min-height:44px;border-radius:50%;background:rgba(23,33,27,.55);display:flex;align-items:center;justify-content:center;color:#fff;text-decoration:none;font-size:19px}
.chip{background:rgba(23,33,27,.55);border-radius:999px;padding:7px 16px;font-weight:800;font-size:15px;white-space:nowrap}
.ctl{position:absolute;left:0;right:0;bottom:190px;display:flex;gap:8px;justify-content:center;z-index:5;flex-wrap:nowrap}
.ctl button,.types button{min-height:44px;border:none;border-radius:999px;padding:0 14px;font-size:13.5px;font-weight:700;background:rgba(23,33,27,.6);color:rgba(255,255,255,.85);white-space:nowrap}
.ctl button.on,.types .on{background:#fff;color:var(--brand)}
.hint{position:absolute;left:0;right:0;bottom:148px;text-align:center;z-index:5;padding:0 12px}.hint p{display:inline-block;background:rgba(23,33,27,.66);border-radius:10px;padding:8px 14px;font-size:14px;font-weight:700}
.types{position:absolute;left:0;right:0;bottom:96px;display:flex;gap:8px;justify-content:center;z-index:5}
.opa{position:absolute;left:24px;right:24px;bottom:240px;z-index:5;display:flex;align-items:center;gap:10px;font-size:13px}.opa input{flex:1;min-height:44px}
.shutter{position:absolute;left:0;right:0;bottom:16px;display:flex;justify-content:center;z-index:5}.shutter button{width:74px;height:74px;border-radius:50%;border:5px solid #fff;background:transparent;padding:6px}.shutter i{display:block;width:100%;height:100%;border-radius:50%;background:#fff}
.sheet{position:absolute;left:0;right:0;bottom:0;background:#fff;color:var(--ink);border-radius:20px 20px 0 0;padding:20px 16px 24px;z-index:9;transform:translateY(100%);transition:transform .25s}.sheet.open{transform:none}
.sheet h2{font-size:18px;margin-bottom:6px}.sheet p{font-size:14px;color:var(--sub);margin-bottom:12px}.sheet button,.sheet a{display:flex;align-items:center;justify-content:center;width:100%;min-height:48px;margin-top:8px;border-radius:14px;border:1px solid var(--line);background:#fff;color:var(--brand);font-weight:800;font-size:15.5px;text-decoration:none;white-space:nowrap}
.sheet .primary{background:var(--brand);color:#fff;border:none}.msg{font-size:13.5px;color:var(--sub);margin-top:8px;min-height:20px}`;

export function renderShootPage(d: ShootPageData, prefix: string, nonce: string | null = null): string {
  const base = `${prefix}/sites/${encodeURIComponent(d.site.siteId)}`;
  const cfg = {
    userId: d.userId, siteId: d.site.siteId, pointId: d.point.id, shotType: d.shotType, lat: d.point.lat, lng: d.point.lng, headingDeg: d.point.headingDeg,
    referenceUrl: d.referenceUrl, revisitOfVisitId: d.revisitOfVisitId, back: `${base}/points/${d.point.id}`, ctx: "monitoring",
  };
  const cfgJson = JSON.stringify(cfg).replace(/</g, "\\u003c");
  const types = d.allTypes.map((t) => `<button type="button" data-type="${esc(t)}" class="${t === d.shotType ? "on" : ""}" disabled>${esc(SHOT_LABEL[t])}${d.remaining.includes(t) ? "" : " ✓"}</button>`).join("");
  const dirHint = d.point.headingDeg !== null ? `（向き目安 ${Math.round(d.point.headingDeg)}°）` : "";
  const refHint = d.referenceUrl ? `白っぽいのが見本の写真です${dirHint}。形が重なったら撮れます` : "最初の1枚が見本になります。この場所をそのまま撮ってください";
  const refEls = d.referenceUrl ? `<img id="refimg" alt="" crossorigin="anonymous" src="${esc(d.referenceUrl)}"><canvas id="refcanvas" hidden></canvas>` : "";
  const baselineHint = d.referenceUrl ? `<div class="baseline-hint" data-shoot-baseline-hint="1" data-walk-overlay-hint="1" style="position:absolute;left:0;right:0;top:54px;text-align:center;z-index:5"><p style="display:inline-block;background:rgba(23,33,27,.66);border-radius:8px;padding:5px 11px;font-size:13px;font-weight:700">前の人の1枚を重ねています</p></div>` : "";
  const ctl = d.referenceUrl ? `<div class="ctl" role="group" aria-label="見本の見せ方"><button type="button" data-mode="photo" class="on">見本を重ねる</button><button type="button" data-mode="lines">線だけ</button><button type="button" data-mode="off">消す</button></div><div class="opa"><span>濃さ</span><input id="opa" type="range" min="10" max="90" value="48" aria-label="見本の濃さ"></div>` : "";
  const body = `<div class="app"><video id="cam" playsinline muted autoplay></video>${refEls}
<div class="top"><a class="x" href="${esc(base)}/points/${esc(d.point.id)}" aria-label="閉じる">✕</a><div class="chip">${esc(d.point.label)}（定点${d.point.seq}）・${esc(SHOT_LABEL[d.shotType])}</div><span class="x" id="dist" aria-live="polite" style="font-size:12px"></span></div>
${baselineHint}${ctl}<div class="hint"><p id="hint">${esc(refHint)}</p></div><div class="types">${types}</div>
<div class="shutter"><button type="button" id="shutter" aria-label="撮る"><i></i></button></div>
<div class="sheet" id="sheet" role="dialog" aria-label="見本との重なり"><h2 id="sh-title">見本と重なりましたか？</h2><p id="sh-sub">どれを選んでも記録は残ります。</p><div id="sh-body"><button type="button" class="primary" data-ov="matched">重なった</button><button type="button" data-ov="other_angle">同じ場所・別の角度</button><button type="button" data-ov="scene_changed">景色が変わっていた</button></div><p class="msg" id="msg" aria-live="polite"></p></div></div>
<script id="shoot-cfg" type="application/json">${cfgJson}</script><script>${SHOOT_CLIENT}</script>`;
  return pageShell(`撮る ${d.point.label}`, body, SHOOT_CSS, "", nonce);
}

export const SHOOT_CLIENT = `(function(){
var cfg=JSON.parse(document.getElementById('shoot-cfg').textContent);
var cam=document.getElementById('cam'),refimg=document.getElementById('refimg'),refcv=document.getElementById('refcanvas'),opa=document.getElementById('opa');
var hint=document.getElementById('hint'),sheet=document.getElementById('sheet'),msg=document.getElementById('msg'),dist=document.getElementById('dist');
var mode='photo',pos=null,heading=null,pending=null,busy=false;
function layer(){return mode==='lines'&&refcv&&!refcv.hidden?refcv:refimg;}
function applyMode(){if(!refimg)return;refimg.style.display=(mode==='photo'||(mode==='lines'&&(!refcv||refcv.hidden)))?'block':'none';if(refcv)refcv.style.display=(mode==='lines'&&!refcv.hidden)?'block':'none';if(mode==='lines'&&refcv&&refcv.hidden){refimg.style.filter='grayscale(1) contrast(5) brightness(1.4)';}else{refimg.style.filter='';}var l=layer();if(mode==='off'){refimg.style.display='none';if(refcv)refcv.style.display='none';}else if(l&&opa){l.style.opacity=String(Number(opa.value)/100);}}
function edges(){if(!refimg||!refcv)return;try{var w=Math.min(refimg.naturalWidth,640),h=Math.round(w*refimg.naturalHeight/refimg.naturalWidth);var c=document.createElement('canvas');c.width=w;c.height=h;var x=c.getContext('2d');x.drawImage(refimg,0,0,w,h);var s=x.getImageData(0,0,w,h),o=x.createImageData(w,h),g=new Float32Array(w*h),i,j;for(i=0;i<w*h;i++){g[i]=s.data[i*4]*0.3+s.data[i*4+1]*0.59+s.data[i*4+2]*0.11;}for(j=1;j<h-1;j++){for(i=1;i<w-1;i++){var k=j*w+i;var gx=-g[k-w-1]-2*g[k-1]-g[k+w-1]+g[k-w+1]+2*g[k+1]+g[k+w+1];var gy=-g[k-w-1]-2*g[k-w]-g[k-w+1]+g[k+w-1]+2*g[k+w]+g[k+w+1];var m=Math.sqrt(gx*gx+gy*gy)>110?255:0;o.data[k*4]=255;o.data[k*4+1]=255;o.data[k*4+2]=255;o.data[k*4+3]=m;}}x.putImageData(o,0,0);refcv.width=w;refcv.height=h;refcv.getContext('2d').putImageData(o,0,0);refcv.hidden=false;}catch(e){refcv.hidden=true;}}
if(refimg){refimg.addEventListener('load',function(){edges();applyMode();});if(refimg.complete&&refimg.naturalWidth)edges();document.querySelectorAll('[data-mode]').forEach(function(b){b.addEventListener('click',function(){mode=b.getAttribute('data-mode');document.querySelectorAll('[data-mode]').forEach(function(x){x.classList.toggle('on',x===b);});applyMode();});});if(opa)opa.addEventListener('input',applyMode);applyMode();}
function hav(a,b,c,d){var r=Math.PI/180,x=Math.sin((c-a)*r/2),y=Math.sin((d-b)*r/2),q=x*x+Math.cos(a*r)*Math.cos(c*r)*y*y;return 12742000*Math.asin(Math.min(1,Math.sqrt(q)));}
if(navigator.geolocation){navigator.geolocation.watchPosition(function(p){pos={lat:p.coords.latitude,lng:p.coords.longitude,acc:p.coords.accuracy};if(cfg.lat!=null){var m=Math.round(hav(pos.lat,pos.lng,cfg.lat,cfg.lng));dist.textContent=m+'m';if(m>40)hint.textContent='定点から約'+m+'m離れています。近づいて撮ってください';}},function(){},{enableHighAccuracy:true,maximumAge:5000});}
window.addEventListener('deviceorientationabsolute',function(e){if(typeof e.alpha==='number')heading=Math.round((360-e.alpha)%360);});
window.addEventListener('deviceorientation',function(e){if(typeof e.webkitCompassHeading==='number')heading=Math.round(e.webkitCompassHeading);});
function ask(){if(window.DeviceOrientationEvent&&typeof DeviceOrientationEvent.requestPermission==='function'){DeviceOrientationEvent.requestPermission().catch(function(){});}}
if(navigator.mediaDevices&&navigator.mediaDevices.getUserMedia){navigator.mediaDevices.getUserMedia({video:{facingMode:'environment'},audio:false}).then(function(s){cam.srcObject=s;}).catch(function(){hint.textContent='カメラを使えませんでした。ブラウザの設定を確認してください';});}else{hint.textContent='このブラウザではカメラを使えません';}
function b64(blob){return new Promise(function(res,rej){var r=new FileReader();r.onload=function(){res(String(r.result).split(',')[1]);};r.onerror=rej;r.readAsDataURL(blob);});}
function open(){sheet.classList.add('open');}
function greenRatioOf(cv){try{var mw=Math.max(cv.width,cv.height),sc=mw>64?64/mw:1,gw=Math.max(1,Math.round(cv.width*sc)),gh=Math.max(1,Math.round(cv.height*sc)),gc=document.createElement('canvas');gc.width=gw;gc.height=gh;gc.getContext('2d').drawImage(cv,0,0,gw,gh);var dt=gc.getContext('2d').getImageData(0,0,gw,gh).data,gp=0,sp=0;for(var i=0;i<dt.length;i+=4){if(dt[i+3]<128)continue;sp++;var r=dt[i],g=dt[i+1],b=dt[i+2];if(g>r&&g>b&&(2*g-r-b)>=20)gp++;}return sp>0?Math.round(gp*10000/sp)/10000:null;}catch(e){return null;}}
document.getElementById('shutter').addEventListener('click',function(){ask();if(busy||pending)return;if(!cam.videoWidth){msg.textContent='カメラの準備ができていません';open();return;}
var sc=Math.min(1,1600/cam.videoWidth),c=document.createElement('canvas');c.width=Math.round(cam.videoWidth*sc);c.height=Math.round(cam.videoHeight*sc);c.getContext('2d').drawImage(cam,0,0,c.width,c.height);var gr=greenRatioOf(c);
c.toBlob(function(blob){if(!blob){msg.textContent='撮影に失敗しました。もう一度お試しください';open();return;}pending={blob:blob,id:(window.crypto&&crypto.randomUUID?crypto.randomUUID():'ms-'+Date.now()+'-'+Math.random().toString(36).slice(2)),at:new Date().toISOString(),pos:pos,heading:heading,mode:mode,greenRatio:gr,body:null};msg.textContent='';open();},'image/jpeg',0.85);});
function send(ov){if(busy||!pending)return;busy=true;msg.textContent='保存しています…';
var p=pending;if(!p.body){p.body={userId:cfg.userId,clientSubmissionId:p.id,observedAt:p.at,latitude:p.pos?p.pos.lat:cfg.lat,longitude:p.pos?p.pos.lng:cfg.lng,locationAccuracyM:p.pos?p.pos.acc:null,siteId:cfg.siteId,visibility:'public',civicContext:{contextKind:'monitoring',activityIntent:cfg.revisitOfVisitId?'revisit':'discover',participantRole:'photographer',audienceScope:'public',publicPrecision:'mesh',riskLane:'normal',fieldId:cfg.siteId,plotId:cfg.pointId,revisitOfVisitId:cfg.revisitOfVisitId,sourcePayload:{monitoring:{v:1,siteId:cfg.siteId,pointId:cfg.pointId,shotType:cfg.shotType,headingDeg:p.heading,ghostMode:p.mode,overlap:ov,greenRatio:p.greenRatio}}}};}
fetch('/api/v1/observations/upsert',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(p.body)}).then(function(r){return r.json().then(function(j){if(!r.ok||!j.ok)throw new Error('upsert');return j;});}).then(function(j){return b64(p.blob).then(function(d){return fetch('/api/v1/observations/'+encodeURIComponent(j.visitId)+'/photos/upload',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({filename:'monitoring.jpg',mimeType:'image/jpeg',base64Data:d,facePrivacy:'pending'})}).then(function(r){if(!r.ok)throw new Error('photo');});});}).then(function(){busy=false;document.getElementById('sh-title').textContent='記録しました';document.getElementById('sh-sub').textContent='この季節のスタンプが押されます。';document.getElementById('sh-body').innerHTML='<a class="primary" href="'+cfg.back+'">定点のページへ（比較を見る）</a>';msg.textContent='';}).catch(function(){busy=false;msg.textContent='うまく保存できませんでした。もう一度押すと同じ内容で再送します';});}
document.querySelectorAll('[data-ov]').forEach(function(b){b.addEventListener('click',function(){send(b.getAttribute('data-ov'));});});
})();`;
