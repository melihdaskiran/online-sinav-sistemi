# Yapay zekâ ile soru üretimi

Eğitmenler Gemini veya OpenAI ile soru hazırlayabilir. Varsayılan sağlayıcı Gemini’dir. Her sağlayıcı için ayrı bir kişisel API anahtarı kaydedilir.

## Eğitmen için

1. **Dersler ve konular** bölümünde dersinizi ve konuyu oluşturun. Ders ve konu adlarına öğrenci bilgisi ya da gizli bilgi yazmayın.
2. **Soru bankası → Yapay zekâ ile üret** penceresinde sağlayıcıyı seçin. Anahtarınızı oluşturduktan sonra **Anahtarı kaydet** düğmesine basın. Sağlayıcı erişimi ilk üretimde sınanır. [Google AI Studio](https://aistudio.google.com/apikey) · [OpenAI API anahtarları](https://platform.openai.com/api-keys)
3. Konuyu, 1 ile 10 arasında soru sayısını ve zorluğu seçin. API kullanımı hesabınıza ücret yansıtabilir. Gemini’nin ücretsiz kotası projenizin uygunluğuna bağlıdır. [Gemini kota ve fiyat bilgisi](https://ai.google.dev/gemini-api/docs/pricing) · [OpenAI model ve fiyat bilgisi](https://developers.openai.com/api/docs/models/gpt-5.4-mini)
4. Her taslakta metni, dört seçeneği ve doğru yanıtı inceleyin. Yapay zekâ hatalı bir yanıtı doğru gösterebilir. Düzenlemek istediğiniz alanları değiştirin, istemediğiniz soruların işaretini kaldırın ve seçilenleri bankaya ekleyin.

Önizlemeyi kaydetmeden kapatırsanız taslaklar silinir. Seçilenler içinde geçersiz bir soru, yinelenen metin veya aynı konuda önceden kaydedilmiş bir soru varsa tüm grup bekletilir. Düzenleyip tekrar kaydetmek yeni bir üretim isteği göndermez.

Anahtarı değiştirmek veya kaldırmak için ilgili sağlayıcıyı seçin. Kaldırma uygulamadaki kaydı siler. Anahtarı tamamen iptal etmek için ilgili sağlayıcının panelini kullanın. Paylaşılan demo hesaplarına kişisel anahtar kaydetmeyin.

## Kurulum ve işletim

- API başlatılırken EF Core, PostgreSQL üzerinde `AiKeyProviders` geçişini uygular. Önceki OpenAI anahtarları aynı şifreli değerle korunur. Geçiş geri alınırsa Gemini anahtar kayıtları kaldırılır.
- Gemini, `generativelanguage.googleapis.com` üzerinden `gemini-3.5-flash-lite` modelini kullanır. OpenAI, `api.openai.com` üzerinden `gpt-5.4-mini` modelini `store: false` ile çağırır. Ders ve konu adları, zorluk ve soru sayısı seçilen sağlayıcıya gönderilir. [Gemini API koşulları](https://ai.google.dev/gemini-api/terms) · [OpenAI veri saklama koşulları](https://developers.openai.com/api/docs/guides/your-data)
- Anahtarlar ASP.NET Core Data Protection ile eğitmene ve sağlayıcıya bağlı olarak korunur. `ExamSecurity__DataProtectionKeyPath` dizinini kalıcı tutun, uygulama örnekleri arasında paylaşın, erişimi uygulama hesabıyla sınırlayın ve veritabanından ayrı koruyun. İstek gövdelerini, `Authorization` ve `x-goog-api-key` başlıklarını proxy veya izleme günlüklerine kaydetmeyin.
- Parola kurtarma tamamlandığında veya hesap devre dışı bırakıldığında iki sağlayıcının da kayıtlı anahtarları silinir.
- Her API örneğinde eğitmen başına dakikada en fazla beş üretim isteği kabul edilir. Zaman aşımı 25 saniyedir. Otomatik yeniden deneme yapılmaz. Zaman aşımı, sağlayıcının isteği ücretlendirmeyeceğini garanti etmez.

## Doğrulama

`dotnet test backend/Exam.Api.Tests` sağlayıcı protokollerini taklit bir HTTP işleyicisiyle sınar. [README](../README.md) içindeki yalıtılmış tarayıcı testi ortamında `frontend` dizininden `npm run test:e2e -- question-ai.spec.ts` çalıştırılabilir. Gerçek API anahtarı gerekmez.
