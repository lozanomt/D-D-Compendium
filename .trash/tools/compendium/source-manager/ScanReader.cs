using System;
using System.Linq;
using System.Text;
using System.Web.Script.Serialization;
using Windows.Globalization;
using Windows.Graphics.Imaging;
using Windows.Media.Ocr;
using Windows.Storage;

// One input image path and one JSON array of word rectangles per line.
internal class ScanReader {
    static void Main() {
        Console.InputEncoding = Console.OutputEncoding = new UTF8Encoding(false);
        var engine = OcrEngine.TryCreateFromLanguage(new Language("en-US"));
        if (engine == null) throw new InvalidOperationException("Windows English OCR is unavailable.");
        var json = new JavaScriptSerializer();
        string path;
        while ((path = Console.ReadLine()) != null) {
            var file = StorageFile.GetFileFromPathAsync(path).AsTask().GetAwaiter().GetResult();
            using (var stream = file.OpenReadAsync().AsTask().GetAwaiter().GetResult()) {
                var decoder = BitmapDecoder.CreateAsync(stream).AsTask().GetAwaiter().GetResult();
                using (var bitmap = decoder.GetSoftwareBitmapAsync(BitmapPixelFormat.Bgra8,
                        BitmapAlphaMode.Ignore).AsTask().GetAwaiter().GetResult()) {
                    var result = engine.RecognizeAsync(bitmap).AsTask().GetAwaiter().GetResult();
                    Console.WriteLine(json.Serialize(result.Lines.Select(line => line.Words.Select(word => {
                        var r = word.BoundingRect;
                        return new object[] { word.Text, r.X, r.Y, r.Width, r.Height };
                    }).ToArray()).ToArray()));
                }
            }
        }
    }
}
