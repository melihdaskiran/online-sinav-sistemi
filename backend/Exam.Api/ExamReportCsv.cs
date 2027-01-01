using System.Globalization;
using System.Text;

namespace Exam.Api;

internal static class ExamReportCsv
{
    public static byte[] Create(ExamReportSummaryView report)
    {
        var output = new StringBuilder("\uFEFF");
        Row(output, "Bölüm", "Gösterge", "Değer", "Yanıt sayısı", "Doğru yanıt oranı", "Ortalama süre (sn)", "Ayırt edicilik", "Ayırt edicilik örneklemi",
            "Soru değerlendirmesi", "Öneri", "Doğru yanıt oranı yorumu");
        Summary("Atanan öğrenci", report.AssignedCount);
        Summary("Katılmayan öğrenci", report.AbsentCount);
        Summary("Katılım oranı", report.ParticipationRate);
        if (report.Mode == "adaptive")
        {
            Row(output, "Yorum", "Adaptif sınavda öğrenciler farklı sorular görebilir. Ham puanları karşılaştırırken soru dağılımını dikkate alın.");
        }
        Summary("Başlatılan oturum", report.AttemptCount);
        Summary("Tamamlanan oturum", report.CompletedCount);
        Summary("Ortalama", report.Mean);
        Summary("Medyan", report.Median);
        Summary("Standart sapma", report.StdDev);

        foreach (var bucket in report.Distribution)
        {
            Row(output, "Puan dağılımı", bucket.Label, Number(bucket.Count));
        }
        foreach (var question in report.Questions)
        {
            Row(output, "Soru", SpreadsheetText(question.Prompt), "", Number(question.AnsweredCount),
                Number(question.CorrectRate), Number(question.AverageSeconds), Number(question.Discrimination),
                Number(question.DiscriminationSampleSize), question.Quality.Label, question.Quality.Guidance,
                question.Quality.DifficultyNote ?? "");
        }

        return Encoding.UTF8.GetBytes(output.ToString());

        void Summary(string label, double? value) => Row(output, "Sınav özeti", label, Number(value));
    }

    private static string Number(double? value) => value?.ToString(CultureInfo.InvariantCulture) ?? "";

    private static string SpreadsheetText(string text)
    {
        var first = text.FirstOrDefault(character =>
            !char.IsWhiteSpace(character) && !char.IsControl(character)
            && char.GetUnicodeCategory(character) != UnicodeCategory.Format);
        return first is '=' or '+' or '-' or '@' ? "'" + text : text;
    }

    private static void Row(StringBuilder output, params string[] fields)
    {
        // Keep the same column count for summary, distribution and question rows.
        const int columns = 11;
        output.AppendJoin(',', fields.Concat(Enumerable.Repeat("", columns - fields.Length))
            .Select(field => "\"" + field.Replace("\"", "\"\"") + "\""));
        output.Append("\r\n");
    }
}
