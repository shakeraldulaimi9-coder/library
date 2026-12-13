(()=>{const PDFJS='https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/';
let pdfLib=null,wSrc=null;
// تصحيحات تُحقن في معالج pdf.js قبل تشغيله:
// 1) الحروف المركّبة العربية (لا، لم، لى، في، لله…) تنقلب عند قلب السطر العربي، فنقلبها مسبقًا لترجع صحيحة.
// 2) بعض الخطوط تسجّل المسافة على شكل حركة (كسرة) لها عرض مسافة: نعاملها مسافة.
// 3) خطوط جدول حروفها في الملف تالف أو غير مضمّنة (مثل Times New Roman وSimplified Arabic من Word):
//    نأخذ الحرف الصحيح من الخط نفسه المثبت على الجهاز، بعد التأكد أن عرض الشكل مطابق (globalThis.__GIDMAP).
const PATCHES=[
  ['textChunk.str.push(glyphUnicode);','textChunk.str.push(glyphUnicode.length>1&&/[\\u0600-\\u06FF\\u0750-\\u077F\\u08A0-\\u08FF]/.test(glyphUnicode)?[...glyphUnicode].reverse().join(""):glyphUnicode);'],
  [/const \{\s*category\s*\} = glyph;/,'let { category } = glyph; let __u = glyph.unicode; const __m = globalThis.__GIDMAP && font.composite ? globalThis.__GIDMAP[font.name.replace(/^[A-Z]{6}\\+/, "")] : null; if (__m) { const __k = glyph.originalCharCode, __x = __m.c[__k], __w = __m.w[__k]; if (__x !== undefined && __w !== undefined && Math.abs(glyph.width - __w) <= Math.max(3, __w * 0.03)) { const __M = {"(":")",")":"(","[":"]","]":"[","{":"}","}":"{","«":"»","»":"«"}; __u = __M[__x] !== undefined ? (__M[__u] !== undefined ? __u : __M[__x]) : __x; category = { isWhitespace: /^\\s+$/.test(__x), isZeroWidthDiacritic: /^[ً-ٰٟ]+$/.test(__x), isInvisibleFormatMark: false }; } } if (glyph.width > 100 && /^[ً-ْ]$/.test(__u)) category = { ...category, isWhitespace: true, isZeroWidthDiacritic: false };'],
  ['const glyphUnicode = glyph.unicode;','const glyphUnicode = __u;']
];
async function workerSource(){
  if(wSrc===null){try{const r=await fetch(PDFJS+'build/pdf.worker.mjs');if(!r.ok)throw 0;let s=await r.text();
    for(const [a,b] of PATCHES){if(typeof a==='string'?s.split(a).length!==2:(s.match(new RegExp(a.source,'g'))||[]).length!==1)throw 0;s=s.replace(a,()=>b)}wSrc=s}catch(_){wSrc=''}}
  return wSrc;
}
async function pdfjs(){if(!pdfLib){const [L,s]=await Promise.all([import(PDFJS+'build/pdf.min.mjs'),workerSource()]);L.GlobalWorkerOptions.workerSrc=s?URL.createObjectURL(new Blob([s],{type:'text/javascript'})):PDFJS+'build/pdf.worker.min.mjs';pdfLib=L}return pdfLib}
async function openPdf(blob,gidMap){
  const L=await pdfjs();const o={data:await blob.arrayBuffer(),cMapUrl:PDFJS+'cmaps/',cMapPacked:true,standardFontDataUrl:PDFJS+'standard_fonts/',useSystemFonts:true};
  let w=null;if(gidMap&&wSrc){w=new Worker(URL.createObjectURL(new Blob(['globalThis.__GIDMAP='+JSON.stringify(gidMap)+';\n'+wSrc],{type:'text/javascript'})),{type:'module'});o.worker=new L.PDFWorker({port:w})}
  const pdf=await L.getDocument(o).promise;pdf.__w=w;return pdf;
}
async function closePdf(pdf){if(!pdf)return;try{await pdf.destroy()}catch(_){}if(pdf.__w)pdf.__w.terminate()}
// خطوط الملف: أسماؤها بلا بادئة المجموعة الجزئية (ABCDEE+)، ومعها هل في الملف خطوط غير مضمّنة
const isSubset=n=>/^[A-Z]{6}\+/.test(n);
async function docFonts(pdf){
  const names=new Set();let missing=false;const n=pdf.numPages;const step=Math.max(1,Math.floor(n/150));
  for(let i=1;i<=n;i+=step){try{const pg=await pdf.getPage(i);await pg.getOperatorList();for(const [,v] of pg.commonObjs){if(v&&v.name){if(!isSubset(v.name))missing=true;const nm=v.name.replace(/^[A-Z]{6}\+/,'');if(!/^QCF/.test(nm))names.add(nm)}}pg.cleanup()}catch(_){}}
  return {names:[...names],missing};
}
// طلب إذن قراءة خطوط الجهاز (يُستدعى عند ضغطة زر حتى يظهر طلب الإذن)
function askFonts(){try{if(typeof queryLocalFonts==='function')queryLocalFonts().catch(()=>{})}catch(_){}}
async function fontPerm(){if(typeof queryLocalFonts!=='function')return 'none';try{return (await navigator.permissions.query({name:'local-fonts'})).state}catch(_){return 'prompt'}}
// جدول: رقم الشكل في الخط ← الحرف. يُبنى من جدول cmap، ثم من جدول GSUB لأشكال الحروف
// (أول الكلمة ووسطها وآخرها) والحروف المركّبة التي لا رمز لها في cmap.
function gidMap(buf){
  const v=new DataView(buf);let off=0;if(v.getUint32(0)===0x74746366)off=v.getUint32(12);
  const tables={};const nt=v.getUint16(off+4);for(let i=0;i<nt;i++){const r=off+12+i*16;tables[String.fromCharCode(v.getUint8(r),v.getUint8(r+1),v.getUint8(r+2),v.getUint8(r+3))]=v.getUint32(r+8)}
  const cmap=tables['cmap'];if(cmap===undefined)throw new Error('cmap');let best=null;
  for(let i=0;i<v.getUint16(cmap+2);i++){const r=cmap+4+i*8,pid=v.getUint16(r),eid=v.getUint16(r+2),o=cmap+v.getUint32(r+4),f=v.getUint16(o);
    if(pid===3&&(eid===1||eid===10)&&(f===4||f===12)&&(!best||f===12))best={o,f}}
  if(!best)throw new Error('cmap');
  // الأفضلية: الحروف العربية الأساسية، ثم الحركات، ثم أشكال العرض، ثم غيرها (وأبعد الحروف الفارسية)
  const rank=c=>c===0x20?-1:c>=0x621&&c<=0x64A?0:c>=0x64B&&c<=0x652?1:c>=0xFE70&&c<=0xFEFC?2:c>=0xFB50&&c<=0xFDFF?3:c>=0xE000&&c<=0xF8FF?9:c>=0x671&&c<=0x6FF?5:4;
  const g2c={};const add=(c,g)=>{if(!g||c===0xFFFF||rank(c)===9)return;const p=g2c[g];if(p===undefined||rank(c)<rank(p)||rank(c)===rank(p)&&c<p)g2c[g]=c};
  const o=best.o;
  if(best.f===4){const sx2=v.getUint16(o+6),e0=o+14,s0=e0+sx2+2,d0=s0+sx2,r0=d0+sx2;
    for(let k=0;k<sx2/2;k++){const end=v.getUint16(e0+2*k),st=v.getUint16(s0+2*k),dl=v.getInt16(d0+2*k),ro=v.getUint16(r0+2*k);
      for(let c=st;c<=end&&c!==0xFFFF;c++){let g;if(!ro)g=(c+dl)&0xFFFF;else{g=v.getUint16(r0+2*k+ro+2*(c-st));if(g)g=(g+dl)&0xFFFF}add(c,g)}}}
  else{const ng=v.getUint32(o+12);for(let k=0;k<ng;k++){const r=o+16+12*k,st=v.getUint32(r),end=v.getUint32(r+4),g0=v.getUint32(r+8);for(let c=st;c<=end;c++)add(c,g0+c-st)}}
  const m={};for(const g in g2c)m[g]=String.fromCodePoint(g2c[g]).normalize('NFKC');
  // عرض كل شكل (بوحدات 1/1000 من حجم الخط) للتحقق من أن الشكل في الملف هو نفسه في خط الجهاز
  const wd={};try{const upm=v.getUint16(tables['head']+18),nh=v.getUint16(tables['hhea']+34),hm=tables['hmtx'],ng=v.getUint16(tables['maxp']+4);
    for(let g=0;g<ng;g++){const a=v.getUint16(hm+4*Math.min(g,nh-1));wd[g]=Math.round(a*1000/upm)}}catch(_){}
  const G=tables['GSUB'];
  if(G!==undefined){try{
    const cov=p=>{const f=v.getUint16(p),out=[];if(f===1){const n=v.getUint16(p+2);for(let i=0;i<n;i++)out.push(v.getUint16(p+4+2*i))}else if(f===2){const n=v.getUint16(p+2);for(let i=0;i<n;i++){const r=p+4+6*i,s=v.getUint16(r),e=v.getUint16(r+2);for(let g=s;g<=e;g++)out.push(g)}}return out};
    const set=(g,s)=>{if(s&&m[g]===undefined){m[g]=s;return true}return false};
    const LL=G+v.getUint16(G+8);const subs=[];
    for(let i=0;i<v.getUint16(LL);i++){const L=LL+v.getUint16(LL+2+2*i);let t=v.getUint16(L);
      for(let j=0;j<v.getUint16(L+4);j++){let p=L+v.getUint16(L+6+2*j),tt=t;if(tt===7){tt=v.getUint16(p+2);p=p+v.getUint32(p+4)}subs.push([tt,p])}}
    for(let pass=0;pass<4;pass++){let changed=false;
      for(const [t,p] of subs){const f=v.getUint16(p),c=cov(p+v.getUint16(p+2));
        if(t===1){if(f===1){const d=v.getInt16(p+4);for(const g of c)changed=set((g+d)&0xFFFF,m[g])||changed}
          else{const n=v.getUint16(p+4);for(let i=0;i<n&&i<c.length;i++)changed=set(v.getUint16(p+6+2*i),m[c[i]])||changed}}
        else if(t===3){for(let i=0;i<v.getUint16(p+4)&&i<c.length;i++){const a=p+v.getUint16(p+6+2*i);for(let k=0;k<v.getUint16(a);k++)changed=set(v.getUint16(a+2+2*k),m[c[i]])||changed}}
        else if(t===4){for(let i=0;i<v.getUint16(p+4)&&i<c.length;i++){const ls=p+v.getUint16(p+6+2*i);
          for(let k=0;k<v.getUint16(ls);k++){const lg=ls+v.getUint16(ls+2+2*k),out=v.getUint16(lg),n=v.getUint16(lg+2);let s=m[c[i]];
            for(let q=1;q<n&&s!==undefined;q++){const x=m[v.getUint16(lg+2+2*q)];s=x===undefined?undefined:s+x}
            if(s!==undefined)changed=set(out,s)||changed}}}}
      if(!changed)break}
  }catch(_){}}
  const out={c:m,w:{}};for(const g in m)if(wd[g]!==undefined)out.w[g]=wd[g];return out;
}
async function localFontMaps(names){
  if(!names.length||await fontPerm()!=='granted')return null;
  const maps={};try{for(const f of await queryLocalFonts({postscriptNames:names})){try{maps[f.postscriptName]=gidMap(await (await f.blob()).arrayBuffer())}catch(_){}}}catch(_){}
  return Object.keys(maps).length?maps:null;
}
let ocrW=null;const loadScript=()=>{};const TESS='';
async function ocrWorker(onp){if(!ocrW){onp('تحميل قارئ الصور (أول مرة فقط، قد يأخذ دقيقة)…');await loadScript(TESS);ocrW=await Tesseract.createWorker('ara+eng',1);await ocrW.setParameters({tessedit_pageseg_mode:'3',preserve_interword_spaces:'1'})}return ocrW}
// كشف النص المخربط: حروف مركّبة مقلوبة (املبحث، يف، الإسالمية، إىل)، أو ة/ى في وسط الكلمة،
// أو حرف مكرر كثيرًا (كشيدة مقروءة حرفًا)، أو حروف مفردة كثيرة، أو نص شبه فارغ
const STRONG=/^[وفبكل]?(اإل|األ|اآل|اال)|^[وف]?(يف|إىل|عىل)$|إسالم/u, WEAK=/^[وفبك]?امل\p{L}{3,}/u;
function textQuality(t){
  const letters=(t.match(/\p{L}/gu)||[]).length;
  if(letters<40)return {ok:false,why:'قليل'};
  const words=t.split(/[\s،.:؛()«»"'\[\]{}\-–]+/).filter(w=>/\p{L}/u.test(w));const W=Math.max(1,words.length);
  let bad=0;for(const w of words){if(STRONG.test(w))bad+=1;else if(WEAK.test(w))bad+=.5}
  t=t.replace(/[-]/g,'');const pua=(t.match(/�/g)||[]).length;
  const mid=(t.match(/ة[ء-ي]/g)||[]).length, runs=(t.match(/([ء-ي])\1{3,}/g)||[]).length;
  const single=words.filter(w=>/^[ء-ي]$/.test(w)&&!/[ودت]/.test(w)).length;
  if(pua>3||bad/W>0.01||mid/W>0.01||runs>2||single/W>0.12)return {ok:false,why:'مخربط'};
  return {ok:true};
}
function prepCanvas(c){ // تدرّج رمادي ثم عتبة Otsu لتنظيف الصورة قبل القراءة
  const x=c.getContext('2d',{willReadFrequently:true});const im=x.getImageData(0,0,c.width,c.height);const d=im.data;const hist=new Array(256).fill(0);
  for(let i=0;i<d.length;i+=4){const g=(d[i]*299+d[i+1]*587+d[i+2]*114)/1000|0;d[i]=g;hist[g]++}
  const tot=d.length/4;let sum=0;for(let i=0;i<256;i++)sum+=i*hist[i];let sB=0,wB=0,mx=0,th=128;
  for(let i=0;i<256;i++){wB+=hist[i];if(!wB)continue;const wF=tot-wB;if(!wF)break;sB+=i*hist[i];const mB=sB/wB,mF=(sum-sB)/wF,v=wB*wF*(mB-mF)**2;if(v>mx){mx=v;th=i}}
  for(let i=0;i<d.length;i+=4){const v=d[i]>th?255:0;d[i]=d[i+1]=d[i+2]=v}
  x.putImageData(im,0,0);
}
async function renderForOcr(pdf,i){
  const pg=await pdf.getPage(i);const v1=pg.getViewport({scale:1});const vp=pg.getViewport({scale:Math.min(4,2400/v1.width)});
  const c=document.createElement('canvas');c.width=Math.ceil(vp.width);c.height=Math.ceil(vp.height);
  const x=c.getContext('2d',{willReadFrequently:true});x.fillStyle='#fff';x.fillRect(0,0,c.width,c.height);
  await pg.render({canvasContext:x,viewport:vp}).promise;prepCanvas(c);return c;
}
function cleanOcr(t){return String(t||'').split('\n').map(l=>l.replace(/[ \t]+/g,' ').trim()).filter(l=>l&&!/^[^\p{L}\d]{1,3}$/u.test(l)).join('\n').replace(/\n{3,}/g,'\n\n').trim()}
async function ocrPage(pdf,i,onp){const c=await renderForOcr(pdf,i);const w=await ocrWorker(onp);const {data}=await w.recognize(c);c.width=c.height=0;return cleanOcr(data.text)}
// ترتيب النص حسب مكانه في الصفحة: سطرًا سطرًا من الأعلى، ومن اليمين في السطر العربي،
// مع مسافة فقط حيث توجد فجوة حقيقية بين القطع (فلا تنقسم الكلمة ولا تلتصق كلمتان)
const AR_RE=/[؀-ۿݐ-ݿࢠ-ࣿﭐ-﷿ﹰ-﻿]/, AR_G=new RegExp(AR_RE.source,'g');
function layoutText(tc){
  const it=tc.items.filter(x=>x.str&&x.str.trim()).map(x=>({s:x.str.replace(/[ـ​-‏‪-‮⁦-⁩­]/g,''),x:x.transform[4],y:x.transform[5],w:x.width,h:Math.hypot(x.transform[2],x.transform[3])||x.height||10}));
  it.sort((a,b)=>b.y-a.y);const lines=[];
  for(const o of it){const L=lines.find(l=>Math.abs(l.y-o.y)<Math.min(l.h,o.h)*0.5);if(L){L.it.push(o);L.h=Math.max(L.h,o.h)}else lines.push({y:o.y,h:o.h,it:[o]})}
  lines.sort((a,b)=>b.y-a.y);
  return lines.map(l=>{
    const ar=l.it.reduce((n,o)=>n+(o.s.match(AR_G)||[]).length,0),lt=l.it.reduce((n,o)=>n+(o.s.match(/[A-Za-z]/g)||[]).length,0),rtl=ar>=lt;
    const a=[...l.it].sort((p,q)=>rtl?(q.x+q.w)-(p.x+p.w):p.x-q.x);
    if(rtl)for(let k=0;k<a.length;){if(/[A-Za-z]/.test(a[k].s)&&!AR_RE.test(a[k].s)){let e=k;while(e+1<a.length&&!AR_RE.test(a[e+1].s))e++;while(e>k&&!/[A-Za-z]/.test(a[e].s))e--;a.splice(k,e-k+1,...a.slice(k,e+1).reverse());k=e+1}else k++}
    let out='',prev=null;
    for(const o of a){if(prev&&o.s){const gap=rtl?prev.x-(o.x+o.w):o.x-(prev.x+prev.w);if(gap>o.h*0.15&&!/\s$/.test(out)&&!/^\s/.test(o.s))out+=' '}out+=o.s;prev=o}
    return out.replace(/\s+/g,' ').trim();
  }).filter(Boolean).join('\n').normalize('NFKC').replace(/[-]/g,'').replace(/[ \t]+([ً-ْ])/g,'$1').replace(/اا(?=لله)/g,'ا');
}
// نص الصفحة: من الملف مباشرة، فإن كان مخربطًا فمن الملف نفسه مع تصحيح الحروف من خطوط الجهاز (M)،
// وإلا فبقارئ الصور. لا نقرأ بالصور صفحة فيها نص حين تكون خطوط الملف غير مضمّنة، لأن صورتها تُرسم خطأ أيضًا.
async function textOf(pdf,i){const pg=await pdf.getPage(i);const t=layoutText(await pg.getTextContent());pg.cleanup();return t}
async function pageText(P,M,i,force,onp,missing){
  if(!force){
    const t=await textOf(P,i);const q=textQuality(t);if(q.ok)return {text:t,ocr:false};
    let best=t,bq=q;
    if(M){const t2=await textOf(M,i);const q2=textQuality(t2);if(q2.ok)return {text:t2,ocr:false,fixed:true};if(q2.why!=='قليل'||q.why==='قليل'){best=t2;bq=q2}}
    if(bq.why!=='قليل'&&(missing||M))return {text:best,ocr:false,bad:true};
    if(bq.why==='قليل'&&M&&best.trim())return {text:best,ocr:false};
  }
  return {text:await ocrPage(P,i,onp),ocr:true};
}

window.Y={openPdf,closePdf,docFonts,localFontMaps,gidMap,layoutText,textQuality,pageText,fontPerm,workerSource,textOf};})();'ok'