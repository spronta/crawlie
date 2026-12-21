//! Crawl scope (#8) and auto-throttle, against local servers.
//!
//! Two hosts are simulated with `127.0.0.1` (the crawl host) and `localhost`
//! (the "other" host). Assertions are made on the other server's own request
//! log, so "never contacted" means zero requests arrived, not just that the
//! crawl output looks clean.

use crawlie_core::{crawl, CancelToken, CrawlConfig};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

type Route = Arc<dyn Fn(&str, usize) -> (u16, Vec<(String, String)>, String) + Send + Sync>;

/// Serve `route(path, nth_request)` and record every request path.
async fn serve(route: Route) -> (u16, Arc<Mutex<Vec<String>>>) {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let log = Arc::new(Mutex::new(Vec::new()));
    let count = Arc::new(AtomicUsize::new(0));
    let log2 = log.clone();
    tokio::spawn(async move {
        loop {
            let Ok((mut sock, _)) = listener.accept().await else {
                break;
            };
            let route = route.clone();
            let log = log2.clone();
            let count = count.clone();
            tokio::spawn(async move {
                let mut buf = [0u8; 4096];
                let n = sock.read(&mut buf).await.unwrap_or(0);
                let req = String::from_utf8_lossy(&buf[..n]).to_string();
                let path = req.split_whitespace().nth(1).unwrap_or("/").to_string();
                log.lock().unwrap().push(path.clone());
                let nth = count.fetch_add(1, Ordering::SeqCst);
                let (status, headers, body) = route(&path, nth);
                let mut head = format!(
                    "HTTP/1.1 {status} X\r\nContent-Length: {}\r\nConnection: close\r\n",
                    body.len()
                );
                for (k, v) in headers {
                    head.push_str(&format!("{k}: {v}\r\n"));
                }
                head.push_str("\r\n");
                let _ = sock.write_all(head.as_bytes()).await;
                let _ = sock.write_all(body.as_bytes()).await;
                let _ = sock.flush().await;
            });
        }
    });
    (port, log)
}

fn html(links: &str) -> (u16, Vec<(String, String)>, String) {
    (
        200,
        vec![("Content-Type".into(), "text/html".into())],
        format!("<!doctype html><html><head><title>T</title></head><body>{links}</body></html>"),
    )
}

fn redirect(to: String) -> (u16, Vec<(String, String)>, String) {
    (302, vec![("Location".into(), to)], String::new())
}

/// The "other" host: allows nothing in robots.txt, logs every hit.
async fn other_host() -> (u16, Arc<Mutex<Vec<String>>>) {
    serve(Arc::new(|path, _| match path {
        "/robots.txt" => (200, vec![], "User-agent: *\nDisallow: /\n".into()),
        _ => html("private"),
    }))
    .await
}

fn config(port: u16) -> CrawlConfig {
    let mut c = CrawlConfig::new(format!("http://127.0.0.1:{port}/"));
    c.respect_robots = false;
    c.max_pages = 20;
    c.timeout_secs = 5;
    c
}

#[tokio::test]
async fn strict_scope_never_contacts_other_hosts_mid_crawl() {
    let (b, b_log) = other_host().await;
    let (a, _) = serve(Arc::new(move |path, _| match path {
        "/" => html(&format!(
            "<a href=\"/go\">go</a><a href=\"/hop\">hop</a><a href=\"http://localhost:{b}/linked\">ext</a><img src=\"http://localhost:{b}/i.png\">"
        )),
        "/go" => redirect(format!("http://localhost:{b}/private")),
        "/hop" => redirect("/hop2".into()),
        "/hop2" => redirect(format!("//localhost:{b}/y")),
        _ => (404, vec![], String::new()),
    }))
    .await;

    let mut c = config(a);
    c.strict_scope = true;
    let res = crawl(c, |_| {}, CancelToken::new()).await.unwrap();

    assert!(
        b_log.lock().unwrap().is_empty(),
        "other host was contacted: {:?}",
        b_log.lock().unwrap()
    );
    let go = res.pages.iter().find(|p| p.url.ends_with("/go")).unwrap();
    let blocked = go.redirect_blocked.as_ref().expect("redirect recorded");
    assert_eq!(blocked.status, 302);
    assert!(blocked.to.contains("localhost"));
    // A multi-hop chain with a protocol-relative Location is caught at the last hop.
    let hop = res.pages.iter().find(|p| p.url.ends_with("/hop")).unwrap();
    assert_eq!(hop.redirect_chain.len(), 1);
    assert!(hop.redirect_blocked.is_some());
    assert!(res.issues.iter().any(|i| i.rule == "redirect-out-of-scope"));
}

#[tokio::test]
async fn open_scope_still_follows_redirects() {
    let (b, b_log) = other_host().await;
    let (a, _) = serve(Arc::new(move |path, _| match path {
        "/" => html("<a href=\"/go\">go</a>"),
        "/go" => redirect(format!("http://localhost:{b}/private")),
        _ => (404, vec![], String::new()),
    }))
    .await;
    let mut c = config(a);
    c.check_external = false;
    let res = crawl(c, |_| {}, CancelToken::new()).await.unwrap();
    assert!(b_log.lock().unwrap().iter().any(|p| p == "/private"));
    let go = res.pages.iter().find(|p| p.url.ends_with("/go")).unwrap();
    assert!(go.redirect_blocked.is_none());
}

#[tokio::test]
async fn strict_scope_refuses_a_seed_that_redirects_off_host() {
    let (b, b_log) = other_host().await;
    let (a, _) = serve(Arc::new(move |_, _| {
        redirect(format!("http://localhost:{b}/"))
    }))
    .await;
    let mut c = config(a);
    c.strict_scope = true;
    let err = crawl(c, |_| {}, CancelToken::new()).await.err().unwrap();
    assert!(
        err.to_string().contains("outside the allowed hosts"),
        "{err}"
    );
    assert!(b_log.lock().unwrap().is_empty());
}

#[tokio::test]
async fn allowed_hosts_admit_listed_hosts() {
    let (b, b_log) = other_host().await;
    let (a, _) = serve(Arc::new(move |path, _| match path {
        "/" => html("<a href=\"/go\">go</a>"),
        "/go" => redirect(format!("http://localhost:{b}/private")),
        _ => (404, vec![], String::new()),
    }))
    .await;
    let mut c = config(a);
    c.check_external = false;
    c.allowed_hosts = vec!["127.0.0.1".into(), "localhost".into()];
    crawl(c, |_| {}, CancelToken::new()).await.unwrap();
    assert!(b_log.lock().unwrap().iter().any(|p| p == "/private"));
}

#[tokio::test]
async fn auto_throttle_retries_after_429() {
    let first = Arc::new(std::sync::atomic::AtomicBool::new(true));
    let (a, log) = serve(Arc::new(move |path, _| match path {
        // The first request for the home page gets pushed back.
        "/" if first.swap(false, Ordering::SeqCst) => {
            (429, vec![("Retry-After".into(), "1".into())], String::new())
        }
        "/" => html("ok"),
        _ => (404, vec![], String::new()),
    }))
    .await;
    let mut c = config(a);
    c.check_external = false;
    c.use_sitemap = false;
    c.resolve_host = false;
    let res = crawl(c, |_| {}, CancelToken::new()).await.unwrap();
    let home = res.pages.iter().find(|p| p.url.ends_with('/')).unwrap();
    assert_eq!(home.status, 200);
    assert!(log.lock().unwrap().iter().filter(|p| *p == "/").count() >= 2);
}

#[test]
fn reads_crawl_delay_for_our_agent_then_star() {
    let txt = "User-agent: *\nCrawl-delay: 2\n\nUser-agent: crawlie\nCrawl-delay: 0.5\n";
    assert_eq!(
        crawlie_core::robots::crawl_delay(txt, "crawlie (+x)"),
        Some(0.5)
    );
    assert_eq!(crawlie_core::robots::crawl_delay(txt, "other"), Some(2.0));
    assert_eq!(
        crawlie_core::robots::crawl_delay("User-agent: *\n", "x"),
        None
    );
}

#[tokio::test]
async fn agent_readiness_end_to_end() {
    let (a, _) = serve(Arc::new(|path, _| match path {
        "/robots.txt" => (
            200,
            vec![],
            "User-agent: *\nContent-Signal: search=yes, ai-train=no\nAllow: /\n\nUser-agent: ClaudeBot\nDisallow: /\n\nUser-agent: GPTBot\nDisallow: /\n".into(),
        ),
        "/.well-known/api-catalog" => (200, vec![], "{}".into()),
        "/" => html("home"),
        _ => (404, vec![], String::new()),
    }))
    .await;
    let mut c = config(a);
    c.respect_robots = true;
    c.check_external = false;
    let res = crawl(c, |_| {}, CancelToken::new()).await.unwrap();
    let agent = res.agent.as_ref().expect("agent report");
    assert!(agent.content_signals);
    assert!(agent.api_catalog);
    assert!(!agent.markdown_for_agents);
    let claude = agent.bots.iter().find(|b| b.name == "ClaudeBot").unwrap();
    assert_eq!(claude.robots, crawlie_core::agent::RobotsAccess::Blocked);
    assert!(res
        .issues
        .iter()
        .any(|i| i.rule == "agent-ai-search-bot-blocked"
            && i.detail.as_deref().unwrap_or("").contains("ClaudeBot")));
    assert_eq!(res.summary.agent_score, agent.score);
    assert!(agent.score > 0 && agent.score < 100);
    assert_eq!(res.schema_version, 1);
}

#[tokio::test]
async fn rule_overrides_disable_and_reseverity() {
    let (a, _) = serve(Arc::new(|path, _| match path {
        "/" => html("home"),
        _ => (404, vec![], String::new()),
    }))
    .await;
    let mut c = config(a);
    c.check_external = false;
    c.rules.disable.push("no-sitemap".into());
    c.rules
        .severity
        .insert("agent-no-markdown".into(), crawlie_core::Severity::Error);
    let res = crawl(c, |_| {}, CancelToken::new()).await.unwrap();
    assert!(!res.issues.iter().any(|i| i.rule == "no-sitemap"));
    let md = res
        .issues
        .iter()
        .find(|i| i.rule == "agent-no-markdown")
        .unwrap();
    assert_eq!(md.severity, crawlie_core::Severity::Error);
}
