export function deriveTownLabel(addressText: string): string | null {
  let rest = addressText.normalize("NFKC").trim();
  rest = rest.replace(/^(?:北海道|東京都|京都府|大阪府|[^\s県都府道]{1,3}県)\s*/, "");
  const cityMatch = /^[^\s]+?市\s*/.exec(rest);
  if (!cityMatch || /郡.+[町村]/.test(cityMatch[0])) return null;
  rest = rest.slice(cityMatch[0].length);
  rest = rest.replace(/^[^\s0-9]{1,5}区\s*/, "");
  const stopMatch = /[0-9]|[一二三四五六七八九]丁目/.exec(rest);
  const head = stopMatch ? rest.slice(0, stopMatch.index) : rest;
  const trimmed = head.trim().replace(/[・\-、\s]+$/, "");
  if (trimmed.length === 0 || trimmed.length > 12) return null;
  return trimmed;
}
