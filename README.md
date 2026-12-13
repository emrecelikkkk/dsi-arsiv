# DSİ Hidrometrik İstasyon Kimlik ve Saha Arşiv Sistemi

Tek dosyalık (`index.html`) kurumsal saha arşivi. Derleme aracı gerektirmez.
Veriler depoda `data/istasyonlar.json` dosyasında, saha fotoğrafları `photos/` klasöründe tutulur.

## Dosya yapısı

```
index.html                 Uygulamanın tamamı (arayüz + mantık)
data/istasyonlar.json      İstasyon kayıtları ve saha tutanakları
photos/                    Saha fotoğrafları (uygulama otomatik oluşturur)
.nojekyll                  GitHub Pages'in dosyaları işlemesini engeller
```

## 1. Kurulum (bir kez)

1. Kurum hesabında yeni bir depo oluşturun, örn. `dsi-arsiv`. **Public** veya **private** olabilir (aşağıdaki Bölüm 3'e bakın).
2. Bu klasördeki tüm dosyaları depoya yükleyin (`index.html`, `data/`, `photos/`, `.nojekyll`).
3. Depo **Settings → Pages** bölümünde: *Deploy from a branch*, dal `main`, klasör `/ (root)`.
4. Birkaç dakika sonra arşiv adresi açılır: `https://<kurum-hesabı>.github.io/dsi-arsiv/`

Uygulama adresinden depo sahibi ve depo adını **otomatik algılar**. Ayrıca bir yapılandırma gerekmez.

## 2. Yönetici erişim anahtarı

Yazma işlemleri (yeni istasyon, saha tutanağı, fotoğraf, durum güncelleme) yetki ister.

1. Depo sahibi hesapta **Fine-grained personal access token** oluşturun.
   - *Repository access:* yalnızca `dsi-arsiv` deposu
   - *Permissions:* **Contents → Read and write** (başka izin gerekmez)
   - *Expiration:* makul bir süre (örn. 90 gün), süresi dolunca yenileyin.
2. Arşiv sayfasında **Ayarlar → Yönetici Erişim Anahtarı** alanına token'ı girip kaydedin.
3. Aynı pencerede **Ekip Paylaşım Bağlantısını Kopyala** butonu ile `#key=...` içeren bağlantıyı alın.
4. Bu bağlantıyı yalnızca yetkili saha personeline iletin. Personel bu bağlantıyı açtığında
   hiçbir ayar yapmadan kayıt ve fotoğraf yükleyebilir. Anahtar tarayıcıda saklanır ve adres çubuğundan silinir.

## 3. Güvenlik ve yönetişim notları (önemli)

- **Görünürlük seçimi:**
  - **Public depo:** Arşiv adresini bilen herkes kayıtları ve fotoğrafları görebilir. Yetkili anahtar yoksa salt okunur çalışır.
  - **Private depo (önerilen):** Veriler yalnızca anahtar taşıyan bağlantı üzerinden görünür. Bağlantıyı alan personel kayıtları ve fotoğrafları görür, anahtarsız ziyaretçi hiçbir veri göremez ve açıklayıcı bir mesaj alır.
  - Anahtar taşıyan bağlantı, aynı zamanda yazma yetkisi verir. Görüntüleme ve yazma için ayrı bağlantılar istiyorsanız salt okunur ikinci bir token tanımlanabilir.
- **Paylaşım bağlantısı yazma yetkisi verir.** Bağlantı sızarsa Personal Access Token'ı
  GitHub ayarlarından **hemen iptal edin** ve yenisini oluşturup bağlantıyı yeniden dağıtın.
- Personel ayrıldığında token'ı yenileyin. Tek anahtar tüm ekip için kullanılır.
- Fotoğraflar yüklenmeden önce tarayıcıda yeniden kodlanır (en fazla 1024 px, JPEG).
  Bu işlem konum bilgisi (EXIF) gibi meta verileri de kaldırır.
- Anahtar yalnızca kullanıcının tarayıcısındaki `localStorage` alanında tutulur. Ortak
  bilgisayarlarda işiniz bittiğinde **Anahtarı Bu Cihazdan Sil** seçeneğini kullanın.

## 4. Veri modeli

```json
{
  "version": 1,
  "updatedAt": "2026-12-13T09:00:00.000Z",
  "stations": [
    {
      "id": "s-0001", "code": "TR-KM-001", "name": "…", "status": "aktif|bakim|arizali",
      "basin": "…", "lat": 37.8612, "lon": 36.9321, "elevation": 640,
      "materials": ["…"], "notes": "…", "createdAt": "…",
      "records": [
        { "id": "…", "personnel": "…", "date": "2026-12-01", "type": "Debi Ölçümü",
          "description": "…", "photo": "photos/TR-KM-001/20261201T101500_ab12c.jpg",
          "createdAt": "…" }
      ]
    }
  ]
}
```

İşlem türleri: Debi Ölçümü, Veri İndirme, Bakım/Kalibrasyon, Kar Suyu Eşdeğeri, Arıza Müdahalesi.

## 5. Eş zamanlı kullanım

Her yazma işlemi önce veriyi güncel haliyle okur, değişikliği uygular ve sürüm kontrolüyle
(`sha`) kaydeder. İki kişi aynı anda kayıt yaparsa çakışma otomatik çözülür: ikinci işlem
güncel veriyi yeniden okuyup kendi değişikliğini ekler. Hiçbir kayıt sessizce silinmez.

Depodaki her kayıt bir git commit'i olarak saklandığından geçmiş sürümler **Commits** sekmesinden
incelenebilir ve geri alınabilir.

## 6. Sınırlar

- `data/istasyonlar.json` dosyası, API ile okunabilecek en fazla 1 MB boyutunda olmalıdır. Metin
  kayıtlarıyla bu boyuta çok uzun süre ulaşılmaz. Fotoğraflar ayrı dosyalar olduğu için JSON'u şişirmez.
- Kişisel erişim anahtarının saatlik API istek sınırı vardır (5.000 istek/saat). Normal kullanımda yeterlidir.

## 7. Yerelde test

Uygulamayı yerel sunucuda açabilirsiniz (`python -m http.server`). Ancak `localhost` adresi
depo sahibini otomatik algılamadığı için **Ayarlar** penceresinden arşiv sahibi ve depo adını
elle girmeniz gerekir.
