using Microsoft.AspNetCore.Identity;

namespace Exam.Api;

internal static class DemoData
{
    private const string DemoPassword = "SinavDemo123!";
    private const string InstructorId = "demo-instructor";

    public static ExamState Create()
    {
        var state = new ExamState
        {
            Users =
            [
                User("demo-admin", "admin@sinav.local", "Demo Yönetici", ExamRoles.Admin),
                User(InstructorId, "egitmen@sinav.local", "Demo Eğitmen", ExamRoles.Instructor),
                User("demo-student", "ogrenci@sinav.local", "Demo Öğrenci", ExamRoles.Student)
            ],
            Questions =
            [
                Question("alg-01", "Algoritmalar", "easy", "Tekrarlanan bir işlem için hangi yapı kullanılır?", 1,
                    "Sabit", "Döngü", "Yorum satırı", "Atama"),
                Question("alg-02", "Algoritmalar", "easy", "FIFO hangi veri yapısının çalışma biçimidir?", 0,
                    "Kuyruk", "Yığın", "Ağaç", "Graf"),
                Question("alg-03", "Algoritmalar", "medium", "İkili arama için dizi hangi özelliğe sahip olmalıdır?", 2,
                    "Elemanları benzersiz olmalı", "Uzunluğu çift olmalı", "Sıralı olmalı", "Yalnızca tamsayı içermeli"),
                Question("alg-04", "Algoritmalar", "medium", "Bir dizide doğrusal aramanın en kötü durum zaman karmaşıklığı nedir?", 1,
                    "O(1)", "O(n)", "O(log n)", "O(n²)"),
                Question("alg-05", "Algoritmalar", "hard", "Birleştirmeli sıralamanın en kötü durum zaman karmaşıklığı nedir?", 3,
                    "O(n²)", "O(n)", "O(log n)", "O(n log n)"),
                Question("alg-06", "Algoritmalar", "hard", "Ağırlıksız bir grafta en az kenarlı yolu hangi tarama bulur?", 2,
                    "Derinlik öncelikli", "Kökten başlama", "Genişlik öncelikli", "Sonradan dolaşma"),
                Question("db-01", "Veritabanı", "easy", "Tablodan kayıt okumak için hangi SQL komutu kullanılır?", 0,
                    "SELECT", "INSERT", "DELETE", "UPDATE"),
                Question("db-02", "Veritabanı", "easy", "Bir tablonun satırını benzersiz tanımlamak için ne kullanılır?", 3,
                    "Görünüm", "Varsayılan değer", "Dış anahtar", "Birincil anahtar"),
                Question("db-03", "Veritabanı", "medium", "Gruplanmış sonuçları koşula göre süzen SQL ifadesi hangisidir?", 2,
                    "WHERE", "ORDER BY", "HAVING", "LIMIT"),
                Question("db-04", "Veritabanı", "medium", "İki tabloda da eşleşen satırları hangi birleştirme getirir?", 1,
                    "CROSS JOIN", "INNER JOIN", "LEFT JOIN", "FULL JOIN"),
                Question("db-05", "Veritabanı", "hard", "Bir işlemin tüm adımlarının birlikte tamamlanması veya geri alınması hangi ACID özelliğidir?", 1,
                    "Tutarlılık", "Atomiklik", "Yalıtım", "Kalıcılık"),
                Question("db-06", "Veritabanı", "hard", "Commit edilmiş verinin sunucu yeniden başlatıldığında korunması hangi ACID özelliğidir?", 3,
                    "Atomiklik", "Tutarlılık", "Yalıtım", "Kalıcılık")
            ]
        };

        var quotas = new TopicQuota[] { new("Algoritmalar", 3), new("Veritabanı", 3) };
        state.Exams.Add(new ExamDefinition("demo-fixed", InstructorId, "Bilgisayar Bilimleri · Klasik",
            "fixed", 15, quotas, state.Questions.ToArray()) { Published = true });
        state.Exams.Add(new ExamDefinition("demo-adaptive", InstructorId, "Bilgisayar Bilimleri · Adaptif",
            "adaptive", 15, quotas, state.Questions.ToArray()) { Published = true });
        return state;
    }

    private static ExamUser User(string id, string email, string name, string role)
    {
        var user = new ExamUser(id, email, name, role, "");
        return user with { PasswordHash = new PasswordHasher<ExamUser>().HashPassword(user, DemoPassword) };
    }

    private static Question Question(string id, string topic, string difficulty, string prompt,
        int correctIndex, params string[] options) =>
        new(id, InstructorId, prompt, topic, difficulty, options, correctIndex);
}
