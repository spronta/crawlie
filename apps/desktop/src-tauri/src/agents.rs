//! Connecting Crawlie to the coding agents on this computer.
//!
//! The app is its own agent server: started as `crawlie-desktop mcp` it answers
//! over stdin and stdout and never opens a window. Connecting an agent means
//! adding that one command to the agent's own settings file. A settings file
//! that can't be understood is never touched.

use serde::Serialize;
use serde_json::{json, ser::PrettyFormatter, Value};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;
use tauri::{AppHandle, Manager};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::Command;

const NAME: &str = "crawlie";

/// Where an agent keeps its list of servers.
enum Keeps {
    /// Claude Code's own command does the writing, since its file changes often.
    ClaudeCode,
    /// A JSON file with servers under this key.
    Json(PathBuf, &'static str),
    /// Codex's `config.toml`.
    Toml(PathBuf),
}

struct Kind {
    id: &'static str,
    name: &'static str,
    /// What to do after connecting.
    next: &'static str,
    here: bool,
    keeps: Keeps,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Agent {
    id: &'static str,
    name: &'static str,
    next: &'static str,
    /// `off`, `on`, or `other` when it's set up for a different copy of Crawlie.
    state: &'static str,
}

/// Every agent we know how to connect, given the person's home and settings folders.
fn kinds(home: &Path, config: &Path) -> Vec<Kind> {
    let app = |n: &str| {
        cfg!(target_os = "macos")
            && [PathBuf::from("/Applications"), home.join("Applications")]
                .iter()
                .any(|d| d.join(format!("{n}.app")).exists())
    };
    let claude = config.join("Claude");
    let code = config.join("Code").join("User");
    let surf = home.join(".codeium").join("windsurf");
    vec![
        Kind {
            id: "claude-code",
            name: "Claude Code",
            next: "Start a new chat to use it.",
            here: home.join(".claude.json").exists() || home.join(".claude").exists(),
            keeps: Keeps::ClaudeCode,
        },
        Kind {
            id: "codex",
            name: "Codex",
            next: "Start a new chat to use it.",
            here: home.join(".codex").exists(),
            keeps: Keeps::Toml(home.join(".codex").join("config.toml")),
        },
        Kind {
            id: "cursor",
            name: "Cursor",
            next: "Cursor may ask you to turn it on.",
            here: home.join(".cursor").exists() || app("Cursor"),
            keeps: Keeps::Json(home.join(".cursor").join("mcp.json"), "mcpServers"),
        },
        Kind {
            id: "claude",
            name: "Claude app",
            next: "Quit Claude and open it again.",
            here: claude.exists() || app("Claude"),
            keeps: Keeps::Json(claude.join("claude_desktop_config.json"), "mcpServers"),
        },
        Kind {
            id: "vscode",
            name: "VS Code",
            next: "VS Code may ask you to start it.",
            here: code.exists() || app("Visual Studio Code"),
            keeps: Keeps::Json(code.join("mcp.json"), "servers"),
        },
        Kind {
            id: "gemini",
            name: "Gemini CLI",
            next: "Start a new chat to use it.",
            here: home.join(".gemini").join("settings.json").exists(),
            keeps: Keeps::Json(home.join(".gemini").join("settings.json"), "mcpServers"),
        },
        Kind {
            id: "windsurf",
            name: "Windsurf",
            next: "Restart Windsurf to use it.",
            here: surf.exists() || app("Windsurf"),
            keeps: Keeps::Json(surf.join("mcp_config.json"), "mcpServers"),
        },
    ]
}

fn exe() -> Result<String, String> {
    let p = std::env::current_exe().map_err(|e| e.to_string())?;
    Ok(p.to_string_lossy().to_string())
}

/// macOS runs an app straight from a download out of a temporary place, which
/// would leave the agent pointing at nothing tomorrow.
fn settled(exe: &str) -> Result<(), String> {
    if exe.contains("/AppTranslocation/") || exe.starts_with("/Volumes/") {
        return Err(
            "Move Crawlie to your Applications folder first, then open it from there.".into(),
        );
    }
    Ok(())
}

const UNREADABLE: &str =
    "Its settings file has something in it Crawlie can’t read, so nothing was changed.";

/// The settings file as text, or nothing when it doesn't exist yet.
fn text(path: &Path) -> Result<String, String> {
    match std::fs::read_to_string(path) {
        Ok(t) => Ok(t),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(String::new()),
        Err(e) => Err(format!("Its settings file can’t be opened: {e}")),
    }
}

/// Swap the whole file in one go, keeping its permissions and following links.
fn put(path: &Path, text: &str) -> Result<(), String> {
    let fail = |e: std::io::Error| format!("Its settings file couldn’t be saved: {e}");
    let real = std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    if let Some(d) = real.parent() {
        std::fs::create_dir_all(d).map_err(fail)?;
    }
    let mut new = real.clone().into_os_string();
    new.push(".crawlie-new");
    let new = PathBuf::from(new);
    std::fs::write(&new, text).map_err(fail)?;
    if let Ok(m) = std::fs::metadata(&real) {
        let _ = std::fs::set_permissions(&new, m.permissions());
    }
    std::fs::rename(&new, &real).map_err(|e| {
        let _ = std::fs::remove_file(&new);
        fail(e)
    })
}

/// Add our server to a JSON settings file, or take it out, leaving the rest alone.
fn edit_json(path: &Path, key: &str, entry: Option<Value>) -> Result<(), String> {
    let was = text(path)?;
    let mut all: Value = if was.trim().is_empty() {
        json!({})
    } else {
        serde_json::from_str(was.trim_start_matches('\u{feff}')).map_err(|_| UNREADABLE)?
    };
    let root = all.as_object_mut().ok_or(UNREADABLE)?;
    match entry {
        Some(e) => {
            let list = root.entry(key).or_insert_with(|| json!({}));
            list.as_object_mut()
                .ok_or(UNREADABLE)?
                .insert(NAME.into(), e);
        }
        None => {
            if let Some(l) = root.get_mut(key).and_then(Value::as_object_mut) {
                l.shift_remove(NAME);
            }
        }
    }
    // Keep whatever indent the file already uses.
    let indent = was
        .lines()
        .find_map(|l| {
            let pad = &l[..l.len() - l.trim_start().len()];
            (!pad.is_empty() && !l.trim().is_empty()).then_some(pad)
        })
        .unwrap_or("  ");
    let mut out = Vec::new();
    let mut ser = serde_json::Serializer::with_formatter(
        &mut out,
        PrettyFormatter::with_indent(indent.as_bytes()),
    );
    all.serialize(&mut ser).map_err(|e| e.to_string())?;
    out.push(b'\n');
    put(path, &String::from_utf8_lossy(&out))
}

fn edit_toml(path: &Path, command: Option<&str>) -> Result<(), String> {
    use toml_edit::{value, Array, DocumentMut, Item, Table};
    let mut doc: DocumentMut = text(path)?.parse().map_err(|_| UNREADABLE)?;
    match command {
        Some(c) => {
            let list = doc.entry("mcp_servers").or_insert_with(|| {
                let mut t = Table::new();
                t.set_implicit(true);
                Item::Table(t)
            });
            let mut me = Table::new();
            me["command"] = value(c);
            me["args"] = value(Array::from_iter(["mcp"]));
            list.as_table_like_mut()
                .ok_or(UNREADABLE)?
                .insert(NAME, Item::Table(me));
        }
        None => {
            if let Some(l) = doc.get_mut("mcp_servers").and_then(Item::as_table_like_mut) {
                l.remove(NAME);
            }
        }
    }
    put(path, &doc.to_string())
}

/// The command an agent would run for us today, if it has one.
fn command_in(kind: &Kind, home: &Path) -> Option<(String, bool)> {
    let of = |v: &Value| {
        let args = v.get("args").and_then(Value::as_array);
        Some((
            v.get("command")?.as_str()?.to_string(),
            args.is_some_and(|a| a.len() == 1 && a[0] == "mcp"),
        ))
    };
    let json = |p: &Path, key: &str| {
        let v: Value = serde_json::from_str(&text(p).ok()?).ok()?;
        of(v.get(key)?.get(NAME)?)
    };
    match &kind.keeps {
        Keeps::ClaudeCode => json(&home.join(".claude.json"), "mcpServers"),
        Keeps::Json(p, key) => json(p, key),
        Keeps::Toml(p) => {
            let doc: toml_edit::DocumentMut = text(p).ok()?.parse().ok()?;
            let me = doc.get("mcp_servers")?.get(NAME)?;
            let args = me.get("args").and_then(|a| a.as_array());
            Some((
                me.get("command")?.as_str()?.to_string(),
                args.is_some_and(|a| {
                    a.len() == 1 && a.get(0).and_then(|x| x.as_str()) == Some("mcp")
                }),
            ))
        }
    }
}

fn state(kind: &Kind, home: &Path, exe: &str) -> &'static str {
    match command_in(kind, home) {
        None => "off",
        Some((c, true)) if c == exe => "on",
        Some(_) => "other",
    }
}

/// Apps opened from the Dock don't get the terminal's PATH, so look in the usual places.
fn find_claude(home: &Path) -> Option<PathBuf> {
    let file = if cfg!(windows) {
        "claude.exe"
    } else {
        "claude"
    };
    let mut dirs: Vec<PathBuf> = [
        ".local/bin",
        ".claude/local",
        ".bun/bin",
        ".volta/bin",
        ".npm-global/bin",
        "n/bin",
    ]
    .iter()
    .map(|d| home.join(d))
    .collect();
    dirs.extend(["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin"].map(PathBuf::from));
    if let Some(p) = std::env::var_os("PATH") {
        dirs.extend(std::env::split_paths(&p));
    }
    if let Ok(l) = std::fs::read_dir(home.join(".nvm/versions/node")) {
        dirs.extend(l.flatten().map(|d| d.path().join("bin")));
    }
    dirs.into_iter().map(|d| d.join(file)).find(|p| p.is_file())
}

async fn claude(home: &Path, args: &[&str]) -> Result<(), String> {
    let bin = find_claude(home).ok_or(
        "Crawlie can’t find the claude command. Copy the setup below and paste it into a terminal.",
    )?;
    // An npm install of Claude Code needs `node`, which sits next to it.
    let mut path = vec![bin.parent().unwrap_or(home).to_path_buf()];
    path.extend(["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"].map(PathBuf::from));
    if let Some(p) = std::env::var_os("PATH") {
        path.extend(std::env::split_paths(&p));
    }
    let run = Command::new(&bin)
        .args(args)
        .current_dir(home)
        .env("PATH", std::env::join_paths(path).unwrap_or_default())
        .stdin(Stdio::null())
        .kill_on_drop(true)
        .output();
    let out = tokio::time::timeout(Duration::from_secs(25), run)
        .await
        .map_err(|_| "Claude Code took too long to answer. Try again.")?
        .map_err(|e| format!("Claude Code didn’t start: {e}"))?;
    if out.status.success() {
        return Ok(());
    }
    let say = String::from_utf8_lossy(&out.stderr);
    Err(format!(
        "Claude Code said: {}",
        say.lines().last().unwrap_or("something went wrong").trim()
    ))
}

async fn set(kind: &Kind, home: &Path, exe: Option<&str>) -> Result<(), String> {
    match &kind.keeps {
        Keeps::ClaudeCode => {
            if command_in(kind, home).is_some() {
                claude(home, &["mcp", "remove", "--scope", "user", NAME]).await?;
            }
            if let Some(exe) = exe {
                let add = ["mcp", "add", "--scope", "user", NAME, "--", exe, "mcp"];
                claude(home, &add).await?;
            }
            Ok(())
        }
        Keeps::Json(p, key) => edit_json(
            p,
            key,
            exe.map(|e| {
                if *key == "servers" {
                    json!({ "type": "stdio", "command": e, "args": ["mcp"] })
                } else {
                    json!({ "command": e, "args": ["mcp"] })
                }
            }),
        ),
        Keeps::Toml(p) => edit_toml(p, exe),
    }
}

/// Start our own server the way an agent will and wait for its first answer.
async fn answers(exe: &str) -> Result<(), String> {
    let try_it = async {
        let mut c = Command::new(exe)
            .arg("mcp")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .kill_on_drop(true)
            .spawn()
            .ok()?;
        let hello = b"{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"initialize\",\"params\":{}}\n";
        c.stdin.as_mut()?.write_all(hello).await.ok()?;
        let mut line = String::new();
        let mut out = BufReader::new(c.stdout.take()?);
        out.read_line(&mut line).await.ok()?;
        line.contains("serverInfo").then_some(())
    };
    match tokio::time::timeout(Duration::from_secs(10), try_it).await {
        Ok(Some(())) => Ok(()),
        _ => Err("Crawlie couldn’t start its side of the connection. Try again.".into()),
    }
}

fn folders(app: &AppHandle) -> Result<(PathBuf, PathBuf), String> {
    let p = app.path();
    Ok((
        p.home_dir().map_err(|e| e.to_string())?,
        p.config_dir().map_err(|e| e.to_string())?,
    ))
}

/// The agents on this computer and whether each one is connected.
#[tauri::command]
pub async fn list_agents(app: AppHandle) -> Result<Vec<Agent>, String> {
    let ((home, config), exe) = (folders(&app)?, exe()?);
    Ok(kinds(&home, &config)
        .into_iter()
        .filter(|k| k.here)
        .map(|k| Agent {
            state: state(&k, &home, &exe),
            id: k.id,
            name: k.name,
            next: k.next,
        })
        .collect())
}

/// Connect an agent, or disconnect it with `on: false`.
#[tauri::command]
pub async fn connect_agent(app: AppHandle, id: String, on: bool) -> Result<(), String> {
    let ((home, config), exe) = (folders(&app)?, exe()?);
    let kind = kinds(&home, &config)
        .into_iter()
        .find(|k| k.id == id)
        .ok_or("Crawlie doesn’t know that agent.")?;
    if on {
        settled(&exe)?;
        answers(&exe).await?;
    }
    set(&kind, &home, on.then_some(exe.as_str())).await?;
    match (on, state(&kind, &home, &exe)) {
        (true, "on") | (false, "off") => Ok(()),
        _ => Err("That didn’t stick. Try again, or copy the setup below.".into()),
    }
}

/// The setup to paste into any other agent.
#[tauri::command]
pub fn agent_setup() -> Result<String, String> {
    let exe = exe()?;
    settled(&exe)?;
    serde_json::to_string_pretty(
        &json!({ "mcpServers": { NAME: { "command": exe, "args": ["mcp"] } } }),
    )
    .map_err(|e| e.to_string())
}

fn open_file(data: &Path) -> PathBuf {
    data.join("open.json")
}

/// Remember what's on screen, so an agent knows what "this page" means.
#[tauri::command]
pub async fn set_open(app: AppHandle, now: Option<Value>) -> Result<(), String> {
    let file = open_file(&app.path().app_data_dir().map_err(|e| e.to_string())?);
    match now {
        Some(v) => put(&file, &serde_json::to_string_pretty(&v).unwrap_or_default()),
        None => {
            let _ = std::fs::remove_file(file);
            Ok(())
        }
    }
}

/// The app is closing, so nothing is on screen any more.
pub fn quit(app: &AppHandle) {
    if let Ok(d) = app.path().app_data_dir() {
        let _ = std::fs::remove_file(open_file(&d));
    }
}

/// Be the agent server instead of the app. `identifier` is the app's own, which
/// names the folder its saved checks are in.
pub fn serve(identifier: &str) {
    let data = dirs::data_dir().unwrap_or_default().join(identifier);
    let place = crawlie_mcp::Place {
        reports: data.join("reports"),
        open: Some(open_file(&data)),
    };
    if let Ok(rt) = tokio::runtime::Runtime::new() {
        rt.block_on(crawlie_mcp::serve(place));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn folder(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("crawlie-agents-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn json_settings_keep_everything_else_and_its_order() {
        let f = folder("json").join("mcp.json");
        let was = "{\n    \"zeta\": 1,\n    \"mcpServers\": {\n        \"other\": {\n            \"command\": \"x\"\n        }\n    },\n    \"alpha\": true\n}\n";
        std::fs::write(&f, was).unwrap();
        edit_json(
            &f,
            "mcpServers",
            Some(json!({ "command": "/c", "args": ["mcp"] })),
        )
        .unwrap();
        let now = std::fs::read_to_string(&f).unwrap();
        assert!(now.contains("\"crawlie\"") && now.contains("\"other\""));
        assert!(now.find("zeta") < now.find("alpha"), "order changed: {now}");
        edit_json(&f, "mcpServers", None).unwrap();
        assert_eq!(std::fs::read_to_string(&f).unwrap(), was);
    }

    #[test]
    fn settings_we_cannot_read_are_left_alone() {
        let d = folder("odd");
        for (n, was) in [
            ("a.json", "{ // a note\n \"mcpServers\": {} }"),
            ("b.json", "[]"),
            ("c.json", "{\"mcpServers\": 3}"),
        ] {
            let f = d.join(n);
            std::fs::write(&f, was).unwrap();
            assert!(edit_json(&f, "mcpServers", Some(json!({}))).is_err());
            assert_eq!(std::fs::read_to_string(&f).unwrap(), was);
        }
        let f = d.join("config.toml");
        std::fs::write(&f, "not = = toml").unwrap();
        assert!(edit_toml(&f, Some("/c")).is_err());
        assert_eq!(std::fs::read_to_string(&f).unwrap(), "not = = toml");
    }

    #[test]
    fn a_new_settings_file_is_made_when_there_is_none() {
        let d = folder("new");
        edit_json(
            &d.join("deep/mcp.json"),
            "servers",
            Some(json!({ "command": "/c" })),
        )
        .unwrap();
        edit_toml(&d.join("config.toml"), Some("/c")).unwrap();
        assert_eq!(
            std::fs::read_to_string(d.join("config.toml")).unwrap(),
            "[mcp_servers.crawlie]\ncommand = \"/c\"\nargs = [\"mcp\"]\n"
        );
    }

    #[test]
    fn codex_settings_keep_notes_and_other_servers() {
        let f = folder("toml").join("config.toml");
        let was = "# mine\nmodel = \"x\"\n\n[mcp_servers.other]\ncommand = \"y\" # keep\n\n[features]\na = true\n";
        std::fs::write(&f, was).unwrap();
        edit_toml(
            &f,
            Some("/Applications/Crawlie.app/Contents/MacOS/crawlie-desktop"),
        )
        .unwrap();
        let now = std::fs::read_to_string(&f).unwrap();
        assert!(
            now.contains("[mcp_servers.crawlie]")
                && now.contains("# keep")
                && now.starts_with("# mine")
        );
        edit_toml(&f, None).unwrap();
        assert_eq!(std::fs::read_to_string(&f).unwrap(), was);
    }

    #[test]
    fn knows_connected_from_set_up_for_another_copy() {
        let home = folder("state");
        let k = &kinds(&home, &home)[2];
        assert_eq!(state(k, &home, "/me"), "off");
        let Keeps::Json(p, key) = &k.keeps else {
            panic!()
        };
        edit_json(p, key, Some(json!({ "command": "/me", "args": ["mcp"] }))).unwrap();
        assert_eq!(state(k, &home, "/me"), "on");
        assert_eq!(state(k, &home, "/moved"), "other");
        edit_json(
            p,
            key,
            Some(json!({ "command": "npx", "args": ["-y", "crawlie"] })),
        )
        .unwrap();
        assert_eq!(state(k, &home, "/me"), "other");
    }

    #[test]
    fn an_app_that_is_not_installed_yet_says_so() {
        assert!(settled(
            "/private/var/folders/x/AppTranslocation/1/d/Crawlie.app/Contents/MacOS/c"
        )
        .is_err());
        assert!(settled("/Volumes/Crawlie/Crawlie.app/Contents/MacOS/c").is_err());
        assert!(settled("/Applications/Crawlie.app/Contents/MacOS/c").is_ok());
    }
}
