# Online Sınav Sistemi

Öğrencilerin süreli çoktan seçmeli sınavlara katıldığı, eğitmenlerin soru bankası ve sınav oluşturup sonuçları inceleyebildiği bir bilgisayar mühendisliği bitirme projesi. Aynı uygulamada sabit ve adaptif sınavlar yürütülür. Tarayıcı ve sunucu olaylarından üretilen risk puanı eğitmenin inceleme sırasını belirlemesine yardımcı olur. Not, yalnızca sınav yanıtlarından hesaplanır.

[Kurulum](#kurulum) · [Demo akışı](#demo-akışı) · [Yapay zekâ ile soru üretimi](docs/yapay-zeka.md) · [Teknik değerlendirme](docs/bitirme-projesi-degerlendirme.md)

## Demo akışı

1. Eğitmen sınavı planlar. Öğrencileri arayarak, gruptan seçerek veya e-posta listesiyle atar.
2. Öğrenci adaptif sınavı başlatır. Sonraki sorunun zorluğu önceki cevaba göre değişir. Son cevap kaydedilince sınav otomatik teslim edilir.
3. Eğitmen risk puanını ve zaman damgalı olayları inceler. Puan dağılımını ve soru istatistiklerini açıp raporu PDF veya CSV olarak indirir.
4. Katılım süresi dolunca eğitmen sonuçları yayımlar. Öğrenci **Sonuçlarım** ekranında bir sınav seçerek hangi konularda zorlandığını inceler.
5. Eğitmen, yeterli katılım olan sabit bir sınavda **Raporlar → Soru istatistikleri** bölümünü açar. İnceleme önerilen soruların gerekçelerine bakar.

| Öğrenci atama | Adaptif sınav | Oturum inceleme |
| --- | --- | --- |
| <a href="docs/screenshots/ogrenci-atama.jpg"><img src="docs/screenshots/ogrenci-atama.jpg" alt="Sınava öğrenci arama ve seçme paneli" height="224"></a> | <a href="docs/screenshots/adaptif-sinav.jpg"><img src="docs/screenshots/adaptif-sinav.jpg" alt="Adaptif sınavda soru, cevap seçenekleri ve süre" height="224"></a> | <a href="docs/screenshots/risk-inceleme.jpg"><img src="docs/screenshots/risk-inceleme.jpg" alt="Eğitmen panelinde risk puanı ve zaman damgalı olay" height="224"></a> |

Görseller ayrı bir PostgreSQL test veritabanında oluşturulan hesaplarla alınmıştır.

### Görünüm ve gezinme

Giriş ekranında ve tüm panellerin üst çubuğunda üç tema seçeneği bulunur. **Sistem** cihazın görünümünü izler. **Açık** ve **Koyu** seçimleri tarayıcıda saklanır ve aynı siteye açık diğer sekmelere yansır. Tarayıcı yerel depolamayı engelliyorsa seçim sayfa yenilenene kadar geçerli kalır.

Masaüstünde sol menü daraltılabilir. Telefonda bölümler üstte listelenir. Öğrenci paneli devam eden sınavı ilk sıraya alır. Soru uzunsa süre ve ilerleme kaydırma sırasında üstte kalır. **Sınavı bitir…** erken teslim için ayrı bir onay açar ve kaç sorunun boş sayılacağını gösterir.

## Neler çalışıyor?

| Rol | Kullanım |
| --- | --- |
| Yönetici | Kullanıcı oluşturur, hesabı devre dışı bırakır veya etkinleştirir, parola kurtarma kodu üretir ve işlem geçmişini inceler. |
| Eğitmen | Dersleri ve konuları yönetir, soru bankasındaki soruları düzenler veya arşivler, konu kotalarıyla sabit veya adaptif sınav oluşturur, öğrenci grupları oluşturur, katılım takvimini belirler, sınavı ve sonuçları ayrı adımlarda yayımlar. |
| Öğrenci | Atandığı sınavı katılım aralığında başlatır, oturuma döner, sınavı teslim eder. Sonuçlar yayımlandıktan sonra puanlarını karşılaştırır ve konu bazında doğru, yanlış ve boş sayılarını inceler. |

Her öğrenci sınav başına bir oturum açabilir. Öğrenciye tek seferde bir soru gösterilir. Süreyi sunucu doğrular. Kaydedilen cevaplar değiştirilemez. Son cevap kaydedildiğinde oturum otomatik teslim edilir. Öğrenci erken teslimi de onaylayabilir. Süre dolduğunda sunucu oturumu kapatır.

## Kurulum

Uygulama Docker Compose v2.24.4 veya daha yenisiyle birlikte başlatılabilir. Servisleri doğrudan çalıştırmak için [.NET 10 SDK](https://dotnet.microsoft.com/download/dotnet/10.0), [Node.js 22 veya 24 LTS](https://nodejs.org/), npm ve PostgreSQL 17 gerekir. Uygulama ilk başlatmada yalnızca yönetici hesabını oluşturur.

### Uygulamayı Docker Compose ile başlatma

`compose.app.yaml`, PostgreSQL yapılandırmasına API ve web servislerini ekler. Aşağıdaki örnek ayrı bir `online-sinav-stack` Compose projesi başlatır. Sonraki çalıştırmalarda aynı proje adını ve veritabanı parolalarını kullanın.

~~~bash
umask 077
export EXAM_DB_PASSWORD="$(openssl rand -hex 24)"
export EXAM_DB_SUPERUSER_PASSWORD="$(openssl rand -hex 24)"
export ExamBootstrap__Email='yonetici@kurumunuz.example'
export ExamBootstrap__Name='Sistem Yöneticisi'
read -rsp 'İlk yönetici parolası: ' ExamBootstrap__Password
printf '\n'
export ExamBootstrap__Password
docker compose -p online-sinav-stack -f compose.yaml -f compose.app.yaml up -d --build --wait
curl --fail http://127.0.0.1:3000/api/health
~~~

[127.0.0.1:3000](http://127.0.0.1:3000) üzerinden ilk yöneticiyle giriş yapın. Yalnızca web portu yerel makineye açılır. API ve veritabanı, konteynerler arasındaki bağlantıyı kullanır. PostgreSQL verisi `exam-db`, giriş çerezlerinin şifreleme anahtarları `exam-keys` adlı kalıcı volume’da saklanır. İlk açılıştan sonra bootstrap değişkenlerini kaldırabilirsiniz. `docker compose -p online-sinav-stack -f compose.yaml -f compose.app.yaml down` servisleri durdurur ve volume’ları korur.

Yerel portu `EXAM_WEB_PORT` ile değiştirebilirsiniz. Kullanıcıların eriştiği bir HTTPS adresi için `EXAM_PUBLIC_ORIGIN` değerini o adrese, `EXAM_ALLOW_LOCAL_HTTP` değerini `false` olarak ayarlayın. HTTPS ters vekili web portuna yönlendirilir. Veritabanı parolalarını ve başlangıç bilgilerini gizli yapılandırmada saklayın.

### Aynı sunucuda Caddy ile HTTPS

Uygulama süreçleri aynı Linux sunucusunda çalışıyorsa [Caddy yapılandırması](deploy/Caddyfile), `/api` isteklerini doğrudan API’ye ve diğer istekleri Next.js’e iletir. Caddy, giriş sınırı için istemci adresini TCP bağlantısından alır ve `X-Exam-Client-IP` başlığını bu değerle yazar.

1. API ve Next.js’i yalnızca loopback üzerinde çalıştırın. Varsayılan portlar sırasıyla 5000 ve 3000’dir. Dış erişimi Caddy üzerinden sağlayın. Bu düzende Caddy, istemcilerin doğrudan bağlandığı ağ sınırıdır.
2. API sürecinde `ExamSecurity__PublicOrigin` değerini kullanıcıların açacağı HTTPS adresine, `ExamSecurity__AllowInsecureHttp` değerini `false` ve `ExamSecurity__TrustedClientProxy` değerini `127.0.0.1` olarak ayarlayın.
3. Caddy sürecinde aynı HTTPS adresini `EXAM_PUBLIC_ORIGIN` olarak tanımlayın. `EXAM_EDGE_BIND` değerini istemcileri kabul eden ağ arayüzüne ayarlayın. Varsayılan değer `127.0.0.1`’dir. Gerekirse `EXAM_API_PORT` ve `EXAM_UI_PORT` değerlerini değiştirin. Yapılandırmayı `caddy validate --config deploy/Caddyfile --adapter caddyfile` ile kontrol edin, ardından `caddy run --config deploy/Caddyfile --adapter caddyfile` ile başlatın.

Özel istemci adresi başlığı yalnızca yapılandırılan loopback eşinden kabul edilir. `ExamSecurity__TrustedClientProxy` ayarsızken API, bağlantının kendi adresini kullanır. Normal Next.js yönlendirmesinde bu ayarı boş bırakın. Caddy’nin önünde başka bir ağ vekili varsa, giriş sınırı Caddy’nin gördüğü bağlantı adresine uygulanır. Aynı ağ çıkışını paylaşan istemciler de aynı kaynak sınırını paylaşır. Hesap ve kaynak başına mevcut giriş sınırları korunur. HTTP 429 yanıtında sunucunun ilettiği bekleme süresi giriş ekranında geri sayar. Parola temizlenir ve otomatik gönderilmez. Ortak ağ çıkışı kullanan büyük sınıflarda öğrenciler önceden oturum açabilir. Katılım penceresi açılmadan sınav başlatılamaz.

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

[127.0.0.1:3000](http://127.0.0.1:3000) üzerinden ilk yöneticiyle giriş yapın. Yönetici panelinden eğitmen ve öğrenci hesaplarını oluşturun. Kullanıcılar ilk girişlerinden sonra parolalarını değiştirebilir. Eğitmen soru bankasını doldurur, sınavı oluşturur ve kayıtlı öğrencileri e-posta adresleriyle ya da kendi öğrenci grupları üzerinden atar.

Web uygulaması `/api/*` isteklerini varsayılan olarak `http://127.0.0.1:5000` adresine iletir. Gerekirse derleme ve çalıştırma ortamında `BACKEND_URL` değerini ayarlayın. Web üretim derlemesi için `npm run build` ve `npm run start` komutlarını kullanın.

### Kurum, dönem ve ortak sınıf listeleri

**Yönetici → Kurumlar** ekranında **Kurum ve dönem ekle** ile okulu ve dönemi kaydedin. Aynı adlı sınıflar farklı okul ve dönemlerde ayrı tutulur. Eğitmen profiline daha önce yazılmış kurumlar öneri olarak gelir. Eski sınav ya da özel gruplardan otomatik sınıf üyeliği oluşturulmaz.

1. **Toplu liste ekle** ile Excel’den yapıştırın veya bir `.xlsx` dosyası yükleyin (en fazla 1 MB, ilk sayfa, başlık hariç 100 satır). Formül yerine değer kullanın. **Excel başlıklarını kopyala** ile örnek sütunları alın.
2. Öğrenci listesinde **Ad soyad | E-posta | Sınıf | İlk parola** kullanın. Ortak sınıf seçtiyseniz sınıf sütununu atlayabilirsiniz. Mevcut etkin öğrenci için e-posta yeterlidir. Kayıtlı hesabın adı ve parolası değişmez. Yeni öğrencilerde ad soyad ve 14–256 karakterlik ilk parola gerekir. Yeni sınıflar öğrenci aktarımıyla da açılabilir.
3. Eğitmen listesinin sütunları **E-posta | Ders | Sınıf** şeklindedir. Eğitmen hesabı etkin olmalı ve sınıf seçilen dönemde bulunmalıdır. Elle atama için **Eğitmen bağla** üzerinden birden fazla sınıf seçilebilir. Yeni bağlantıya tüm sınıfı ekleyebilir, seçili öğrencilerle başlayabilir veya boş listeyi daha sonra doldurabilirsiniz.
4. **Listeyi önizle** ile hatalı satırları düzeltin ve **Listeyi kaydet** ile doğrulanan listeyi tek işlemde kaydedin. Aynı üyelikler, tekrarlar ve mevcut ders bağlantıları atlanır. Listede bulunmayan önceki üyeler korunur.
5. **Sınıflar** ve **Eğitmenler** görünümlerinden ders bazında **Öğrencileri seç** ile katılımı güncelleyin. Tüm sınıfa bağlı ders yeni üyeleri otomatik alır. Seçili listeye sonradan gelen öğrenciler ayrıca eklenir. Kurum ve dönem sayacında ortak öğrenciler yalnızca bir kez sayılır.

Eğitmen, **Öğrenci grupları** ekranından yönetimce bağlanmış ders listesini salt okunur olarak görür. Sınava öğrenci seçerken sınıf listesini de kullanabilir. Seçilen kişiler kayıt anında tekilleştirilir. Sınıftan çıkarma, ders bağlantısını kaldırma ve yeni üyelikler önceden kaydedilmiş sınav atamalarını veya geçmiş notları değiştirmez. Özel gruplar bağımsız çalışmaya devam eder.

### Hesap yönetimi ve parola kurtarma

Yönetici **Kullanıcılar** ekranında eğitmenin **Bağlantıları görüntüle** düğmesinden ders bağlantıları, özel grup üyelikleri ve sınav atamalarından gelen öğrencileri görür. Aynı pencereden eğitmenin kurum adlarını yönetebilir. Kurumlar kullanıcı bilgisi olarak saklanır.

**Toplu öğrenci ekle** formuna Excel’den **Ad soyad**, **E-posta** ve **Parola** sırasıyla en fazla 100 öğrenci satırı yapıştırılabilir. Önizlemede satırlar düzenlenebilir. Geçersiz satır veya kayıtlı e-posta varsa bütün liste düzeltilmek üzere geri çevrilir.

Yönetici panelinde diğer hesapları devre dışı bırakabilir ve yeniden etkinleştirebilirsiniz. Hesap kapatma, açık giriş oturumlarını ve önceki kurtarma kodunu iptal eder. Sınav kayıtları korunur. Yönetici kendi hesabını devre dışı bırakamaz.

Parolasını unutan öğrenci veya eğitmen için **Kurtarma kodu** işlemini kullanın. Kodu yalnızca doğrulanmış hesap sahibine güvenli bir kanaldan iletin. Kod 15 dakika geçerlidir, tek kullanımlıktır ve veritabanında özeti saklanır. Yeni kod üretildiğinde önceki kod geçersiz olur. Hesap sahibi giriş ekranındaki **Parolayı kurtar** formuna e-posta, kod ve yeni parolasını girer. Kurtarma tamamlandığında hesabın açık oturumları kapatılır. Yönetici son 100 hesap işlemini **İşlem geçmişi** ekranında görebilir.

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

EF Core oturum başına soru ve istek kimliği tekilliğini, aynı öğrenci ve sınav için tek oturum kuralını veritabanı kısıtlarıyla uygular. Cevaplar, seçilen sorular ve risk olayları ayrı tablolarda saklanır. Sınav oluşturulurken seçilen soru havuzu ve konu kotaları sınav kaydında JSONB olarak korunur. Sınav başlatma, cevap kaydetme ve teslim sorguları yalnızca ilgili sınav ve öğrenci oturumunu yükler. Risk olayı kaydı ve eğitmen raporu, oturumun olay geçmişini kullanır. Öğrencinin sınav listesi için atamalar, sınav özetleri ve oturum durumları yeterlidir.

Öğrenci işlemleri PostgreSQL’de ortak bir danışma kilidi altında öğrenciye özel işlem kilidi alır. Aynı öğrencinin oturum açma, cevap, teslim, risk ve etkinlik işlemleri iki ayrı API örneğine ulaşsa da sırayla işlenir. Farklı öğrenciler eşzamanlı işlenebilir. Eğitmen raporu, sınav yayını ve hesap durumunu değiştiren işlemler ortak kilidi tek başlarına alır. Sunucu süreyi işlem kilitlerini aldıktan sonra değerlendirir. Her API örneği bağlantı havuzunda pay bırakmak için eşzamanlı öğrenci işlemlerini havuz boyutunun yaklaşık yarısıyla ve en fazla sekizle sınırlar.

Giriş, parola doğrulamasından sonra ilgili kullanıcı satırını kilitleyerek güncel parolayı ve hesabın etkinliğini yeniden denetler. Parola değişikliği ve hesap kapatma, aynı kullanıcı satırını güncelledikten sonra giriş oturumlarını iptal eder. Böylece eşzamanlı bir giriş hesabı kapatılmış veya parolası değiştirilmiş bir kullanıcının önceki kimlik bilgileriyle geçerli oturum bırakamaz. Süresi dolan giriş kayıtları başlangıçta ve saatte bir temizlenir.

## Sınav kuralları

### Dersler, konular ve soru bankası

Eğitmen **Dersler ve konular** ekranından kendi derslerini ve her dersin konularını oluşturur veya yeniden adlandırır. Aynı konu adı farklı derslerde kullanılabilir. Sınav oluşturulurken arayüz ders ve konu adını birlikte gösterir ve kotayı konu kimliğiyle kaydeder.

**Soru bankası** ekranından bir sorunun metni, şıkları, doğru cevabı, zorluğu ve konusu düzenlenebilir. Arşivlenen soru yeni sınavların havuzuna alınmaz. Geri yükleme soruyu yeni sınavlarda tekrar kullanılabilir hâle getirir. Sınav kaydedildiğinde soru metni, şıkları, doğru cevabı ve konu etiketi sınav kaydına kopyalanır. Soru bankasındaki sonraki değişiklikler daha önce kaydedilmiş taslakların, yayımlanmış sınavların ve geçmiş cevapların içeriğini değiştirmez.

Şema geçişi mevcut soru kayıtlarını her eğitmenin kendi **Genel** dersinde konulara bağlar. Geçmiş sınav ve oturum verileri korunur. API istemcileri yeni sınav ve sorularda `topicId` gönderebilir. Eski istemcilerin gönderdiği `topic` metni eğitmenin **Genel** dersindeki konular için desteklenir.

### Atama, takvim ve sonuç yayını

1. Eğitmen kendi sınavını taslak olarak oluşturur. Açılış ve kapanış zamanlarını Türkiye saatiyle yazar, mevcut öğrenci hesaplarının e-posta adreslerini ve kullandığı öğrenci gruplarını seçer. API bu üyeleri birleştirir ve sınav başına 1–200 etkin öğrenci atar. Bir grup en fazla 100 öğrenciden oluşur. Grup üyeliğinin sonraki değişiklikleri kaydedilmiş sınav atamasını etkilemez.
2. Sınav yayımlandığında sadece atanmış öğrencilerin listesinde görünür. Açılış anı katılıma dâhildir. Kapanış anından itibaren yeni oturum açılamaz. Atama ve takvim, oturum açılmamış taslaklarda düzenlenebilir.
3. Oturumun sonu, öğrencinin başladığı andan itibaren verilen süre ile sınavın genel kapanışından erken olanıdır. Sayfa yenileme veya yeniden giriş bu süreyi uzatmaz.
4. Eğitmen raporu teslimler geldikçe inceleyebilir. Öğrenci teslim durumunu görür. Puan ve doğru sayısı genel kapanıştan sonra eğitmen sonuçları yayımladığında görünür.

**Oturum inceleme** ekranında eğitmen öğrencileri oturum durumuna göre filtreleyebilir. **Teslim edildi** filtresi teslim edenleri, **Süre doldu** filtresi süre sonunda kapananları gösterir. Sınav sahibi, devam eden bir öğrenci oturumunu onay vererek iptal edebilir. İptal edilen oturum yeniden açılamaz ve puan istatistiklerine katılmaz. Katılım penceresi kapandığında tüm oturumlar iptal edilmiş olsa da sonuç yayını tamamlanabilir.

Eğitmen incelemeyi tamamlarken **İşlem gerekmiyor**, **Teknik sorun** veya **Ek inceleme gerekli** sonucunu ve kısa bir gerekçe kaydeder. İnceleme sonucu filtrelenebilir, düzenlenebilir veya yeniden açılabilir. Gerekçe yalnızca sınav sahibinin oturum inceleme ekranında görünür. İnceleme kararı sınav puanını değiştirmez.

Önceki sürümde atama ve takvim olmadan yayımlanmış sınavların şema geçişinde yayın durumu taslağa alınır. Soru, cevap ve oturum kayıtları korunur. Önceden oluşturulmuş oturumu bulunan öğrenci, kendi kaydına erişebilir. Eski oturumların tümü kapandığında eğitmen sonuçlarını yeniden yayımlayabilir.

### Oturum, süre ve cevap kaydı

**Sınava gir** ve **Sınava devam et** düğmeleri tarayıcıdan tam ekran ister. Tarayıcı isteği reddederse öğrenci sınava devam edebilir veya sınav içindeki **Tam ekran** düğmesini kullanabilir.

API, sınavın genel kapanışını da dikkate alarak sunucu saatiyle oturum bitişini belirler. Arayüzdeki sayaç bu zamanın görsel karşılığıdır. Yeniden bağlanan öğrenci aynı oturuma döner. Her cevap bir istek kimliği taşır. Aynı isteğin tekrarı ikinci bir cevap üretmez. Soru kimliği oturumun o anki sorusuyla eşleşmelidir. Sınavın ham puanı, doğru cevap sayısının toplam soru sayısına oranının 100 ile çarpılmasıyla hesaplanır. Boş kalan sorular sıfır puan getirir.

Öğrenci şık seçtiğinde seçim, o sorunun cevap taslağı olarak PostgreSQL’e otomatik kaydedilir. Kaydedilen taslak sayfa yenilendiğinde veya öğrenci yeniden giriş yaptığında geri gelir. Öğrenci **Kaydet ve ilerle** veya son soruda **Kaydet ve teslim et** düğmesine basana kadar şıkkını değiştirebilir. Kesinleşen cevap puanlamaya katılır ve adaptif sınavda sonraki sorunun seçimini belirler. Son cevabın kaydı ve oturumun kapanması aynı veritabanı işleminde tamamlanır. Erken teslim veya süre dolumu onaylanmamış taslağı temizler ve ilgili soru boş sayılır.

Yeni bir taslak için `expectedVersion: 0` gönderilir. API başarılı kayıtta `answerDraft` alanı içinde soru kimliğini, seçeneği ve sürümü döndürür. Aynı şıkkın tekrar gönderilmesi yeni bir sürüm oluşturmaz. Eski sürümle farklı şıkkı yazma isteğine HTTP 409 döner. Onay için `POST /sessions/{id}/answers` çağrısında taslağın son sürümü `expectedVersion` olarak ve aynı şık gönderilir. Sürüm veya şık değişmişse sunucu HTTP 409 döndürür. Arayüz güncel seçimi gösterir ve yeniden onay ister. Henüz taslak yoksa doğrudan cevap gönderen istemciler sürümü boş bırakabilir. Kabul edilmiş bir isteğin aynı kimlik ve içerikle tekrarı, taslak silinmiş olsa da mevcut oturumu döndürür.

**Bağlantı kesilirse** süre işlemeye devam eder. Sekme açıksa bağlantı geldiğinde taslak kaydı yeniden denenir. Geçici ağ hatalarında 1, 2 ve 4 saniye arayla üç deneme yapılır. Sekmeyi kapattıysan bağlantı geri geldiğinde aynı tarayıcı profilinde aynı hesapla **Sınava devam et** düğmesine bas. Süre dolmadıysa ve soru ile taslak sürümü hâlâ eşleşiyorsa son seçimin sunucuya taslak olarak gönderilir. Sunucuda daha yeni bir taslak varsa ekranda o seçim görünür. Her iki durumda da **yanıtı kendin onaylamalısın**.

Tarayıcı gönderimi doğrulanmamış seçim için öğrenci ve oturum kimliğine göre ayrılmış bir `localStorage` kaydı tutar. Kayıtta soru kimliği, tamamlanan soru sayısı, şık indeksi, beklenen sürüm ve son süre yer alır. Bu bilgiler aynı tarayıcı profilini kullanan kişilerce okunabilir. Kayıt sunucu doğrulamasından sonra, oturumun kapandığı öğrenildiğinde veya hesaptan çıkışta temizlenir. Süresi dolmuş kayıtlar açık sınavda süre kontrolünde veya uygulamanın sonraki açılışında silinir. Tarayıcı depolamayı engellerse seçim yalnızca açık sekmenin belleğinde bekler. Bu durumda sekmeyi kapatmadan bağlantının gelmesini bekle. Çevrimdışıyken yeni bir sınav açılamaz veya yanıt kesinleştirilemez.

### Sabit ve adaptif soru seçimi

- Sabit sınavda soru dizisi sınavın konu kotalarıyla belirlenir. Öğrencinin bir önceki cevabı sırayı değiştirmez.
- Adaptif sınavın ilk hedefi orta güçlüktür. Doğru cevap, gösterilen son sorunun zorluğunu bir basamak artırır. Yanlış cevap bir basamak azaltır. Hedef kolay ve zor sınırları içinde kalır.
- Konu kotaları dönüşümlü kullanılır ve yalnızca daha önce gösterilmemiş sorular seçilir. Hedef zorlukta soru kalmadığında en yakın zorluk, eşit uzaklıkta daha kolay soru seçilir.
- Soru havuzu seçilen konu kotalarını karşılamalıdır. Öğrencilere farklı zorlukta sorular gelebileceği için adaptif ham puanlar eşdeğer yeterlilik ölçümü olarak yorumlanmamalıdır.

**Oturum inceleme** ekranında tamamlanan bir adaptif sınavı açın. **Adaptif soru seçimi** her adımda konuyu, hedeflenen ve seçilen düzeyi, cevap durumunu gösterir. Hedef düzey tükenirse alternatif seçimin nedeni de görünür. Bu hesap sınav oluşturulurken kopyalanan havuzu ve öğrencinin gördüğü gerçek sırayı kullanır.

### Risk puanı

`risk = min(100, toplam(ağırlık × olay sayısı))`

| Olay | Ağırlık |
| --- | ---: |
| Sınav sekmesinin gizlenmesi | 5 |
| Tam ekrandan çıkış | 10 |
| Bağlantının yeniden kurulması | 0 |
| Aynı sınavda iki etkin giriş oturumu | 15 |

Eğitmen **Risk hesabı** bölümünde her olayın tekrar sayısını, ağırlığını ve puana katkısını görebilir. Puan 100 ile sınırlandırıldığında sınır öncesi toplam da gösterilir. Olaylar sunucunun zaman damgasıyla saklanır. Aynı olay kimliği ikinci kez sayılmaz. Tarayıcı çevrimdışıyken olay iletimi kesilebilir. Pencere yönetimi ve erişilebilirlik koşulları da sinyalleri etkileyebilir. Eğitmen olayları bağlamıyla değerlendirir. Notlandırma ve risk incelemesi birbirinden bağımsızdır.

Öğrenci ekranı aktif sınavda düzenli bir etkinlik isteği gönderir. Sunucu aynı sınav oturumunda 30 saniye içinde farklı ve hâlâ geçerli iki giriş oturumundan etkinlik görürse en fazla bir olay kaydeder. Aynı hesaba ait ikinci tarayıcı veya cihaz bu sinyali üretebilir. Sunucu cihaz kimliği ya da konum bilgisi toplamaz. Olay değerlendirme içindir ve sınav puanını değiştirmez.

#### Yanlış uyarı analizi

Birim testi altı normal kullanım ve dört inceleme beklenen senaryoyu önceden etiketleyip uygulamanın rapor hesaplayıcısından geçirdi. Normal senaryolar arasında bağlantının geri gelmesi, erişilebilirlik aracıyla odak değişikliği, sistem bildirimi ve öğrencinin kendi cihazları arasında geçişi yer aldı.

| Deneysel inceleme eşiği | Sekme gizleme ağırlığı | Normal senaryolarda uyarı | İnceleme beklenen senaryolarda uyarı |
| ---: | ---: | ---: | ---: |
| 15 | 5 | 3 / 6 | 4 / 4 |
| 25 | 5 | 0 / 6 | 3 / 4 |
| 40 | 5 | 0 / 6 | 1 / 4 |
| 25 | 3 | 0 / 6 | 2 / 4 |

Eşik veya ağırlık değiştiğinde hangi senaryoların gözden kaçtığı da değişiyor. Bu sayılar on sentetik senaryo için geçerlidir. Gerçek öğrenci pilotunda yanlış uyarı oranı ayrıca ölçülmelidir. Uygulama eğitmene puanı ve olayları gösterir. İnceleme eşiğini veya yaptırımı otomatik uygulamaz.

### Canlı oturum izleme

Eğitmen **Oturum inceleme** veya **Raporlar** ekranında kendi sınavını izleyebilir. SignalR bağlantısı uzun yoklama kullanır. Sunucu abonelikte ve her bildirimden önce eğitmenin geçerli girişini ve sınav sahipliğini denetler. Bildirim yalnızca güncelleme sinyalidir. Arayüz raporu yetkili HTTP uç noktasından yeniden alır.

Bildirimler değişikliğin işlendiği API sürecinden gelir. Bağlantı koparsa görünür rapor 15 saniyede bir yenilenir. Canlı bağlantı açıkken yaklaşık dakikada bir yapılan ek sorgu, başka bir API sürecinden gelen değişiklikleri veya kendiliğinden süresi dolan oturumları yakalar.

### Raporlama

Sınav raporunda atanan ve henüz katılmayan öğrenci sayıları, katılım oranı, toplam oturum, tamamlanan oturum, ortalama, medyan, popülasyon standart sapması ve puan dağılımı bulunur. Katılım oranı, başlatılan oturum sayısının atanan öğrenci sayısına oranıdır. Ataması olmayan taslak için oran boş bırakılır. CSV’de oran 0 ile 1 arasında verilir, ekranda ve PDF’de yüzde olarak gösterilir. Öğrenci adları, olaylar ve kişisel soru dizileri istatistik özetine ve indirilen dosyalara eklenmez. Puan ve soru istatistikleri, teslim edilen veya süresi dolan oturumları kullanır. Soru raporundaki doğru cevap oranı `doğru cevap / soruyu yanıtlayan kişi sayısı` ile hesaplanır. Soru açılışı ile kabul edilen cevap arasındaki süre, cevaplama süresinin sunucu tarafındaki yaklaşık ölçümüdür. Az sayıda cevapla oluşan oranlar ve süreler sınırlı yorumlanmalıdır. Sabit sınavda en az 20 tam oturum, birden fazla soru ve yeterli değişkenlik varsa soru puanı ile o soru çıkarılmış toplam puan arasındaki Pearson korelasyonu gösterilir. Örneklem sayısı raporda yer alır. Adaptif sınavda bu istatistik hesaplanmaz.

Recharts puan dağılımını öğrenci sayısına göre gösterir. Grafiğin altındaki tablo aynı sayıları klavyeyle okunabilir biçimde sunar. Eğitmen kendi sınav raporunu **CSV indir** veya **PDF indir** ile doğrudan alabilir. PDF özet, puan dağılımı ve madde istatistiklerini Türkçe karakter desteğiyle birden fazla sayfaya yerleştirir. **Yazdır** seçeneği raporun sade yazdırma görünümünü açar.

### Puan gelişimi ve konu performansı

**Öğrenci → Sonuçlarım** ekranındaki grafik yayımlanan sonuçları sınavın tamamlanma zamanına göre sıralar. Eğitmenin sonuçları hangi sırayla yayımladığı grafiğin sırasını değiştirmez. Aynı anda en fazla beş sınav görünür. Önceki sınavlara oklarla ulaşılabilir. Aynı tarih birden fazla sütuna karşılık geldiğinde sütunlar sınav sırasıyla etiketlenir.

**Konu performansı** başlangıçta tüm yayımlanan sınavları kapsar. Grafikteki bir sütuna tıklamak, klavyeyle seçmek veya listeden bir sınavı açmak dağılımı o sınava göre günceller. Başarı oranı en düşük konu ilk sırada gösterilir.

![Öğrencinin puan grafiği ve üç konudaki doğru, yanlış ve boş sayıları](docs/screenshots/ogrenci-gelisimi.png)

Her konunun başarı oranı, o konudaki toplam doğru sayısının sınavlarda ayrılan toplam soru sayısına bölünmesiyle hesaplanır. Örneğin 8 soruda 4 doğru, 3 yanlış ve 1 boş varsa başarı %50 olur. Erken teslimde ve süre bitiminde yanıtsız kalan sorular boş sayılır. Taslaklar yanıt sayılmaz. Havuzdaki yedek sorular toplama eklenmez.

Sistem aynı konu kimliğini taşıyan sonuçları birleştirir. Farklı derslerdeki aynı adlı konular ve konu kimliği bulunmayan eski sınavlar ayrı tutulur. İptal edilen oturumlar puan grafiğine, konu performansına ve soru istatistiklerine katılmaz. Adaptif sınavlarda sorular ve zorluk düzeyleri değişebildiği için ham puan farkı tek başına öğrenme düzeyindeki değişimi göstermez.

### Otomatik soru değerlendirmesi

**Eğitmen → Raporlar → Soru istatistikleri** bölümünde **Öncelikli sorular başta** seçeneği inceleme önerilen soruları öne taşır. Negatif katsayılı bir soru için ilk öneri cevap anahtarını kontrol etmektir. Öneriler öğrenci puanını, cevap anahtarını veya soru bankasını değiştirmez. PDF ve CSV çıktıları da değerlendirmeyi ve önerileri içerir.

Sabit sınavda bir sorunun ayırt ediciliği, o sorudan alınan puan ile diğer soruların toplam puanı arasındaki korelasyondur. Bu uygulamada raporlanan katsayı için aşağıdaki yorum aralıkları kullanılır.

| Katsayı | Yorum |
| --- | --- |
| 0’ın altında | Negatif |
| 0 ile 0,20 arası, 0,20 hariç | Zayıf |
| 0,20 ile 0,30 arası, 0,30 hariç | Geliştirilebilir |
| 0,30 ile 0,40 arası, 0,40 hariç | İyi |
| 0,40 ve üzeri | Çok iyi |

Hesaplama için en az iki soru, ilgili soruyu içeren ve tüm soruları yanıtlanmış en az 20 tamamlanmış oturum ve karşılaştırılan iki puanda da değişkenlik gerekir. Bu koşullar sağlanmadığında ekranda neden hesaplama yapılamadığı açıklanır. Adaptif sınavda soru seçimi öğrencinin önceki yanıtlarına bağlı olduğundan katsayı yorumlanmaz.

Sabit sınavda ayrıca en az 20 yanıt alınmışsa doğru yanıt oranı %10 ve altında veya %90 ve üzerinde olan sorular işaretlenir. Bu oran yalnızca soruyu yanıtlayanları kapsar. Erken teslim edenlerin kaydedilmiş yanıtları da hesaba katılır. Bu yüzden yanıt sayısı, ayırt edicilik örnekleminden farklı olabilir.

![Ayrı PostgreSQL test veritabanındaki 20 oturumdan üretilen eğitmen raporu](docs/screenshots/soru-kalitesi.png)

## API özeti

Tüm yollar `/api` önekiyle kullanılır. İstek ve yanıt gövdeleri JSON’dur.

| Yöntem ve yol | Erişim | İşlem |
| --- | --- | --- |
| `GET /health` | Herkes | API durumunu kontrol et |
| `POST /auth/login` · `POST /auth/logout` · `GET /auth/me` | Giriş ve oturum | Oturum aç, kapat veya kullanıcıyı doğrula |
| `POST /auth/password` | Oturum | Parolayı değiştir ve hesabın aktif oturumlarını kapat |
| `GET /users` · `POST /users` | Yönetici | Kullanıcıları listele veya yeni hesap oluştur |
| `PATCH /users/{id}/status` · `POST /users/{id}/password-recovery` | Yönetici | Hesap durumunu güncelle veya kurtarma kodu üret |
| `POST /auth/recover` | Kurtarma kodu | Tek kullanımlık kodla yeni parola ayarla |
| `GET /audit` | Yönetici | Son hesap işlemlerini listele |
| `GET /groups` · `POST /groups` · `PUT /groups/{id}/students` | Eğitmen | Kendi öğrenci gruplarını oluştur, listele veya üye listesini değiştir |
| `GET /courses` · `POST /courses` · `PATCH /courses/{id}` | Eğitmen | Kendi derslerini listele, oluştur veya yeniden adlandır |
| `POST /courses/{id}/topics` · `PATCH /courses/{id}/topics/{topicId}` | Eğitmen | Kendi dersine konu ekle veya konuyu yeniden adlandır |
| `GET /questions` · `POST /questions` · `PUT /questions/{id}` | Eğitmen | Soru bankasını listele, soru ekle veya düzenle |
| `PATCH /questions/{id}/archive` | Eğitmen | Soruyu arşivle veya geri yükle |
| `GET /exams` | Yönetici, eğitmen ve öğrenci | Role göre sınavları listele |
| `POST /exams` · `PATCH /exams/{id}/publication` | Eğitmen | Sınav oluştur veya yayın durumunu değiştir |
| `PATCH /exams/{id}/access` | Eğitmen | Kendi taslağının öğrenci atamasını ve takvimini güncelle |
| `PATCH /exams/{id}/results-publication` | Eğitmen | Kapanmış sınavın sonuçlarını yayımla |
| `POST /exams/{id}/sessions` · `GET /sessions/{id}` | Öğrenci | Oturum başlat, sürdür veya getir |
| `PUT /sessions/{id}/answer-draft` | Öğrenci | Geçerli sorunun seçimini `questionId`, `optionIndex` ve `expectedVersion` ile taslak olarak kaydet |
| `POST /sessions/{id}/answers` | Öğrenci | Geçerli sorunun cevabını kesinleştir. Son cevapta sınavı teslim et. |
| `POST /sessions/{id}/submit` | Öğrenci | Sınavı elle teslim et veya tamamlanmış oturumu getir |
| `POST /sessions/{id}/heartbeat` | Öğrenci | Kendi aktif sınav oturumunun etkinliğini bildir |
| `/api/live-exams` | Eğitmen | SignalR ile kendi sınavındaki değişikliklerin sinyalini al |
| `POST /sessions/{id}/events` | Öğrenci | Tarayıcı olayı kaydet |
| `GET /results` | Öğrenci | Kendi sonuçlarını ve konu sayılarını getir. Yayımdan önce `score`, `correctCount` ve `topics` alanları `null` döner. |
| `GET /exams/{id}/report` · `PATCH /sessions/{id}/review` | Eğitmen | Kendi sınavının raporunu gör ve oturum inceleme durumunu güncelle |
| `GET /exams/{id}/report/summary` | Eğitmen | Kendi sınavının özetini, puan dağılımını, soru istatistiklerini ve her sorunun `quality` değerlendirmesini al |
| `GET /exams/{id}/report.csv` | Eğitmen | Kendi sınavının özet ve soru istatistiklerini dışa aktar |

## Sınav verisi saklama

`ExamRetention__Mode` ayarı varsayılan olarak `disabled` değerindedir. Kurum veya proje sahibi bir saklama süresi belirlediğinde önce `dry-run` ile kapsama girecek sınav, atama, oturum, cevap ve olayların toplam sayısını kontrol edebilir. API başlangıçta ve ardından günde bir kontrol yapar. Kayıtlar için kişisel tanımlayıcılar yerine toplam sayılar günlüğe yazılır.

~~~bash
export ExamRetention__Mode=dry-run
export ExamRetention__Days=365
~~~

365 gün örnek bir değerdir. `dry-run` ve `apply` için pozitif gün sayısı gerekir. Sonuçları yayımlanmış bir sınavın kapsam içine girmesi için kapanışı, sonuç yayımı, oturumların tamamlanma zamanı ve oturum sürelerinin bitişi saklama sınırında veya öncesinde olmalıdır. Bir sınavın kaydı, atamaları, oturumları, cevapları ve risk olayları PostgreSQL’de tek işlemde silinir. Böylece öğrenci sonucu ve eğitmen raporu birlikte kaldırılır. Soru bankası, dersler, konular, hesaplar ve hesap işlem geçmişi bu işin kapsamı dışındadır.

Doğrulama sonrasında silmeyi uygulamak için `ExamRetention__Mode=apply` ayarlanır ve API yeniden başlatılır. Bu mod başlangıçta ve sonraki günlük kontrollerde en fazla 100 uygun sınavı işler. Birden fazla API örneği aynı veritabanını kullanıyorsa işlemler PostgreSQL kilidiyle sıraya alınır. Yedeklerin saklama ve silme süresi ayrıca işletim politikasında tanımlanmalıdır.

## PostgreSQL yedeği ve geri yükleme provası

Proje kökünde Node.js ve PostgreSQL istemci araçları (`pg_dump`, `pg_restore`, `createdb`) ile çalıştırın. PostgreSQL 17 için 17 uyumlu istemcileri kullanın. Arşivi Git dışında, yalnızca yedek operatörüne açık bir dizinde tutun. Bağlantı için libpq ortam değişkenlerini ve izinleri `0600` olan bir parola dosyasını kullanın.

~~~bash
export PGHOST=127.0.0.1 PGPORT=55432 PGUSER=exam
export PGPASSFILE="$HOME/.config/exam/pgpass"
exam_backup_dir="$HOME/.local/share/exam-backups"
mkdir -p -m 700 "$exam_backup_dir"
exam_archive="$exam_backup_dir/exam-$(date -u +%Y%m%dT%H%M%SZ).dump"
node scripts/postgres-backup.mjs create exam "$exam_archive"
~~~

Betik arşivin tümünü okuduktan sonra son dosya adını oluşturur. Aynı yol tekrar kullanılırsa işlem hata verir ve eski dosya korunur. Arşiv, sınav cevapları ve parola özetleri içerir. Düzenli alım saatini ve saklama süresini kurum politikasına göre belirleyin, betik hatalarını izleyin ve şifreli bir kopyayı ayrı bir ortamda tutun. PostgreSQL kullanıcıları ve Data Protection anahtarları bu arşivin kapsamı dışındadır. Mevcut giriş çerezlerinin geçerli kalması gerekiyorsa `exam-keys` volume’unu veya yapılandırılmış anahtar dizinini ayrı ve şifreli saklayın.

Yalnızca kaynağını doğruladığınız arşivleri geri yükleyin. Prova için veritabanı oluşturma yetkili bir test rolü ve ayrı bir PostgreSQL sunucusu kullanın. Örnekte prova sunucusu 55434 portunda çalışır. Parola dosyasında prova rolünün hem `postgres` bakım veritabanı hem de yeni veritabanı için bağlantı kaydı bulunmalıdır.

~~~bash
export PGHOST=127.0.0.1 PGPORT=55434 PGUSER=exam_restore_operator
node scripts/postgres-backup.mjs restore "$exam_archive" exam_restore_check
~~~

Geri yükleme var olan bir veritabanı adıyla başlatılamaz. Yükleme hata verirse değişiklikler geri alınır ve yeni açılan veritabanı inceleme için kalır. Provada, yedeği alınırken değişmeyen bir veri kümesi kullanarak kullanıcı, sınav, oturum ve cevap sayılarını kaynakla karşılaştırın. Uygulama rolü için gerekli veritabanı izinlerini kurun ve ayrı bir API örneğini geri yüklenen veritabanına bağlayın. Sağlık yanıtını, giriş ve sınav raporu akışlarını kontrol edin. Prova saatini, kullanılan arşivi, doğrulama sonucunu ve geçen süreyi kaydedin.

## Doğrulama

~~~bash
dotnet build backend/Exam.Api
dotnet test backend/Exam.Api.Tests --configuration Release --logger 'console;verbosity=detailed'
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

`SMOKE_FRESH_DB=1` boş başlangıçta sadece ilk yöneticinin bulunduğunu doğrular. Dolu test veritabanında bu seçeneği kaldırın. `SMOKE_DEADLINE=1` bir dakikalık gerçek süre dolumu testini çalıştırır ve süre sonrasında geç cevap ile rapor okumalarının çakışmasını denetler. Temel akış, atama ve sonuç yayını için kısa bir katılım penceresini de bekler. Aynı test veritabanına bağlanan ikinci bir API örneği varsa `SMOKE_PEER_URL=http://127.0.0.1:5078` ekleyerek süreçler arası oturum ve cevap yarışlarını, ayrı öğrencilerin kayıtlarının bağımsızlığını ve risk incelemesi ile teslimin uyumunu doğrulayabilirsiniz. `SMOKE_LIVE=1`, SignalR oturumu kurar ve yalnızca sınav sahibinin bildirim alabileceğini de denetler.

[GitHub Actions doğrulaması](.github/workflows/verify.yml) her `main` gönderiminde ve çekme isteğinde birim testini, bağımlılık taramalarını, web derlemesini, PostgreSQL entegrasyonunu ve Chromium testlerini çalıştırır. Yerelde Chromium testini çalıştırmak için test PostgreSQL veritabanına bağlı API ve arayüzü başlatın. API’nin `ExamSecurity__PublicOrigin` ayarı arayüz adresiyle aynı olmalıdır. Testler kendi kullanıcı, soru ve sınav kayıtlarını API üzerinden oluşturur.

~~~bash
npm --prefix frontend exec -- playwright install chromium
export TEST_ADMIN_EMAIL="$SMOKE_ADMIN_EMAIL" TEST_ADMIN_PASSWORD="$SMOKE_ADMIN_PASSWORD"
PLAYWRIGHT_BASE_URL=http://127.0.0.1:3077 npm --prefix frontend run test:e2e
~~~

### Soru seçimi simülasyonu

Aynı katılımcı örüntülerini kullanan sabit ve adaptif sınavları izole yerel API üzerinde karşılaştırın. Betik üç sınavın konu kotasını, tekrarsız seçimi ve eğitmen raporunu doğrular. Ayrı bir sınavda tümü doğru, tümü yanlış ve karışık cevaplar için adım adım zorluk geçişlerini denetler. Çıktıda zorluk dağılımı, hedef düzey bulunamadığında yapılan alternatif seçimler, zorluk–yeterlilik uzaklığı ve doğru cevap oranı bulunur.

~~~bash
export SIM_ADMIN_EMAIL="$SMOKE_ADMIN_EMAIL"
export SIM_ADMIN_PASSWORD="$SMOKE_ADMIN_PASSWORD"
SIM_BASE_URL=http://127.0.0.1:5077 SIM_COHORT=20 SIM_SEED=2027 node scripts/compare-selectors.mjs
~~~

Betik gerçek seçici ve HTTP akışını çalıştırır, cevap davranışını sentetik bir yeterlilik modeliyle üretir. Sonuçlar ölçme geçerliliği ve gerçek öğrenci davranışı hakkında tek başına kanıt oluşturmaz. 2027 tohumu ve 20 katılımcıyla yapılan çalıştırmada dokuz soruluk havuzun tamamı kullanıldığında hem sabit hem adaptif seçimde ortalama mutlak zorluk uzaklığı 1,3333 oldu. Adaptif havuz 27 soruya çıkarıldığında bu değer 0,9444 oldu. Üç sınavda da konu kotaları korundu.

### Eşzamanlı yük testi

Yalıtılmış yerel API ve PostgreSQL test veritabanı kullanın. `provision-load.mjs` gerçek API üzerinden ayrı öğrenci hesapları oluşturur ve aynı sınava en fazla 200 öğrenci atar. `cold` seçeneği ölçüme giriş isteğini dâhil eder. `warm` seçeneği girişleri önceden tamamlayıp sınav başlatmayı, her sorunun taslak ve onay isteklerini, son cevapla otomatik teslimi ölçer. Betik kimlik bilgileri dosyasını `0600` izniyle oluşturur. Yeni bir dosya yolu kullanın ve parolaları veya oturum çerezlerini içeren dosyayı Git dışında tutun.

~~~bash
export LOAD_ADMIN_EMAIL="$SMOKE_ADMIN_EMAIL" LOAD_ADMIN_PASSWORD="$SMOKE_ADMIN_PASSWORD"
export LOAD_BASE_URL=http://127.0.0.1:5077 LOAD_VUS=50 LOAD_AUTH_MODE=warm
export LOAD_CREDENTIALS_FILE=/ozel/yol/performans-oturumlari.json
node scripts/provision-load.mjs
k6 run scripts/load-exams.js
~~~

Aynı adımları 100 ve 200 kullanıcıyla yeni sınav atamalarıyla tekrarlayın. Varsayılan hedefler p95 yanıt süresi 500 ms altında, HTTP hata oranı yüzde 1 altında ve tüm sınavların tamamlanmasıdır. Her çalıştırma için donanımı, veri setini ve girişin ölçüme dâhil olup olmadığını kaydedin. Tek kaynaktan bir API örneğine eşzamanlı giriş yapıldığında kaynak bazlı giriş sınırı `cold` sonucuna yansır.

[Tek sınavda taslak kaydıyla güncel ölçüm](docs/bitirme-projesi-degerlendirme.md#aynı-sınavda-otomatik-taslak-kaydıyla-ölçüm) Next.js üzerinden yapıldı. Önceden oturum açan 50, 100 ve 200 öğrencinin tümü aynı anda başladıkları sınavı teslim etti. Her çalıştırmada öğrenciler tek sınava atandı. Aynı ağ kaynağından 200 öğrenci girişe de birlikte başladığında 82 öğrenci sınavı tamamladı. 80 giriş HTTP 429 yanıtı aldı ve 38 giriş 15 saniye içinde tamamlanamadı. Hiçbir senaryoda 500 ms p95 hedefi karşılanmadı. Aşağıdaki geçmiş ölçümler, ilgili sürümlerde kullanılan ayrı teslim isteğini de içerir.

Linux üzerinde tek ve iki kaynaklı `cold` senaryolarını karşılaştırmak için yalıtılmış yerel API’ye doğrudan bağlanın. Her senaryo için temiz sınav oturumları, yeni başlatılmış API örneği ve `LOAD_AUTH_MODE=cold` ile hazırlanmış test hesapları kullanın. `--local-ips`, k6 istemcilerinin TCP kaynak adreslerini belirler. Aşağıdaki iki komutu ayrı test durumu hazırlayarak çalıştırın.

~~~bash
LOAD_AUTH_MODE=cold LOAD_VUS=200 k6 run --local-ips 127.0.0.2 scripts/load-exams.js
LOAD_AUTH_MODE=cold LOAD_VUS=200 k6 run --local-ips 127.0.0.2,127.0.0.3 scripts/load-exams.js
~~~

`exam_login_ok`, `exam_login_rate_limited`, `exam_login_timeout`, `exam_login_server_error`, `exam_login_transport_error` ve `exam_login_other_http` sayaçları giriş sonuçlarını ayrı gösterir. Bu ölçüm doğrudan API bağlantısının davranışını gösterir. Ters vekil veya kurum ağıyla yapılan kurulumda API’nin gözlemlediği kaynak adresleri ayrıca doğrulanmalıdır.

#### Giriş dâhil ilk Cloud ölçümü

Ölçüm, 2 vCPU kotası ve 8 GiB bellek sınırı olan Cloud ortamında PostgreSQL 17, tek API örneği, üç soruluk sınavlar ve 250 ms cevap düşünme aralığıyla yapıldı. Her senaryo boş oturumlarla başladı.

| Eşzamanlı kullanıcı | Tamamlanan sınav | Tüm istekler p95 | Cevap kaydı p95 | HTTP hata oranı |
| ---: | ---: | ---: | ---: | ---: |
| 50 | 50 / 50 | 9,37 sn | 0,99 sn | %0 |
| 100 | 58 / 100 | 14,99 sn | 1,49 sn | %10,76 |
| 200 | 57 / 200 | 14,99 sn | 1,12 sn | %29,48 |

İlk ölçümde bağlantı tükenmesi HTTP 500 yanıtları üretti. API başına varsayılan bağlantı havuzu 16 ile sınırlandırıldı ve sınav işlemleri bağlantı açmadan önce sıraya alındı. Tekrarda HTTP 500 gözlenmedi. 100 kullanıcıda 42 giriş isteği zaman aşımına uğradı. 200 kullanıcıda zaman aşımına ek olarak tek kaynak için giriş sınırından 80 HTTP 429 yanıtı geldi. Havuz boyutu, sunucu kapasitesine ve API örneği sayısına göre bağlantı dizesindeki `Maximum Pool Size` ile ayarlanabilir.

#### Önceden giriş yapılmış Cloud karşılaştırması

9 Aralık 2026 ölçümünde `0a00b3a` ile güncellenmiş API, aynı PostgreSQL 17 test verisinin kopyaları üzerinde k6 1.4.2 ile karşılaştırıldı. Cloud ortamında 2 vCPU, 8 GiB bellek sınırı ve tek API örneği kullanıldı. İki adet üç soruluk sınava en fazla 100 öğrenci atandı. Cevap öncesi düşünme süresi 250 ms, istek zaman aşımı 15 saniyeydi. Her senaryo boş sınav oturumlarıyla başladı ve tek kez ölçüldü. Bu karşılaştırmada giriş istekleri ölçüm başlamadan tamamlandı.

| Eşzamanlı öğrenci | Önce tamamlanan | Sonra tamamlanan | Önce tüm istekler p95 | Sonra tüm istekler p95 | Sonra cevap kaydı p95 | Sonra HTTP hata oranı |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 50 | 0 / 50 | 50 / 50 | 15,00 sn | 1,36 sn | 0,45 sn | %0 |
| 100 | 0 / 100 | 100 / 100 | 14,99 sn | 1,31 sn | 1,31 sn | %0 |
| 200 | 0 / 200 | 200 / 200 | 14,98 sn | 1,31 sn | 1,24 sn | %0 |

Önceki sürümde aynı anda sınav başlatıldığında PostgreSQL bağlantı ve sorgu zaman aşımları görüldü. Güncellenmiş sürüm ölçülen 1.750 HTTP isteğinin tamamını başarıyla karşıladı. Tüm istekler için 500 ms p95 hedefi üç senaryoda da aşıldı.

#### Ders kataloğu sürümünde giriş dâhil Cloud ölçümü

10 Aralık 2026 ölçümünde ders ve konu yönetimini içeren sürüm aynı Cloud kapasitesinde, PostgreSQL 17 ve k6 1.4.2 ile ölçüldü. Üç soruluk sınavlar, 250 ms düşünme süresi, 15 saniye istek zaman aşımı ve tek API örneği kullanıldı. Her senaryoda API temiz süreçten başladı ve tüm giriş istekleri aynı ağ kaynağından gönderildi. Her kullanıcı sayısı bir kez çalıştırıldı.

| Eşzamanlı öğrenci | Tamamlanan sınav | Tüm istekler p95 | Giriş p95 | Cevap kaydı p95 | HTTP hata oranı |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 50 | 50 / 50 | 2,00 sn | 2,18 sn | 0,45 sn | %0 |
| 100 | 100 / 100 | 2,81 sn | 3,81 sn | 1,04 sn | %0 |
| 200 | 120 / 200 | 3,28 sn | 4,49 sn | 1,13 sn | %10 |

200 kişilik senaryodaki 80 başarısız isteğin tamamı, tek kaynaktan dakikada 120 kimlik doğrulama isteği sınırının ürettiği HTTP 429 yanıtlarıydı. Giriş yapabilen 120 öğrencinin tamamı sınavı teslim etti. Hiçbir senaryoda HTTP 500 gözlenmedi. 500 ms p95 hedefi için özellikle giriş ve sınav başlatma sürelerinin iyileştirilmesi gerekiyor.

#### Öğrenciye özel işlem kilidi karşılaştırması

10 Aralık 2026 tarihinde `9607ac5` ile öğrenciye özel işlem kilidi kullanan API aynı PostgreSQL verisinin kopyalarında karşılaştırıldı. Ortam 2 vCPU ve 8 GiB bellek sınırına sahipti. Üç soruluk iki sınav, 250 ms düşünme süresi ve k6 1.4.2 kullanıldı. Her sürüm için ölçüm öncesi bir sınav akışı çalıştırıldı. Ardından her kullanıcı sayısı boş sınav oturumlarıyla bir kez ölçüldü. Girişler ölçümden önce tamamlandı. Sınav başlatma, cevap ve teslim istekleri ölçüldü.

| Eşzamanlı öğrenci | Tamamlanan sınav | Önce tüm istekler p95 | Sonra tüm istekler p95 | Sonra cevap kaydı p95 |
| ---: | ---: | ---: | ---: | ---: |
| 50 | 50 / 50 | 772 ms | 542 ms | 328 ms |
| 100 | 100 / 100 | 1,40 sn | 538 ms | 516 ms |
| 200 | 200 / 200 | 1,84 sn | 1,00 sn | 1,10 sn |

Her iki sürümde de 1.750 HTTP isteğinde hata görülmedi. Yeni sürümde 200 öğrenci senaryosunun p95 süresi yaklaşık yüzde 46 düştü. 500 ms hedefi üç senaryoda da henüz karşılanmadı.

#### Öğrenciye özel kilitle giriş dâhil Cloud ölçümü

10 Aralık 2026’da `f30b469` uygulama sürümünün `Release` derlemesi, 2 vCPU ve 8 GiB bellek sınırı olan Cloud ortamında test edildi. PostgreSQL 17, k6 1.4.2, iki adet üç soruluk sınav, 250 ms düşünme aralığı ve 15 saniye istek zaman aşımı kullanıldı. Her ölçüm öncesi bir ısınma akışı çalıştırıldı ve sınav oturumları temizlendi. Doğrudan bağlantıda iki yerel TCP kaynağı kullanıldığında her kaynaktan 100 giriş gönderildi.

| Doğrudan API senaryosu | Tekrar | Teslim | HTTP hata oranı | Girişte HTTP 429 | Tüm istekler p95 | Giriş p95 | Başlatma p95 | Cevap p95 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 100 öğrenci, tek kaynak | 1 | 100 / 100 | %0 | 0 | 3,93 sn | 5,89 sn | 1,58 sn | 1,61 sn |
| 200 öğrenci, tek kaynak | 1 | 120 / 200 | %10 | 80 | 4,02 sn | 5,89 sn | 1,60 sn | 1,53 sn |
| 200 öğrenci, iki kaynak | 3 | Her tekrarda 200 / 200 | %0 | 0 | 7,56 sn | 11,43 sn | 2,19 sn | 2,01 sn |

Üç tekrarlı satırda her sütun, o metriğin tekrarlar arasındaki medyanını gösterir. İki kaynaklı çalıştırmalarda tüm isteklerin p95 değerleri 7,13–7,85 sn arasındaydı. Hiçbir doğrudan API senaryosunda giriş zaman aşımı veya HTTP 5xx gözlenmedi. Tek kaynakta hız sınırına takılan 80 öğrenci sınav akışına başlamadığı için iki senaryonun tüm istek p95 değerleri farklı sayıda tamamlanan akışı kapsar. 500 ms hedefi bu koşullarda karşılanmadı.

**Next.js üzerinden ölçüm.** Aynı 200 öğrenci iki yerel kaynak adresinden Next.js yönlendirmesine gönderildi. API, girişleri Next.js’in tek yerel bağlantı kaynağı altında değerlendirdi. Tek çalıştırmada 120 öğrenci sınavı tamamladı. 800 HTTP isteğinin 80’i hız sınırı nedeniyle HTTP 429 döndürdü. Tüm istekler için p95 4,58 sn, giriş için 7,42 sn ve sınav başlatma için 1,97 sn oldu. Bu sonuç, kurum kurulumunda giriş kapasitesinin kullanılan ters vekil ve güvenilir kaynak adresi yapılandırmasıyla birlikte doğrulanması gerektiğini gösterir.

**Caddy ile kaynak adresi doğrulaması.** Yalıtılmış 2 vCPU ortamında Caddy üzerinden iki ağ kaynağı kullanıldığında 200 öğrencinin tamamı sınavı teslim etti. HTTP 429 veya 5xx oluşmadı. Tüm istekler için p95 8,29 sn, giriş için 11,41 sn oldu. Ayrı verilerle yapılan tek kaynak kontrolünde 120 öğrenci teslim etti, 80 giriş HTTP 429 döndürdü. Her senaryo bir kez çalıştırıldı. Sonuçlar, ayrı kaynakların ayrı kotaya girdiğini gösterir. 500 ms hedefi ve kurum ağındaki ortak çıkış kapasitesi ayrıca doğrulanmalıdır.

Ayrı bir deneyde EF Core bağlamlarını havuzda yeniden kullanan aday aynı iki kaynaklı senaryoda üç kez çalıştırıldı. Tüm istekler için medyan p95 7,56 sn’den 8,34 sn’ye yükseldi. Bu nedenle bağlam havuzu değişikliği yayımlanmadı.

Giriş sırasında kullanıcının süresi dolmuş oturumlarını silen sorgunun çıkarılması da eşdeğer veritabanı kopyalarında karşılaştırıldı. İki ağ kaynağı ve 200 öğrenciyle her sürüm üç kez çalıştırıldı. Her çalıştırmada 200 öğrenci sınavı teslim etti. Medyan toplam p95 7,27 sn’den 8,11 sn’ye yükseldi. Mevcut giriş akışı korundu.

Test veritabanının arşivi ayrı bir PostgreSQL veritabanına geri yüklendi. Kullanıcı, sınav, cevap, grup üyesi ve denetim kaydı sayıları kaynakla eşleşti.

## Geliştirme önerileri

| Öncelik | Öneri | Doğrulama |
| --- | --- | --- |
| P1 | Sabit ve adaptif seçim simülasyonunu gerçek pilot verisiyle karşılaştır. | Seçilen hipotezleri ve gözlenen kısıtları örneklemle birlikte bitirme raporuna yaz. |
| P1 | Risk senaryolarını gerçek bir pilotta erişilebilirlik ve bağlantı koşullarıyla tekrarla. | Yanlış uyarıları ve inceleme beklenirken kaçan olayları ayrı say. |
| P2 | Birden fazla API örneği arasında canlı bildirimleri paylaş ve toplu giriş kapasitesini ölç. | Farklı kaynaklardan eşzamanlı girişleri ve başka API örneğinde açık eğitmen ekranına ulaşan bildirimleri doğrula. |

İlk pilot için en yararlı gösterge, yeniden bağlanma ve yinelenen istek sonrasında her soruya tek geçerli yanıt kaldığını gösteren uçtan uca bir senaryodur. Kurumsal denemeden önce gerçek kullanıcı kimliği yönetimi, sonuç erişim politikası, veri saklama süresi ve erişilebilirlik denetimi tamamlanmalıdır.

## Kaynaklar

- ASP.NET Core belgeleri. [Microsoft Learn](https://learn.microsoft.com/aspnet/core/)
- Oturum yönetimi için uygulama rehberi. [OWASP Session Management Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html)
- Wainer, H. (Ed.). (2000). *Computerized Adaptive Testing: A Primer*. Lawrence Erlbaum Associates.
- van der Linden, W. J. ve Glas, C. A. W. (Ed.). (2010). *Elements of Adaptive Testing*. Springer.
