export const ZUKAN_RECORD_EFFORT_STYLES = `
  .cf-record-effort{margin:10px 0;border:1px solid var(--line,#d5e0d8);border-radius:12px;background:#fff}
  .cf-record-effort>summary{min-height:44px;display:flex;align-items:center;padding:0 14px;font-weight:700;cursor:pointer;white-space:nowrap}
  .cf-record-effort-body{display:grid;gap:10px;padding:0 14px 14px}
  .cf-record-effort-check{display:flex;align-items:center;gap:10px;min-height:44px;font-weight:600}
  .cf-record-effort-check input{width:24px;height:24px;flex:none;accent-color:#143f2e}
  .cf-record-effort-minutes{display:grid;gap:4px;font-weight:600}
  .cf-record-effort-minutes input{min-height:44px;padding:0 12px;border:1px solid #52685a;border-radius:10px;font:inherit;font-size:16px;max-width:160px}
`;

export function renderRecordEffortHtml(lang: string): string {
  const ja = lang === "ja";
  return `<details class="cf-record-effort" data-record-effort>
        <summary>${ja ? "くわしく（任意）" : "Details (optional)"}</summary>
        <div class="cf-record-effort-body">
          <label class="cf-record-effort-check"><input type="checkbox" name="completeChecklist" value="1"><span>${ja ? "見つけた生きものを全部記録した" : "I recorded every species I found"}</span></label>
          <label class="cf-record-effort-minutes"><span>${ja ? "調べた時間（分）" : "Time spent looking (minutes)"}</span><input type="number" name="effortMinutes" inputmode="numeric" min="1" max="1440" step="1"></label>
        </div>
      </details>`;
}

export const ZUKAN_RECORD_EFFORT_SCRIPT = `
function ztEffortFields(completeChecked, minutesRaw) {
  const out = {};
  if (completeChecked) out.complete_checklist_flag = true;
  const text = String(minutesRaw == null ? "" : minutesRaw).trim();
  if (/^[0-9]{1,4}$/.test(text)) {
    const n = Number(text);
    if (n >= 1 && n <= 1440) out.effort_minutes = n;
  }
  return out;
}
`;
