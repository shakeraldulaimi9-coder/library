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
