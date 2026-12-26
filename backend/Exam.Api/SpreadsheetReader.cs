using System.IO.Compression;
using System.Xml;
using System.Xml.Linq;

namespace Exam.Api;

internal static class SpreadsheetReader
{
    private const int FileLimit = 1024 * 1024;
    private const int PartLimit = 4 * FileLimit;

    public static string[][] Read(string? data)
    {
        if (data is null || data.Length > 4 * ((FileLimit + 2) / 3))
            throw new ApiError(400, "En fazla 1 MB boyutunda bir .xlsx dosyası yükleyin.");
        try
        {
            var bytes = Convert.FromBase64String(data);
            if (bytes.Length > FileLimit) throw new InvalidDataException();
            using var archive = new ZipArchive(new MemoryStream(bytes), ZipArchiveMode.Read);
            if (archive.Entries.Count > 256) throw new InvalidDataException();
            return ReadWorksheet(archive);
        }
        catch (Exception ex) when (ex is InvalidDataException or IOException or XmlException or FormatException
            or NotSupportedException or ArgumentException or OverflowException)
        {
            throw new ApiError(400, "Excel dosyası okunamadı. Listeyi yeni bir .xlsx dosyasının ilk sayfasına kaydedin.");
        }
    }

    private static XElement ReadPart(ZipArchive archive, string path)
    {
        var entry = archive.GetEntry(path) ?? throw new InvalidDataException();
        if (entry.Length > PartLimit) throw new InvalidDataException();
        using var stream = entry.Open();
        using var xml = XmlReader.Create(stream, new XmlReaderSettings
        {
            DtdProcessing = DtdProcessing.Prohibit, XmlResolver = null, MaxCharactersInDocument = PartLimit
        });
        return XElement.Load(xml);
    }

    private static string CellText(XElement element, XNamespace ns) =>
        string.Concat(element.Descendants(ns + "t").Select(text => text.Value));

    private static string[][] ReadWorksheet(ZipArchive archive)
    {
        var book = ReadPart(archive, "xl/workbook.xml");
        var sheet = book.Descendants(book.Name.Namespace + "sheet").FirstOrDefault();
        var id = sheet?.Attributes().FirstOrDefault(x => x.Name.LocalName == "id")?.Value
            ?? throw new InvalidDataException();
        var relations = ReadPart(archive, "xl/_rels/workbook.xml.rels");
        var target = relations.Elements().FirstOrDefault(item => (string?)item.Attribute("Id") == id &&
            (string?)item.Attribute("TargetMode") != "External")?.Attribute("Target")?.Value
            ?? throw new InvalidDataException();
        var path = target.StartsWith('/') ? target[1..] : "xl/" + target;
        if (!path.StartsWith("xl/worksheets/", StringComparison.Ordinal) || path.Contains(".."))
            throw new InvalidDataException();
        var pages = ReadPart(archive, path);
        var ns = pages.Name.Namespace;
        var shared = archive.GetEntry("xl/sharedStrings.xml") is null ? [] :
            ReadPart(archive, "xl/sharedStrings.xml").Elements(ns + "si").Select(item => CellText(item, ns)).ToArray();
        var rows = new List<string[]>();
        foreach (var row in pages.Element(ns + "sheetData")?.Elements(ns + "row") ?? [])
        {
            var cells = new List<string>();
            foreach (var cell in row.Elements(ns + "c"))
            {
                if (cell.Element(ns + "f") is not null || (string?)cell.Attribute("t") == "e")
                    throw new ApiError(400, "Excel formül veya hata içeriyor. Hücreleri değer olarak yapıştırın.");
                var raw = cell.Element(ns + "v")?.Value ?? "";
                var value = (string?)cell.Attribute("t") switch
                {
                    "inlineStr" => CellText(cell, ns),
                    "s" => int.TryParse(raw, out var i) && i >= 0 && i < shared.Length ? shared[i] : throw new InvalidDataException(),
                    _ => raw
                };
                if (value.Length > 256) throw new ApiError(400, "Hücrelerde en fazla 256 karakter kullanın.");
                var address = (string?)cell.Attribute("r");
                var column = address is { Length: > 0 } ? address[0] - 'A' : cells.Count;
                if (string.IsNullOrEmpty(value) && column >= 5) continue;
                if (column < cells.Count || column >= 5 || address is { Length: > 1 } && !char.IsAsciiDigit(address[1]))
                    throw new ApiError(400, "İlk beş sütunda yalnızca liste bilgilerini kullanın.");
                while (cells.Count < column) cells.Add("");
                cells.Add(value);
            }
            if (cells.All(string.IsNullOrWhiteSpace)) continue;
            if (rows.Count == 101) throw new ApiError(400, "En fazla 100 kayıt ve bir başlık satırı kullanın.");
            rows.Add(cells.ToArray());
        }
        return rows.ToArray();
    }
}
