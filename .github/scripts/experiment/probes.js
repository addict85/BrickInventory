'use strict';
// Candidate yardsticks for the speed of a runner. Each prints one number (ms, lower is faster) per start of Chrome.
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { spawnSync } = require('node:child_process');

/** 1,500 different small functions, each run once or a few times: cold code, as an app start is. */
function coldSource() {
  let s = 'window.F=[];';
  for (let i = 0; i < 1500; i++)
    s += `F.push(function f${i}(o,n){const r={a${i % 37}:n,b:o.b+${i},c:[n,${i}]};let t='';for(let k=0;k<${3 + (i % 5)};k++){t+=r.c[k%2]+'${'x'.repeat(i % 7)}';r['k'+k]=t.length}` +
      `if(o.b%${2 + (i % 9)}===0){r.d=Object.keys(r).map(x=>x+${i}).join('-')}return {b:(r.b^t.length)&1023,s:r.d||t}});`;
  return s;
}
const page = {
  cold: `<script>const T=performance.now()</script><script>${coldSource()}</script><script>let o={b:1};for(let p=0;p<4;p++)for(const f of F)o=f(o,p);document.title='ms='+(performance.now()-T)+';'+o.b</script>`,
  dom: `<style>.g{display:grid;grid-template-columns:repeat(auto-fill,minmax(9rem,1fr));gap:.8rem}.c{border:1px solid #ccc;border-radius:.5rem;padding:.5rem;display:flex;flex-direction:column}.c:hover{color:red}.c .n{font-weight:600}.c .m::before{content:"·"}.g>.c:nth-child(3n) .m{opacity:.8}</style><div class=g id=g></div><script>
    const g=document.getElementById('g');const T=performance.now();
    for(let r=0;r<12;r++){let h='';for(let i=0;i<150;i++)h+='<div class="c x'+(i%9)+'" data-i='+i+'><span class=n>Teil '+(r*i)+' mit Namen</span><span class=m>Farbe '+i+'</span><button type=button>Mehr</button></div>';
    g.innerHTML=h;let y=0;for(const c of g.children)y+=c.getBoundingClientRect().height;for(const c of g.querySelectorAll('.m'))c.textContent+=' '+r;y+=g.offsetHeight;window.Y=y}
    document.title='ms='+(performance.now()-T)</script>`,
};
function one(kind) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'probe-'));
  try {
    const f = path.join(dir, 'p.html');
    fs.writeFileSync(f, `<!doctype html><meta charset=utf-8><title></title>${page[kind]}`);
    const r = spawnSync(process.env.CHROME_PATH || 'google-chrome', ['--headless=new', '--no-sandbox', '--disable-renderer-backgrounding', `--user-data-dir=${dir}/u`, '--dump-dom', `file://${f}`], { encoding: 'utf8', timeout: 60000, maxBuffer: 1 << 28 });
    return Number(/<title>ms=([\d.]+)/.exec(r.stdout)?.[1]);
  } finally { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); }
}
module.exports = { kinds: Object.keys(page), one };
if (require.main === module) for (const k of Object.keys(page)) console.log(k, Array.from({ length: 6 }, () => Math.round(one(k))).join(' '));
