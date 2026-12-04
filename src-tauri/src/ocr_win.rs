//! Local OCR through `Windows.Media.Ocr`.
//!
//! The only OCR path in Clipse that does not leave the machine: no network, no
//! external process, no temporary file, and therefore no consent to ask for
//! (`commands::ocr::run_ocr` checks `ocr.consented` only for the CLI engines).
//! It is also the only one that works on an install where no agentic coding CLI
//! has ever been installed — which is most of them.
//!
//! Everything here runs synchronously: the WinRT async operations are driven
//! with `IAsyncOperation::get()`, which blocks. Callers must therefore be on a
//! blocking thread (`run_ocr` uses `spawn_blocking`), not on an async-runtime
//! worker — those are the threads the capture paths run on.

use windows::core::HSTRING;
use windows::Globalization::Language;
use windows::Graphics::Imaging::{BitmapAlphaMode, BitmapDecoder, BitmapPixelFormat, SoftwareBitmap};
use windows::Media::Ocr::{OcrEngine, OcrLine, OcrWord};
use windows::Storage::Streams::{DataWriter, InMemoryRandomAccessStream};
use windows::Win32::System::Com::{CoInitializeEx, COINIT_MULTITHREADED};

/// BCP-47 tags of every recognizer the machine actually has, e.g. `["ja-JP",
/// "en-US"]`.
///
/// Logged on every run rather than merely on failure, because "Windows OCR read
/// this badly" and "Windows OCR read this with the *English* recognizer" are
/// indistinguishable from the output alone — and the second one is a missing
/// language feature, not a quality ceiling. Without this line a field report
/// cannot tell the two apart.
pub fn available_languages() -> Vec<String> {
    let mut out = Vec::new();
    if let Ok(langs) = OcrEngine::AvailableRecognizerLanguages() {
        if let Ok(n) = langs.Size() {
            for i in 0..n {
                if let Ok(tag) = langs.GetAt(i).and_then(|l| l.LanguageTag()) {
                    out.push(tag.to_string_lossy());
                }
            }
        }
    }
    out
}

/// Builds an engine, and reports which recognizer language it ended up on.
///
/// `TryCreateFromUserProfileLanguages` is the right first choice — it follows
/// the user's own Windows language order, so Japanese Windows gets the Japanese
/// recognizer with no setting of ours to configure. It fails when none of those
/// languages has an OCR language feature installed, which is a real
/// configuration (the OCR recognizer is a separate optional feature from the
/// display language), so fall back to whatever recognizer *is* present rather
/// than refusing: reading an English dialog on a Japanese machine with no
/// Japanese pack still works.
fn open_engine() -> Result<(OcrEngine, String), String> {
    if let Ok(engine) = OcrEngine::TryCreateFromUserProfileLanguages() {
        let tag = engine
            .RecognizerLanguage()
            .and_then(|l| l.LanguageTag())
            .map(|t| t.to_string_lossy())
            .unwrap_or_else(|_| "unknown".into());
        return Ok((engine, tag));
    }

    let available = available_languages();
    for tag in &available {
        let Ok(language) = Language::CreateLanguage(&HSTRING::from(tag.as_str())) else {
            continue;
        };
        if let Ok(engine) = OcrEngine::TryCreateFromLanguage(&language) {
            return Ok((engine, tag.clone()));
        }
    }

    // Not `?` on the WinRT error: windows-rs maps the WinRT "Try" pattern's
    // null return to `Error::empty()`, whose message is the empty string, so
    // propagating it shows the user a blank failure for the one cause they can
    // actually fix. (windows-core 0.58, `Type::from_abi` for interface types.)
    Err("Windows OCR has no recognizer installed for any of your languages. \
         Add one in Settings → Time & language → Language & region → the \
         language's three dots → Language options → Optional features → OCR."
        .into())
}

/// Reads `png` with the local engine and returns the recognized text.
pub fn recognize(png: &[u8]) -> Result<String, String> {
    // WinRT factory activation needs the calling thread to be in an apartment,
    // and tokio hands out blocking-pool threads that may never have been
    // initialized. MTA to match `uia_win.rs` and the `trash` dependency's
    // `coinit_multithreaded` feature — asking for a *different* apartment on a
    // thread already joined to one returns RPC_E_CHANGED_MODE. Harmless when
    // already initialized (S_FALSE), and a failure here surfaces as the
    // activation error below rather than needing its own branch.
    unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
    }

    let (engine, language) = open_engine()?;

    // Checked before decoding: a virtual-desktop capture across several
    // monitors can exceed the engine's limit, and `RecognizeAsync` then fails
    // with an opaque error well after the work of decoding. Deliberately *not*
    // downscaled to fit — scaling changes what the engine is being asked to
    // read, which is exactly the thing under measurement here.
    let max = OcrEngine::MaxImageDimension().unwrap_or(0);

    let bitmap = decode(png, max).map_err(|e| format!("Could not decode the image: {e}"))?;

    let result = engine
        .RecognizeAsync(&bitmap)
        .and_then(|op| op.get())
        .map_err(|e| format!("Windows OCR failed ({language}): {e}"))?;

    // Joined by newline from `Lines()` rather than taken from `OcrResult::Text()`:
    // that property joins every recognized word with a single space, so a
    // screenshot of a list, a table or a stack trace comes back as one
    // run-together line. The lines are already in the engine's reading order,
    // so this preserves the only structure it reports.
    let lines = result
        .Lines()
        .map_err(|e| format!("Windows OCR returned no lines: {e}"))?;
    let n = lines.Size().unwrap_or(0);
    let mut out = String::new();
    for i in 0..n {
        let Ok(line) = lines.GetAt(i) else { continue };
        // `Text()` is the fallback, not the primary — see `join_words`. A line
        // whose word geometry can't be read is still worth returning with the
        // engine's own spacing, which is wrong only for a space-less script.
        let text = join_words(&line)
            .or_else(|_| line.Text().map(|t| t.to_string_lossy()))
            .unwrap_or_default();
        out.push_str(&text);
        out.push('\n');
    }

    crate::diag::log(&format!(
        "ocr: windows engine lang={} lines={} chars={} recognizers=[{}]",
        language,
        n,
        out.len(),
        available_languages().join(" ")
    ));

    Ok(out.trim_end().to_string())
}

/// How wide a gap between two recognized words must be, as a fraction of their
/// height, before it is read as a space the writer actually typed.
///
/// A space is about a quarter of an em in most fonts and a word's bounding box
/// is about an em tall, so a real space lands near 0.25. The engine's own
/// segmentation of a space-less script leaves neighbouring characters touching
/// — a pixel or two, under 0.1 at any legible size. 0.15 sits between the two
/// with room on either side.
const SPACE_GAP_RATIO: f32 = 0.15;

/// Joins one line's words, inserting a space only where the engine's own
/// geometry puts one.
///
/// Deliberately not `OcrLine::Text()`, for the same reason `recognize` avoids
/// `OcrResult::Text()` one level up: it joins every word with a single space.
/// In English that is invisible, because the words had spaces between them
/// anyway. In Japanese it destroys the output — the recognizer segments a line
/// into roughly one word per character, so `では実測をどうぞ` comes back as
/// `で は 実 測 を ど う ぞ`. The words carry bounding boxes, so "was there a space
/// here?" is answerable from the pixels instead of assumed from the format.
///
/// The gap is measured against the taller of the two neighbours rather than a
/// line-wide font size, which the API does not report: a line mixing Japanese
/// with smaller Latin text has no single em to scale by.
fn join_words(line: &OcrLine) -> windows::core::Result<String> {
    let words = line.Words()?;
    let n = words.Size()?;
    let mut out = String::new();
    let mut prev: Option<(f32, f32)> = None;
    for i in 0..n {
        let word: OcrWord = words.GetAt(i)?;
        let rect = word.BoundingRect()?;
        if let Some((right, height)) = prev {
            if rect.X - right > SPACE_GAP_RATIO * height.max(rect.Height) {
                out.push(' ');
            }
        }
        out.push_str(&word.Text()?.to_string_lossy());
        prev = Some((rect.X + rect.Width, rect.Height));
    }
    Ok(out)
}

/// PNG bytes → a `SoftwareBitmap` the engine accepts.
fn decode(png: &[u8], max_dimension: u32) -> windows::core::Result<SoftwareBitmap> {
    let stream = InMemoryRandomAccessStream::new()?;
    let writer = DataWriter::CreateDataWriter(&stream)?;
    writer.WriteBytes(png)?;
    writer.StoreAsync()?.get()?;
    writer.FlushAsync()?.get()?;
    // The writer closes the stream it owns when it drops, and the decoder is
    // handed that same stream afterwards.
    writer.DetachStream()?;
    stream.Seek(0)?;

    let decoder = BitmapDecoder::CreateAsync(&stream)?.get()?;

    if max_dimension > 0 {
        let w = decoder.PixelWidth().unwrap_or(0);
        let h = decoder.PixelHeight().unwrap_or(0);
        if w > max_dimension || h > max_dimension {
            crate::diag::log(&format!(
                "ocr: windows engine image {w}x{h} exceeds max dimension {max_dimension}"
            ));
        }
    }

    let decoded = decoder.GetSoftwareBitmapAsync()?.get()?;
    // Explicit rather than relying on the decoder's default, which depends on
    // the source PNG's own colour type; a no-op when it already matches.
    SoftwareBitmap::ConvertWithAlpha(&decoded, BitmapPixelFormat::Bgra8, BitmapAlphaMode::Premultiplied)
}
