"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.CSS = void 0;
/** Colours and sizes close to Discord's. Not its style sheet: written from how the client looks. */
exports.CSS = `
:root{--bg:#313338;--fg:#dbdee1;--strong:#f2f3f5;--muted:#949ba4;--card:#2b2d31;--line:#3f4147;--link:#00a8fc;--code:#2b2d31;--code-line:#1e1f22;--quote:#4e5058;--button:#4e5058;--button-fg:#fff;--field:#1e1f22;--mention:#3c4270;--mention-fg:#c9cdfb;--stamp:#ffffff12;--spoiler:#1e1f22;--accent-none:#1e1f22}
:root.light{--bg:#fff;--fg:#313338;--strong:#060607;--muted:#5c5e66;--card:#f2f3f5;--line:#e1e2e4;--link:#006ce7;--code:#f2f3f5;--code-line:#e3e5e8;--quote:#c4c9ce;--button:#e3e5e8;--button-fg:#313338;--field:#ebedef;--mention:#e6e8fd;--mention-fg:#4752c4;--stamp:#0000000f;--spoiler:#c4c9ce;--accent-none:#e3e5e8}
*{box-sizing:border-box;margin:0;padding:0}
body{background:var(--bg);color:var(--fg);font:16px/1.375 "gg sans","Noto Sans","Helvetica Neue",Helvetica,Arial,sans-serif,"Noto Color Emoji";overflow-wrap:anywhere}
:lang(ja) body{font-family:"gg sans","Noto Sans","Hiragino Sans","Noto Sans CJK JP","Noto Sans JP","Yu Gothic",sans-serif,"Noto Color Emoji"}
main{position:relative;padding:16px 48px 16px 72px}
.avatar{position:absolute;left:16px;top:18px;width:40px;height:40px;border-radius:50%;background:#5865f2;color:#fff;display:grid;place-items:center;font-size:18px;font-weight:600}
header{display:flex;align-items:center;gap:4px;line-height:22px}
header b{color:var(--strong);font-weight:500}
header time{color:var(--muted);font-size:12px;margin-left:4px}
.badge{background:#5865f2;color:#fff;font-size:10px;font-weight:600;line-height:15px;padding:0 5px;border-radius:4px}
.message+.message{margin-top:4px}
p{white-space:pre-wrap}
h1,h2,h3{color:var(--strong);font-weight:700;margin:16px 0 8px;white-space:pre-wrap}
h1{font-size:24px}h2{font-size:20px}h3{font-size:16px}
:is(.content,.description,.text,.fields div,blockquote)>:first-child{margin-top:0}
small{display:block;font-size:13px;line-height:18px;color:var(--muted);white-space:pre-wrap}
strong{font-weight:700}
a{color:var(--link)}
ul,ol{padding-left:24px;margin:4px 0 0}
li{white-space:pre-wrap;margin-bottom:4px}
li>ul,li>ol{margin-top:4px}
blockquote{border-left:4px solid var(--quote);border-radius:4px;padding:0 8px 0 12px}
code{font:85%/1.3 "gg mono","Source Code Pro",Consolas,"Liberation Mono",Menlo,monospace,"Noto Sans Mono CJK JP","Noto Color Emoji";background:var(--code);border-radius:4px;padding:.2em;white-space:pre-wrap}
pre{margin-top:6px;max-width:90%}
pre code{display:block;font-size:14px;line-height:18px;border:1px solid var(--code-line);padding:8px}
.mention{background:var(--mention);color:var(--mention-fg);border-radius:3px;padding:0 2px;font-weight:500}
.stamp{background:var(--stamp);border-radius:3px;padding:0 2px}
.spoiler{background:var(--spoiler);border-radius:4px;color:transparent}
.spoiler *{color:transparent;background:none}
.emoji-name{color:var(--muted)}
.jumbo{font-size:48px;line-height:1.2}
.jumbo .emoji-name{font-size:16px}
img{display:block;object-fit:contain}
.placeholder{display:grid;place-items:center;background:var(--field);color:var(--muted);font-size:12px;line-height:1.2;border-radius:8px;padding:4px;text-align:center;overflow:hidden}
.attachment{max-width:min(100%,550px);max-height:350px;border-radius:8px;margin-top:4px}
.placeholder.attachment{width:320px;height:180px}
.embed{display:grid;grid-template-columns:minmax(0,1fr) auto;width:fit-content;max-width:min(100%,520px);margin-top:8px;background:var(--card);border:1px solid var(--line);border-left:4px solid var(--accent,var(--accent-none));border-radius:4px;padding:8px 16px 16px 12px;font-size:14px;line-height:18px}
.embed .author{display:flex;align-items:center;gap:8px;margin-top:8px;font-weight:600;color:var(--strong)}
.embed .title{font-size:16px;line-height:22px;font-weight:600;margin:8px 0 0}
.embed .description{margin-top:8px}
.embed :is(h1){font-size:20px;line-height:24px}
.fields{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(0,1fr);gap:8px;margin-top:8px}
.fields h4{font-size:14px;font-weight:600;color:var(--strong);margin-bottom:2px}
.icon{width:24px;height:24px;border-radius:50%;object-fit:cover;font-size:0;flex:none}
.embed-thumbnail{width:80px;height:80px;margin:8px 0 0 16px;border-radius:4px}
.embed-image{grid-column:1/-1;max-width:100%;max-height:300px;margin-top:16px;border-radius:4px}
.placeholder.embed-image{width:400px;height:200px}
.embed footer{grid-column:1/-1;display:flex;align-items:center;gap:8px;margin-top:8px;font-size:12px;line-height:16px}
.embed footer .icon{width:20px;height:20px}
.row{display:flex;flex-wrap:wrap;gap:8px;margin-top:8px}
button{display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:32px;padding:2px 16px;border:0;border-radius:8px;font-family:inherit;font-weight:500;font-size:14px;line-height:18px;color:#fff;flex:none;max-width:100%}
button.primary{background:#5865f2}button.success{background:#248046}button.danger{background:#da373c}button.premium{background:#5865f2}
button.secondary,button.link{background:var(--button);color:var(--button-fg)}
button[disabled],.select.disabled{opacity:.5}
i{font-style:normal}
.out{font-size:12px}
.select{display:flex;justify-content:space-between;gap:8px;width:min(100%,400px);background:var(--field);border:1px solid var(--line);border-radius:8px;padding:9px 12px;font-size:14px;line-height:20px;color:var(--muted)}
.select.chosen{color:var(--fg)}
.container{max-width:min(100%,600px);margin-top:8px;background:var(--card);border:1px solid var(--line);border-radius:8px;padding:16px;position:relative;overflow:hidden}
.container[style]{padding-left:20px}
.container[style]::before{content:"";position:absolute;inset:0 auto 0 0;width:4px;background:var(--accent)}
.container>:first-child{margin-top:0}
.text+*,.section+*,.gallery+*{margin-top:8px}
.section{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:12px;align-items:start}
.thumbnail{width:85px;height:85px;border-radius:8px;object-fit:cover}
.media{display:block;min-width:0}
.hidden{filter:blur(24px)}
.gallery{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:4px;border-radius:8px;overflow:hidden}
.gallery.n1{grid-template-columns:minmax(0,1fr)}
.gallery.n3{grid-template-columns:repeat(3,minmax(0,1fr))}
.tile{width:100%;max-height:350px}
.gallery:not(.n1) .tile{aspect-ratio:1;object-fit:cover}
.gallery.n1 .placeholder{height:200px}
hr{border:0;border-top:1px solid var(--line);margin:8px 0}
hr.large{margin:16px 0}
hr.blank{border-color:transparent}
.file{width:fit-content;max-width:100%;margin-top:4px;background:var(--card);border:1px solid var(--line);border-radius:8px;padding:12px 16px;color:var(--link)}
`;
