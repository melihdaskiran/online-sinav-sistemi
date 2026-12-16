# Online Sınav Sistemi — Teknik değerlendirme

Proje, çevrimiçi çoktan seçmeli sınav hazırlama, uygulama ve değerlendirme akışını üç rol için tek bir web uygulamasında yürütür. Öneri raporundaki üç değerlendirme bileşeni uygulamaya alındı. Bunlar konu kotalı adaptif soru seçimi, olay tabanlı risk analizi ve sınav ile soru düzeyinde istatistiksel raporlamadır.

## Uygulama ve öneri kapsamı

| Önerilen bileşen | Gerçeklenen işlev |
| --- | --- |
| Rol ve içerik yönetimi | Yönetici hesapları açar ve yönetir. Eğitmen ders, konu, soru bankası, öğrenci grubu ve sınav ataması yapabilir. Öğrenci kendi atamalarını ve yayımlanmış sonuçlarını görür. |
| Sınav ve veri bütünlüğü | Sunucu başlangıç ve bitiş zamanını doğrular. Her öğrenci için sınav başına bir oturum tutulur. Seçilen şık otomatik olarak cevap taslağına yazılır ve sayfa yenilenince geri gelir. Son cevap kesinleştiğinde oturum aynı işlemde teslim edilir. Aynı kesinleştirme isteğinin tekrar gönderilmesi yeni kayıt üretmez. Soru havuzu sınav oluşturulurken kopyalanarak mevcut sınav için korunur. |
| Risk incelemesi | Eğitmen oturum durumunu, risk puanını, zaman damgalı olayları ve inceleme durumunu görür. Bağlantının geri gelmesi ayrı bir teknik olay olarak raporlanır ve puan ağırlığı sıfırdır. |
| Adaptif seçim | İlk hedef orta zorluktur. Önceki cevaba göre hedef bir basamak değişir. Konu kotaları ve daha önce gösterilen sorular seçimde dikkate alınır. Hedef zorluk için soru kalmadığında en yakın uygun düzey kullanılır. |
| Raporlama | Katılım, puan dağılımı, ortalama, medyan ve standart sapma ile madde doğru cevap oranı, ayırt edicilik ve cevap süreleri raporlanır. CSV ve Türkçe karakterleri destekleyen çok sayfalı PDF doğrudan indirilir. |

Next.js arayüzü aynı kaynak üzerinden ASP.NET Core Minimal API’ye erişir. API, kimlik, sınav, risk ve raporlama işlevlerini tek bir modüler uygulamada çalıştırır. Veri kalıcılığı PostgreSQL ve EF Core ile sağlanır. SignalR, eğitmenin yalnızca yetkili olduğu oturumlar için güncelleme sinyali almasını sağlar. Puan dağılımı Recharts grafiğinde ve sayısal tabloda gösterilir. API, arayüz ve PostgreSQL Docker Compose ile birlikte çalıştırılabilir.

Oturum açma çerezindeki kayıt sunucuda doğrulanır. Sunucu rol ve kayıt sahipliğini denetler. Aynı öğrencinin sınav işlemleri iki API örneğine ulaşsa da PostgreSQL işlem kilidiyle sıraya alınır. Farklı öğrencilerin işlemleri paralel ilerler. PostgreSQL tekillik kısıtları, yinelenen oturum ve cevap kayıtlarını ayrıca önler. [Mimari ve sınav kuralları](../README.md#mimari)

Sınav verilerini kurumun belirleyebileceği süre boyunca saklamak için bir temizleme işi eklendi. Önizleme modu uygun sınav ve bağlı kayıtları toplam olarak sayar. Silme modu, sonuçları yayımlanmış ve tüm oturumları tamamlanmış eski sınavları atama, cevap ve risk olaylarıyla birlikte tek PostgreSQL işleminde kaldırır. Uygulama varsayılan olarak silme yapmaz. [Sınav verisi saklama ayarları](../README.md#sınav-verisi-saklama)

### Öneri raporundaki tasarım kararları

- **Kimlik doğrulama (§3.2).** ASP.NET Core Identity'nin parola özetleyicisi, ASP.NET Core çerez doğrulaması ve PostgreSQL oturum kayıtları birlikte kullanılır. API, oturum çereziyle gelen isteklerde geçerli hesabı ve oturumu doğrular. Böylece hesap kapatıldığında ya da parola değiştiğinde mevcut oturumlar merkezi olarak iptal edilebilir. Rol ve kayıt sahipliği denetimleri API'de yürütülür. [Kimlik ve yetki denetimi](../backend/Exam.Api/Program.cs)
- **Risk ve sonuç verileri (§3.2).** Risk puanı olaylardan, sınav puanı oturumun cevapları ile sınav oluşturulurken saklanan soru havuzundan hesaplanır. Tek kaynaktan hesaplama, ayrı puan tablolarını eşzamanlama ihtiyacını kaldırır. Oturum kaydında güncel inceleme durumu tutulur. Hesap işlemleri için ayrı bir denetim kaydı vardır. [İstatistik hesapları](../backend/Exam.Api/ExamStatistics.cs) · [Veri modeli](../backend/Exam.Api/Persistence/ExamDbContext.cs)
- **Tarayıcı olayları (§2.2).** Sekme göstergesi Sayfa Görünürlüğü API'sine dayanır. Odağı sayfa içinde değiştiren klavye ve erişilebilirlik işlemleri kapsam dışında kalır. Tarayıcı bağlantının yeniden kurulduğunu bildirdiğinde sıfır ağırlıklı bir teknik olay yazılır. Kesinti başlangıcı ve süresi ölçüm kapsamı dışındadır. [Tarayıcı olayları](../frontend/src/app/exam-session.tsx)

## Algoritmaların değerlendirilmesi

**Adaptif seçim.** Aynı 20 sentetik katılımcı için sabit ve adaptif seçim, 2027 rastgelelik tohumu ile karşılaştırıldı. Ortalama mutlak zorluk–yeterlilik uzaklığı sabit seçimde **1,3333**, adaptif seçimde **0,9444** oldu. İki yöntemde de konu kotaları korundu. Sonuç, seçicinin bu simülasyonda hedef zorluğa daha yakın sorular verdiğini gösterir. Farklı sorular gören öğrencilerin ham puanlarının eşdeğerliği ve ölçme geçerliği, gerçek öğrencilerle ayrı bir pilot gerektirir. [Simülasyon betiği](../scripts/compare-selectors.mjs)

**Risk analizi.** Olay puanları toplanır ve toplam 100 ile sınırlandırılır. Sekmenin gizlenmesi 5, tam ekrandan çıkış 10 ve aynı sınavda iki geçerli giriş oturumundan etkinlik 15 puan ekler. Altı normal kullanım ve dört inceleme beklenen sentetik senaryoda üç deney eşiği karşılaştırıldı.

| Deney eşiği | Normal kullanımda uyarı | İnceleme beklenen durumda uyarı |
| ---: | ---: | ---: |
| 15 | 3 / 6 | 4 / 4 |
| 25 | 0 / 6 | 3 / 4 |
| 40 | 0 / 6 | 1 / 4 |

Yüksek eşik, bu örneklerde normal kullanım uyarılarını azaltırken incelenmesi beklenen bazı durumları da kaçırdı. İnceleme kararını, olay zaman çizelgesini ve risk puanını gören eğitmen verir. Sınav notu cevaplardan hesaplanır. [Risk değerlendirme testi](../backend/Exam.Api.Tests/RiskScoreTests.cs)

**Soru analizi.** Doğru cevap oranı, ilgili soruyu doğru cevaplayanların sayısının o soruyu cevaplayanların sayısına bölünmesiyle hesaplanır. Sabit sınavlarda ayırt edicilik için bir sorunun ikili puanı ile o soru dışındaki toplam puan arasındaki Pearson korelasyonu kullanılır. Katsayı en az 20 karşılaştırılabilir tam oturum ve yeterli değişkenlik olduğunda gösterilir. Ortalama cevap süresi, sorunun sunucuda açılması ile cevabın kabul edilmesi arasındaki süreyi ölçer. [İstatistik hesapları](../backend/Exam.Api/ExamStatistics.cs)

## Doğrulama ve performans

`f30b469` sürümünde 10 birim testi, gerçek PostgreSQL ile 20 entegrasyon senaryosu ve iki Chromium akışı başarılı oldu. Senaryolar arasında rol ve kayıt sahipliği, süre bitiminden sonra gelen cevap, iki API örneğine ulaşan eşzamanlı istekler ve eğitmenin sonuç yayımı yer alır. [GitHub Actions sonucu](https://github.com/melihdaskiran/online-sinav-sistemi/actions/runs/48572980174)

Cevap taslağı ve veri saklama güncellemesinde 20 birim testi, 21 PostgreSQL entegrasyon senaryosu ve üç Chromium akışı başarıyla tamamlandı. Tarayıcı testi, sayfa yenilemesinden sonra taslağın geri geldiğini ve eski bir sekmedeki seçimin güncel taslağı değiştiremediğini doğruladı. Yalıtılmış veritabanındaki saklama deneyinde önizleme hiçbir kayıt değiştirmedi. İki API örneği temizlik çalıştırdığında üç uygun sınav bir kez silindi ve koruma kapsamındaki kayıtların sağlama değerleri aynı kaldı.

Yük testlerinde k6 1.4.2 ve PostgreSQL 17 kullanıldı. Test ortamında 2 vCPU, 8 GiB bellek sınırı ve tek API örneği vardı. Üç soruluk sınavlar ve 250 ms düşünme aralığı kullanıldı. p95, istek sürelerinin 95. yüzdelik dilimini gösterir. Başarı hedefi p95’in 500 ms altında olması, HTTP hata oranının yüzde 1’in altında kalması ve tüm sınavların tamamlanmasıdır.

### Önceden giriş yapılmış ölçüm

Her iki sürüm aynı PostgreSQL verisinin kopyasında çalıştırıldı. Önce bir sınav akışı ısıtma amacıyla kullanıldı. Sonra her kullanıcı grubu bir kez ölçüldü. Giriş istekleri ölçümden önce tamamlandı.

| Eşzamanlı öğrenci | Teslim | Önceki API p95 (`9607ac5`) | Öğrenciye özel kilitle p95 (`f30b469`) |
| ---: | ---: | ---: | ---: |
| 50 | 50 / 50 | 772 ms | 542 ms |
| 100 | 100 / 100 | 1,40 sn | 538 ms |
| 200 | 200 / 200 | 1,84 sn | 1,00 sn |

Her sürümde 1.750 istekte hata gözlenmedi. 200 öğrenci için p95 yaklaşık yüzde 46 azaldı. 500 ms hedefi bu üç senaryoda da karşılanmadı. [Ayrıntılı yük testi sonuçları](../README.md#öğrenciye-özel-işlem-kilidi-karşılaştırması)

### Giriş dâhil ölçüm

`9607ac5` sürümünün önceki giriş dâhil ölçümünde 200 öğrenci tek ağ kaynağı üzerinden giriş yapmayı denedi. 120 öğrenci sınavı tamamladı. 80 giriş isteği kaynak başına hız sınırı nedeniyle HTTP 429 döndürdü. Tüm isteklerin p95 değeri 3,28 saniyeydi. [Önceki giriş dâhil ölçüm](../README.md#ders-kataloğu-sürümünde-giriş-dâhil-cloud-ölçümü)

`f30b469` sürümü tek kaynak ve iki kaynakla doğrudan API üzerinden ölçüldü. İki kaynak, aynı makinedeki iki loopback bağlantı adresini temsil eder ve her adresten 100 test hesabı giriş yapar. Her çalıştırma öncesinde ölçüm dışı bir sınav akışı tamamlandı. İstek zaman aşımı 15 saniye olarak ayarlandı. Tek kaynaklı senaryolar bir kez, 200 öğrencili iki kaynaklı senaryo üç kez çalıştırıldı. Bu son satırdaki gecikmeler, üç çalıştırmada ölçülen p95 değerlerinin medyanıdır.

| Öğrenci | Kaynak | Teslim | HTTP 429 / tüm istekler | Tüm p95 (ms) | Giriş p95 (ms) | Başlatma p95 (ms) | Cevap p95 (ms) |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 100 | 1 | 100 / 100 | 0 / 600 | 3.934 | 5.888 | 1.579 | 1.605 |
| 200 | 1 | 120 / 200 | 80 / 800 | 4.018 | 5.894 | 1.604 | 1.527 |
| 200 | 2 | 200 / 200 | 0 / 1.200 | 7.562 | 11.430 | 2.185 | 2.013 |

İki kaynak kullanılan üç çalıştırmada tüm öğrenciler sınavı tamamladı. Tüm istekler için p95 değerleri 7.125–7.849 ms arasında değişti. Tüm çalıştırmalarda başarısız istekler tek kaynaklı 200 öğrenci senaryosundaki HTTP 429 yanıtlarıyla sınırlıydı. Tek kaynaklı senaryoda erken reddedilen girişler, sonraki sınav isteklerinin sayısını da azalttı. Bu yüzden iki senaryonun p95 değerleri, tamamlanma sayılarıyla birlikte yorumlanmalıdır. İki kaynakla tam teslim sağlandı ve 500 ms gecikme hedefi açık kaldı.

Aynı iki kaynaklı deneyde, EF Core veri bağlamını havuzdan yeniden kullanan aday da üç çalıştırmada tam teslim sağladı. Adayın tüm istekler için p95 medyanı **8.338 ms** (8.200–8.650 ms), giriş p95 medyanı **12.339 ms** oldu. Giriş dâhil akıştaki daha düşük gecikme nedeniyle yayım için `f30b469` veri erişimi tercih edildi.

**Next.js üzerinden ölçüm.** Aynı iki istemci adresiyle 200 öğrencinin Next.js yönlendirmesi üzerinden gönderildiği tek çalıştırmada **120 / 200** öğrenci sınavı tamamladı. 800 HTTP isteğinin 80’i girişte HTTP 429 döndürdü. Toplam p95 **4.579 ms**, giriş p95 **7.424 ms**, başlatma p95 **1.965 ms** ve cevap p95 **1.621 ms** oldu. Bu yerel yapılandırmada Next.js, API’ye tek bir TCP kaynağından bağlandı. API, giriş sınırlamasında bağlantının `RemoteIpAddress` alanını kullandığı için iki farklı istemci adresi aynı kaynak sınırına tabi oldu. Kurum ağına dağıtımda vekil sunucunun güven sınırı ve API’nin kullandığı kaynak adresi birlikte doğrulanmalıdır. [Ölçüm komutları ve sonuçlar](../README.md#eşzamanlı-yük-testi)

## Sınırlılıklar ve sonraki doğrulama

- Risk ve adaptif seçim deneyleri sentetik örneklerle yapıldı. Gerçek öğrenci pilotunda erişilebilirlik koşulları, ağ kesintileri ve yanlış uyarılar önceden belirlenmiş bir protokolle kaydedilmelidir.
- Yük ölçümleri yalıtılmış yerel ortamda kısa sınavlarla yapıldı. Kurum ağındaki ortak internet çıkışları, farklı sınav uzunlukları, eşzamanlı eğitmen izlemesi ve daha uzun süreli yükler ayrı ayrı ölçülmelidir.
- Çoklu API örnekleri PostgreSQL üzerinde aynı sınav durumunu paylaşır. Farklı API örnekleri arasındaki anlık bildirim ve üretim ortamındaki kapasite henüz ayrı bir dağıtım deneyinde doğrulanmadı.

## Savunmada gösterilecek akış

1. Yönetici iki test hesabı açar. Eğitmen ders, konu ve soru havuzu oluşturur, konu kotalı bir sınavı öğrenciye atar ve yayımlar.
2. Öğrenci sınavı başlatır, bir şık seçer ve sayfayı yeniler. Aynı oturum açılır ve seçilen şık geri gelir. Öğrenci şıkkı onaylayarak ilerler. Bir tarayıcı olayı oluştuğunda eğitmen zaman çizelgesi ile risk puanını gösterir.
3. Öğrenci son cevabı kaydeder ve sunucu oturumu otomatik teslim eder. Eğitmen soru istatistiklerini, puan dağılımını ve rapor çıktısını açar. Sonuç yayımı sonrasında öğrenci puanını kendi ekranında görür.
4. Sunumda simülasyonun zorluk uzaklığı karşılaştırması, risk inceleme tablosu ve giriş dâhil yük testi birlikte gösterilir. Her tabloda örneklem ve test koşulları belirtilir.
