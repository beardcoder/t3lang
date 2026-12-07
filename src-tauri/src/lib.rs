use serde::{Deserialize, Serialize};
use std::fs;
use std::path::Path;
use std::sync::Mutex;
use walkdir::WalkDir;

/// Project folder passed on the command line (if any), resolved at startup.
struct LaunchArgs(Mutex<Option<String>>);

/// HTTP client for the translation backends.
fn http() -> reqwest::Client {
    if rustls::crypto::CryptoProvider::get_default().is_none() {
        // Same provider the updater installs; aws-lc-rs (post-quantum) would add a large C dependency.
        #[allow(deprecated)]
        let _ = rustls::crypto::ring::default_provider().install_default();
    }
    reqwest::Client::new()
}

#[derive(Deserialize)]
struct DeeplResponse {
    translations: Vec<DeeplText>,
}

#[derive(Deserialize)]
struct DeeplText {
    text: String,
}

/// Translate texts with DeepL. Runs in Rust because the DeepL API does not allow browser (CORS) requests.
/// `xml` turns on DeepL's XML tag handling for texts that contain inline markup.
#[tauri::command]
async fn deepl_translate(
    api_key: String,
    texts: Vec<String>,
    source_lang: String,
    target_lang: String,
    xml: bool,
) -> Result<Vec<String>, String> {
    let key = api_key.trim();
    // Free-plan keys end in ":fx" and must use the free endpoint.
    let host = if key.ends_with(":fx") {
        "api-free.deepl.com"
    } else {
        "api.deepl.com"
    };
    let mut body = serde_json::json!({
        "text": texts,
        "source_lang": source_lang,
        "target_lang": target_lang,
        "preserve_formatting": true
    });
    if xml {
        body["tag_handling"] = "xml".into();
    }
    let res = http()
        .post(format!("https://{host}/v2/translate"))
        .header("Authorization", format!("DeepL-Auth-Key {key}"))
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("Could not reach DeepL: {e}"))?;
    let status = res.status();
    if !status.is_success() {
        let detail = res.text().await.unwrap_or_default();
        return Err(match status.as_u16() {
            403 => "DeepL rejected the API key".to_string(),
            456 => "DeepL quota exceeded".to_string(),
            _ => format!("DeepL error {status}: {detail}"),
        });
    }
    let data: DeeplResponse = res.json().await.map_err(|e| e.to_string())?;
    Ok(data.translations.into_iter().map(|t| t.text).collect())
}

#[derive(Deserialize)]
struct OllamaTags {
    models: Vec<OllamaModel>,
}

#[derive(Deserialize)]
struct OllamaModel {
    name: String,
}

#[derive(Deserialize)]
struct OllamaChat {
    message: OllamaMessage,
}

#[derive(Deserialize)]
struct OllamaMessage {
    content: String,
}

fn ollama_unreachable(url: &str, e: reqwest::Error) -> String {
    format!("Could not reach Ollama at {url}. Is it running? ({e})")
}

/// Names of the models installed in the Ollama instance at `url`.
#[tauri::command]
async fn ollama_models(url: String) -> Result<Vec<String>, String> {
    let url = url.trim_end_matches('/');
    let res = http()
        .get(format!("{url}/api/tags"))
        .send()
        .await
        .map_err(|e| ollama_unreachable(url, e))?;
    let tags: OllamaTags = res.json().await.map_err(|e| e.to_string())?;
    Ok(tags.models.into_iter().map(|m| m.name).collect())
}

/// Ask an Ollama model for one answer per text, with `instructions` as the system prompt.
#[tauri::command]
async fn ollama_translate(
    url: String,
    model: String,
    instructions: String,
    texts: Vec<String>,
) -> Result<Vec<String>, String> {
    let url = url.trim_end_matches('/');
    let client = http();
    let mut out = Vec::with_capacity(texts.len());
    for text in texts {
        let body = serde_json::json!({
            "model": model,
            "stream": false,
            "think": false,
            "options": { "temperature": 0 },
            "messages": [
                { "role": "system", "content": instructions },
                { "role": "user", "content": text }
            ]
        });
        let res = client
            .post(format!("{url}/api/chat"))
            .json(&body)
            .send()
            .await
            .map_err(|e| ollama_unreachable(url, e))?;
        if !res.status().is_success() {
            let status = res.status();
            let detail = res.text().await.unwrap_or_default();
            return Err(format!("Ollama error {status}: {detail}"));
        }
        let chat: OllamaChat = res.json().await.map_err(|e| e.to_string())?;
        out.push(chat.message.content);
    }
    Ok(out)
}

/// Path of the bundled Apple Intelligence helper (a sidecar next to the app binary).
#[cfg(target_os = "macos")]
fn apple_ai_helper() -> Result<std::path::PathBuf, String> {
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    Ok(exe.with_file_name("apple-ai"))
}

/// Run the helper; its stderr is the error message shown to the user.
#[cfg(target_os = "macos")]
fn run_apple_ai(arg: &str, input: Option<String>) -> Result<String, String> {
    use std::io::Write;
    use std::process::{Command, Stdio};
    let mut child = Command::new(apple_ai_helper()?)
        .arg(arg)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Apple Intelligence helper missing: {e}"))?;
    if let Some(input) = input {
        child
            .stdin
            .take()
            .ok_or("no stdin")?
            .write_all(input.as_bytes())
            .map_err(|e| e.to_string())?;
    }
    let out = child.wait_with_output().map_err(|e| e.to_string())?;
    if out.status.success() {
        Ok(String::from_utf8_lossy(&out.stdout).into_owned())
    } else {
        Err(String::from_utf8_lossy(&out.stderr).into_owned())
    }
}

#[cfg(not(target_os = "macos"))]
fn run_apple_ai(_arg: &str, _input: Option<String>) -> Result<String, String> {
    Err("Apple Intelligence is only available on macOS".into())
}

/// Ok when the on-device Apple Intelligence model can be used, otherwise the reason.
#[tauri::command]
async fn apple_ai_status() -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(|| run_apple_ai("status", None).map(|_| ()))
        .await
        .map_err(|e| e.to_string())?
}

/// One answer per text from the on-device Apple Intelligence model.
#[tauri::command]
async fn apple_ai_translate(
    instructions: String,
    texts: Vec<String>,
) -> Result<Vec<String>, String> {
    let input = serde_json::json!({ "instructions": instructions, "texts": texts }).to_string();
    let out = tauri::async_runtime::spawn_blocking(move || run_apple_ai("translate", Some(input)))
        .await
        .map_err(|e| e.to_string())??;
    serde_json::from_str(&out).map_err(|e| e.to_string())
}

/// Returns the project folder the app was launched with (`t3lang <folder>`).
#[tauri::command]
fn initial_project(state: tauri::State<LaunchArgs>) -> Option<String> {
    state.0.lock().ok().and_then(|g| g.clone())
}

/// Resolve a CLI argument into an absolute path (file or directory).
/// The frontend opens a directory as a project and a file as a single catalog.
fn resolve_launch_path() -> Option<String> {
    let arg = std::env::args().skip(1).find(|a| !a.starts_with('-'))?;
    let abs = fs::canonicalize(&arg).ok()?;
    Some(abs.to_string_lossy().to_string())
}

#[derive(Serialize)]
pub struct ScannedFile {
    /// Absolute path of the .xlf file
    path: String,
    /// Path relative to the scanned root
    rel_path: String,
    /// Directory of the file relative to the root (empty for root)
    rel_dir: String,
    /// File name only, e.g. "de.locallang.xlf"
    name: String,
    /// File size in bytes
    size: u64,
}

/// Recursively scan a directory for XLIFF files (.xlf / .xliff).
#[tauri::command]
fn scan_project(root: String) -> Result<Vec<ScannedFile>, String> {
    let root_path = Path::new(&root);
    if !root_path.is_dir() {
        return Err(format!("Not a directory: {root}"));
    }
    let mut out = Vec::new();
    for entry in WalkDir::new(root_path)
        .follow_links(false)
        .into_iter()
        .filter_entry(|e| {
            // skip common noise directories
            let name = e.file_name().to_string_lossy();
            !matches!(
                name.as_ref(),
                "node_modules" | "vendor" | ".git" | ".ddev" | "var"
            )
        })
        .filter_map(|e| e.ok())
    {
        if !entry.file_type().is_file() {
            continue;
        }
        let p = entry.path();
        let ext = p
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.to_ascii_lowercase())
            .unwrap_or_default();
        if ext != "xlf" && ext != "xliff" {
            continue;
        }
        let rel = p.strip_prefix(root_path).unwrap_or(p);
        let rel_path = rel.to_string_lossy().replace('\\', "/");
        let rel_dir = rel
            .parent()
            .map(|d| d.to_string_lossy().replace('\\', "/"))
            .unwrap_or_default();
        let size = entry.metadata().map(|m| m.len()).unwrap_or(0);
        out.push(ScannedFile {
            path: p.to_string_lossy().to_string(),
            rel_path,
            rel_dir,
            name: p.file_name().unwrap().to_string_lossy().to_string(),
            size,
        });
    }
    out.sort_by(|a, b| a.rel_path.cmp(&b.rel_path));
    Ok(out)
}

#[tauri::command]
fn read_text_file(path: String) -> Result<String, String> {
    fs::read_to_string(&path).map_err(|e| format!("{path}: {e}"))
}

#[tauri::command]
fn write_text_file(path: String, contents: String) -> Result<(), String> {
    if let Some(parent) = Path::new(&path).parent() {
        fs::create_dir_all(parent).map_err(|e| format!("{}: {e}", parent.display()))?;
    }
    fs::write(&path, contents).map_err(|e| format!("{path}: {e}"))
}

#[tauri::command]
fn file_exists(path: String) -> bool {
    Path::new(&path).exists()
}

/// Move files to the system trash (never a permanent delete).
/// Paths that don't exist are skipped.
#[tauri::command]
fn trash_paths(paths: Vec<String>) -> Result<(), String> {
    let existing: Vec<&String> = paths.iter().filter(|p| Path::new(p).exists()).collect();
    if existing.is_empty() {
        return Ok(());
    }
    trash::delete_all(&existing).map_err(|e| e.to_string())
}

/// Install a `t3lang` command on PATH by symlinking the current executable.
/// Returns the path the CLI was installed to.
#[tauri::command]
fn install_cli() -> Result<String, String> {
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;

    #[cfg(unix)]
    {
        use std::os::unix::fs::symlink;
        let home = std::env::var("HOME").unwrap_or_default();
        let candidates = [
            "/usr/local/bin".to_string(),
            format!("{home}/.local/bin"),
            format!("{home}/bin"),
        ];
        let mut last_err = String::from("no writable directory found on PATH");
        for dir in candidates {
            let dir_path = Path::new(&dir);
            if dir_path != Path::new("/usr/local/bin") {
                let _ = fs::create_dir_all(dir_path);
            }
            if !dir_path.is_dir() {
                continue;
            }
            let target = dir_path.join("t3lang");
            let _ = fs::remove_file(&target);
            match symlink(&exe, &target) {
                Ok(_) => return Ok(target.to_string_lossy().to_string()),
                Err(e) => last_err = format!("{dir}: {e}"),
            }
        }
        Err(last_err)
    }

    #[cfg(windows)]
    {
        Err(format!(
            "On Windows, add this folder to your PATH: {}",
            exe.parent()
                .map(|p| p.to_string_lossy().to_string())
                .unwrap_or_default()
        ))
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(LaunchArgs(Mutex::new(resolve_launch_path())))
        .setup(|_app| {
            #[cfg(target_os = "macos")]
            {
                use tauri::Manager;
                use window_vibrancy::{
                    apply_vibrancy, NSVisualEffectMaterial, NSVisualEffectState,
                };
                if let Some(window) = _app.get_webview_window("main") {
                    let _ = apply_vibrancy(
                        &window,
                        NSVisualEffectMaterial::Sidebar,
                        Some(NSVisualEffectState::Active),
                        Some(12.0),
                    );
                }
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            scan_project,
            read_text_file,
            write_text_file,
            file_exists,
            trash_paths,
            initial_project,
            install_cli,
            deepl_translate,
            ollama_models,
            ollama_translate,
            apple_ai_status,
            apple_ai_translate
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
