//! Low-level HTTP fetching. Redirects are followed manually so the full chain
//! is captured, and only HTML bodies are downloaded as text.

use crate::types::{Redirect, RedirectBlocked, SecurityHeaders};
use flate2::read::{DeflateDecoder, MultiGzDecoder, ZlibDecoder};
use reqwest::{header, Client, Method, Response};
use std::collections::HashMap;
use std::io::Read;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use url::Url;

/// Default maximum redirect hops followed for a page fetch.
pub const DEFAULT_MAX_REDIRECTS: usize = 10;

/// An HTTP failure: either the request was refused by the crawl's host scope
/// before anything was sent, or the network/protocol failed.
#[derive(Debug)]
pub enum HttpError {
    /// The URL's host is outside the crawl's allowed hosts. Nothing was sent.
    Blocked(String),
    /// A transport-level failure from the HTTP client.
    Net(reqwest::Error),
}

impl std::fmt::Display for HttpError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            HttpError::Blocked(u) => write!(f, "blocked: {u} is outside the allowed hosts"),
            HttpError::Net(e) => write!(f, "{e}"),
        }
    }
}

impl std::error::Error for HttpError {}

impl From<reqwest::Error> for HttpError {
    fn from(e: reqwest::Error) -> Self {
        HttpError::Net(e)
    }
}

/// Which hosts a crawl may send requests to. `None` = any host (the default).
/// With a list, every request (pages, redirect hops, robots.txt, sitemaps,
/// link and image checks) is checked **before** it is sent.
#[derive(Debug, Clone, Default)]
pub struct HostScope {
    allowed: Option<Vec<String>>,
}

impl HostScope {
    /// Any host may be contacted.
    pub fn open() -> Self {
        Self { allowed: None }
    }

    /// Only these hosts may be contacted. An entry `*.example.com` matches
    /// `example.com` and every subdomain of it.
    pub fn only<I, S>(hosts: I) -> Self
    where
        I: IntoIterator<Item = S>,
        S: AsRef<str>,
    {
        Self {
            allowed: Some(
                hosts
                    .into_iter()
                    .map(|h| h.as_ref().trim().trim_end_matches('.').to_ascii_lowercase())
                    .filter(|h| !h.is_empty())
                    .collect(),
            ),
        }
    }

    /// True when no host restriction is in force.
    pub fn is_open(&self) -> bool {
        self.allowed.is_none()
    }

    /// The allowed hosts, when restricted.
    pub fn hosts(&self) -> Option<&[String]> {
        self.allowed.as_deref()
    }

    /// May a request be sent to `url`?
    pub fn allows(&self, url: &Url) -> bool {
        match &self.allowed {
            None => true,
            Some(list) => match url.host_str() {
                Some(h) => self.allows_host(h, list),
                None => false,
            },
        }
    }

    fn allows_host(&self, host: &str, list: &[String]) -> bool {
        let host = host.trim_end_matches('.').to_ascii_lowercase();
        list.iter().any(|a| match a.strip_prefix("*.") {
            Some(base) => host == base || host.ends_with(&format!(".{base}")),
            None => host == *a,
        })
    }
}

/// Per-host pacing state for the auto-throttle.
#[derive(Debug)]
struct Pace {
    next: Instant,
    delay: Duration,
}

/// Polite request pacing. A fixed minimum delay between requests to one host
/// (`--delay` or robots.txt `Crawl-delay`), plus — when `auto` is on — back
/// off when a host answers 429/503 (honouring `Retry-After`) and speed back
/// up as it recovers.
#[derive(Debug)]
pub struct Throttle {
    auto: bool,
    min_delay: Mutex<Duration>,
    hosts: Mutex<HashMap<String, Pace>>,
    backoffs: std::sync::atomic::AtomicUsize,
}

/// Longest pause the throttle will insert between two requests to one host.
const MAX_THROTTLE_DELAY: Duration = Duration::from_secs(30);
/// Longest `Retry-After` the throttle will honour before giving up on a URL.
const MAX_RETRY_AFTER: Duration = Duration::from_secs(60);
/// Retries of one request after a 429/503.
const THROTTLE_RETRIES: usize = 3;

impl Throttle {
    pub fn new(auto: bool, min_delay: Duration) -> Self {
        Self {
            auto,
            min_delay: Mutex::new(min_delay),
            hosts: Mutex::new(HashMap::new()),
            backoffs: std::sync::atomic::AtomicUsize::new(0),
        }
    }

    /// Raise the floor delay (e.g. from robots.txt `Crawl-delay`). Never lowers it.
    pub fn raise_min_delay(&self, d: Duration) {
        let mut m = self.min_delay.lock().unwrap();
        if d > *m {
            *m = d.min(MAX_THROTTLE_DELAY);
        }
    }

    /// How many times the crawl backed off because a host pushed back.
    pub fn backoffs(&self) -> usize {
        self.backoffs.load(std::sync::atomic::Ordering::Relaxed)
    }

    fn min_delay(&self) -> Duration {
        *self.min_delay.lock().unwrap()
    }

    /// Reserve the next send slot for `host`, returning how long to wait.
    fn reserve(&self, host: &str) -> Duration {
        let min = self.min_delay();
        let now = Instant::now();
        let mut hosts = self.hosts.lock().unwrap();
        let pace = hosts.entry(host.to_string()).or_insert(Pace {
            next: now,
            delay: min,
        });
        if pace.delay < min {
            pace.delay = min;
        }
        if pace.delay.is_zero() {
            return Duration::ZERO;
        }
        let at = pace.next.max(now);
        pace.next = at + pace.delay;
        at - now
    }

    fn pushed_back(&self, host: &str, retry_after: Option<Duration>) {
        self.backoffs
            .fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let mut hosts = self.hosts.lock().unwrap();
        let now = Instant::now();
        let pace = hosts.entry(host.to_string()).or_insert(Pace {
            next: now,
            delay: Duration::ZERO,
        });
        let doubled = (pace.delay * 2).max(Duration::from_millis(500));
        pace.delay = doubled.min(MAX_THROTTLE_DELAY);
        if let Some(ra) = retry_after {
            pace.next = pace.next.max(now + ra.min(MAX_RETRY_AFTER));
        }
    }

    fn recovered(&self, host: &str) {
        if !self.auto {
            return;
        }
        let min = self.min_delay();
        let mut hosts = self.hosts.lock().unwrap();
        if let Some(p) = hosts.get_mut(host) {
            if p.delay > min {
                let eased = p.delay.mul_f32(0.8);
                p.delay = if eased < Duration::from_millis(50) {
                    min
                } else {
                    eased.max(min)
                };
            }
        }
    }
}

impl Default for Throttle {
    fn default() -> Self {
        Self::new(true, Duration::ZERO)
    }
}

/// Parse a `Retry-After` header given in seconds (HTTP-date forms are ignored).
fn retry_after(resp: &Response) -> Option<Duration> {
    resp.headers()
        .get(header::RETRY_AFTER)?
        .to_str()
        .ok()?
        .trim()
        .parse::<u64>()
        .ok()
        .map(Duration::from_secs)
}

/// The crawl's HTTP client: a pooled `reqwest` client plus the host scope and
/// throttle every request passes through. Cheap to clone.
#[derive(Clone)]
pub struct Http {
    client: Client,
    scope: Arc<HostScope>,
    throttle: Arc<Throttle>,
    max_redirects: usize,
}

impl Http {
    /// Wrap a client with an explicit scope, throttle and redirect limit.
    pub fn new(client: Client, scope: HostScope, throttle: Throttle, max_redirects: usize) -> Self {
        Self {
            client,
            scope: Arc::new(scope),
            throttle: Arc::new(throttle),
            max_redirects,
        }
    }

    /// The host scope in force.
    pub fn scope(&self) -> &HostScope {
        &self.scope
    }

    /// The throttle in force.
    pub fn throttle(&self) -> &Throttle {
        &self.throttle
    }

    /// Maximum redirect hops for a page fetch.
    pub fn max_redirects(&self) -> usize {
        self.max_redirects
    }

    /// May a request be sent to `url`?
    pub fn allows(&self, url: &Url) -> bool {
        self.scope.allows(url)
    }

    /// GET `url` (no redirect following).
    pub async fn get(&self, url: &Url) -> Result<Response, HttpError> {
        self.send(Method::GET, url, &[]).await
    }

    /// HEAD `url` (no redirect following).
    pub async fn head(&self, url: &Url) -> Result<Response, HttpError> {
        self.send(Method::HEAD, url, &[]).await
    }

    /// Send a request with extra headers (e.g. a different `Accept` or
    /// `User-Agent`). Scope and throttle apply as for every request.
    pub async fn send(
        &self,
        method: Method,
        url: &Url,
        extra: &[(&str, &str)],
    ) -> Result<Response, HttpError> {
        if !self.scope.allows(url) {
            return Err(HttpError::Blocked(url.to_string()));
        }
        let host = url.host_str().unwrap_or("").to_ascii_lowercase();
        let mut attempt = 0;
        loop {
            let wait = self.throttle.reserve(&host);
            if !wait.is_zero() {
                tokio::time::sleep(wait).await;
            }
            let mut req = self.client.request(method.clone(), url.clone());
            for (k, v) in extra {
                req = req.header(*k, *v);
            }
            let resp = req.send().await?;
            let code = resp.status().as_u16();
            if self.throttle.auto && (code == 429 || code == 503) && attempt < THROTTLE_RETRIES {
                attempt += 1;
                let ra = retry_after(&resp);
                self.throttle.pushed_back(&host, ra);
                continue;
            }
            self.throttle.recovered(&host);
            return Ok(resp);
        }
    }
}

/// Default per-response body cap. Bounds peak memory to roughly
/// `concurrency × cap` however hostile the site, which is what lets hosted
/// crawls run at high concurrency on a fixed-size container. Real HTML pages
/// are well under this; anything larger is truncated (the parse still works on
/// the prefix) rather than buffered without limit.
pub const DEFAULT_MAX_BODY_BYTES: usize = 5 * 1024 * 1024;

/// Decompressed output is allowed to expand a few times past the raw cap
/// before we stop — enough for legitimately compressible HTML, small enough
/// that a decompression bomb can't take the process down.
const DECODE_EXPANSION: usize = 4;

/// Result of fetching one URL to its terminal response.
pub struct FetchOutcome {
    pub final_url: Url,
    pub status: u16,
    pub redirects: Vec<Redirect>,
    pub content_type: Option<String>,
    pub is_html: bool,
    pub body: Option<String>,
    pub size_bytes: usize,
    pub elapsed_ms: u64,
    pub server: Option<String>,
    pub content_encoding: Option<String>,
    pub cache_control: Option<String>,
    pub x_robots_tag: Option<String>,
    pub hsts: bool,
    pub sec_headers: SecurityHeaders,
    /// Set when a redirect pointed outside the crawl's allowed hosts and was
    /// not followed. The outcome then describes the last in-scope response.
    pub redirect_blocked: Option<RedirectBlocked>,
}

/// Build a connection-pooling client. Redirects are disabled at the client
/// level because we resolve them by hand to record the chain.
///
/// We advertise `Accept-Encoding` ourselves and disable reqwest's transparent
/// decompression. reqwest strips the `Content-Encoding` header once it decodes
/// a body, which would make every compressed response look uncompressed to the
/// `no-compression` audit rule. Instead we keep the raw header and decompress
/// bodies by hand in [`decode_body`].
pub fn build_client(user_agent: &str, timeout_secs: u64) -> reqwest::Result<Http> {
    Ok(Http::new(
        build_reqwest(user_agent, timeout_secs)?,
        HostScope::open(),
        Throttle::default(),
        DEFAULT_MAX_REDIRECTS,
    ))
}

/// The underlying pooled `reqwest` client (no scope or throttle).
pub fn build_reqwest(user_agent: &str, timeout_secs: u64) -> reqwest::Result<Client> {
    let mut headers = header::HeaderMap::new();
    headers.insert(
        header::ACCEPT_ENCODING,
        header::HeaderValue::from_static("gzip, br, deflate"),
    );
    Client::builder()
        .user_agent(user_agent)
        .timeout(Duration::from_secs(timeout_secs))
        .redirect(reqwest::redirect::Policy::none())
        .pool_max_idle_per_host(32)
        .default_headers(headers)
        .no_gzip()
        .no_brotli()
        .build()
}

/// Decode a response body according to its `Content-Encoding`, reading at most
/// `max_out` decompressed bytes (decompression-bomb guard). Returns the bytes
/// unchanged when the encoding is absent, unrecognised, or decompression
/// fails — a malformed stream should never lose the page.
pub(crate) fn decode_body(bytes: &[u8], encoding: Option<&str>, max_out: usize) -> Vec<u8> {
    let enc = match encoding {
        Some(e) => e.trim().to_ascii_lowercase(),
        None => return bytes.to_vec(),
    };
    let cap = max_out as u64;
    let mut out = Vec::new();
    let ok = if enc.contains("br") {
        brotli::Decompressor::new(bytes, 4096)
            .take(cap)
            .read_to_end(&mut out)
            .is_ok()
    } else if enc.contains("gzip") {
        MultiGzDecoder::new(bytes)
            .take(cap)
            .read_to_end(&mut out)
            .is_ok()
    } else if enc.contains("deflate") {
        // Most servers send zlib-wrapped deflate; fall back to raw deflate.
        if ZlibDecoder::new(bytes)
            .take(cap)
            .read_to_end(&mut out)
            .is_ok()
        {
            true
        } else {
            out.clear();
            DeflateDecoder::new(bytes)
                .take(cap)
                .read_to_end(&mut out)
                .is_ok()
        }
    } else {
        // identity or an encoding we don't handle — leave it alone.
        return bytes.to_vec();
    };
    if ok {
        out
    } else {
        bytes.to_vec()
    }
}

/// Read a response body incrementally, stopping at `cap` bytes. Bodies at or
/// under the cap arrive intact; anything larger is truncated and the
/// connection dropped, so one huge (or hostile) resource can't balloon memory.
pub(crate) async fn read_body_capped(
    mut resp: reqwest::Response,
    cap: usize,
) -> Result<Vec<u8>, reqwest::Error> {
    let mut buf: Vec<u8> = Vec::with_capacity(
        resp.content_length()
            .map(|l| (l as usize).min(cap))
            .unwrap_or(64 * 1024),
    );
    while let Some(chunk) = resp.chunk().await? {
        let room = cap - buf.len();
        if chunk.len() >= room {
            buf.extend_from_slice(&chunk[..room]);
            break;
        }
        buf.extend_from_slice(&chunk);
    }
    Ok(buf)
}

fn content_type(resp: &reqwest::Response) -> Option<String> {
    header_str(resp, header::CONTENT_TYPE.as_str())
}

fn header_str(resp: &reqwest::Response, name: &str) -> Option<String> {
    resp.headers()
        .get(name)
        .and_then(|v| v.to_str().ok())
        .map(|s| s.to_string())
}

/// Headers crawlie reports on (compression, caching, indexability, transport,
/// security posture).
struct Headers {
    server: Option<String>,
    content_encoding: Option<String>,
    cache_control: Option<String>,
    x_robots_tag: Option<String>,
    hsts: bool,
    sec_headers: SecurityHeaders,
}

fn extract_headers(resp: &reqwest::Response) -> Headers {
    let csp = header_str(resp, "content-security-policy");
    Headers {
        server: header_str(resp, "server"),
        content_encoding: header_str(resp, "content-encoding"),
        cache_control: header_str(resp, "cache-control"),
        x_robots_tag: header_str(resp, "x-robots-tag"),
        hsts: resp.headers().contains_key("strict-transport-security"),
        sec_headers: SecurityHeaders {
            csp: csp.is_some(),
            x_content_type_options: resp.headers().contains_key("x-content-type-options"),
            // CSP frame-ancestors supersedes X-Frame-Options.
            x_frame_options: resp.headers().contains_key("x-frame-options")
                || csp
                    .as_deref()
                    .map(|c| c.contains("frame-ancestors"))
                    .unwrap_or(false),
            referrer_policy: resp.headers().contains_key("referrer-policy"),
        },
    }
}

/// Fetch `start_url`, following up to `max_redirects` hops, returning the
/// terminal response. The body is only read (as text) for HTML content types.
/// At most [`DEFAULT_MAX_BODY_BYTES`] of body are buffered per response.
pub async fn fetch(
    client: &Http,
    start_url: &Url,
    max_redirects: usize,
) -> Result<FetchOutcome, HttpError> {
    fetch_capped(client, start_url, max_redirects, DEFAULT_MAX_BODY_BYTES).await
}

/// [`fetch`] with an explicit per-response body cap (bytes).
pub async fn fetch_capped(
    client: &Http,
    start_url: &Url,
    max_redirects: usize,
    max_body: usize,
) -> Result<FetchOutcome, HttpError> {
    let start = Instant::now();
    let mut current = start_url.clone();
    let mut redirects = Vec::new();
    let mut redirect_blocked: Option<RedirectBlocked> = None;

    loop {
        let resp = client.get(&current).await?;
        let status = resp.status();

        if status.is_redirection() && redirects.len() < max_redirects {
            let next = resp
                .headers()
                .get(header::LOCATION)
                .and_then(|v| v.to_str().ok())
                .and_then(|loc| current.join(loc).ok());
            // Check the destination BEFORE following: a redirect to a host
            // outside the crawl scope is recorded, never requested.
            let next = match next {
                Some(n) if !client.allows(&n) => {
                    redirect_blocked = Some(RedirectBlocked {
                        from: current.to_string(),
                        to: n.to_string(),
                        status: status.as_u16(),
                    });
                    None
                }
                other => other,
            };
            if let Some(next) = next {
                redirects.push(Redirect {
                    from: current.to_string(),
                    to: next.to_string(),
                    status: status.as_u16(),
                });
                if next == current {
                    // Self-referential redirect loop — stop here.
                    let h = extract_headers(&resp);
                    return Ok(FetchOutcome {
                        final_url: current,
                        status: status.as_u16(),
                        redirects,
                        content_type: content_type(&resp),
                        is_html: false,
                        body: None,
                        size_bytes: 0,
                        elapsed_ms: start.elapsed().as_millis() as u64,
                        server: h.server,
                        content_encoding: h.content_encoding,
                        cache_control: h.cache_control,
                        x_robots_tag: h.x_robots_tag,
                        hsts: h.hsts,
                        sec_headers: h.sec_headers,
                        redirect_blocked: None,
                    });
                }
                current = next;
                continue;
            }
        }

        // Terminal response (or redirect we can't/won't follow further).
        let ct = content_type(&resp);
        let is_html = ct
            .as_deref()
            .map(|c| c.contains("text/html") || c.contains("application/xhtml"))
            .unwrap_or(false);
        let status_u16 = status.as_u16();
        let h = extract_headers(&resp);
        let raw = read_body_capped(resp, max_body).await?;
        // Decompress by hand (reqwest's transparent decoding is disabled) so the
        // negotiated `Content-Encoding` is preserved for the audit rules while
        // `size_bytes` still reflects the uncompressed payload.
        let decoded = decode_body(
            &raw,
            h.content_encoding.as_deref(),
            max_body.saturating_mul(DECODE_EXPANSION),
        );
        let size_bytes = decoded.len();
        let body = if is_html {
            Some(String::from_utf8_lossy(&decoded).into_owned())
        } else {
            None
        };

        return Ok(FetchOutcome {
            final_url: current,
            status: status_u16,
            redirects,
            content_type: ct,
            is_html,
            body,
            size_bytes,
            elapsed_ms: start.elapsed().as_millis() as u64,
            server: h.server,
            content_encoding: h.content_encoding,
            cache_control: h.cache_control,
            x_robots_tag: h.x_robots_tag,
            hsts: h.hsts,
            sec_headers: h.sec_headers,
            redirect_blocked,
        });
    }
}

/// Liveness check that follows redirects (the client has auto-redirects
/// disabled), returning the *final* HTTP status. Uses HEAD, and checks any
/// failure again with GET; returns `0` for connection-level failures.
///
/// Following redirects matters for special-file detection (robots.txt,
/// sitemap.xml, llms.txt): many sites 301 the apex to `www` (or http→https), so
/// `https://example.com/llms.txt` → 301 → `https://www.example.com/llms.txt`
/// (200). The file still exists, so the chain must resolve to its terminal 200.
///
/// Redirect hops to a host outside the crawl scope are not followed: the
/// redirect's own status is returned instead.
pub async fn check_status(client: &Http, url: &Url) -> u16 {
    let mut current = url.clone();
    for _ in 0..6 {
        // Plenty of servers get HEAD wrong: some reject it, and some (Bluesky
        // for one) say 404 for pages that open fine. Never call a link broken
        // until a normal GET has failed too.
        let resp = match client.head(&current).await {
            Ok(r) if r.status().as_u16() < 400 => r,
            _ => match client.get(&current).await {
                Ok(r) => r,
                Err(_) => return 0,
            },
        };
        let status = resp.status().as_u16();

        if (300..400).contains(&status) {
            if let Some(next) = resp
                .headers()
                .get(header::LOCATION)
                .and_then(|v| v.to_str().ok())
                .and_then(|loc| current.join(loc).ok())
            {
                if next != current {
                    if !client.allows(&next) {
                        return status;
                    }
                    current = next;
                    continue;
                }
            }
        }
        return status;
    }
    0
}

/// HEAD a resource (following up to 3 redirects) and return its
/// `Content-Length` when it resolves 200. Used for image weight checks —
/// resources served chunked (no length header) return `None` rather than
/// paying for a GET.
pub async fn check_size(client: &Http, url: &Url) -> Option<u64> {
    let mut current = url.clone();
    for _ in 0..3 {
        let resp = client.head(&current).await.ok()?;
        let status = resp.status().as_u16();
        if (300..400).contains(&status) {
            if let Some(next) = resp
                .headers()
                .get(header::LOCATION)
                .and_then(|v| v.to_str().ok())
                .and_then(|loc| current.join(loc).ok())
            {
                if next != current {
                    current = next;
                    continue;
                }
            }
            return None;
        }
        if status != 200 {
            return None;
        }
        return resp
            .headers()
            .get(header::CONTENT_LENGTH)
            .and_then(|v| v.to_str().ok())
            .and_then(|s| s.parse().ok());
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    const HTML: &str =
        "<html><head><title>Hi</title></head><body>hello compressed world</body></html>";

    /// A server that says 404 to every HEAD, and answers GET with 200 for
    /// `/fine` and 404 for anything else.
    async fn serve_bad_head() -> u16 {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        tokio::spawn(async move {
            while let Ok((mut sock, _)) = listener.accept().await {
                let mut buf = [0u8; 1024];
                let n = sock.read(&mut buf).await.unwrap_or(0);
                let fine = buf[..n].starts_with(b"GET /fine ");
                let status = if fine { "200 OK" } else { "404 Not Found" };
                let head =
                    format!("HTTP/1.1 {status}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
                let _ = sock.write_all(head.as_bytes()).await;
            }
        });
        port
    }

    #[tokio::test]
    async fn a_link_is_only_broken_if_a_normal_visit_fails_too() {
        let port = serve_bad_head().await;
        let client = build_client("crawlie-test", 5).unwrap();
        let at = |p: &str| Url::parse(&format!("http://127.0.0.1:{port}{p}")).unwrap();
        assert_eq!(check_status(&client, &at("/fine")).await, 200);
        assert_eq!(check_status(&client, &at("/gone")).await, 404);
    }

    /// Serve a single canned HTTP/1.1 response carrying `body` with the given
    /// `Content-Encoding`, then close. Returns the bound port.
    async fn serve_once(encoding: &'static str, body: Vec<u8>) -> u16 {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        tokio::spawn(async move {
            let (mut sock, _) = listener.accept().await.unwrap();
            let mut buf = [0u8; 1024];
            let _ = sock.read(&mut buf).await; // drain the request line/headers
            let head = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Encoding: {}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                encoding,
                body.len()
            );
            sock.write_all(head.as_bytes()).await.unwrap();
            sock.write_all(&body).await.unwrap();
            sock.flush().await.unwrap();
        });
        port
    }

    async fn fetch_from(port: u16) -> FetchOutcome {
        let client = build_client("crawlie-test", 10).unwrap();
        let url = Url::parse(&format!("http://127.0.0.1:{port}/")).unwrap();
        fetch(&client, &url, 5).await.unwrap()
    }

    #[tokio::test]
    async fn detects_gzip_and_decodes_body() {
        let mut enc = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::default());
        enc.write_all(HTML.as_bytes()).unwrap();
        let gz = enc.finish().unwrap();

        let out = fetch_from(serve_once("gzip", gz).await).await;

        // The negotiated encoding must survive so `no-compression` stays quiet.
        assert_eq!(out.content_encoding.as_deref(), Some("gzip"));
        assert!(out.is_html);
        assert!(out.body.unwrap().contains("hello compressed world"));
    }

    #[tokio::test]
    async fn detects_brotli_and_decodes_body() {
        let mut c = brotli::CompressorWriter::new(Vec::new(), 4096, 5, 22);
        c.write_all(HTML.as_bytes()).unwrap();
        let br = c.into_inner();

        let out = fetch_from(serve_once("br", br).await).await;

        assert_eq!(out.content_encoding.as_deref(), Some("br"));
        assert!(out.body.unwrap().contains("hello compressed world"));
    }
}
