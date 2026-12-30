// Prevent a second console window on Windows release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    if std::env::args().nth(1).as_deref() == Some("mcp") {
        return crawlie_desktop_lib::serve_agent();
    }
    crawlie_desktop_lib::run();
}
