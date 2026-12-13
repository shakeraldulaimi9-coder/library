(()=>{const PDFJS='https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/';
let pdfLib=null,wSrc=null;
// تصحيحات تُحقن في معالج pdf.js قبل تشغيله:
// 1) الحروف المركّبة العربية (لا، لم، لى، في، لله…) تنقلب عند قلب السطر العربي، فنقلبها مسبقًا لترجع صحيحة.
// 2) بعض الخطوط تسجّل المسافة على شكل حركة (كسرة) لها عرض مسافة: نعاملها مسافة.
// 3) خطوط غير مضمّنة في الملف (مثل Times New Roman من Word): نأخذ الحرف الصحيح من خط الجهاز نفسه (self.__GIDMAP).
const PATCHES=[
  ['textChunk.str.push(glyphUnicode);','textChunk.str.push(glyphUnicode.length>1&&/[\\u0600-\\u06FF\\u0750-\\u077F\\u08A0-\\u08FF]/.test(glyphUnicode)?[...glyphUnicode].reverse().join(""):glyphUnicode);'],
  [/const \{\s*category\s*\} = glyph;/,'let { category } = glyph; let __u = glyph.unicode; const __m = self.__GIDMAP && font.composite && !/^[A-Z]{6}\\+/.test(font.name) ? self.__GIDMAP[font.name] : null; if (__m && __m[glyph.originalCharCode] !== undefined) { __u = __m[glyph.originalCharCode]; category = { isWhitespace: /^\\s+$/.test(__u), isZeroWidthDiacritic: /^[\\u064B-\\u065F\\u0670\\u06D6-\\u06ED]+$/.test(__u), isInvisibleFormatMark: false }; } if (glyph.width > 100 && /^[\\u064B-\\u0652]$/.test(__u)) category = { ...category, isWhitespace: true, isZeroWidthDiacritic: false };'],
  ['const glyphUnicode = glyph.unicode;','const glyphUnicode = __u;']
];
async function workerSource(){
  if(wSrc===null){try{const r=await fetch(PDFJS+'build/pdf.worker.mjs');if(!r.ok)throw 0;let s=await r.text();
    for(const [a,b] of PATCHES){if(typeof a==='string'?s.split(a).length!==2:(s.match(new RegExp(a.source,'g'))||[]).length!==1)throw 0;s=s.replace(a,b)}wSrc=s}catch(_){wSrc=''}}
  return wSrc;
}
async function pdfjs(){if(!pdfLib){const [L,s]=await Promise.all([import(PDFJS+'build/pdf.min.mjs'),workerSource()]);L.GlobalWorkerOptions.workerSrc=s?URL.createObjectURL(new Blob([s],{type:'text/javascript'})):PDFJS+'build/pdf.worker.min.mjs';pdfLib=L}return pdfLib}
async function openPdf(blob,gidMap){
  const L=await pdfjs();const o={data:await blob.arrayBuffer(),cMapUrl:PDFJS+'cmaps/',cMapPacked:true,standardFontDataUrl:PDFJS+'standard_fonts/',useSystemFonts:true};
  let w=null;if(gidMap&&wSrc){w=new Worker(URL.createObjectURL(new Blob(['self.__GIDMAP='+JSON.stringify(gidMap)+';\n'+wSrc],{type:'text/javascript'})),{type:'module'});o.worker=new L.PDFWorker({port:w})}
  const pdf=await L.getDocument(o).promise;pdf.__w=w;return pdf;
}
async function closePdf(pdf){if(!pdf)return;try{await pdf.destroy()}catch(_){}if(pdf.__w)pdf.__w.terminate()}
// الخطوط غير المضمّنة في الملف (أسماؤها بلا بادئة مثل ABCDEE+)
const isSubset=n=>/^[A-Z]{6}\+/.test(n);
async function missingFonts(pdf){
  const names=new Set();const n=pdf.numPages;const step=Math.max(1,Math.floor(n/30));
  for(let i=1;i<=n;i+=step){try{const pg=await pdf.getPage(i);await pg.getOperatorList();for(const [,v] of pg.commonObjs){if(v&&v.name&&!isSubset(v.name))names.add(v.name)}pg.cleanup()}catch(_){}}
  return [...names];
}
// طلب إذن قراءة خطوط الجهاز (يُستدعى عند ضغطة زر حتى يظهر طلب الإذن)
function askFonts(){try{if(typeof queryLocalFonts==='function')queryLocalFonts().catch(()=>{})}catch(_){}}
async function fontPerm(){if(typeof queryLocalFonts!=='function')return 'none';try{return (await navigator.permissions.query({name:'local-fonts'})).state}catch(_){return 'prompt'}}
// جدول: رقم الشكل في الخط ← الحرف، من جدول cmap في ملف الخط
function gidMap(buf){
  const v=new DataView(buf);let off=0;if(v.getUint32(0)===0x74746366)off=v.getUint32(12);
  const nt=v.getUint16(off+4);let cmap=-1;for(let i=0;i<nt;i++){const r=off+12+i*16;if(v.getUint32(r)===0x636d6170)cmap=v.getUint32(r+8)}
  if(cmap<0)throw new Error('cmap');let best=null;
  for(let i=0;i<v.getUint16(cmap+2);i++){const r=cmap+4+i*8,pid=v.getUint16(r),eid=v.getUint16(r+2),o=cmap+v.getUint32(r+4),f=v.getUint16(o);
    if(pid===3&&(eid===1||eid===10)&&(f===4||f===12)&&(!best||f===12))best={o,f}}
  if(!best)throw new Error('cmap');const g2c={};const pua=c=>c>=0xE000&&c<=0xF8FF;
  const add=(c,g)=>{if(!g||pua(c)||c===0xFFFF)return;const p=g2c[g];if(p===undefined||c<p)g2c[g]=c};
  const o=best.o;
  if(best.f===4){const sx2=v.getUint16(o+6),e0=o+14,s0=e0+sx2+2,d0=s0+sx2,r0=d0+sx2;
    for(let k=0;k<sx2/2;k++){const end=v.getUint16(e0+2*k),st=v.getUint16(s0+2*k),dl=v.getInt16(d0+2*k),ro=v.getUint16(r0+2*k);
      for(let c=st;c<=end&&c!==0xFFFF;c++){let g;if(!ro)g=(c+dl)&0xFFFF;else{const a=r0+2*k+ro+2*(c-st);g=v.getUint16(a);if(g)g=(g+dl)&0xFFFF}add(c,g)}}}
  else{const ng=v.getUint32(o+12);for(let k=0;k<ng;k++){const r=o+16+12*k,st=v.getUint32(r),end=v.getUint32(r+4),g0=v.getUint32(r+8);for(let c=st;c<=end;c++)add(c,g0+c-st)}}
  const m={};for(const g in g2c)m[g]=String.fromCodePoint(g2c[g]).normalize('NFKC');return m;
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
  const pua=(t.match(/[-�]/g)||[]).length;
  const mid=(t.match(/[ةى][ء-ي]/g)||[]).length, runs=(t.match(/([ء-ي])\1{3,}/g)||[]).length;
  const single=words.filter(w=>/^[ء-ي]$/.test(w)&&w!=='و').length;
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
  }).filter(Boolean).join('\n').normalize('NFKC');
}
async function pageText(pdf,i,force,onp){
  if(!force){const pg=await pdf.getPage(i);const t=layoutText(await pg.getTextContent());pg.cleanup();
    const q=textQuality(t);if(q.ok)return {text:t,ocr:false};
    // ملف بخطوط غير مضمّنة: صورة الصفحة نفسها تُرسم خطأ، فقراءتها بالصور لن تفيد
    if(q.why!=='قليل'&&pdf.__missing)return {text:t,ocr:false,bad:true}}
  return {text:await ocrPage(pdf,i,onp),ocr:true};
}

window.X={openPdf,closePdf,missingFonts,localFontMaps,gidMap,layoutText,textQuality,pageText,fontPerm,workerSource,get wSrc(){return wSrc}};})();'ok'