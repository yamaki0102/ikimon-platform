const BLOCKED_JOB_PATTERNS: { label: string; re: RegExp }[] = [
  { label: "闇バイト", re: /闇バイト/ },
  { label: "特殊詐欺の役割名", re: /受け子|出し子|掛け子/ },
  { label: "違法カジノ", re: /違法カジノ/ },
  { label: "違法薬物", re: /覚醒剤|違法薬物|大麻の(販売|譲渡|栽培代行)/ },
  { label: "売春・援助交際", re: /売春|援助交際/ },
  { label: "口座・通帳の売買", re: /(銀行)?口座の(買い取り|買取|売買)|通帳の(買い取り|買取|譲渡|売買)/ },
  { label: "名義貸し", re: /名義貸し/ },
];

export function blockedJobPattern(text: string): string | null {
  const normalized = text.normalize("NFKC");
  for (const p of BLOCKED_JOB_PATTERNS) if (p.re.test(normalized)) return p.label;
  return null;
}
