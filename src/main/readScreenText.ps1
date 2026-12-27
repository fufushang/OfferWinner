$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Graphics.Imaging.BitmapDecoder,Windows.Graphics.Imaging,ContentType=WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine,Windows.Foundation,ContentType=WindowsRuntime]
$null = [Windows.Globalization.Language,Windows.Globalization,ContentType=WindowsRuntime]
$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.IsGenericMethod -and $_.GetParameters().Count -eq 1 -and
    $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
} | Select-Object -First 1
function Await-Result($operation, $type) {
    $task = $asTask.MakeGenericMethod($type).Invoke($null, @($operation))
    $task.GetAwaiter().GetResult()
}
$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage([Windows.Globalization.Language]::new('en-US'))
if (!$engine) { $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages() }
if (!$engine) { exit 2 }
$bytes = [Convert]::FromBase64String([Console]::In.ReadToEnd())
$memory = [IO.MemoryStream]::new($bytes)
$stream = [System.IO.WindowsRuntimeStreamExtensions]::AsRandomAccessStream($memory)
$decoder = Await-Result ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
$bitmap = Await-Result ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap,Windows.Graphics.Imaging,ContentType=WindowsRuntime])
$result = Await-Result ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult,Windows.Foundation,ContentType=WindowsRuntime])
foreach ($line in $result.Lines) { [Console]::WriteLine($line.Text) }
# A non-English recognizer can confuse Latin digits with similar glyphs.
# Re-read the page at a larger scale and supply both readings.
$ambiguous = @($result.Lines | Where-Object { $_.Text -match '[a-zA-Z]' -and $_.Text -match '[\u3400-\u9fff]' })
if ($ambiguous.Count -and $engine.RecognizerLanguage.LanguageTag -notlike 'en*') {
    $scale = [Math]::Min(1.5, [Windows.Media.Ocr.OcrEngine]::MaxImageDimension / [Math]::Max($bitmap.PixelWidth, $bitmap.PixelHeight))
    if ($scale -gt 1.1) {
        $transform = [Windows.Graphics.Imaging.BitmapTransform,Windows.Graphics.Imaging,ContentType=WindowsRuntime]::new()
        $transform.InterpolationMode = 'Fant'
        $transform.ScaledWidth = [uint32]($bitmap.PixelWidth * $scale)
        $transform.ScaledHeight = [uint32]($bitmap.PixelHeight * $scale)
        $larger = Await-Result ($decoder.GetSoftwareBitmapAsync('Bgra8', 'Ignore', $transform, 'IgnoreExifOrientation', 'DoNotColorManage')) ([Windows.Graphics.Imaging.SoftwareBitmap])
        $second = Await-Result ($engine.RecognizeAsync($larger)) ([Windows.Media.Ocr.OcrResult])
        [Console]::WriteLine('Alternate OCR of the same screenshot at larger scale:')
        foreach ($line in $second.Lines) { [Console]::WriteLine($line.Text) }
    }
}
