export const MONITORING_GUIDE_CLIENT_JS = `
var MZG = (function () {
  var R = 6371000;
  var st = { target: null, cb: null, pos: null, heading: null, watch: null, orient: false, onOrient: null };
  function rad(d) { return d * Math.PI / 180; }
  function dist(aLat, aLng, bLat, bLng) {
    var p1 = rad(aLat), p2 = rad(bLat), dp = p2 - p1, dl = rad(bLng - aLng);
    var h = Math.sin(dp / 2) * Math.sin(dp / 2) + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) * Math.sin(dl / 2);
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
  }
  function bearing(aLat, aLng, bLat, bLng) {
    var p1 = rad(aLat), p2 = rad(bLat), dl = rad(bLng - aLng);
    var y = Math.sin(dl) * Math.cos(p2);
    var x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
    return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
  }
  function rel(b, h) {
    if (typeof h !== 'number' || !isFinite(h)) return null;
    return ((b - h) % 360 + 540) % 360 - 180;
  }
  function fmt(m) {
    if (!isFinite(m)) return '';
    if (m < 1000) return Math.max(10, Math.round(m / 10) * 10) + 'm';
    return (m / 1000).toFixed(1) + 'km';
  }
  function minutes(m) { return Math.max(1, Math.round(m / 80)); }
  function dirWord(r) {
    if (r === null) return '';
    var a = Math.abs(r);
    if (a < 20) return '正面';
    if (a < 70) return r > 0 ? '右前' : '左前';
    if (a < 110) return r > 0 ? '右' : '左';
    if (a < 160) return r > 0 ? '右後ろ' : '左後ろ';
    return '後ろ';
  }
  function snapshot() {
    if (!st.pos || !st.target) return null;
    var d = dist(st.pos.lat, st.pos.lng, st.target.lat, st.target.lng);
    var b = bearing(st.pos.lat, st.pos.lng, st.target.lat, st.target.lng);
    var r = rel(b, st.heading);
    return { distM: d, bearingDeg: b, relDeg: r, compass: st.heading !== null, text: fmt(d), minutes: minutes(d), dir: dirWord(r), arrived: d <= 20 };
  }
  function emit() { var s = snapshot(); if (s && st.cb) st.cb(s); }
  function attach() {
    if (st.onOrient) return;
    st.onOrient = function (e) {
      var h = null;
      if (typeof e.webkitCompassHeading === 'number' && isFinite(e.webkitCompassHeading)) h = e.webkitCompassHeading;
      else if (e.absolute === true && typeof e.alpha === 'number') h = (360 - e.alpha) % 360;
      if (h !== null) { st.heading = h; emit(); }
    };
    window.addEventListener('deviceorientationabsolute', st.onOrient, true);
    window.addEventListener('deviceorientation', st.onOrient, true);
  }
  function askCompass() {
    var D = window.DeviceOrientationEvent;
    if (D && typeof D.requestPermission === 'function') {
      return D.requestPermission().then(function (s) { if (s === 'granted') { attach(); return true; } return false; }, function () { return false; });
    }
    if (D) { attach(); return Promise.resolve(true); }
    return Promise.resolve(false);
  }
  function start(lat, lng, cb) {
    stop();
    st.target = { lat: lat, lng: lng };
    st.cb = cb;
    if (navigator.geolocation) {
      st.watch = navigator.geolocation.watchPosition(function (p) {
        st.pos = { lat: p.coords.latitude, lng: p.coords.longitude };
        emit();
      }, function () {}, { enableHighAccuracy: true, maximumAge: 2000, timeout: 20000 });
    }
  }
  function stop() {
    if (st.watch !== null && navigator.geolocation) navigator.geolocation.clearWatch(st.watch);
    if (st.onOrient) {
      window.removeEventListener('deviceorientationabsolute', st.onOrient, true);
      window.removeEventListener('deviceorientation', st.onOrient, true);
    }
    st.target = null; st.cb = null; st.watch = null; st.onOrient = null; st.heading = null;
  }
  return { dist: dist, bearing: bearing, rel: rel, fmt: fmt, minutes: minutes, dirWord: dirWord, askCompass: askCompass, start: start, stop: stop };
})();
`;
