const FOOTER_STYLES = `
.zkf{background:#fff;border-top:1px solid #E3E7E1;margin-top:40px}
.zkf-in{max-width:720px;margin:0 auto;padding:28px 20px 36px}
.zkf-brand{display:flex;align-items:center;gap:10px}
.zkf-brand img{width:34px;height:34px;display:block}
.zkf-catch{font-size:15px;font-weight:800;color:#17211B}
.zkf-cols{display:grid;grid-template-columns:1fr 1fr;gap:24px;margin-top:24px}
.zkf-cols h3{font-size:14px;font-weight:800;color:#55615A;margin:0 0 10px;letter-spacing:.04em}
.zkf-cols a{display:block;color:#17211B;font-size:14.5px;font-weight:600;text-decoration:none;padding:6px 0}
.zkf-sign{margin-top:26px;padding-top:16px;border-top:1px solid #EDF0EA;font-size:14px;color:#55615A}
@media(min-width:768px){.zkf-cols{grid-template-columns:1fr 1fr 1fr}}
`;

export function renderZukanFooter(lang: "ja" | "en"): string {
  if (lang === "en") {
    return `<footer class="zkf"><style>${FOOTER_STYLES}</style><div class="zkf-in">
<div class="zkf-brand"><img src="/assets/brand/zukan-symbol-v2.svg" alt=""><span class="zkf-catch">A field guide we build together.</span></div>
<div class="zkf-cols">
<div><h3>About</h3>
<a class="zkf-link" href="/en/about">About ZUKAN</a><a class="zkf-link" href="/en/guide">How to use</a><a class="zkf-link" href="/en/faq">FAQ</a><a class="zkf-link" href="/en/impact">Initiatives and results</a><a class="zkf-link" href="/en/cases">Case studies</a>
</div>
<div><h3>For organizations</h3>
<a class="zkf-link" href="/en/for-business">For businesses and groups</a><a class="zkf-link" href="/en/community/events">Experience programs</a><a class="zkf-link" href="/en/biosecurity/inbox">Report an invasive species</a>
</div>
<div><h3>Help and rules</h3>
<a class="zkf-link" href="/en/contact">Reports and requests</a><a class="zkf-link" href="/en/contact">Contact</a><a class="zkf-link" href="/en/terms">Terms</a><a class="zkf-link" href="/en/privacy">Privacy</a>
</div>
</div>
<div class="zkf-sign"><span>IKIMON Inc.</span></div>
</div></footer>`;
  }
  return `<footer class="zkf"><style>${FOOTER_STYLES}</style><div class="zkf-in">
<div class="zkf-brand"><img src="/assets/brand/zukan-symbol-v2.svg" alt=""><span class="zkf-catch">みんなでつくる、地域の図鑑。</span></div>
<div class="zkf-cols">
<div><h3>案内</h3>
<a class="zkf-link" href="/ja/about">ZUKANについて</a><a class="zkf-link" href="/ja/guide">使い方</a><a class="zkf-link" href="/ja/faq">よくある質問</a><a class="zkf-link" href="/ja/impact">取り組みと実績</a><a class="zkf-link" href="/ja/cases">事例</a>
</div>
<div><h3>事業者・団体の方へ</h3>
<a class="zkf-link" href="/ja/for-business">事業者向けの案内</a><a class="zkf-link" href="/ja/community/events">体験プログラム</a><a class="zkf-link" href="/ja/biosecurity/inbox">外来種の報告</a>
</div>
<div><h3>助けと決まり</h3>
<a class="zkf-link" href="/ja/contact">報告・リクエスト</a><a class="zkf-link" href="/ja/contact">お問い合わせ</a><a class="zkf-link" href="/ja/terms">利用規約</a><a class="zkf-link" href="/ja/privacy">プライバシー</a>
</div>
</div>
<div class="zkf-sign"><span>IKIMON株式会社</span></div>
</div></footer>`;
}
