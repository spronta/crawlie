//! Tauri shell for crawlie. A thin layer over `crawlie-core`: crawl commands
//! that stream progress, plus saved-report history backed by the core
//! `ReportStore` in the app data directory.

mod agents;
mod pictures;

use crawlie_core::{
    crawl, report_html, CancelToken, CrawlConfig, CrawlDiff, CrawlResult, ReportMeta, ReportStore,
};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::menu::Menu;
#[cfg(target_os = "macos")]
use tauri::menu::MenuItem;
use tauri::{AppHandle, Emitter, Manager, State};

#[derive(Default)]
struct CrawlState {
    cancel: Mutex<Option<CancelToken>>,
}

/// User-configurable app settings, persisted to `settings.json` in the app data
/// directory. Surfaced in the in-app Settings panel.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Settings {
    /// Check for a newer release when the app launches.
    check_on_launch: bool,
    /// Download and install updates automatically (no prompt).
    auto_update: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            check_on_launch: true,
            auto_update: false,
        }
    }
}

fn settings_path(app: &AppHandle) -> PathBuf {
    app.path()
        .app_data_dir()
        .unwrap_or_else(|_| PathBuf::from("."))
        .join("settings.json")
}

#[tauri::command]
fn get_settings(app: AppHandle) -> Settings {
    std::fs::read_to_string(settings_path(&app))
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

#[tauri::command]
fn set_settings(app: AppHandle, settings: Settings) -> Result<(), String> {
    let path = settings_path(&app);
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let body = serde_json::to_string_pretty(&settings).map_err(|e| e.to_string())?;
    std::fs::write(path, body).map_err(|e| e.to_string())
}

fn store(app: &AppHandle) -> ReportStore {
    let dir: PathBuf = app
        .path()
        .app_data_dir()
        .unwrap_or_else(|_| PathBuf::from("."))
        .join("reports");
    ReportStore::new(dir)
}

/// Drop the full page text before a crawl goes to the window. It's most of the
/// size and the window never shows it. The saved report keeps it.
fn lighten(mut result: CrawlResult) -> CrawlResult {
    for p in &mut result.pages {
        p.text = None;
        p.search_text = None;
        p.search_sections = Vec::new();
        p.headings = Vec::new();
    }
    result
}

/// Run a crawl, emitting `crawl-event` to the webview, then auto-save it to
/// history. Returns the full result.
#[tauri::command]
async fn start_crawl(app: AppHandle, config: CrawlConfig) -> Result<CrawlResult, String> {
    let token = CancelToken::new();
    {
        let state = app.state::<CrawlState>();
        *state.cancel.lock().unwrap() = Some(token.clone());
    }

    let emitter = app.clone();
    let on_event = move |evt| {
        let _ = emitter.emit("crawl-event", evt);
    };

    let result = crawl(config, on_event, token)
        .await
        .map_err(|e| e.to_string());

    {
        let state = app.state::<CrawlState>();
        *state.cancel.lock().unwrap() = None;
    }

    if let Ok(r) = &result {
        let _ = store(&app).save(r);
    }
    result.map(lighten)
}

#[tauri::command]
fn cancel_crawl(state: State<'_, CrawlState>) {
    if let Some(token) = state.cancel.lock().unwrap().as_ref() {
        token.cancel();
    }
}

#[tauri::command]
async fn list_reports(app: AppHandle) -> Vec<ReportMeta> {
    store(&app).list()
}

#[tauri::command]
async fn load_report(app: AppHandle, id: String) -> Option<CrawlResult> {
    store(&app).load(&id).map(lighten)
}

#[tauri::command]
async fn delete_report(app: AppHandle, id: String) -> Result<(), String> {
    store(&app).delete(&id).map_err(|e| e.to_string())
}

/// Compare two saved crawls (crawl-over-crawl trend). Returns `None` if either
/// id is unknown.
#[tauri::command]
async fn diff_reports(
    app: AppHandle,
    old_id: String,
    new_id: String,
) -> Result<Option<CrawlDiff>, String> {
    store(&app)
        .diff(&old_id, &new_id)
        .map_err(|e| e.to_string())
}

/// Render a shareable, self-contained HTML report and save it (to Downloads if
/// possible). Returns the absolute path written.
#[tauri::command]
async fn save_html_report(app: AppHandle, result: CrawlResult) -> Result<String, String> {
    let html = report_html::render(&result);
    let host = url::Url::parse(&result.config.url)
        .ok()
        .and_then(|u| u.host_str().map(|h| h.replace('.', "-")))
        .unwrap_or_else(|| "site".into());
    let name = format!("crawlie-{host}-{}.html", result.started_at);

    let dir = app
        .path()
        .download_dir()
        .or_else(|_| app.path().app_data_dir())
        .map_err(|e| e.to_string())?;
    let _ = std::fs::create_dir_all(&dir);
    let path = dir.join(name);
    std::fs::write(&path, html).map_err(|e| e.to_string())?;
    Ok(path.to_string_lossy().to_string())
}

/// Save a map, spreadsheet or report to Downloads without replacing an older
/// one. Returns where it went.
#[tauri::command]
async fn save_file(app: AppHandle, name: String, text: String) -> Result<String, String> {
    let name: String = name
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || " -._()".contains(c) {
                c
            } else {
                '-'
            }
        })
        .collect();
    let name = name.trim_matches(['.', ' ', '-']);
    let (stem, kind) = name.rsplit_once('.').ok_or("that file has no type")?;
    if !["html", "csv", "json", "xml"].contains(&kind) {
        return Err("that kind of file can't be saved".into());
    }
    let dir = app
        .path()
        .download_dir()
        .or_else(|_| app.path().app_data_dir())
        .map_err(|e| e.to_string())?;
    let _ = std::fs::create_dir_all(&dir);
    let mut path = dir.join(name);
    let mut n = 2;
    while path.exists() {
        path = dir.join(format!("{stem} {n}.{kind}"));
        n += 1;
    }
    std::fs::write(&path, text).map_err(|e| e.to_string())?;
    Ok(path.to_string_lossy().to_string())
}

/// The usual menu bar, with "Check for Updates…" where Mac apps keep it.
fn menu(app: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let menu = Menu::default(app)?;
    #[cfg(target_os = "macos")]
    if let Some(first) = menu.items()?.first().and_then(|m| m.as_submenu()) {
        let look = MenuItem::with_id(app, "update", "Check for Updates…", true, None::<&str>)?;
        first.insert(&look, 1)?;
    }
    Ok(menu)
}

fn context() -> tauri::Context {
    tauri::generate_context!()
}

/// Started by a coding agent: answer it instead of opening a window.
pub fn serve_agent() {
    agents::serve(&context().config().identifier);
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_opener::init())
        .menu(menu)
        .on_menu_event(|app, event| {
            if event.id() == "update" {
                let _ = app.emit("look-for-update", ());
            }
        })
        .manage(CrawlState::default())
        .manage(pictures::Pictures::default())
        .register_asynchronous_uri_scheme_protocol("pic", |ctx, request, responder| {
            let app = ctx.app_handle().clone();
            let path = request.uri().path().to_string();
            std::thread::spawn(move || responder.respond(pictures::serve(&app, &path)));
        })
        .invoke_handler(tauri::generate_handler![
            start_crawl,
            cancel_crawl,
            list_reports,
            load_report,
            delete_report,
            diff_reports,
            save_html_report,
            save_file,
            get_settings,
            set_settings,
            agents::list_agents,
            agents::connect_agent,
            agents::agent_setup,
            agents::set_open,
            pictures::pictures_available,
            pictures::saved_pictures,
            pictures::recent_pictures,
            pictures::take_pictures,
            pictures::take_whole_page,
            pictures::stop_pictures,
            pictures::picture_data
        ])
        .build(context())
        .expect("error while running crawlie")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                pictures::quit(app);
                agents::quit(app);
            }
        });
}
