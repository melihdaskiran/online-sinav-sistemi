# Yapay zekâ ile soru üretimi

Eğitmenler OpenAI hesabındaki [API anahtarları sayfasından](https://platform.openai.com/api-keys) edindikleri kişisel anahtarı kullanabilir. Bu özellik isteğe bağlıdır. Anahtar girmeden elle soru eklemeye devam edebilirsiniz.

## Eğitmen için

1. **Dersler ve konular** bölümünde dersinizi ve konuyu oluşturun. Ders ve konu adlarına öğrenci bilgisi ya da gizli bilgi yazmayın.
2. **Soru bankası → Yapay zekâ ile üret** penceresini açın. Anahtarı girip **Anahtarı kaydet** düğmesine basın. Kaydetme yalnızca biçimi kontrol eder. OpenAI erişimi ilk üretimde sınanır.
3. Konuyu, 1 ile 10 arasında soru sayısını ve zorluğu seçin. Üretim düğmesine bastığınızda OpenAI API kullanımı hesabınıza ücret yansıtabilir. [Model ve fiyat bilgilerini](https://developers.openai.com/api/docs/models/gpt-5.4-mini) kontrol edin.
4. Her taslakta metni, dört seçeneği ve doğru yanıtı inceleyin. Yapay zekâ hatalı bir yanıtı doğru gösterebilir. Düzenlemek istediğiniz alanları değiştirin, istemediğiniz soruların işaretini kaldırın ve seçilenleri bankaya ekleyin.

Önizlemeyi kaydetmeden kapatırsanız taslaklar silinir. Seçilenler içinde geçersiz bir soru, yinelenen metin veya aynı konuda önceden kaydedilmiş bir soru varsa tüm grup bekletilir. Düzenleyip tekrar kaydetmek yeni bir üretim isteği göndermez.

Anahtarı aynı pencereden değiştirebilir veya kaldırabilirsiniz. Kaldırma uygulamadaki kaydı siler. Anahtarı tamamen iptal etmek için OpenAI panelini kullanın. Paylaşılan demo hesaplarına kişisel anahtar kaydetmeyin.

## Kurulum ve işletim

- API başlatılırken EF Core, PostgreSQL üzerinde `InstructorApiKeys` geçişini uygular. Uygulama genelinde bir OpenAI anahtarı tanımlanmaz.
- Sunucu `https://api.openai.com/v1/responses` adresine erişebilmelidir. İstek `gpt-5.4-mini`, [Structured Outputs](https://developers.openai.com/api/docs/guides/structured-outputs) ve `store: false` kullanır. Soru üretimi için ders ve konu adları, zorluk ve sayı gönderilir. Mevcut sorular, kullanıcı profilleri ve sınav sonuçları gönderilmez. Sağlayıcının [veri saklama koşullarını](https://developers.openai.com/api/docs/guides/your-data) değerlendirin.
- Anahtar ASP.NET Core Data Protection ile eğitmen kimliğine bağlı olarak korunur. `ExamSecurity__DataProtectionKeyPath` dizinini kalıcı tutun, uygulama örnekleri arasında paylaşın, erişimi uygulama hesabıyla sınırlayın ve veritabanından ayrı koruyun. İstek gövdelerini ve yetkilendirme başlıklarını proxy veya izleme günlüklerine kaydetmeyin.
- Parola kurtarma tamamlandığında ve hesap devre dışı bırakıldığında kayıtlı anahtar silinir. Oturum kapatmak anahtarı silmez.
- Her API örneğinde eğitmen başına dakikada en fazla beş üretim isteği kabul edilir. Zaman aşımı 25 saniyedir. Otomatik yeniden deneme yapılmaz. Zaman aşımı, sağlayıcının isteği ücretlendirmeyeceğini garanti etmez.

## Doğrulama

`dotnet test backend/Exam.Api.Tests` sağlayıcı protokolünü taklit bir HTTP işleyicisiyle sınar. [README](../README.md) içindeki yalıtılmış tarayıcı testi ortamında `frontend` dizininden `npm run test:e2e -- question-ai.spec.ts` çalıştırılabilir. Gerçek OpenAI anahtarı gerekmez.
