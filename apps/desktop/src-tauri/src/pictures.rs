//! Pictures of pages for the map: a queue, a few tabs working through it, and
//! a folder of saved pictures per site.
//!
//! The window asks for pictures of a list of pages; each one is announced with
//! a `picture` event as it's saved. Chrome only runs while there are pictures
//! to take and closes itself shortly after the last one.

use crawlie_core::pictures::{Camera, Device, Mark, Tab};
use serde::{Deserialize, Serialize};
use std::collections::VecDeque;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::sync::{oneshot, Notify};
use url::Url;

/// Tabs working at once. More than this mostly makes the site's own server slow.
const TABS: usize = 5;
/// How long Chrome waits for more work before closing.
const IDLE: Duration = Duration::from_secs(12);

#[derive(Default)]
pub struct Pictures(Arc<Inner>);

#[derive(Default)]
struct Inner {
    queue: Mutex<Queue>,
    wake: Notify,
    chrome: AtomicU32,
}

#[derive(Default)]
struct Queue {
    jobs: VecDeque<Job>,
    running: bool,
}

struct Job {
    site: String,
    /// The address exactly as the window wrote it, so it can match it up again.
    id: String,
    url: Url,
    device: Device,
    /// Present when someone is waiting for the whole page, not just the top.
    whole: Option<oneshot::Sender<Result<Whole, String>>>,
}

/// What the window hears after each picture.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Taken {
    url: String,
    device: Device,
    /// Name of the saved picture, or nothing if the page couldn't be opened.
    key: Option<String>,
    at: u64,
    left: usize,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Whole {
    key: String,
    at: u64,
    width: u32,
    height: u32,
    marks: Vec<Mark>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Saved {
    url: String,
    device: Device,
    key: String,
    at: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Recent {
    site: String,
    key: String,
    at: u64,
}

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// Letters, digits, dots and dashes only, so a name can never leave its folder.
fn safe(name: &str) -> String {
    name.to_lowercase()
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '.' {
                c
            } else {
                '-'
            }
        })
        .collect::<String>()
        .trim_matches(['.', '-'])
        .to_string()
}

fn key(url: &str, device: Device) -> String {
    // FNV-1a: short, and the same on every run.
    let hash = url.bytes().fold(0xcbf29ce484222325u64, |h, b| {
        (h ^ b as u64).wrapping_mul(0x100000001b3)
    });
    let d = if device == Device::Phone { "p" } else { "d" };
    format!("{hash:016x}{d}")
}

fn root(app: &AppHandle) -> PathBuf {
    app.path()
        .app_cache_dir()
        .unwrap_or_else(|_| std::env::temp_dir())
        .join("pictures")
}

fn age(path: &std::path::Path) -> Option<u64> {
    let t = std::fs::metadata(path).ok()?.modified().ok()?;
    Some(t.duration_since(UNIX_EPOCH).ok()?.as_millis() as u64)
}

#[tauri::command]
pub fn pictures_available() -> bool {
    Camera::available()
}

/// Pictures already saved for these pages.
#[tauri::command]
pub async fn saved_pictures(app: AppHandle, site: String, urls: Vec<String>) -> Vec<Saved> {
    let dir = root(&app).join(safe(&site));
    let mut out = Vec::new();
    for url in urls {
        for device in [Device::Desktop, Device::Phone] {
            let key = key(&url, device);
            if let Some(at) = age(&dir.join(format!("{key}-l.webp"))) {
                out.push(Saved {
                    url: url.clone(),
                    device,
                    key,
                    at,
                });
            }
        }
    }
    out
}

/// Add pages to the queue. Returns straight away; listen for `picture`.
#[tauri::command]
pub fn take_pictures(
    app: AppHandle,
    state: State<'_, Pictures>,
    site: String,
    urls: Vec<String>,
    device: Device,
) {
    let site = safe(&site);
    let jobs = urls.iter().filter_map(|u| {
        let url = Url::parse(u).ok()?;
        matches!(url.scheme(), "http" | "https").then(|| Job {
            site: site.clone(),
            id: u.clone(),
            url,
            device,
            whole: None,
        })
    });
    state.0.queue.lock().unwrap().jobs.extend(jobs);
    start(app, state.0.clone());
}

/// One tall picture of a page, with the position of everything on it.
#[tauri::command]
pub async fn take_whole_page(
    app: AppHandle,
    state: State<'_, Pictures>,
    site: String,
    url: String,
    device: Device,
    fresh: bool,
) -> Result<Whole, String> {
    let site = safe(&site);
    let note = root(&app)
        .join(&site)
        .join(format!("{}-w.json", key(&url, device)));
    if !fresh {
        if let Some(whole) = std::fs::read_to_string(&note)
            .ok()
            .and_then(|s| serde_json::from_str::<Whole>(&s).ok())
        {
            return Ok(whole);
        }
    }
    let id = url;
    let url = Url::parse(&id).map_err(|e| e.to_string())?;
    let (tx, rx) = oneshot::channel();
    // Someone is looking at a blank page, so this goes first.
    state.0.queue.lock().unwrap().jobs.push_front(Job {
        site,
        id,
        url,
        device,
        whole: Some(tx),
    });
    start(app, state.0.clone());
    rx.await.map_err(|_| "stopped".to_string())?
}

/// The newest pictures from every site checked so far, for the start screen.
#[tauri::command]
pub async fn recent_pictures(app: AppHandle, most: usize) -> Vec<Recent> {
    let mut all: Vec<Recent> = std::fs::read_dir(root(&app))
        .into_iter()
        .flatten()
        .flatten()
        .flat_map(|site| {
            let name = site.file_name().to_string_lossy().into_owned();
            std::fs::read_dir(site.path())
                .into_iter()
                .flatten()
                .flatten()
                .filter_map(move |f| {
                    let file = f.file_name().to_string_lossy().into_owned();
                    let key = file.strip_suffix("-s.webp")?;
                    key.ends_with('d').then_some(())?;
                    Some(Recent {
                        site: name.clone(),
                        key: key.to_string(),
                        at: age(&f.path())?,
                    })
                })
        })
        .collect();
    all.sort_by(|a, b| b.at.cmp(&a.at));
    all.truncate(most);
    all
}

/// Forget everything still waiting. Pictures being taken now still finish.
#[tauri::command]
pub fn stop_pictures(state: State<'_, Pictures>) {
    state.0.queue.lock().unwrap().jobs.clear();
}

/// Saved pictures as text, for putting inside a shared file.
#[tauri::command]
pub async fn picture_data(app: AppHandle, site: String, names: Vec<String>) -> Vec<Option<String>> {
    use base64::Engine;
    let dir = root(&app).join(safe(&site));
    names
        .iter()
        .map(|n| {
            let bytes = std::fs::read(dir.join(format!("{}.webp", safe(n)))).ok()?;
            Some(base64::engine::general_purpose::STANDARD.encode(bytes))
        })
        .collect()
}

/// Serve a saved picture to the window: `pic://localhost/<site>/<name>.webp`.
pub fn serve(app: &AppHandle, path: &str) -> tauri::http::Response<Vec<u8>> {
    let mut parts = path.trim_start_matches('/').split('/');
    let (site, name) = (parts.next().unwrap_or(""), parts.next().unwrap_or(""));
    let file = root(app).join(safe(site)).join(safe(name));
    let builder = tauri::http::Response::builder();
    match std::fs::read(file) {
        Ok(bytes) if name.ends_with(".webp") => builder
            .header("content-type", "image/webp")
            .header("cache-control", "public, max-age=31536000, immutable")
            // The map draws pictures on the graphics card, which needs this.
            .header("access-control-allow-origin", "*")
            .body(bytes),
        _ => builder.status(404).body(Vec::new()),
    }
    .unwrap_or_default()
}

/// The app is closing: stop the hidden Chrome too.
pub fn quit(app: &AppHandle) {
    let pid = app.state::<Pictures>().0.chrome.swap(0, Ordering::SeqCst);
    if pid > 0 {
        #[cfg(unix)]
        let _ = std::process::Command::new("kill")
            .arg(pid.to_string())
            .status();
        #[cfg(windows)]
        let _ = std::process::Command::new("taskkill")
            .args(["/T", "/F", "/PID", &pid.to_string()])
            .status();
    }
}

fn start(app: AppHandle, inner: Arc<Inner>) {
    {
        let mut q = inner.queue.lock().unwrap();
        if q.running || q.jobs.is_empty() {
            drop(q);
            inner.wake.notify_waiters();
            return;
        }
        q.running = true;
    }
    tauri::async_runtime::spawn(async move {
        loop {
            match Camera::open().await {
                Ok(camera) => {
                    inner
                        .chrome
                        .store(camera.pid().unwrap_or(0), Ordering::SeqCst);
                    let work = (0..TABS).map(|n| tab_loop(n, &app, &inner, &camera));
                    futures::future::join_all(work).await;
                    camera.close().await;
                    inner.chrome.store(0, Ordering::SeqCst);
                }
                Err(why) => {
                    let jobs: Vec<Job> = inner.queue.lock().unwrap().jobs.drain(..).collect();
                    for job in jobs {
                        if let Some(tx) = job.whole {
                            let _ = tx.send(Err(why.clone()));
                        }
                    }
                    let _ = app.emit("pictures-unavailable", why);
                }
            }
            // Something may have been added while Chrome was closing.
            let mut q = inner.queue.lock().unwrap();
            if q.jobs.is_empty() {
                q.running = false;
                return;
            }
        }
    });
}

async fn tab_loop(n: usize, app: &AppHandle, inner: &Inner, camera: &Camera) {
    let mut tab: Option<Tab> = None;
    let mut waited = false;
    loop {
        let job = inner.queue.lock().unwrap().jobs.pop_front();
        let Some(job) = job else {
            if waited {
                break;
            }
            waited = tokio::time::timeout(IDLE, inner.wake.notified())
                .await
                .is_err();
            continue;
        };
        waited = false;
        // Don't open every tab for a single page.
        if tab.is_none() {
            tokio::time::sleep(Duration::from_millis(n as u64 * 60)).await;
            tab = camera.tab(job.device).await.ok();
        }
        let ok = take(app, inner, tab.as_mut(), job).await;
        // A page that broke its tab shouldn't break the next one.
        if !ok {
            if let Some(t) = tab.take() {
                t.close().await;
            }
        }
    }
    if let Some(t) = tab {
        t.close().await;
    }
}

async fn take(app: &AppHandle, inner: &Inner, tab: Option<&mut Tab>, job: Job) -> bool {
    let key = key(&job.id, job.device);
    let dir = root(app).join(&job.site);
    let _ = std::fs::create_dir_all(&dir);
    let result = async {
        let tab = tab.ok_or("could not open a window")?;
        tab.use_device(job.device).await?;
        if job.whole.is_some() {
            let page = tab.whole_page(&job.url).await?;
            let whole = Whole {
                key: key.clone(),
                at: now(),
                width: page.width,
                height: page.height,
                marks: page.marks,
            };
            std::fs::write(dir.join(format!("{key}-w.webp")), page.image)
                .map_err(|e| e.to_string())?;
            let note = serde_json::to_vec(&whole).map_err(|e| e.to_string())?;
            std::fs::write(dir.join(format!("{key}-w.json")), note).map_err(|e| e.to_string())?;
            Ok(Some(whole))
        } else {
            let shot = tab.shoot(&job.url).await?;
            std::fs::write(dir.join(format!("{key}-s.webp")), shot.small)
                .map_err(|e| e.to_string())?;
            std::fs::write(dir.join(format!("{key}-l.webp")), shot.large)
                .map_err(|e| e.to_string())?;
            Ok::<_, String>(None)
        }
    }
    .await;
    let ok = result.is_ok();
    match job.whole {
        Some(tx) => {
            let _ = tx.send(result.map(|w| w.expect("a whole page was asked for")));
        }
        None => {
            let left = inner.queue.lock().unwrap().jobs.len();
            let _ = app.emit(
                "picture",
                Taken {
                    url: job.id,
                    device: job.device,
                    key: ok.then_some(key),
                    at: now(),
                    left,
                },
            );
        }
    }
    ok
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_stay_in_their_folder() {
        assert_eq!(safe("../../etc/passwd"), "etc-passwd");
        assert_eq!(safe("www.Example.com:8080"), "www.example.com-8080");
        assert_eq!(safe(".."), "");
    }

    #[test]
    fn a_page_has_one_name_per_screen() {
        let a = key("https://a.com/", Device::Desktop);
        assert_eq!(a, key("https://a.com/", Device::Desktop));
        assert_ne!(a, key("https://a.com/", Device::Phone));
        assert_ne!(a, key("https://a.com/b", Device::Desktop));
    }
}
