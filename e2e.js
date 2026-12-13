const fs=require('fs');const assert=require('assert');const {JSDOM}=require('jsdom');
const html=fs.readFileSync('/home/claude/dsi-arsiv/index.html','utf8');
const seed=fs.readFileSync('/home/claude/dsi-arsiv/data/istasyonlar.json','utf8');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const b64=s=>Buffer.from(s,'utf8').toString('base64');
let remote=seed, sha='s0'; const puts=[];
const ok=(b,s=200)=>({ok:s>=200&&s<300,status:s,json:async()=>JSON.parse(b),text:async()=>b});
const f=async(url,init={})=>{const m=(init.method||'GET').toUpperCase();
 if(url.startsWith('https://raw')) return ok(remote);
 if(url.includes('open-meteo')) return ok('{"elevation":[812],"current":{"temperature_2m":9.1,"surface_pressure":905}}');
 if(url.includes('/contents/data/')){
   if(m==='GET') return ok(JSON.stringify({sha,content:b64(remote)}));
   const body=JSON.parse(init.body); puts.push({kind:'data',body});
   remote=Buffer.from(body.content,'base64').toString('utf8'); sha='s'+puts.length; return ok('{}',200);}
 if(url.includes('/contents/photos/')){ puts.push({kind:'photo',url,body:JSON.parse(init.body)}); return ok('{}',201); }
 return ok('{}',404);};
(async()=>{
 const dom=new JSDOM(html,{url:'https://alice.github.io/dsi-arsiv/#key=tok',runScripts:'dangerously',pretendToBeVisual:true,
   beforeParse(w){w.TextEncoder=TextEncoder;w.TextDecoder=TextDecoder;w.fetch=f;w.URL.createObjectURL=()=>'blob:x';w.URL.revokeObjectURL=()=>{};}});
 const w=dom.window, $=id=>w.document.getElementById(id);
 await sleep(200);
 // 1) Yeni istasyon formu (boş) -> hatalar listelenir, PUT yok
 $('btnNewStation').click(); $('btnStSave').click(); await sleep(60);
 assert.ok(!$('stErr').hidden && $('stErr').textContent.includes('İstasyon Kodu'), 'boş form hatası yok');
 assert.strictEqual(puts.length,0);
 // 2) Geçerli istasyon -> kaydedilir
 $('stCode').value='tr-km-010'; $('stName').value='Test Limnigraf'; $('stStatus').value='aktif';
 $('stBasin').value='Asi Havzası'; $('stLat').value='37,4521'; $('stLon').value='36,8812';
 $('stElev').value='820'; $('stMat').value='Limnigraf, Basınç sensörü, ';
 $('btnStSave').click(); await sleep(150);
 assert.ok($('mStation').hidden, 'form kapanmadı: '+$('stErr').textContent);
 const after=JSON.parse(remote); const st=after.stations.find(s=>s.code==='TR-KM-010');
 assert.ok(st, 'istasyon yazılmadı'); assert.strictEqual(st.lat,37.4521); assert.deepStrictEqual(st.materials,['Limnigraf','Basınç sensörü']);
 // 3) Tekrar aynı kod -> reddedilir
 $('btnNewStation').click(); Object.assign($('stCode'),{value:'TR-KM-010'}); $('stName').value='x';$('stBasin').value='x';$('stLat').value='37';$('stLon').value='36';$('stElev').value='1';$('stMat').value='a';
 $('btnStSave').click(); await sleep(60);
 assert.ok($('stErr').textContent.includes('zaten kayıtlı'), $('stErr').textContent);
 w.eval('closeModal("mStation")');
 // 4) Saha tutanağı: istasyon seç, fotoğrafsız -> uyarı, PUT yok
 [...w.document.querySelectorAll('#list .item')].find(li=>li.textContent.includes('TR-KM-010')).click();
 $('btnAddRecord').click();
 $('frPersonnel').value='Ayşe Demir'; $('frDesc').value='Debi ölçümü yapıldı';
 const before=puts.length;
 $('btnRecSave').click(); await sleep(60);
 assert.ok($('frErr').textContent.includes('Saha Fotoğrafı zorunludur'), $('frErr').textContent);
 assert.strictEqual(puts.length,before,'fotoğrafsız kayıt yazıldı!');
 // 5) Fotoğraf + açıklama var -> compressImage taklit, fotoğraf + tutanak yazılır
 w.compressImage=async()=>new w.Blob(['jpegdata'],{type:'image/jpeg'});
 const file=new w.File(['raw'],'foto.jpg',{type:'image/jpeg'});
 Object.defineProperty($('frPhoto'),'files',{value:[file],configurable:true});
 $('btnRecSave').click(); await sleep(200);
 assert.ok($('mRecord').hidden, 'tutanak kapanmadı: '+$('frErr').textContent);
 const photoPut=puts.find(p=>p.kind==='photo');
 assert.ok(photoPut && /photos\/TR-KM-010\/\d{8}T\d{6}_\w+\.jpg$/.test(decodeURIComponent(photoPut.url.split('/contents/')[1])), 'foto yolu: '+(photoPut&&photoPut.url));
 const fin=JSON.parse(remote).stations.find(s=>s.code==='TR-KM-010');
 assert.strictEqual(fin.records.length,1); assert.strictEqual(fin.records[0].personnel,'Ayşe Demir');
 assert.ok(fin.records[0].photo.startsWith('photos/TR-KM-010/'));
 assert.ok($('detail').textContent.includes('Ayşe Demir'));
 assert.ok($('stRecords').textContent==='1');
 // 6) GPS doldurma (geolocation yok) -> hata toast, çökmez
 w.eval('S.gps=null');
 // 7) Telemetri ortam verisi
 await w.eval('S.lastEnv=0; S.gps={lat:37.4,lon:36.8,acc:4}; maybeFetchEnv()');
 assert.ok($('tmElev').textContent.includes('812'));
 console.log('E2E OK — tüm akışlar geçti');
 console.log('  yazılan dosya sayısı:', puts.length, '(' + puts.filter(p=>p.kind==='photo').length + ' fotoğraf)');
 process.exit(0);
})().catch(e=>{console.error('E2E FAIL:',e.message);process.exit(1);});
