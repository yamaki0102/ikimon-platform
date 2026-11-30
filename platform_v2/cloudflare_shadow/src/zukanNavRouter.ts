export type ZukanSwapLinkInfo = { target?: string; download?: boolean; dataNoSwap?: boolean };

export function isZukanSwapEligible(href: string, current: string, el?: ZukanSwapLinkInfo): boolean {
  if (el && (el.dataNoSwap || el.download || (el.target && el.target !== "_self"))) return false;
  var u: URL;
  var c: URL;
  try {
    u = new URL(href, current);
    c = new URL(current);
  } catch (e) {
    return false;
  }
  if (u.origin !== c.origin || (u.protocol !== "http:" && u.protocol !== "https:")) return false;
  var p = u.pathname;
  if (!/^\/(ja|en|es|pt-br)(\/|$)/.test(p)) return false;
  if (/^\/(ja|en|es|pt-br)\/(login|logout)(\/|$)/.test(p)) return false;
  if (/^\/(api|__journey)(\/|$)/.test(p)) return false;
  if (/\.[A-Za-z0-9]{1,5}$/.test(p)) return false;
  if (u.hash && p === c.pathname && u.search === c.search) return false;
  return true;
}

const ROUTER_BODY = String.raw`
if(window.__zkNav)return;
var elig=__ELIG__;
var cur=location.pathname+location.search,seq=0,cache=new Map(),added=[],rec=[],recOn=false,N0=(document.currentScript&&document.currentScript.nonce)||"",cleanups=Array.isArray(window.__zkNavCleanups)?window.__zkNavCleanups:[];
window.__zkNavCleanups=cleanups;
var oW=window.addEventListener,oD=document.addEventListener,rW=window.removeEventListener,rD=document.removeEventListener;
try{history.scrollRestoration="manual"}catch(e){}
function startRec(list){rec=list;recOn=true;window.addEventListener=function(a,b,c){rec.push([window,a,b,c]);return oW.call(this,a,b,c)};document.addEventListener=function(a,b,c){rec.push([document,a,b,c]);return oD.call(this,a,b,c)}}
function stopRec(){if(!recOn)return;recOn=false;delete window.addEventListener;delete document.addEventListener;added=added.concat(rec);rec=[]}
function dropAdded(){stopRec();added.forEach(function(r){try{(r[0]===window?rW:rD).call(r[0],r[1],r[2],r[3])}catch(e){}});added=[]}
function needsClean(){return Boolean(document.querySelector('[data-map-v2="1"],[data-zukan-capture-stage]')||(document.body&&document.body.classList.contains("zt-capturing")))}
function runCleanups(){var list=cleanups.slice();if(!list.length)return !needsClean();var ok=true;list.forEach(function(fn){try{if(typeof fn==="function"&&fn()===false)ok=false}catch(e){ok=false}});if(ok)cleanups.length=0;return ok}
function fall(u,why){try{console.warn("zk-nav-fall",why||"unknown",u)}catch(e){}if(u.split("#")[0]===location.href.split("#")[0])location.reload();else location.assign(u)}
function getHtml(u){
var e=cache.get(u),now=Date.now();
if(e&&now-e.t<60000)return e.p;
var c=new AbortController(),to=setTimeout(function(){c.abort()},30000);
var p=fetch(u,{credentials:"same-origin",headers:{"X-Zukan-Nav":"1"},signal:c.signal}).then(function(r){
var ct=r.headers.get("content-type")||"";
if(!r.ok||ct.indexOf("text/html")<0){clearTimeout(to);throw r.ok?"bad_type":"status"}
return r.text().then(function(t){clearTimeout(to);return{t:t,url:r.url}})
},function(x){clearTimeout(to);throw typeof x==="string"?x:"fetch_error"});
p.catch(function(){var x=cache.get(u);if(x&&x.p===p)cache.delete(u)});
cache.set(u,{p:p,t:now});
while(cache.size>8)cache.delete(cache.keys().next().value);
return p}
function warm(u){if(u!==location.href&&elig(u,location.href))getHtml(u).catch(function(){})}
function warmNav(){
var as=document.querySelectorAll(".zt-bottom-nav a[href], .zv2-tabbar a[href], .zukan-app-nav.is-bottom a[href]");
for(var i=0;i<as.length;i++)warm(as[i].href)}
function idle(f){if(window.requestIdleCallback)requestIdleCallback(f,{timeout:1500});else setTimeout(f,300)}
function loadCss(l){return new Promise(function(ok){l.onload=l.onerror=function(){ok()};setTimeout(ok,1500)})}
function runScripts(list){
var chain=Promise.resolve();
list.forEach(function(s){chain=chain.then(function(){
if(!s.src)return;
return new Promise(function(ok){s.el.onload=s.el.onerror=function(){ok()};s.ph.replaceWith(s.el)})})
.then(function(){if(s.src)return;s.ph.replaceWith(s.el)})});
return chain}
function swap(doc,url,y){
dropAdded();
var h=document.head,nowStyles=[].slice.call(h.querySelectorAll("style")),nowLinks=[].slice.call(h.querySelectorAll('link[rel="stylesheet"]'));
var keep={},waits=[];
[].slice.call(doc.head.querySelectorAll('link[rel="stylesheet"]')).forEach(function(l){
var f=nowLinks.filter(function(o){return o.href===l.href})[0];
if(f){keep[l.href]=1;return}
var n=document.createElement("link");n.rel="stylesheet";n.href=l.href;if(N0)n.setAttribute("nonce",N0);waits.push(loadCss(n));h.appendChild(n)});
[].slice.call(doc.head.querySelectorAll("style")).forEach(function(s){
var n=document.createElement("style");n.textContent=s.textContent;if(N0)n.setAttribute("nonce",N0);h.appendChild(n)});
return Promise.all(waits).then(function(){
nowStyles.forEach(function(s){s.remove()});
nowLinks.forEach(function(l){if(!keep[l.href])l.remove()});
cur=location.pathname+location.search;
document.title=doc.title;
if(doc.documentElement.lang)document.documentElement.lang=doc.documentElement.lang;
var nb=doc.body,b=document.body;
[].slice.call(b.attributes).forEach(function(a){b.removeAttribute(a.name)});
[].slice.call(nb.attributes).forEach(function(a){b.setAttribute(a.name,a.value)});
var list=[],inert=[];
[].slice.call(nb.querySelectorAll("script")).forEach(function(s){
var ph=document.createComment("");
var t=(s.getAttribute("type")||"").toLowerCase();
var src=s.getAttribute("src")||"";
var skip=s.hasAttribute("data-zk-nav-router")||src.indexOf("cloudflareinsights")>=0;
var js=t===""||t==="text/javascript"||t==="application/javascript";
var el=document.createElement("script");
[].slice.call(s.attributes).forEach(function(a){if(a.name!=="nonce")el.setAttribute(a.name,a.value)});
if(N0)el.setAttribute("nonce",N0);
if(src){el.async=false;el.removeAttribute("defer")}
else el.text=js?"{\n"+s.textContent+"\n}":s.textContent;
s.replaceWith(ph);
if(skip)return;
if(js)list.push({ph:ph,el:el,src:src});else inert.push({ph:ph,el:el})});
b.textContent="";
while(nb.firstChild)b.appendChild(document.adoptNode(nb.firstChild));
inert.forEach(function(x){x.ph.replaceWith(x.el)});
startRec([]);
return runScripts(list).then(function(){stopRec()},function(e){stopRec();throw e})
}).then(function(){
history.scrollRestoration="manual";
scrollTo(0,y||0);
var m=document.querySelector("main");
if(m){var had=m.hasAttribute("tabindex");if(!had)m.setAttribute("tabindex","-1");try{m.focus({preventScroll:true})}catch(e){}if(!had)m.removeAttribute("tabindex")}
window.dispatchEvent(new CustomEvent("zukan:navigated",{detail:{url:url}}));
idle(warmNav)})}
function go(u,push,y){
var my=++seq;
try{history.replaceState(Object.assign({},history.state,{zk:1,zkScroll:scrollY}),"")}catch(e){}
var from=location.href;
var tm,done=false;
var lim=new Promise(function(_,no){tm=setTimeout(function(){no("timeout")},10000)});
Promise.race([getHtml(u),lim]).then(function(r){
done=true;clearTimeout(tm);
if(my!==seq)return;
cache.delete(u);
if(!elig(r.url,from))return fall(u,"no_router");
var doc=new DOMParser().parseFromString(r.t,"text/html");
if(!doc.body||!doc.querySelector("script[data-zk-nav-router]")||doc.body.getAttribute("data-zk-nav")==="off")return fall(u,"no_router");
if(!runCleanups())return fall(r.url,"cleanup_failed");
if(push){try{history.pushState({zk:1},"",r.url)}catch(e){return fall(u,"fetch_error")}}
return swap(doc,r.url,y).catch(function(){fall(r.url,"swap_error")})
},function(x){clearTimeout(tm);if(my===seq)fall(u,typeof x==="string"?x:"fetch_error")})}
document.addEventListener("click",function(e){
if(e.defaultPrevented||e.button!==0||e.metaKey||e.ctrlKey||e.shiftKey||e.altKey)return;
var t=e.target;
if(!t||!t.closest)return;
var a=t.closest("a[href]");
if(!a||document.body.getAttribute("data-zk-nav")==="off")return;
if(!elig(a.href,location.href,{target:a.getAttribute("target")||"",download:a.hasAttribute("download"),dataNoSwap:a.getAttribute("data-zk-nav")==="off"}))return;
e.preventDefault();
go(a.href,true,0)},true);
function pre(e){
var t=e.target;
if(!t||!t.closest)return;
var a=t.closest("a[href]");
if(a&&document.body.getAttribute("data-zk-nav")!=="off"&&elig(a.href,location.href))warm(a.href)}
document.addEventListener("pointerdown",pre,true);
document.addEventListener("touchstart",pre,{capture:true,passive:true});
document.addEventListener("submit",function(){cache.clear()},true);
window.addEventListener("pagehide",function(){cache.clear()});
window.addEventListener("popstate",function(e){
var s=e.state;
if(location.pathname+location.search===cur)return;
if(document.body.getAttribute("data-zk-nav")==="off"||!(s&&s.zk)||!elig(location.href,location.href))return location.reload();
go(location.href,false,s.zkScroll||0)});
window.addEventListener("load",function(){stopRec()},{once:true});
window.__zkNav={listenerCount:function(){return added.length+rec.length},cacheSize:function(){return cache.size},cleanupCount:function(){return cleanups.length},onLeave:function(fn){if(typeof fn==="function")cleanups.push(fn)}};
startRec([]);
idle(warmNav);
`;

export const ZUKAN_NAV_ROUTER_JS = `(function(){${ROUTER_BODY.replace("__ELIG__", () => `(${isZukanSwapEligible.toString()})`)}})();`;

export function zukanNavRouterScriptHtml(nonce?: string | null): string {
  const attr = nonce ? ` nonce="${nonce.replace(/[&<>"']/g, "")}"` : "";
  return `<script data-zk-nav-router${attr}>${ZUKAN_NAV_ROUTER_JS.replace(/<\/script/gi, "<\\/script")}</script>`;
}
