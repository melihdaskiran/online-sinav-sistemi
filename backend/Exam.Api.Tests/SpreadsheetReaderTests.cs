using System.IO.Compression;
using System.Text;

namespace Exam.Api.Tests;

public sealed class SpreadsheetReaderTests
{
    private static string Workbook(string rows)
    {
        using var bytes = new MemoryStream();
        using (var zip = new ZipArchive(bytes, ZipArchiveMode.Create, leaveOpen: true))
        {
            void Write(string path, string text)
            {
                using var writer = new StreamWriter(zip.CreateEntry(path).Open(), new UTF8Encoding(false));
                writer.Write(text);
            }
            Write("xl/workbook.xml", """
                <workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"
                          xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
                  <sheets><sheet name="Öğrenciler" sheetId="3" r:id="rId2"/></sheets>
                </workbook>
                """);
            Write("xl/_rels/workbook.xml.rels", """
                <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
                  <Relationship Id="rId2" Target="worksheets/sheet3.xml"/>
                </Relationships>
                """);
            Write("xl/sharedStrings.xml", """
                <sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
                  <si><r><t>Öğren</t></r><r><t>ci</t></r></si>
                </sst>
                """);
            Write("xl/worksheets/sheet3.xml",
                $"""<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>{rows}</sheetData></worksheet>""");
        }
        return Convert.ToBase64String(bytes.ToArray());
    }

    [Fact]
    public void ReadsFirstSheetInWorkbookOrderAndPreservesEmptyColumns()
    {
        var encoded = Workbook("""
            <row><c r="A1" t="s"><v>0</v></c><c r="C1" t="inlineStr"><is><t>Şube A</t></is></c></row>
            <row><c r="A2"><v>2026</v></c></row>
            <row><c r="A3"/></row>
            """);
        var rows = SpreadsheetReader.Read(encoded);
        Assert.Equal(2, rows.Length);
        Assert.Equal(["Öğrenci", "", "Şube A"], rows[0]);
        Assert.Equal(["2026"], rows[1]);
    }

    [Fact]
    public void RejectsCorruptFilesFormulasAndLongLists()
    {
        Assert.Throws<ApiError>(() => SpreadsheetReader.Read("not-a-workbook"));
        Assert.Throws<ApiError>(() => SpreadsheetReader.Read(Workbook("<row><c><f>1+1</f><v>2</v></c></row>")));
        Assert.Throws<ApiError>(() => SpreadsheetReader.Read(Workbook(string.Concat(
            Enumerable.Repeat("<row><c><v>1</v></c></row>", 102)))));
    }
}
