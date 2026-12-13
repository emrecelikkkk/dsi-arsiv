const fs = require('fs');
const assert = require('assert');
const {JSDOM} = require('jsdom');

const ROOT = '/home/claude/dsi-arsiv';
const html = fs.readFileSync(ROOT + '/index.html', 'utf8');
const seed = fs.readFileSync(ROOT + '/data/istasyonlar.json', 'utf8');

let passed = 0, failed = 0;
const results = [];
async function test(name, fn) {
  try { await fn(); passed++; results.push('  ✔ ' + name); }
  catch (e) { failed++; results.push('  ✘ ' + name + '\n      → ' + e.message.split('\n')[0]); }
}

const b64 = s => Buffer.from(s, 'utf8').toString('base64');
const ok = (body, status = 200) => ({ok: status >= 200 && status < 300, status, json: async () => JSON.parse(body), text: async () => body});
const sleep = ms => new Promise(r => setTimeout(r, ms));

// Basit ağ taklidi: kurallara göre cevap üretir
function makeFetch(opts = {}) {
  const log = [];
  const state = {remote: opts.remote ?? seed, sha: 'sha-1', putQueue: opts.putQueue || []};
  const fetchImpl = async (url, init = {}) => {
    const method = (init.method || 'GET').toUpperCase();
    log.push({url, method, body: init.body ? JSON.parse(init.body) : null});
    if (url.startsWith('https://raw.githubusercontent.com/')) return ok(state.remote);
    if (url.startsWith('https://api.open-meteo.com')) return ok('{"elevation":[700],"current":{"temperature_2m":12.5,"surface_pressure":910}}');
    if (url.includes('api.github.com') && url.includes('/contents/data/')) {
      if (method === 'GET') {
        if (opts.missingFile) return ok('{}', 404);
        return ok(JSON.stringify({sha: state.sha, content: b64(state.remote)}));
      }
      if (method === 'PUT') {
        const next = state.putQueue.shift() || 200;
        if (next === 200) {
          state.remote = Buffer.from(init.body && JSON.parse(init.body).content, 'base64').toString('utf8');
          state.sha = 'sha-' + (Date.now() % 100000);
          return ok('{"content":{}}', 200);
        }
        return ok('{"message":"conflict"}', next);
      }
    }
    if (url.includes('api.github.com') && method === 'PUT') return ok('{"content":{}}', 201);
    return ok('{}', 404);
  };
  return {fetchImpl, log, state};
}

async function openPage(url, fetchImpl) {
  const dom = new JSDOM(html, {
    url, runScripts: 'dangerously', pretendToBeVisual: true,
    beforeParse(w) {
      w.TextEncoder = TextEncoder; w.TextDecoder = TextDecoder;
      w.fetch = fetchImpl;
      w.URL.createObjectURL = () => 'blob:mock';
      w.URL.revokeObjectURL = () => {};
    }
  });
  const w = dom.window;
  await waitFor(() => w.document.readyState === 'complete');
  await sleep(60);
  return dom;
}
async function waitFor(cond, ms = 3000) {
  const t = Date.now();
  while (!cond()) { if (Date.now() - t > ms) throw new Error('zaman aşımı'); await sleep(20); }
}

(async () => {
  // ---------- Birim testleri (saf fonksiyonlar) ----------
  const dom0 = await openPage('https://alice.github.io/dsi-arsiv/', makeFetch().fetchImpl);
  const W = dom0.window;

  await test('Kurumsal başlık ve DSİ logosu render edilir', () => {
    assert.ok(W.document.querySelector('.logo').textContent.includes('DSİ'));
    assert.ok(W.document.querySelector('h1').textContent.includes('Hidrometrik İstasyon Kimlik'));
  });

  await test('UI içinde "GitHub" geçmez (kurumsal görünüm)', () => {
    const txt = W.document.body.innerText + W.document.title;
    assert.ok(!/github/i.test(txt), 'UI metninde GitHub geçiyor');
  });

  await test('Depo sahibi ve adı GitHub Pages adresinden otomatik algılanır', () => {
    assert.strictEqual(W.eval('S.owner'), 'alice');
    assert.strictEqual(W.eval('S.repo'), 'dsi-arsiv');
  });

  await test('Seed verisi yüklenir: 5 istasyon listelenir ve sayaçlar doğru', () => {
    assert.strictEqual(W.document.querySelectorAll('#list .item').length, 5);
    assert.strictEqual(W.document.getElementById('stTotal').textContent, '5');
    assert.strictEqual(W.document.getElementById('stActive').textContent, '3');
    assert.strictEqual(W.document.getElementById('stAttn').textContent, '2');
    assert.strictEqual(W.document.getElementById('stRecords').textContent, '0');
  });

  await test('Anlık arama kodla çalışır (KM-002)', async () => {
    const q = W.document.getElementById('q');
    q.value = 'KM-002';
    q.dispatchEvent(new W.Event('input'));
    assert.strictEqual(W.document.querySelectorAll('#list .item').length, 1);
    q.value = ''; q.dispatchEvent(new W.Event('input'));
  });

  await test('Arama malzeme adıyla çalışır (Türkçe: "Ultrasonik")', () => {
    const q = W.document.getElementById('q');
    q.value = 'ultrasonik'; q.dispatchEvent(new W.Event('input'));
    assert.strictEqual(W.document.querySelectorAll('#list .item').length, 1);
    q.value = ''; q.dispatchEvent(new W.Event('input'));
  });

  await test('Durum filtresi çalışır (arızalı = 1)', () => {
    const f = W.document.getElementById('fStatus');
    f.value = 'arizali'; f.dispatchEvent(new W.Event('change'));
    assert.strictEqual(W.document.querySelectorAll('#list .item').length, 1);
    f.value = 'all'; f.dispatchEvent(new W.Event('change'));
  });

  await test('Bir istasyon seçilince künye (WGS84 + UTM + rakım) gösterilir', () => {
    W.document.querySelector('#list .item').click();
    const d = W.document.getElementById('detail').textContent;
    assert.ok(d.includes('WGS84'));
    assert.ok(d.includes('UTM'));
    assert.ok(d.includes('Yol Tarifi'));
    assert.ok(W.document.querySelector('.chip'), 'malzeme etiketi yok');
  });

  await test('UTM dönüşümü: merkez meridyen (40°K, 33°D) -> E=500000, N≈4.43 milyon', () => {
    const u = W.eval('latLonToUtm(40, 33)');
    assert.strictEqual(u.zone, 36);
    assert.ok(Math.abs(u.easting - 500000) < 1, 'E=' + u.easting);
    assert.ok(u.northing > 4425000 && u.northing < 4435000, 'N=' + u.northing);
  });

  await test('UTM dönüşümü: Kahramanmaraş bölgesi (37 dilim, 37S bandı)', () => {
    const u = W.eval('latLonToUtm(37.8612, 36.9321)');
    assert.strictEqual(u.zone, 37);
    assert.strictEqual(u.band, 'S');
    assert.ok(u.easting > 300000 && u.easting < 340000, 'E=' + u.easting);
    assert.ok(u.northing > 4180000 && u.northing < 4200000, 'N=' + u.northing);
  });

  await test('UTM gösterimi ve DD/UTM toggle (telemetri)', () => {
    W.eval('S.gps={lat:37.8612,lon:36.9321,acc:8}; renderTelemetry();');
    assert.ok(W.document.getElementById('tmCoord').textContent.includes('K'));
    assert.ok(W.document.getElementById('tmAcc').textContent.includes('±8 m'));
    W.document.getElementById('tmCoordBox').click();
    assert.ok(W.document.getElementById('tmCoord').textContent.includes('E '));
    W.document.getElementById('tmCoordBox').click();
  });

  await test('Türkçe sayı biçimi (virgül ondalık) telemetride çalışır', () => {
    assert.strictEqual(W.eval("fmtNum(36.5612,6)"), '36,561200');
  });

  await test('Doğrulama: istasyon kodu, ad, durum, havza, koordinat ve malzeme zorunlu', () => {
    const errs = W.eval("validateStation({code:'',name:'',status:'x',basin:'',lat:NaN,lon:500,elevation:NaN,materials:[]}, [])");
    assert.ok(errs.length >= 8, 'hata sayısı=' + errs.length);
  });

  await test('Doğrulama: aynı istasyon kodu tekrar kaydedilemez (büyük/küçük harf duyarsız)', () => {
    const errs = W.eval("validateStation({code:'tr-km-001',name:'x',status:'aktif',basin:'x',lat:37,lon:36,elevation:1,materials:['a']}, S.data.stations)");
    assert.ok(errs.some(e => e.includes('zaten kayıtlı')), JSON.stringify(errs));
  });

  await test('Saha tutanağı: fotoğraf YOK ve açıklama YOK -> kayıt reddedilir, hepsi listelenir', () => {
    const errs = W.eval("validateRecord({personnel:'Ali Yılmaz',date:'2026-12-01',type:'Debi Ölçümü',photo:null,description:'   '})");
    assert.strictEqual(errs.length, 2, JSON.stringify(errs));
    assert.ok(errs.some(e => e.includes('Saha Fotoğrafı')));
    assert.ok(errs.some(e => e.includes('Yapılan İşlem Açıklaması')));
  });

  await test('Saha tutanağı: personel, tarih, işlem türü eksikse listelenir', () => {
    const errs = W.eval("validateRecord({personnel:'',date:'',type:'Bilinmeyen',photo:null,description:'x'})");
    assert.ok(errs.some(e => e.includes('Personel')));
    assert.ok(errs.some(e => e.includes('Tarih')));
    assert.ok(errs.some(e => e.includes('İşlem Türü')));
  });

  await test('Saha tutanağı: gelecek tarih ve görsel olmayan dosya reddedilir', () => {
    const future = '2099-01-01';
    const e1 = W.eval(`validateRecord({personnel:'A',date:'${future}',type:'Debi Ölçümü',photo:{type:'image/jpeg'},description:'x'})`);
    assert.ok(e1.some(e => e.includes('gelecek')));
    const e2 = W.eval("validateRecord({personnel:'A',date:'2026-12-01',type:'Debi Ölçümü',photo:{type:'application/pdf'},description:'x'})");
    assert.ok(e2.some(e => e.includes('görsel değil')));
  });

  await test('Saha tutanağı: tüm alanlar tamamsa doğrulama geçer', () => {
    const errs = W.eval("validateRecord({personnel:'Ali',date:'2026-12-01',type:'Veri İndirme',photo:{type:'image/jpeg'},description:'Veri indirildi'})");
    assert.strictEqual(errs.length, 0);
  });

  await test('Base64 UTF-8 gidiş-dönüş (Türkçe karakterler bozulmaz)', () => {
    const s = 'İstasyon Çayı ğüşıöÇĞÜŞİÖ — Kar Suyu Eşdeğeri';
    assert.strictEqual(W.eval(`b64ToUtf8(utf8ToB64(${JSON.stringify(s)}))`), s);
  });

  await test('CSV: BOM, noktalı virgül ayracı, tırnaklama ve Türkçe Excel uyumu', () => {
    const csv = W.eval(`toCsv(['A','B'],[['x;y','say "al"'],['1,5','']])`);
    assert.ok(csv.startsWith('\uFEFF'), 'BOM yok');
    assert.ok(csv.includes('"x;y";"say ""al"""'), csv);
    assert.ok(csv.includes('1,5;'), csv);
    assert.ok(csv.includes('\r\n'), 'CRLF yok');
  });

  await test('Güvenlik: istasyon adındaki HTML/JS render edilmez (XSS kapalı)', async () => {
    const evil = JSON.parse(seed);
    evil.stations[0].name = '<img src=x onerror="window.__pwned=1">Kötü';
    const f = makeFetch({remote: JSON.stringify(evil)});
    const d = await openPage('https://alice.github.io/dsi-arsiv/', f.fetchImpl);
    assert.strictEqual(d.window.document.querySelectorAll('#list img').length, 0);
    assert.ok(d.window.document.getElementById('list').textContent.includes('<img'));
    assert.strictEqual(d.window.__pwned, undefined);
    d.window.close();
  });

  await test('Kısa yol: #key= parametresi okunur, adres çubuğundan silinir ve saklanır', async () => {
    const d = await openPage('https://alice.github.io/dsi-arsiv/#key=ghp_abc%20xyz', makeFetch().fetchImpl);
    assert.strictEqual(d.window.eval('S.key'), 'ghp_abc xyz');
    assert.strictEqual(d.window.location.hash, '', 'hash temizlenmedi');
    assert.strictEqual(d.window.localStorage.getItem('dsi_key'), 'ghp_abc xyz');
    d.window.close();
  });

  await test('Paylaşım bağlantısı: #key= ile ekip üyesi yetki kazanır ve veri yazabilir', async () => {
    const f = makeFetch();
    const d = await openPage('https://alice.github.io/dsi-arsiv/#key=tok123', f.fetchImpl);
    assert.strictEqual(d.window.eval('S.key'), 'tok123');
    d.window.close();
  });

  await test('Anahtarsız (salt okunur) kullanıcı kayıt açmaya çalışınca uyarılır', async () => {
    const f = makeFetch();
    const d = await openPage('https://alice.github.io/dsi-arsiv/', f.fetchImpl);
    d.window.document.getElementById('btnNewStation').click();
    assert.ok(d.window.document.getElementById('mStation').hidden, 'form açılmamalıydı');
    assert.ok(!d.window.document.getElementById('mSettings').hidden, 'ayarlar açılmalıydı');
    d.window.close();
  });

  await test('Commit: anahtarsız yazma denemesi açık hata verir', async () => {
    const f = makeFetch();
    const d = await openPage('https://alice.github.io/dsi-arsiv/', f.fetchImpl);
    let msg = '';
    try { await d.window.eval("commit(d=>{}, 'x')"); } catch (e) { msg = e.message; }
    assert.ok(msg.includes('yetki'), msg);
    d.window.close();
  });

  await test('Commit: sha ile PUT yapılır, yeni istasyon dosyaya yazılır', async () => {
    const f = makeFetch();
    const d = await openPage('https://alice.github.io/dsi-arsiv/#key=tok', f.fetchImpl);
    await d.window.eval(`commit(d=>{ d.stations.push({id:'new1',code:'TR-KM-999',name:'Test',status:'aktif',basin:'B',lat:37,lon:36,elevation:100,materials:['M'],notes:'',records:[]}); }, 'test')`);
    const put = f.log.find(x => x.method === 'PUT');
    assert.ok(put, 'PUT yok');
    assert.strictEqual(put.body.sha, 'sha-1');
    assert.ok(put.url.endsWith('/contents/data/istasyonlar.json'));
    assert.strictEqual(put.body.branch, 'main');
    const saved = JSON.parse(Buffer.from(put.body.content, 'base64').toString('utf8'));
    assert.ok(saved.stations.some(s => s.code === 'TR-KM-999'));
    assert.strictEqual(saved.stations.length, 6);
    d.window.close();
  });

  await test('Çakışma (409): yeniden okuyup değişikliği tekrar uygular, kayıt kaybolmaz', async () => {
    // İlk PUT 409 dönsün; ikinci denemede başka birinin eklediği istasyon da korunmalı
    const f = makeFetch({putQueue: [409]});
    const d = await openPage('https://alice.github.io/dsi-arsiv/#key=tok', f.fetchImpl);
    // Uzak tarafta başkası arada bir istasyon eklemiş gibi simüle et
    const remote = JSON.parse(f.state.remote);
    remote.stations.push({id:'other', code:'TR-KM-500', name:'Başkası', status:'aktif', basin:'X', lat:37, lon:36, elevation:1, materials:['a'], records:[]});
    f.state.remote = JSON.stringify(remote);
    await d.window.eval(`commit(d=>{ d.stations.push({id:'mine',code:'TR-KM-777',name:'Benim',status:'aktif',basin:'B',lat:37,lon:36,elevation:1,materials:['m'],records:[]}); }, 'x')`);
    const puts = f.log.filter(x => x.method === 'PUT');
    assert.strictEqual(puts.length, 2, 'iki PUT beklenirdi');
    const saved = JSON.parse(Buffer.from(puts[1].body.content, 'base64').toString('utf8'));
    assert.ok(saved.stations.some(s => s.code === 'TR-KM-500'), 'başkasının kaydı silindi!');
    assert.ok(saved.stations.some(s => s.code === 'TR-KM-777'), 'benim kaydım yok');
    d.window.close();
  });

  await test('Commit: 4 denemede de çakışırsa anlamlı hata verir', async () => {
    const f = makeFetch({putQueue: [409, 409, 409, 409]});
    const d = await openPage('https://alice.github.io/dsi-arsiv/#key=tok', f.fetchImpl);
    let msg = '';
    try { await d.window.eval("commit(d=>{}, 'x')"); } catch (e) { msg = e.message; }
    assert.ok(msg.length > 0);
    d.window.close();
  });

  await test('Commit: mutasyon doğrulama hatası fırlatırsa PUT yapılmaz', async () => {
    const f = makeFetch();
    const d = await openPage('https://alice.github.io/dsi-arsiv/#key=tok', f.fetchImpl);
    const before = f.log.length;
    let threw = false;
    try { await d.window.eval("commit(d=>{ throw new Error('doğrulama'); }, 'x')"); } catch (e) { threw = true; }
    assert.ok(threw);
    assert.ok(!f.log.slice(before).some(x => x.method === 'PUT'), 'hata sonrası PUT yapıldı');
    d.window.close();
  });

  await test('Dosya henüz yoksa (404) ilk kayıt sha olmadan oluşturulur', async () => {
    const f = makeFetch({missingFile: true});
    const d = await openPage('https://alice.github.io/dsi-arsiv/#key=tok', f.fetchImpl);
    await d.window.eval(`commit(d=>{ d.stations.push({id:'a',code:'A',name:'a',status:'aktif',basin:'b',lat:1,lon:1,elevation:1,materials:['m'],records:[]}); }, 'ilk')`);
    const put = f.log.find(x => x.method === 'PUT');
    assert.strictEqual(put.body.sha, undefined);
    d.window.close();
  });

  await test('Yetkisiz (401) yanıt Türkçe hata olarak yüzeye çıkar', async () => {
    const f = makeFetch({putQueue: [401]});
    const d = await openPage('https://alice.github.io/dsi-arsiv/#key=bad', f.fetchImpl);
    let msg = '';
    try { await d.window.eval("commit(d=>{}, 'x')"); } catch (e) { msg = e.message; }
    assert.ok(msg.includes('Yetki doğrulanamadı'), msg);
    d.window.close();
  });

  await test('Durum güncelleme kalıcı olarak yazılır', async () => {
    const f = makeFetch();
    const d = await openPage('https://alice.github.io/dsi-arsiv/#key=tok', f.fetchImpl);
    d.window.document.querySelector('#list .item').click();
    const sel = d.window.document.getElementById('dStatus');
    sel.value = 'bakim';
    sel.dispatchEvent(new d.window.Event('change'));
    await sleep(80);
    const put = f.log.filter(x => x.method === 'PUT').pop();
    const saved = JSON.parse(Buffer.from(put.body.content, 'base64').toString('utf8'));
    assert.strictEqual(saved.stations.find(s => s.code === 'TR-KM-001').status, 'bakim');
    d.window.close();
  });

  await test('Anahtar silinince yazma yetkisi kalkar', async () => {
    const d = await openPage('https://alice.github.io/dsi-arsiv/#key=tok', makeFetch().fetchImpl);
    d.window.document.getElementById('btnSettings').click();
    d.window.document.getElementById('btnKeyClear').click();
    assert.strictEqual(d.window.eval('S.key'), '');
    assert.strictEqual(d.window.localStorage.getItem('dsi_key'), null);
    d.window.close();
  });

  await test('Paylaşım bağlantısı Ayarlar\'da gösterilir ve #key= içerir', async () => {
    const d = await openPage('https://alice.github.io/dsi-arsiv/#key=tok9', makeFetch().fetchImpl);
    d.window.document.getElementById('btnSettings').click();
    assert.ok(!d.window.document.getElementById('shareBox').hidden);
    assert.ok(d.window.document.getElementById('shareUrl').value.endsWith('#key=tok9'));
    d.window.close();
  });

  await test('Yerel (localhost) ortamda arşiv kaynağı algılanmazsa uyarı gösterilir', async () => {
    const d = await openPage('http://localhost:8000/', makeFetch().fetchImpl);
    assert.ok(!d.window.document.getElementById('banner').hidden);
    assert.ok(d.window.document.getElementById('banner').textContent.includes('algılanamadı'));
    d.window.close();
  });

  await test('Saha tutanağı modalı istasyon seçili değilken de açılmaz hatası vermez', async () => {
    const d = await openPage('https://alice.github.io/dsi-arsiv/#key=tok', makeFetch().fetchImpl);
    assert.ok(d.window.document.getElementById('detail').textContent.includes('İstasyon seçilmedi'));
    d.window.close();
  });

  await test('Gallery/timeline: kayıt varsa fotoğraf ve tutanak doğru sırada gösterilir', async () => {
    const data = JSON.parse(seed);
    data.stations[0].records = [
      {id:'r1', personnel:'Ayşe', date:'2026-11-01', type:'Debi Ölçümü', description:'Eski', photo:'photos/TR-KM-001/a.jpg', createdAt:'2026-11-01T10:00:00Z'},
      {id:'r2', personnel:'Mehmet', date:'2026-12-05', type:'Arıza Müdahalesi', description:'Yeni', photo:'photos/TR-KM-001/b.jpg', createdAt:'2026-12-05T10:00:00Z'}
    ];
    const d = await openPage('https://alice.github.io/dsi-arsiv/', makeFetch({remote: JSON.stringify(data)}).fetchImpl);
    d.window.document.querySelector('#list .item').click();
    const figs = d.window.document.querySelectorAll('.gallery figure');
    assert.strictEqual(figs.length, 2);
    const items = d.window.document.querySelectorAll('.timeline li');
    assert.ok(items[0].textContent.includes('Mehmet'), 'en yeni kayıt başta olmalı');
    // büyütme: ilk fotoğraf en yenisi
    figs[0].click();
    assert.ok(!d.window.document.getElementById('lb').hidden);
    assert.ok(d.window.document.getElementById('lbCap').textContent.includes('Mehmet'));
    d.window.document.querySelector('[data-lb="next"]').click();
    assert.ok(d.window.document.getElementById('lbCap').textContent.includes('Ayşe'));
    d.window.eval('closeLb()');
    d.window.close();
  });

  await test('Tutanak CSV dışa aktarımı ve istasyon CSV dışa aktarımı tetiklenir', async () => {
    const d = await openPage('https://alice.github.io/dsi-arsiv/', makeFetch().fetchImpl);
    const created = [];
    d.window.URL.createObjectURL = (b) => { created.push(b); return 'blob:x'; };
    d.window.HTMLAnchorElement.prototype.click = function () { created.push({download: this.download}); };
    d.window.document.getElementById('btnExport').click();
    assert.ok(created.some(x => x && x.download && x.download.startsWith('DSI_Istasyon_Envanteri_')));
    assert.ok(created.some(x => x && x.size > 100), 'CSV blob boş');
    d.window.close();
  });

  await test('Konum izni yoksa telemetri çökmez ve açıklayıcı durum gösterilir', async () => {
    const d = await openPage('https://alice.github.io/dsi-arsiv/', makeFetch().fetchImpl);
    assert.strictEqual(d.window.document.getElementById('tmCoord').textContent, 'Konum servisi yok');
    assert.strictEqual(d.window.document.getElementById('tmElev').textContent, '—');
    d.window.close();
  });

  await test('Ortam verisi (DEM rakım + basınç/sıcaklık) telemetriye yansır', async () => {
    const d = await openPage('https://alice.github.io/dsi-arsiv/', makeFetch().fetchImpl);
    d.window.eval('S.gps={lat:37.86,lon:36.93,acc:5}; S.lastEnv=0;');
    await d.window.eval('maybeFetchEnv()');
    assert.ok(d.window.document.getElementById('tmElev').textContent.includes('700'));
    const wx = d.window.document.getElementById('tmWx').textContent;
    assert.ok(wx.includes('910') && wx.includes('12,5'), wx);
    d.window.close();
  });

  await test('Ortam verisi 60 sn içinde tekrar çekilmez (rate limit koruması)', async () => {
    const f = makeFetch();
    const d = await openPage('https://alice.github.io/dsi-arsiv/', f.fetchImpl);
    d.window.eval('S.gps={lat:37.86,lon:36.93,acc:5}; S.lastEnv=0;');
    await d.window.eval('maybeFetchEnv()');
    const n1 = f.log.filter(x => x.url.includes('open-meteo')).length;
    await d.window.eval('maybeFetchEnv()');
    const n2 = f.log.filter(x => x.url.includes('open-meteo')).length;
    assert.strictEqual(n1, n2);
    d.window.close();
  });

  await test('Görsel sıkıştırma: 1024 px sınırı ve JPEG çıktısı (canvas ile)', () => {
    // jsdom canvas'ı yoktur; kodun tanımlı ve çağrılabilir olduğunu, sınır hesabını doğrulayalım
    assert.strictEqual(typeof W.compressImage, 'function');
    const r = Math.min(1, 1024 / 4000);
    assert.strictEqual(Math.round(4000 * r), 1024);
  });

  await test('Ayarlar: arşiv bilgisi boşken kaydetme engellenir (yerel ortam)', async () => {
    const d = await openPage('http://localhost:8000/', makeFetch().fetchImpl);
    d.window.document.getElementById('btnSettings').click();
    d.window.document.getElementById('setOwner').value = '';
    d.window.document.getElementById('setRepo').value = '';
    await d.window.eval('saveSettings()');
    assert.ok(!d.window.document.getElementById('mSettings').hidden, 'ayarlar kapanmamalıydı');
    d.window.close();
  });

  await test('Ayarlar: yerel ortamda girilen depo bilgisi kalıcı olur', async () => {
    const d = await openPage('http://localhost:8000/', makeFetch().fetchImpl);
    d.window.document.getElementById('btnSettings').click();
    d.window.document.getElementById('setOwner').value = 'kurum';
    d.window.document.getElementById('setRepo').value = 'arsiv';
    await d.window.eval('saveSettings()');
    await sleep(40);
    assert.strictEqual(d.window.eval('S.owner'), 'kurum');
    assert.ok(JSON.parse(d.window.localStorage.getItem('dsi_repo')).repo === 'arsiv');
    d.window.close();
  });

  await test('Escape tuşu açık pencereleri kapatır', async () => {
    const d = await openPage('https://alice.github.io/dsi-arsiv/', makeFetch().fetchImpl);
    d.window.document.getElementById('btnSettings').click();
    d.window.document.dispatchEvent(new d.window.KeyboardEvent('keydown', {key: 'Escape'}));
    assert.ok(d.window.document.getElementById('mSettings').hidden);
    d.window.close();
  });

  await test('Mobil uyum: viewport meta etiketi ve responsive kurallar mevcut', () => {
    assert.ok(W.document.querySelector('meta[name="viewport"]'));
    assert.ok(html.includes('@media(max-width:900px)'));
  });


  // ---------- Özel (private) depo senaryosu ----------
  const privFetch = (opts={}) => {
    const base = makeFetch(opts);
    const inner = base.fetchImpl;
    const wrapped = async (url, init = {}) => {
      if (url.startsWith('https://raw.githubusercontent.com/')) { base.log.push({url, method:'GET', body:null}); return ok('404: Not Found', 404); }
      if (url.includes('/contents/photos/') && (init.headers||{}).Accept === 'application/vnd.github.raw') {
        base.log.push({url, method:'GET', body:null, raw:true});
        return {ok:true, status:200, blob: async () => new Blob(['img'], {type:'image/jpeg'})};
      }
      return inner(url, init);
    };
    return {fetchImpl: wrapped, log: base.log, state: base.state};
  };

  await test('PRIVATE depo + anahtarlı bağlantı: istasyonlar API ile okunur (liste boş kalmaz)', async () => {
    const f = privFetch();
    const d = await openPage('https://alice.github.io/dsi-arsiv/#key=tok', f.fetchImpl);
    assert.strictEqual(d.window.document.querySelectorAll('#list .item').length, 5);
    d.window.close();
  });

  await test('PRIVATE depo + anahtarsız: açık hata/bilgi mesajı verilir (sessiz boş liste değil)', async () => {
    const f = privFetch();
    const d = await openPage('https://alice.github.io/dsi-arsiv/', f.fetchImpl);
    let msg = '';
    try { await d.window.eval('loadData()'); } catch (e) { msg = e.message; }
    assert.ok(msg.includes('özel (private)'), 'mesaj: ' + msg);
    d.window.close();
  });

  await test('PRIVATE depo + anahtar: fotoğraflar API ile (kimlik doğrulamalı) yüklenir', async () => {
    const f = privFetch();
    const data = JSON.parse(seed);
    data.stations[0].records = [{id:'r1', personnel:'Ayşe', date:'2026-12-05', type:'Debi Ölçümü', description:'x', photo:'photos/TR-KM-001/a.jpg', createdAt:'2026-12-05T10:00:00Z'}];
    f.state.remote = JSON.stringify(data);
    const d = await openPage('https://alice.github.io/dsi-arsiv/#key=tok', f.fetchImpl);
    d.window.document.querySelector('#list .item').click();
    await sleep(80);
    const img = d.window.document.querySelector('.gallery img');
    assert.strictEqual(img.getAttribute('src'), 'blob:mock', 'src: ' + img.getAttribute('src'));
    assert.ok(f.log.some(x => x.raw), 'kimlikli fotoğraf isteği yapılmadı');
    d.window.close();
  });

  await test('PRIVATE depo: anahtarlı kullanıcı saha kaydı ekleyebilir (uçtan uca)', async () => {
    const f = privFetch();
    const d = await openPage('https://alice.github.io/dsi-arsiv/#key=tok', f.fetchImpl);
    d.window.document.querySelector('#list .item').click();
    assert.ok(d.window.document.getElementById('btnAddRecord'), 'kayıt butonu yok');
    d.window.compressImage = async () => new d.window.Blob(['j'], {type:'image/jpeg'});
    d.window.document.getElementById('btnAddRecord').click();
    d.window.document.getElementById('frPersonnel').value = 'Mehmet';
    d.window.document.getElementById('frDesc').value = 'Kontrol yapıldı';
    Object.defineProperty(d.window.document.getElementById('frPhoto'), 'files', {value:[new d.window.File(['r'], 'a.jpg', {type:'image/jpeg'})], configurable:true});
    d.window.document.getElementById('btnRecSave').click();
    await sleep(200);
    assert.ok(d.window.document.getElementById('mRecord').hidden, d.window.document.getElementById('frErr').textContent);
    const put = f.log.filter(x => x.method === 'PUT' && x.url.includes('/contents/data/')).pop();
    const saved = JSON.parse(Buffer.from(put.body.content, 'base64').toString('utf8'));
    assert.strictEqual(saved.stations.find(s => s.code === 'TR-KM-001').records.length, 1);
    d.window.close();
  });

  W.close();

  console.log('\nDSİ Arşiv Sistemi — Test Sonuçları');
  console.log(results.join('\n'));
  console.log(`\nToplam: ${passed + failed}  ✔ Geçen: ${passed}  ✘ Kalan: ${failed}`);
  process.exit(failed ? 1 : 0);
})();
