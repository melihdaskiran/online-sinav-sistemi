# Online Sınav Sistemi

Öğrencilerin süreli çoktan seçmeli sınavlara katıldığı, eğitmenlerin soru bankası ve sınav oluşturup sonuçları inceleyebildiği bir bilgisayar mühendisliği bitirme projesi. Aynı uygulamada sabit ve adaptif sınavlar yürütülür. Tarayıcı olaylarından üretilen risk puanı eğitmenin inceleme sırasını belirlemesine yardımcı olur. Not, yalnızca sınav yanıtlarından hesaplanır.

## Neler çalışıyor?

| Rol | Kullanım |
| --- | --- |
| Yönetici | Kullanıcı oluşturur ve rolleri listeler. |
| Eğitmen | Konu ve zorluk düzeyiyle çoktan seçmeli soru ekler, konu kotalarıyla sabit veya adaptif sınav oluşturur, öğrenci atayıp katılım takvimini belirler, sınavı ve sonuçları ayrı adımlarda yayımlar. |
| Öğrenci | Atandığı sınavı katılım aralığında başlatır, oturuma döner, sınavı teslim eder ve yayımlanınca sonucunu görür. |

Her öğrenci sınav başına bir oturum açabilir. Öğrenciye tek seferde bir soru gösterilir. Süreyi sunucu doğrular. Kaydedilen cevaplar değiştirilemez. Öğrenci teslimi onayladığında veya süre bittiğinde sonuç hesaplanır.

## Kurulum

Gereksinimler [.NET 10 SDK](https://dotnet.microsoft.com/download/dotnet/10.0), [Node.js 22 veya 24 LTS](https://nodejs.org/), npm ve PostgreSQL 17. Yerel veritabanı için Docker Compose kullanabilirsiniz. Uygulama başladığında ilk yönetici dışında kullanıcı, soru veya sınav kaydı oluşturmaz.

### PostgreSQL

İlk kurulumda proje kökünde bir terminal açın. Sonraki başlatmalarda aynı Compose projesini ve aynı parolaları kullanın.

~~~bash
umask 077
export EXAM_DB_PASSWORD="$(openssl rand -hex 24)"
export EXAM_DB_SUPERUSER_PASSWORD="$(openssl rand -hex 24)"
docker compose -p online-sinav up -d --wait
export ConnectionStrings__ExamDatabase="Host=127.0.0.1;Port=55432;Database=exam;Username=exam;Password=$EXAM_DB_PASSWORD"
~~~

PostgreSQL, yerel 55432 portunu ve kalıcı `exam-db` volume’unu kullanır. Uygulama, ilk açılışta oluşturulan ayrı `exam` rolüyle bağlanır. Süper kullanıcı parolasını uygulama yapılandırmasına eklemeyin. Parolaları gizli yapılandırmada saklayın. Port değişirse `EXAM_DB_PORT` ile bağlantı dizesindeki portu birlikte değiştirin.

Mevcut bir PostgreSQL sunucusunda uygulamaya ayrılmış bir veritabanı ve EF Core göçlerini uygulayabilecek bir rol oluşturun. Uzak sunucularda doğrulanmış TLS bağlantısı kullanın. Önceki demo veritabanını ayrı bir arşiv olarak saklayabilirsiniz. Eski örnek hesaplar algılanırsa bu sürüm açılışı durdurur. Mevcut gerçek hesaplar ve sınav kayıtları PostgreSQL şema göçleriyle korunur.

### İlk yönetici ve API

E-posta ve ad değerlerini kendi hesabınıza göre girin. Parola 14–256 karakter arasında olmalıdır. İlk açılıştan sonra üç bootstrap değişkenini kaldırabilirsiniz. Ayarları tekrar vermek mevcut hesapları güncellemez.

~~~bash
export ExamBootstrap__Email='yonetici@kurumunuz.example'
export ExamBootstrap__Name='Sistem Yöneticisi'
read -rsp 'İlk yönetici parolası: ' ExamBootstrap__Password
printf '\n'
export ExamBootstrap__Password

mkdir -m 700 -p backend/Exam.Api/.keys
export ExamSecurity__DataProtectionKeyPath="$PWD/backend/Exam.Api/.keys"
export ExamSecurity__PublicOrigin=http://127.0.0.1:3000
export ExamSecurity__AllowInsecureHttp=true
ASPNETCORE_URLS=http://127.0.0.1:5000 dotnet run --project backend/Exam.Api
~~~

Yerel HTTP seçeneği yalnızca loopback web adreslerine izin verir. Üretimde `ExamSecurity__PublicOrigin` değerine kullanıcıların açtığı HTTPS adresini girin, HTTP seçeneğini kapalı tutun ve API'yi web katmanına özel ağda çalıştırın. Data Protection anahtar dizinini Git dışında, kalıcı ve yalnızca uygulama hesabına açık bir konumda saklayın. Çoklu API örneklerinde aynı anahtar dizinini kullanın. `GET /api/health` PostgreSQL bağlantısını kontrol eder.

### Web ve ilk kullanım

İkinci terminalde çalıştırın.

~~~bash
cd frontend
npm ci
npm run dev
~~~

[127.0.0.1:3000](http://127.0.0.1:3000) üzerinden ilk yöneticiyle giriş yapın. Yönetici panelinden eğitmen ve öğrenci hesaplarını oluşturun. Kullanıcılar ilk girişlerinden sonra parolalarını değiştirebilir. Eğitmen soru bankasını doldurur, sınavı oluşturur ve kayıtlı öğrencileri e-posta adresleriyle atar.

Web uygulaması `/api/*` isteklerini varsayılan olarak `http://127.0.0.1:5000` adresine iletir. Gerekirse derleme ve çalıştırma ortamında `BACKEND_URL` değerini ayarlayın. Web üretim derlemesi için `npm run build` ve `npm run start` komutlarını kullanın.

## Mimari

```mermaid
flowchart LR
    Browser["Öğrenci · Eğitmen · Yönetici"] --> Web["Next.js · TypeScript · Tailwind CSS"]
    Web -->|"Aynı kaynak üzerinden /api"| Api["ASP.NET Core 10 Minimal API"]
    Api --> Identity["Kimlik ve rol denetimi"]
    Api --> Exam["Soru bankası, sınav ve oturum"]
    Api --> Analysis["Adaptif seçim, risk ve raporlama"]
    Identity --> Store[("PostgreSQL · EF Core")]
    Exam --> Store
    Analysis --> Store
```

| Dizin | Sorumluluk |
| --- | --- |
| [backend/Exam.Api](backend/Exam.Api) | HTTP uç noktaları, sunucu tarafı sınav kuralları, veri erişimi ve hesaplama mantığı |
| [frontend](frontend) | Türkçe paneller, sınav ekranı, geri sayım, tarayıcı olayları ve rapor görünümleri |
| [scripts](scripts) | Çalışan API’yi gerçek HTTP istekleriyle doğrulayan senaryolar |

Parolalar ASP.NET Core Identity parola özetleyicisiyle saklanır. Kimlik doğrulama çerezi `HttpOnly`, `SameSite=Strict` ve HTTPS üzerinde `Secure` olarak ayarlanır. Çerezdeki oturum PostgreSQL’de doğrulanır. Çıkış ilgili oturumu, parola değişikliği hesabın tüm oturumlarını iptal eder. Giriş denemeleri API örneği başına kaynak ve hesap bazında sınırlandırılır. Durum değiştiren isteklerde `X-Exam-Request: 1` başlığı ve tarayıcıdan gelen `Origin` adresinin yapılandırmayla eşleşmesi gerekir.

Sunucu her istekte rolü ve ilgili kayıt sahipliğini denetler. Eğitmenler kendi sınavlarını ve raporlarını yönetir. Öğrenciler kendi atamalarını, oturumlarını ve yayımlanan sonuçlarını görür. Öğrenciye soru metni, konu ve şıklar gönderilir. Soru güçlüğü ve cevap anahtarı eğitmen sorgularında kullanılır.

EF Core oturum başına soru ve istek kimliği tekilliğini, aynı öğrenci ve sınav için tek oturum kuralını veritabanı kısıtlarıyla uygular. Cevaplar, seçilen sorular ve risk olayları ayrı tablolarda saklanır. Sınav oluşturulurken seçilen soru havuzu ve konu kotaları sınav kaydında JSONB olarak korunur. API örnekleri veritabanı işlemlerini PostgreSQL danışma kilidiyle sıraya alır. Bu modelin eşzamanlı yük sınırı k6 ölçümleriyle belirlenebilir.

## Sınav kuralları

### Atama, takvim ve sonuç yayını

1. Eğitmen kendi sınavını taslak olarak oluşturur. Açılış ve kapanış zamanlarını Türkiye saatiyle yazar, mevcut öğrenci hesaplarının e-posta adreslerini ekler. Sınav başına 1–100 öğrenci atanabilir.
2. Sınav yayımlandığında sadece atanmış öğrencilerin listesinde görünür. Açılış anı katılıma dâhildir. Kapanış anından itibaren yeni oturum açılamaz. Atama ve takvim, oturum açılmamış taslaklarda düzenlenebilir.
3. Oturumun sonu, öğrencinin başladığı andan itibaren verilen süre ile sınavın genel kapanışından erken olanıdır. Sayfa yenileme veya yeniden giriş bu süreyi uzatmaz.
4. Eğitmen raporu teslimler geldikçe inceleyebilir. Öğrenci teslim durumunu görür. Puan ve doğru sayısı genel kapanıştan sonra eğitmen sonuçları yayımladığında görünür.

Önceki sürümde atama ve takvim olmadan yayımlanmış sınavların şema geçişinde yayın durumu taslağa alınır. Soru, cevap ve oturum kayıtları korunur. Önceden oluşturulmuş oturumu bulunan öğrenci, kendi kaydına erişebilir. Eski oturumların tümü kapandığında eğitmen sonuçlarını yeniden yayımlayabilir.

### Oturum, süre ve cevap kaydı

API, sınavın genel kapanışını da dikkate alarak sunucu saatiyle oturum bitişini belirler. Arayüzdeki sayaç bu zamanın görsel karşılığıdır. Yeniden bağlanan öğrenci aynı oturuma döner. Her cevap bir istek kimliği taşır. Aynı isteğin tekrarı ikinci bir cevap üretmez. Soru kimliği oturumun o anki sorusuyla eşleşmelidir. Sınavın ham puanı, doğru cevap sayısının toplam soru sayısına oranının 100 ile çarpılmasıyla hesaplanır. Boş kalan sorular sıfır puan getirir.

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
| `POST /auth/password` | Oturum | Parolayı değiştir ve hesabın aktif oturumlarını kapat |
| `GET /users` · `POST /users` | Yönetici | Kullanıcıları listele veya yeni hesap oluştur |
| `GET /questions` · `POST /questions` | Eğitmen | Soru havuzunu gör ve soru ekle |
| `GET /exams` | Yönetici, eğitmen ve öğrenci | Role göre sınavları listele |
| `POST /exams` · `PATCH /exams/{id}/publication` | Eğitmen | Sınav oluştur veya yayın durumunu değiştir |
| `PATCH /exams/{id}/access` | Eğitmen | Kendi taslağının öğrenci atamasını ve takvimini güncelle |
| `PATCH /exams/{id}/results-publication` | Eğitmen | Kapanmış sınavın sonuçlarını yayımla |
| `POST /exams/{id}/sessions` · `GET /sessions/{id}` | Öğrenci | Oturum başlat, sürdür veya getir |
| `POST /sessions/{id}/answers` | Öğrenci | Geçerli sorunun cevabını kaydet |
| `POST /sessions/{id}/submit` | Öğrenci | Sınavı teslim et |
| `POST /sessions/{id}/events` | Öğrenci | Tarayıcı olayı kaydet |
| `GET /results` | Öğrenci | Kendi sonuçlarını listele |
| `GET /exams/{id}/report` · `PATCH /sessions/{id}/review` | Eğitmen | Kendi sınavının raporunu gör ve oturum inceleme durumunu güncelle |

## Doğrulama

~~~bash
dotnet build backend/Exam.Api
npm --prefix frontend ci
npm --prefix frontend run build
dotnet list backend/Exam.Api package --vulnerable --include-transitive
npm --prefix frontend audit
~~~

Entegrasyon betiğini yalıtılmış bir test veritabanına karşı çalıştırın. Betik geçici parolalar üretir ve gerçek HTTP uç noktalarından hesap, soru ve sınav kayıtları oluşturur. İlk test yöneticisini aynı bootstrap ayarlarıyla kurduktan sonra aşağıdaki komutları kullanın.

~~~bash
export SMOKE_ADMIN_EMAIL='test-yonetici@kurumunuz.example'
read -rsp 'Test yöneticisi parolası: ' SMOKE_ADMIN_PASSWORD
printf '\n'
export SMOKE_ADMIN_PASSWORD
SMOKE_FRESH_DB=1 SMOKE_DEADLINE=1 node scripts/smoke.mjs http://127.0.0.1:5077
~~~

`SMOKE_FRESH_DB=1` boş başlangıçta sadece ilk yöneticinin bulunduğunu doğrular. Dolu test veritabanında bu seçeneği kaldırın. `SMOKE_DEADLINE=1` bir dakikalık gerçek süre dolumu testini çalıştırır. Temel akış, atama ve sonuç yayını için kısa bir katılım penceresini de bekler. Aynı test veritabanına bağlanan ikinci bir API örneği varsa `SMOKE_PEER_URL=http://127.0.0.1:5078` ekleyerek süreçler arası oturum, cevap ve risk olayı yarışlarını doğrulayabilirsiniz.

## Geliştirme önerileri

| Öncelik | Öneri | Doğrulama |
| --- | --- | --- |
| P0 | Hesap kapatma, parola kurtarma ve yönetici işlemleri için denetim geçmişi ekle. Öğrencileri ders ve gruplara göre yönetebilmek için grup ataması ekle. | Rol ve sahiplik matrisi için olumlu ve olumsuz erişim testleri çalıştır. |
| P1 | Sabit ve adaptif seçim için aynı cevap örüntülerini kullanan tekrarlanabilir simülasyon hazırla. Zorluk dizisini, konu kapsamasını ve soru tekrarını ölç. | Seçilen hipotezleri ve gözlenen kısıtları örneklemle birlikte bitirme raporuna yaz. |
| P1 | Risk olayları için ağırlık duyarlılığı analizi hazırla. Erişilebilirlik, arka plan sekmesi, bağlantı kopması ve aynı sınava birden fazla cihazdan bağlanma senaryolarını kapsa. | Normal davranışların ürettiği yanlış uyarıları ölç ve eşiği bu sonuçlarla değerlendir. |
| P1 | Sabit sınavda yeterli veriyle düzeltilmiş madde-toplam korelasyonunu ve örneklem büyüklüğünü göster. CSV/PDF dışa aktarımı ekle. | Küçük ve değişkenliği sıfır olan örneklemlerde hesaplamayı gizle. |
| P2 | SignalR ile oturum akışı ve k6 ile 50, 100 ve 200 eşzamanlı kullanıcı senaryosu ekle. | Her yük seviyesinde p95 yanıt süresi ve hata oranını donanım ve veri seti bilgisiyle raporla. |

İlk pilot için en yararlı gösterge, yeniden bağlanma ve yinelenen istek sonrasında her soruya tek geçerli yanıt kaldığını gösteren uçtan uca bir senaryodur. Kurumsal denemeden önce gerçek kullanıcı kimliği yönetimi, sonuç erişim politikası, veri saklama süresi ve erişilebilirlik denetimi tamamlanmalıdır.

## Kaynaklar

- ASP.NET Core belgeleri. [Microsoft Learn](https://learn.microsoft.com/aspnet/core/)
- Oturum yönetimi için uygulama rehberi. [OWASP Session Management Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html)
- Wainer, H. (Ed.). (2000). *Computerized Adaptive Testing: A Primer*. Lawrence Erlbaum Associates.
- van der Linden, W. J. ve Glas, C. A. W. (Ed.). (2010). *Elements of Adaptive Testing*. Springer.
