export const dashboardCss = `
*{box-sizing:border-box}
:root{color-scheme:light dark;--ink:#202329;--muted:#606773;--line:#dfe1e5;--paper:#fff;--panel:#f6f7f9;--hover:#eceef1;--blue:#195bbb;--selected:#e4eeff;--bad:#b13025;--good:#157052;--mono:ui-monospace,SFMono-Regular,Consolas,monospace}
body{margin:0;background:var(--paper);color:var(--ink);font:13px/1.45 system-ui,sans-serif;font-variant-numeric:tabular-nums}
main{height:100dvh;display:grid;grid-template-rows:auto auto minmax(0,1fr)}
header,nav,h2,summary,form,[data-slot=title],[data-slot=exports]{display:flex;align-items:center;gap:8px}
header{height:40px;padding:0 14px;background:var(--panel);border-bottom:1px solid var(--line)}
header>a:first-of-type{margin-left:auto}
[data-slot=handoff] textarea::placeholder{color:var(--muted)}
[data-slot=handoff] #feedback:not(:placeholder-shown){min-height:60px}
[data-slot=access]{max-width:560px;margin:6vh auto;padding:16px;display:grid;gap:12px}
[data-slot=access] form{flex-wrap:wrap;overflow-wrap:anywhere}
[data-slot=access] button[value=deny]{background:var(--panel);color:var(--ink);border-color:var(--line)}
[data-slot=access] code{overflow-wrap:anywhere;padding:10px;background:var(--panel)}
[data-slot=handoff] textarea{display:block;width:100%;margin:6px 0 8px;resize:vertical;font:inherit;color:inherit;background:var(--paper);border:1px solid var(--line);border-radius:4px;padding:6px 8px}
[data-slot=handoff] button{background:var(--paper);color:var(--ink);border-color:var(--line)}
[data-slot=handoff] button:hover{background:var(--hover)}
[data-slot=handoff] summary{color:var(--muted);font-size:12px;margin-top:6px}
[data-slot=handoff] span{font-size:12px;color:var(--good)}
h1,h2,p{font:inherit;margin:0}
b,strong,h2{font-weight:600;letter-spacing:-.01em}
span,p,small,time,h1{color:var(--muted)}
p,small,time,nav,[data-slot=exports],header>a{font-size:12px}
small{font-weight:450}
a,summary,button,select{cursor:pointer}
a{color:var(--blue);text-decoration:none}
a:hover,summary:hover{background:var(--hover)}
:focus-visible{outline:2px solid var(--blue);outline-offset:-2px}
summary{list-style:none}summary::-webkit-details-marker{display:none}
header details{position:relative;margin-left:4px}
header details summary{padding:3px 8px;color:inherit;font-weight:550;border:1px solid var(--line);border-radius:4px}
header details summary:after,[data-event] summary:before{content:"";width:6px;height:6px;border:solid var(--muted);border-width:0 1.5px 1.5px 0;transform:rotate(45deg);margin:0 3px 3px;flex:none}
header details div{position:absolute;background:var(--paper);border:1px solid var(--line);border-radius:5px;padding:3px;min-width:140px;box-shadow:0 4px 12px #0001;z-index:2}
header details a{display:block;color:inherit;padding:5px 8px}
nav,[data-slot=exports]{flex-wrap:wrap}
main>nav,article>nav{padding:0 6px;gap:0;border-bottom:1px solid var(--line)}
main>nav a,article>nav a{color:var(--muted);padding:8px 10px 6px;border-bottom:2px solid transparent}
main>nav b{margin-left:4px;color:var(--ink)}
main>nav [data-kind=failed] b,[data-error=true],[data-error=true] b{color:var(--bad)}
main>nav [data-kind=complete] b{color:var(--good)}
a[aria-current=true]{background:var(--selected);color:var(--blue)}
main>nav [aria-current=true],article>nav [aria-current=true]{background:none;border-bottom-color:currentColor;font-weight:550}
[data-slot=layout],[data-slot=split]{display:grid;grid-template-columns:clamp(222px,21%,340px) minmax(0,1fr);min-height:0}
aside,[data-slot=reader],[data-slot=events]{overflow:auto;min-width:0}
aside{background:var(--panel);border-right:1px solid var(--line)}
aside h2,[data-slot=timeline] h2{padding:7px 12px;background:var(--panel);font-size:12px;border-bottom:1px solid var(--line);position:sticky;top:0;z-index:1}
[data-slot=timeline] h2{flex-wrap:wrap}
[data-slot=pages]{display:flex;gap:8px;margin-left:auto}
aside>a,aside p{display:block;padding:7px 12px;color:inherit;border-bottom:1px solid var(--line)}
aside [aria-current=true]{box-shadow:inset 2px 0 var(--blue)}
aside b,aside small,summary span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;display:block}
aside b{font-weight:520}
aside small{margin-top:1px}
article{display:flex;flex-direction:column;min-width:0;min-height:0}
[data-slot=title]{justify-content:space-between;padding:10px 14px 2px}
[data-slot=title] h2{font-size:15px;overflow-wrap:anywhere;min-width:0}
[data-slot=exports]{max-height:62px;overflow:auto;white-space:nowrap}
article>p{padding:0 14px 8px}
[data-slot=split]{grid-template-columns:minmax(0,1fr) clamp(365px,42%,640px);border-top:1px solid var(--line);flex:1}
article>nav{border:0}
[data-slot=timeline] h2 a[data-error]{margin-left:auto;font-weight:450;color:var(--bad)}
[data-event]{border-bottom:1px solid var(--line);scroll-margin-top:54px}[data-event]:target{background:var(--selected)}
[data-event] summary{gap:10px;padding:5px 11px;font-size:12px}
[data-event] summary:before{transform:rotate(-45deg);margin:0 2px}
[data-event][open] summary{background:var(--selected)}
[data-event][open] summary:before{transform:rotate(45deg);margin-bottom:3px}
summary b{font-weight:530;min-width:98px}
time,pre{font:11.5px/1.5 var(--mono)}
pre{margin:0;background:var(--panel);padding:9px 13px;overflow-wrap:anywhere;white-space:pre-wrap;tab-size:2}
[data-slot=reader]{border-left:1px solid var(--line)}
[data-slot=reader]>section{padding:10px 14px 12px;border-bottom:1px solid var(--line);overflow-wrap:anywhere}
[data-slot=reader] h2{font-size:12px;margin-bottom:5px}
[data-slot=letter]{white-space:pre-wrap;line-height:1.5}
[data-slot=live],#trial{background:var(--panel)}
table{width:100%;border-collapse:collapse;font-size:12px;margin:6px 0}
th,td{text-align:right;font-weight:450;padding:3px 0;border-bottom:1px solid var(--line)}
th:first-child{text-align:left;color:var(--muted)}
thead th{font-weight:600}
[data-slot=live] small{margin-left:auto}
form{margin:7px 0}
select,button,[data-slot=actions] a{font:500 12px system-ui,sans-serif;line-height:18px;border:1px solid var(--line);border-radius:4px;padding:5px 9px;color:var(--ink);background:var(--paper)}
select{flex:1;min-width:0;height:30px}
button{color:white;background:#225fb9;border-color:transparent}
button:hover{background:#154c9d}
[data-slot=actions] a:hover{background:var(--hover)}
[data-slot=actions],#trial [data-slot=exports],#trial h2:not(:first-child){margin-top:8px}
[data-slot=runs] nav{display:grid;max-height:106px;overflow:auto;gap:2px}
[data-slot=runs] a{padding:3px 5px}
#result{border-top:1px solid var(--line);margin-top:10px;padding-top:10px}
#result [data-slot=letter]{margin-top:6px}
@media(prefers-color-scheme:dark){:root{--ink:#edefef;--paper:#1e1f22;--panel:#25262a;--muted:#b0b4be;--line:#383a3f;--blue:#95bcff;--hover:#303238;--selected:#263b57;--bad:#ff9e95;--good:#82d8b7}}
@media(max-width:980px){main{height:auto;min-height:100dvh}[data-slot=split]{display:flex;flex-direction:column}[data-slot=reader]{order:-1;border:0}aside{max-height:100dvh;position:sticky;top:0}}
@media(max-width:680px){main>nav{display:grid;grid-template-columns:repeat(3,1fr)}main>nav a{display:flex;justify-content:space-between}[data-slot=layout]{display:block}aside{max-height:145px;border:0;border-bottom:1px solid var(--line);position:static}main>nav a{padding:8px 6px}header{padding:0 10px}header details{margin-left:0}[data-slot=title]{align-items:baseline}[data-event] summary{gap:7px;padding:9px}summary b{min-width:auto}button,[data-slot=actions] a{padding:9px 11px}select{height:38px}}
`;
