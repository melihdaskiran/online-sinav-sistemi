namespace Exam.Api;

// These bands describe corrected item-total correlation, not a verdict on an
// individual question. They never change the question bank or a student's score.
internal sealed record QuestionQuality(string Code, string Label, string Guidance, string? DifficultyNote)
{
    public const int MinimumSample = 20;

    public static QuestionQuality Assess(
        string mode, double? discrimination, int? sampleSize, int answeredCount, double? correctRate)
    {
        if (mode == "adaptive")
        {
            return new("adaptive", "Adaptif seçim",
                "Sorular öğrenciye göre seçildiği için ayırt edicilik yorumlanmaz.", null);
        }

        // The correct rate uses all submitted answers, unlike discrimination
        // which requires complete, comparable attempts.
        var note = answeredCount < MinimumSample ? null : correctRate switch
        {
            <= 0.10 => "Doğru yanıt oranı çok düşük. Soru dilini ve hedeflenen zorluğu kontrol edin.",
            >= 0.90 => "Doğru yanıt oranı çok yüksek. Sorunun temel kazanımı ölçüp ölçmediğini kontrol edin.",
            _ => null
        };

        if (sampleSize is null)
            return new("single", "Tek soru", "Karşılaştırma için en az iki soru gerekir.", note);
        if (sampleSize < MinimumSample)
            return new("insufficient", "Yetersiz örneklem",
                $"Bu soruyu içeren {sampleSize} tam oturum var. En az {MinimumSample} gerekir.", note);

        return discrimination switch
        {
            null => new("no_variance", "Değişkenlik yok",
                "Bu sorunun yanıt puanı veya diğer soruların toplam puanı tüm tam oturumlarda aynı.", note),
            < 0 => new("negative", "Negatif",
                "Önce cevap anahtarını, ardından soru kökünü ve birden çok doğru seçenek olasılığını kontrol edin.", note),
            < 0.20 => new("weak", "Zayıf",
                "Kazanımla uyumu ve yanlış seçeneklerin ayırt edici olup olmadığını inceleyin.", note),
            < 0.30 => new("fair", "Geliştirilebilir",
                "Soru kökünü ve seçenekleri gözden geçirip sonraki uygulamada yeniden değerlendirin.", note),
            < 0.40 => new("good", "İyi",
                "Soru bu grupta iyi ayırt ediyor. Sonraki uygulamalarda sonucu izleyin.", note),
            _ => new("strong", "Çok iyi",
                "Soru bu grupta yüksek ve düşük performansı güçlü biçimde ayırt ediyor.", note)
        };
    }
}
