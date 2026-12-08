# Online Sınav Sistemi

Öğrencilerin süreli çoktan seçmeli sınavlara katıldığı, eğitmenlerin soru bankası ve sınav oluşturup sonuçları inceleyebildiği bir bilgisayar mühendisliği bitirme projesi MVP’si. Aynı uygulamada sabit ve adaptif sınavlar yürütülür. Tarayıcı olaylarından üretilen risk puanı eğitmenin inceleme sırasını belirlemesine yardımcı olur. Not, yalnızca sınav yanıtlarından hesaplanır.

## Neler çalışıyor?

| Rol | Demo akışı |
| --- | --- |
| Yönetici | Demo kullanıcılarını ve rollerini listeler. |
| Eğitmen | Konu ve zorluk düzeyiyle çoktan seçmeli soru ekler, konu kotalarıyla sabit veya adaptif sınav oluşturur, taslağı yayımlar, sonuç ve risk olaylarını inceler. |
| Öğrenci | Yayımlanmış sınavı başlatır veya mevcut oturuma döner, her yanıtı sunucuya kaydeder, sınavı teslim eder ve sonucunu görür. |

Her öğrenci sınav başına bir oturum açabilir. Öğrenciye tek seferde bir soru gösterilir. Süreyi sunucu doğrular. Kaydedilen cevaplar değiştirilemez. Öğrenci teslimi onayladığında veya süre bittiğinde sonuç hesaplanır.

## Kurulum

**Gereksinimler**

- [.NET 10 SDK](https://dotnet.microsoft.com/download/dotnet/10.0)
- [Node.js](https://nodejs.org/) 22 veya 24 LTS ve npm

Projenin kök dizininde iki terminal açın.

**Terminal 1 — API**

```bash
ASPNETCORE_URLS=http://127.0.0.1:5000 dotnet run --project backend/Exam.Api
```

PowerShell’de ilk satır için `$env:ASPNETCORE_URLS = 'http://127.0.0.1:5000'` değerini ayarlayın ve `dotnet run --project backend/Exam.Api` komutunu çalıştırın. Durum denetimi için `http://127.0.0.1:5000/api/health` adresini kullanabilirsiniz.

**Terminal 2 — web**

```bash
cd frontend
npm ci
npm run dev
```

Tarayıcıda [localhost:3000](http://localhost:3000) adresini açın. Web uygulaması `/api/*` isteklerini varsayılan olarak `http://127.0.0.1:5000` adresine iletir. API başka bir adreste çalışıyorsa frontend dizinindeki `.env.local` dosyasında `BACKEND_URL` değerini ayarlayıp web sunucusunu yeniden başlatın.

### Demo hesapları

Tüm demo hesaplarında parola `SinavDemo123!`. Giriş ekranında rol düğmeleri ilgili demo hesabıyla doğrudan oturum açar.

| Rol | E-posta |
| --- | --- |
| Öğrenci | `ogrenci@sinav.local` |
| Eğitmen | `egitmen@sinav.local` |
| Yönetici | `admin@sinav.local` |

Demo hesapları ve örnek soru havuzu sentetiktir. Bu kurulumu yerel geliştirme ve erişimi kısıtlı sunum ortamlarında örnek verilerle kullanın.

### Önerilen sunum akışı

1. Öğrenci rolüyle giriş yapın ve sistemdeki adaptif sınavı başlatın. İlk soru orta zorluktadır. Cevap verdikten sonra bir sonraki sorunun zorluğunu gözlemleyin.
2. Sınav sırasında başka bir sekmeye geçip dönün. Tarayıcı tam ekranı destekliyorsa bu modu açıp çıkın.
3. Sınavı bitirip puanı ve doğru cevap sayısını görün. Eğitmen rolüne geçip aynı sınavın raporunu açın.
4. Olay zaman çizelgesini ve risk puanını inceleyip oturumu incelendi olarak işaretleyin. Aynı raporda puan dağılımını ve soru bazında doğru cevap oranını karşılaştırın.
5. Yeni bir soru ekleyin, konu kotası tanımlayarak sabit sınav oluşturun ve öğrenci panelinden yayımlandığını doğrulayın.

## Mimari

```mermaid
flowchart LR
    Browser["Öğrenci · Eğitmen · Yönetici"] --> Web["Next.js · TypeScript · Tailwind CSS"]
    Web -->|"Aynı kaynak üzerinden /api"| Api["ASP.NET Core 10 Minimal API"]
    Api --> Identity["Kimlik ve rol denetimi"]
    Api --> Exam["Soru bankası, sınav ve oturum"]
    Api --> Analysis["Adaptif seçim, risk ve raporlama"]
    Identity --> Store[("Tek süreçli JSON veri deposu")]
    Exam --> Store
    Analysis --> Store
```

| Dizin | Sorumluluk |
| --- | --- |
| [backend/Exam.Api](backend/Exam.Api) | HTTP uç noktaları, sunucu tarafı sınav kuralları, demo veri deposu ve hesaplama mantığı |
| [frontend](frontend) | Türkçe paneller, sınav ekranı, geri sayım, tarayıcı olayları ve rapor görünümleri |
| [scripts](scripts) | Çalışan API’yi gerçek HTTP istekleriyle doğrulayan senaryolar |

Kimlik doğrulama için `HttpOnly` oturum çerezi kullanılır. Sunucu rolü ve kayıt sahipliğini kontrol eder. Durum değiştiren API isteklerinde `X-Exam-Request: 1` başlığı gerekir. Şıkların cevap anahtarı eğitmenin soru bankasında bulunur. Öğrenciye soru metni, konu, zorluk ve şıklar iletilir. API yeniden başlatıldığında kullanıcı yeniden giriş yaparak kayıtlı sınavına dönebilir.

İlk sürüm tek API sürecinde dosya tabanlı saklama kullanır. Yazmalar sıraya alınır ve dosya atomik olarak değiştirilir. Varsayılan `backend/Exam.Api/data/demo-state.json` dosyası ilk veri değişikliğinde oluşturulur ve kullanıcı, soru, sınav, oturum ve olay verilerini saklar. Yeni bir demo için API’yi durdurup dosyayı yedek konuma taşıyabilir veya `ExamStore__Path` ortam değişkenine farklı bir mutlak yol verebilirsiniz. Birden fazla API örneği ve yüksek eşzamanlılık için PostgreSQL’e geçiş planlanır.

## Sınav kuralları

### Oturum, süre ve cevap kaydı

API, başlangıç anından ve sınav süresinden sunucu saatiyle bitiş zamanı üretir. Arayüzdeki sayaç bu zamanın görsel karşılığıdır. Yeniden bağlanan öğrenci aynı oturuma döner. Her cevap bir istek kimliği taşır. Aynı isteğin tekrarı ikinci bir cevap üretmez. Soru kimliği oturumun o anki sorusuyla eşleşmelidir. Sınavın ham puanı, doğru cevap sayısının toplam soru sayısına oranının 100 ile çarpılmasıyla hesaplanır. Boş kalan sorular sıfır puan getirir.

### Sabit ve adaptif soru seçimi

- Sabit sınavda soru dizisi sınavın konu kotalarıyla belirlenir. Öğrencinin bir önceki cevabı sırayı değiştirmez.
- Adaptif sınavın ilk hedefi orta güçlüktür. Doğru cevap, gösterilen son sorunun zorluğunu bir basamak artırır. Yanlış cevap bir basamak azaltır. Hedef kolay ve zor sınırları içinde kalır.
- Konu kotaları dönüşümlü kullanılır ve yalnızca daha önce gösterilmemiş sorular seçilir. Hedef zorlukta soru kalmadığında en yakın zorluk, eşit uzaklıkta daha kolay soru seçilir.
- Soru havuzu seçilen konu kotalarını karşılamalıdır. Öğrencilere farklı zorlukta sorular gelebileceği için adaptif ham puanlar eşdeğer yeterlilik ölçümü olarak yorumlanmamalıdır.

### Risk puanı

`risk = min(100, toplam(ağırlık × olay sayısı))`

| Olay | Ağırlık |
| --- | ---: |
| Sınav sekmesinin gizlenmesi | 5 |
| Tam ekrandan çıkış | 10 |
| Bağlantının yeniden kurulması | 0 |

Olaylar sunucunun zaman damgasıyla saklanır. Aynı olay kimliği ikinci kez sayılmaz. Tarayıcı çevrimdışıyken olay iletimi kesilebilir. Pencere yönetimi ve erişilebilirlik koşulları da sinyalleri etkileyebilir. Eğitmen olayları bağlamıyla değerlendirir. Notlandırma ve risk incelemesi birbirinden bağımsızdır.

### Raporlama

Sınav raporunda toplam oturum, tamamlanan oturum, ortalama, medyan, popülasyon standart sapması ve puan dağılımı bulunur. Puan ve soru istatistikleri, teslim edilen veya süresi dolan oturumları kullanır. Soru raporundaki doğru cevap oranı `doğru cevap / soruyu yanıtlayan kişi sayısı` ile hesaplanır. Soru açılışı ile kabul edilen cevap arasındaki süre, cevaplama süresinin sunucu tarafındaki yaklaşık ölçümüdür. Az sayıda cevapla oluşan oranlar ve süreler sınırlı yorumlanmalıdır.

## API özeti

Tüm yollar `/api` önekiyle kullanılır. İstek ve yanıt gövdeleri JSON’dur.

| Yöntem ve yol | Erişim | İşlem |
| --- | --- | --- |
| `GET /health` | Herkes | API durumunu kontrol et |
| `POST /auth/login` · `POST /auth/logout` · `GET /auth/me` | Giriş ve oturum | Oturum aç, kapat veya kullanıcıyı doğrula |
| `GET /users` | Yönetici | Demo kullanıcıları listele |
| `GET /questions` · `POST /questions` | Eğitmen | Soru havuzunu gör ve soru ekle |
| `GET /exams` | Yönetici, eğitmen ve öğrenci | Role göre sınavları listele |
| `POST /exams` · `PATCH /exams/{id}/publication` | Eğitmen | Sınav oluştur veya yayın durumunu değiştir |
| `POST /exams/{id}/sessions` · `GET /sessions/{id}` | Öğrenci | Oturum başlat, sürdür veya getir |
| `POST /sessions/{id}/answers` | Öğrenci | Geçerli sorunun cevabını kaydet |
| `POST /sessions/{id}/submit` | Öğrenci | Sınavı teslim et |
| `POST /sessions/{id}/events` | Öğrenci | Tarayıcı olayı kaydet |
| `GET /results` | Öğrenci | Kendi sonuçlarını listele |
| `GET /exams/{id}/report` · `PATCH /sessions/{id}/review` | Eğitmen | Kendi sınavının raporunu gör ve oturum inceleme durumunu güncelle |

## Doğrulama

```bash
dotnet build backend/Exam.Api
npm --prefix frontend run build
node scripts/smoke.mjs
```

Entegrasyon betiğini ayrı bir demo veri dosyasıyla çalışan API’ye karşı çalıştırın. Betik soru, sınav ve oturum kayıtları oluşturur. Kontroller öğrenci ve eğitmen yetkilerini, adaptif soru geçişlerini, yinelenen cevapları, olay puanını ve sonuç akışını kapsar. Kendi API veya web adresinize karşı çalıştırmak için URL’yi ilk argüman olarak ekleyin. Süre dolumu kontrolünü de çalıştırmak için `SMOKE_DEADLINE=1` kullanın. Bu seçenek yaklaşık bir dakika ekler.

Örneğin aşağıdaki ilk komutu bir terminalde, ikinci komutu başka bir terminalde çalıştırın.

```bash
ASPNETCORE_URLS=http://127.0.0.1:5077 ExamStore__Path=/tmp/online-sinav-smoke/state.json dotnet run --project backend/Exam.Api
SMOKE_DEADLINE=1 node scripts/smoke.mjs http://127.0.0.1:5077
```

## Geliştirme önerileri

| Öncelik | Öneri | Doğrulama |
| --- | --- | --- |
| P0 | JSON saklama katmanını EF Core ve PostgreSQL’e taşı. Öğrenci ve sınav, oturum ve soru, oturum ve istek kimliği çiftlerine benzersiz kısıt ekle. | Eşzamanlı oturum ve cevap isteklerinde tek geçerli kayıt oluştuğunu doğrula. |
| P0 | ASP.NET Core Identity ile kullanıcı yönetimi, parola sıfırlama, giriş hız sınırı ve denetim geçmişi ekle. Ders katılımcısı, açılış zamanı ve kapanış zamanı tanımla. | Rol ve sahiplik matrisi için olumlu ve olumsuz erişim testleri çalıştır. |
| P1 | Sabit ve adaptif seçim için aynı cevap örüntülerini kullanan tekrarlanabilir simülasyon hazırla. Zorluk dizisini, konu kapsamasını ve soru tekrarını ölç. | Seçilen hipotezleri ve gözlenen kısıtları örneklemle birlikte bitirme raporuna yaz. |
| P1 | Risk olayları için ağırlık duyarlılığı analizi hazırla. Erişilebilirlik, arka plan sekmesi, bağlantı kopması ve aynı sınava birden fazla cihazdan bağlanma senaryolarını kapsa. | Normal davranışların ürettiği yanlış uyarıları ölç ve eşiği bu sonuçlarla değerlendir. |
| P1 | Sabit sınavda yeterli veriyle düzeltilmiş madde-toplam korelasyonunu ve örneklem büyüklüğünü göster. CSV/PDF dışa aktarımı ekle. | Küçük ve değişkenliği sıfır olan örneklemlerde hesaplamayı gizle. |
| P2 | SignalR ile oturum akışı, Docker Compose ile tekrarlanabilir ortam ve k6 ile 50, 100 ve 200 eşzamanlı kullanıcı senaryosu ekle. | Her yük seviyesinde p95 yanıt süresi ve hata oranını donanım ve veri seti bilgisiyle raporla. |

İlk pilot için en yararlı gösterge, yeniden bağlanma ve yinelenen istek sonrasında her soruya tek geçerli yanıt kaldığını gösteren uçtan uca bir senaryodur. Kurumsal denemeden önce gerçek kullanıcı kimliği yönetimi, sonuç erişim politikası, veri saklama süresi ve erişilebilirlik denetimi tamamlanmalıdır.

## Kaynaklar

- ASP.NET Core belgeleri. [Microsoft Learn](https://learn.microsoft.com/aspnet/core/)
- Oturum yönetimi için uygulama rehberi. [OWASP Session Management Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html)
- Wainer, H. (Ed.). (2000). *Computerized Adaptive Testing: A Primer*. Lawrence Erlbaum Associates.
- van der Linden, W. J. ve Glas, C. A. W. (Ed.). (2010). *Elements of Adaptive Testing*. Springer.
