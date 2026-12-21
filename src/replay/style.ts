export const dashboardCss = `
*{box-sizing:border-box}
:root{color-scheme:light dark;--muted:#66676e;--line:#e4e3e5;--paper:#fff;--hover:#efeff0;--blue:#195dbe;--selected:#e8effa;--bad:#b33927;--good:#207359}
body{margin:0;background:#f8f8f7;color:#201f25;font:15px/1.5 system-ui,sans-serif;font-variant-numeric:tabular-nums}
main{width:min(1440px,94%);margin:auto;padding-bottom:60px}
header,main>nav,[data-slot=title],article>nav,[data-slot=actions],summary{display:flex;align-items:center;gap:12px}
header{height:72px;border-bottom:1px solid var(--line)}
header>a{margin-left:auto}
h1,h2,p{font:inherit;margin:0}
b,strong,h2{font-weight:560;letter-spacing:-.012em}
span,p,small,time,h1{color:var(--muted)}
p,small,time,[data-slot=title] a{font-size:13px}
a,summary{color:var(--blue);text-decoration:none;cursor:pointer;border-radius:6px}
a:hover,summary:hover{background:var(--hover)}
a:focus-visible,summary:focus-visible{outline:2px solid var(--blue);outline-offset:3px}
summary{list-style:none}summary::-webkit-details-marker{display:none}
header details{position:relative;margin-left:10px}
header details summary{padding:9px;color:inherit;font-weight:550}
header details summary:after,[data-event] summary:after{content:"";width:6px;height:6px;border:solid var(--muted);border-width:0 1.5px 1.5px 0;transform:rotate(45deg);margin:0 3px 4px;flex:none}
header details div{position:absolute;background:var(--paper);border:1px solid var(--line);border-radius:14px;padding:6px;min-width:150px;box-shadow:0 8px 26px #0001;z-index:2}
header details a{display:block;color:inherit;padding:9px}
main>nav{padding:20px 0;gap:6px;flex-wrap:wrap}
main>nav a,article>nav a{color:var(--muted);padding:8px 12px;border-radius:18px;font-size:14px}
main>nav b{margin-left:5px;color:CanvasText}
main>nav [data-kind=failed] b,p[data-error=true]{color:var(--bad)}
main>nav [data-kind=complete] b{color:var(--good)}
a[aria-current=true]{background:var(--selected);color:var(--blue)}
[data-slot=layout]{display:grid;grid-template-columns:clamp(240px,22%,325px) 1fr;gap:32px}
aside{padding-right:20px;border-right:1px solid var(--line)}
[data-stage]{display:block;padding:14px 15px;border-radius:13px;color:inherit;margin-bottom:4px;overflow-wrap:anywhere}
[data-stage] small{display:block;margin-top:5px}
article,[data-slot=split]>*,aside{min-width:0}
article{scroll-margin:20px}
[data-slot=title]{justify-content:space-between;margin:9px 0 4px;overflow-wrap:anywhere}
[data-slot=title] h2{font-size:20px;letter-spacing:-.03em}
[data-slot=exports]{display:flex;flex-wrap:wrap;justify-content:end;min-width:105px}[data-slot=exports] a{padding:6px}
article>nav,[data-slot=actions]{gap:4px;flex-wrap:wrap;margin-top:14px}
[data-slot=split]{display:grid;grid-template-columns:1fr 1fr;gap:32px;margin-top:23px;border-top:1px solid var(--line);padding-top:24px}
h2 small{font-weight:400;margin-left:4px}
[data-slot=timeline] h2{margin-bottom:14px}
[data-event] summary{color:inherit;gap:10px;padding:10px 6px;font-size:14px}
[data-event] summary:before{content:"";width:7px;height:7px;border-radius:50%;background:#a2abb9;flex:none}
[data-event][data-error=true] summary:before{background:var(--bad)}
[data-event][data-error=true] b{color:var(--bad)}
[data-event] summary b{font-weight:470}
[data-event] summary span{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-size:13px;text-align:right}
[data-event][open] summary{background:var(--hover)}
[data-event][open] summary:after,header details[open] summary:after{transform:rotate(225deg);margin-top:5px}
[data-event] time{order:-1;font:12px ui-monospace,monospace}
pre{margin:4px 0 8px;font:12px/1.6 ui-monospace,monospace;max-height:62vh;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;background:var(--paper);border:1px solid var(--line);border-radius:12px;padding:14px}
[data-slot=reader]{display:flex;flex-direction:column;gap:24px}
[data-direction] h2{color:var(--muted);font-size:13px;margin:0 0 7px}
[data-slot=letter]{white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.55}
[data-slot=replay]{padding:20px;background:var(--paper);border-radius:16px;border:1px solid var(--line);box-shadow:0 1px 3px #00000005}
[data-slot=replay] p{margin-top:5px}
[data-slot=actions] a{display:flex;align-items:center;gap:8px;font-size:14px;padding:10px 13px;border-radius:22px}
[data-slot=actions] a:first-child{color:var(--paper);background:CanvasText}
[data-slot=actions] a:before{content:"";border:5px solid transparent;border-left:7px solid currentColor;border-right:none}
[data-slot=actions] a:active{transform:scale(.97)}
#result{border-top:1px solid var(--line);margin-top:16px;padding-top:16px;scroll-margin:30px}
#result [data-slot=letter]{margin-top:14px}
@media(prefers-color-scheme:dark){:root{--paper:#242328;--muted:#b0adb7;--line:#39383d;--blue:#95bcff;--hover:#313035;--selected:#25344c;--bad:#ffa591;--good:#83cbb0}body{background:#171619;color:#f5f4f4}}
@media(max-width:1050px){[data-slot=split]{display:flex;flex-direction:column}[data-slot=reader]{order:-1}[data-slot=layout]{gap:22px}[data-slot=timeline]{max-width:100%}}
@media(max-width:700px){main{width:91%}header{height:60px;gap:7px}header details{margin-left:0}header details div{right:0}[data-slot=layout]{display:block}aside{max-height:178px;overflow-y:auto;border:0;border-bottom:1px solid var(--line);padding:0 0 12px;margin-bottom:19px}[data-stage]{padding:10px 12px}main>nav{padding:12px 0;gap:0}main>nav a{padding:9px}[data-slot=title]{align-items:baseline}[data-slot=title] h2{font-size:18px}[data-slot=replay]{padding:16px}[data-event] summary{gap:7px;padding:12px 2px}[data-event] summary b{max-width:48%}}
`;
