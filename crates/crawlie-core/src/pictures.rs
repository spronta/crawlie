//! Pictures of pages, taken with the Chrome already on the machine.
//!
//! The desktop app draws a whole site as a map of small pictures. Opening every
//! page live would use gigabytes, so a [`Camera`] visits each page once, saves
//! two small pictures, and moves on. A handful of [`Tab`]s work side by side
//! and are reused from page to page.
//!
//! [`Tab::whole_page`] takes one tall picture of a single page and also reports
//! where the things the audit talks about sit on it (pictures, headings, links,
//! hard-to-read text), so a problem can be pointed at rather than described.
//!
//! Without the `render` feature the types still exist and `open` explains why
//! pictures aren't available.

use serde::{Deserialize, Serialize};

/// Which screen a picture is taken on.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Device {
    Desktop,
    Phone,
}

impl Device {
    /// Screen size in CSS pixels.
    pub fn screen(self) -> (u32, u32) {
        match self {
            Device::Desktop => (1280, 960),
            Device::Phone => (390, 844),
        }
    }
}

/// The top of a page, twice: small enough to show hundreds at once, and large
/// enough to read when zoomed in. Both WebP.
pub struct Shot {
    pub small: Vec<u8>,
    pub large: Vec<u8>,
}

/// One whole page in a single tall WebP, and what sits where on it.
pub struct WholePage {
    pub image: Vec<u8>,
    pub width: u32,
    pub height: u32,
    pub marks: Vec<Mark>,
}

/// Something on the page a check may want to point at. Positions are CSS pixels
/// from the top left of the page.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Mark {
    /// `image`, `image-no-alt`, `heading`, `link`, `contrast` or `field`.
    pub kind: String,
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
    /// Heading level, link address, picture address or contrast ratio.
    #[serde(default)]
    pub value: String,
}

#[cfg(feature = "render")]
pub use real::{Camera, Tab};
#[cfg(not(feature = "render"))]
pub use stub::{Camera, Tab};

/// Wait for what's on screen to be ready: fonts, pictures in view, then a short
/// pause for the page to settle. Cookie notices are left out of the picture
/// because every page would show the same one.
#[cfg(feature = "render")]
const SETTLE_JS: &str = r#"
(async () => {
  try {
    const css = new CSSStyleSheet();
    css.replaceSync(`#onetrust-consent-sdk,#onetrust-banner-sdk,#CybotCookiebotDialog,#CybotCookiebotDialogBodyUnderlay,
      #cookiebanner,#cookie-banner,#cookie-notice,#cookie-law-info-bar,#cookie-consent,#cookieConsent,#cookie-consent-banner,
      #usercentrics-root,#usercentrics-cmp-ui,#didomi-host,#truste-consent-track,#trustarc-banner-overlay,#hs-eu-cookie-confirmation,
      #iubenda-cs-banner,#termly-code-snippet-support,#cmplz-cookiebanner-container,#axeptio_overlay,#osano-cm-window,#ketch-banner,
      #transcend-consent-manager,#CookiebotWidget,#sp_message_container_*,.cc-window,.cookie-banner,.cookie-consent,.cookie-notice,
      .osano-cm-window,.qc-cmp2-container,.fc-consent-root,.cky-consent-container,.cky-overlay,.cli-modal-backdrop,.cookiefirst-root,
      .termly-styles-root,.iubenda-cs-container{display:none!important}
      *{scroll-behavior:auto!important;caret-color:transparent!important}`.replace('#sp_message_container_*', '[id^=sp_message_container]'));
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, css];
  } catch (e) {}
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const inView = [...document.images].filter((i) => {
    if (i.complete) return false;
    const r = i.getBoundingClientRect();
    return r.width > 24 && r.top < innerHeight && r.bottom > 0;
  });
  await Promise.race([
    Promise.all([document.fonts.ready, ...inView.map((i) => i.decode().catch(() => {}))]),
    wait(2500),
  ]);
  await wait(500);
})()
"#;

/// Scroll through once so late pictures load and sections that appear on
/// scroll have appeared, then come back to the top.
#[cfg(feature = "render")]
const SCROLL_JS: &str = r#"
(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const end = Math.min(document.documentElement.scrollHeight, 14000);
  for (let y = 0; y < end; y += innerHeight * 0.8) { scrollTo(0, y); await wait(70); }
  scrollTo(0, 0);
  await Promise.race([Promise.all([...document.images].filter((i) => !i.complete).map((i) => i.decode().catch(() => {}))), wait(2500)]);
  await wait(250);
  return Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0);
})()
"#;

/// Where the things the audit talks about sit on the page.
#[cfg(feature = "render")]
const MARKS_JS: &str = r#"
(() => {
  const out = [];
  const add = (kind, el, value) => {
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2 || out.length > 1500) return;
    if (r.bottom + scrollY < 0 || r.right < 0 || r.left > innerWidth) return;
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || +cs.opacity === 0) return;
    out.push({ kind, x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height, value: String(value || '') });
  };
  for (const i of document.images) add(i.hasAttribute('alt') ? 'image' : 'image-no-alt', i, i.currentSrc || i.src);
  for (const h of document.querySelectorAll('h1,h2,h3,h4,h5,h6')) add('heading', h, h.tagName[1]);
  for (const a of document.querySelectorAll('a[href]')) add('link', a, a.href);
  for (const f of document.querySelectorAll('input:not([type=hidden]):not([type=submit]):not([type=button]),select,textarea'))
    if (!(f.labels && f.labels.length) && !f.getAttribute('aria-label') && !f.getAttribute('aria-labelledby') && !f.title) add('field', f, f.type);
  const parse = (c) => {
    const m = c.match(/rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?\)/);
    return m ? [+m[1], +m[2], +m[3], m[4] === undefined ? 1 : +m[4]] : null;
  };
  const lum = ([r, g, b]) => {
    const f = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const behind = (el) => {
    for (let n = el; n; n = n.parentElement) {
      const cs = getComputedStyle(n);
      if (cs.backgroundImage !== 'none') return null;
      const c = parse(cs.backgroundColor);
      if (c && c[3] > 0.99) return c;
    }
    return [255, 255, 255, 1];
  };
  const seen = new Set(), walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let node, checked = 0;
  while ((node = walk.nextNode()) && checked < 1500) {
    if (!node.textContent.trim()) continue;
    const el = node.parentElement;
    if (!el || seen.has(el)) continue;
    seen.add(el);
    const cs = getComputedStyle(el), bg = behind(el);
    let fg = parse(cs.color);
    if (!fg || !bg) continue;
    checked++;
    if (fg[3] < 1) fg = [0, 1, 2].map((i) => fg[i] * fg[3] + bg[i] * (1 - fg[3]));
    const [a, b] = [lum(fg), lum(bg)].sort((x, y) => y - x), ratio = (a + 0.05) / (b + 0.05);
    const size = parseFloat(cs.fontSize), large = size >= 24 || (size >= 18.66 && parseInt(cs.fontWeight, 10) >= 700);
    if (ratio < (large ? 3 : 4.5)) add('contrast', el, ratio.toFixed(1));
  }
  return out;
})()
"#;

#[cfg(feature = "render")]
mod real {
    use super::{Device, Mark, Shot, WholePage, MARKS_JS, SCROLL_JS, SETTLE_JS};
    use crate::render::detect_chrome;
    use chromiumoxide::browser::{Browser, BrowserConfig};
    use chromiumoxide::cdp::browser_protocol::emulation::{
        MediaFeature, SetDeviceMetricsOverrideParams, SetEmulatedMediaParams,
        SetFocusEmulationEnabledParams, SetTouchEmulationEnabledParams,
    };
    use chromiumoxide::cdp::browser_protocol::network::SetUserAgentOverrideParams;
    use chromiumoxide::cdp::browser_protocol::page::{
        CaptureScreenshotFormat, CaptureScreenshotParams, Viewport,
    };
    use chromiumoxide::cdp::browser_protocol::target::CreateTargetParams;
    use chromiumoxide::cdp::js_protocol::runtime::EvaluateParams;
    use chromiumoxide::Page;
    use futures::StreamExt;
    use std::path::{Path, PathBuf};
    use std::sync::atomic::{AtomicU32, Ordering};
    use std::time::Duration;
    use tokio::task::JoinHandle;
    use tokio::time::timeout;
    use url::Url;

    /// Tallest page we'll photograph, in CSS pixels. WebP stops at 16,383.
    const TALLEST: f64 = 12_000.0;
    const PROFILE: &str = "crawlie-camera-";
    static OPENED: AtomicU32 = AtomicU32::new(0);

    /// A hidden Chrome used only for taking pictures. It has its own empty
    /// profile, so it never sees or changes the person's own browsing.
    pub struct Camera {
        browser: Browser,
        handler: JoinHandle<()>,
        profile: PathBuf,
        agent: String,
        pid: Option<u32>,
    }

    impl Camera {
        /// Whether there's a browser on this machine to take pictures with.
        pub fn available() -> bool {
            detect_chrome().is_some()
        }

        pub async fn open() -> Result<Self, String> {
            let exe = detect_chrome().ok_or("no-chrome")?;
            sweep();
            let profile = std::env::temp_dir().join(format!(
                "{PROFILE}{}-{}",
                std::process::id(),
                OPENED.fetch_add(1, Ordering::Relaxed)
            ));
            let config = BrowserConfig::builder()
                .chrome_executable(exe)
                .new_headless_mode()
                .user_data_dir(&profile)
                .window_size(1280, 960)
                .viewport(None)
                .request_timeout(Duration::from_secs(30))
                .arg("--hide-scrollbars")
                .arg("--mute-audio")
                .arg("--no-default-browser-check")
                .build()?;
            let (mut browser, mut handler) = Browser::launch(config)
                .await
                .map_err(|e| format!("could not start Chrome: {e}"))?;
            let handler = tokio::spawn(async move { while handler.next().await.is_some() {} });
            let pid = browser.get_mut_child().and_then(|c| c.inner.id());
            // Sites block "HeadlessChrome" on sight. Use this Chrome's own name.
            let agent = browser
                .user_agent()
                .await
                .unwrap_or_default()
                .replace("HeadlessChrome", "Chrome");
            Ok(Self {
                browser,
                handler,
                profile,
                agent,
                pid,
            })
        }

        /// Process id of the hidden Chrome, so an app that is quitting can stop it.
        pub fn pid(&self) -> Option<u32> {
            self.pid
        }

        /// A tab in its own window. Pages in a window that isn't in front stop
        /// drawing, which leaves half-finished pictures.
        pub async fn tab(&self, device: Device) -> Result<Tab, String> {
            let target = CreateTargetParams::builder()
                .url("about:blank")
                .new_window(true)
                .build()?;
            let page = timeout(Duration::from_secs(15), self.browser.new_page(target))
                .await
                .map_err(|_| "opening a window took too long".to_string())?
                .map_err(|e| format!("could not open a window: {e}"))?;
            let _ = page
                .execute(SetFocusEmulationEnabledParams::new(true))
                .await;
            let _ = page
                .execute(SetEmulatedMediaParams {
                    media: None,
                    features: Some(vec![
                        MediaFeature::new("prefers-reduced-motion", "reduce"),
                        MediaFeature::new("prefers-color-scheme", "light"),
                    ]),
                })
                .await;
            let mut tab = Tab {
                page,
                device,
                agent: self.agent.clone(),
            };
            tab.apply(device).await?;
            Ok(tab)
        }

        /// Close Chrome and remove its temporary profile.
        pub async fn close(mut self) {
            let _ = timeout(Duration::from_secs(5), self.browser.close()).await;
            if timeout(Duration::from_secs(5), self.browser.wait())
                .await
                .is_err()
            {
                let _ = self.browser.kill().await;
            }
            self.handler.abort();
            let _ = std::fs::remove_dir_all(&self.profile);
        }
    }

    pub struct Tab {
        page: Page,
        device: Device,
        agent: String,
    }

    impl Tab {
        /// Switch this tab to another screen, if it isn't on it already.
        pub async fn use_device(&mut self, device: Device) -> Result<(), String> {
            if self.device == device {
                return Ok(());
            }
            self.apply(device).await
        }

        async fn apply(&mut self, device: Device) -> Result<(), String> {
            let phone = device == Device::Phone;
            let (w, h) = device.screen();
            self.page
                .execute(SetDeviceMetricsOverrideParams::new(
                    w as i64,
                    h as i64,
                    if phone { 2.0 } else { 1.0 },
                    phone,
                ))
                .await
                .map_err(|e| e.to_string())?;
            let _ = self
                .page
                .execute(SetTouchEmulationEnabledParams::new(phone))
                .await;
            let agent = if phone {
                let version = self
                    .agent
                    .split("Chrome/")
                    .nth(1)
                    .and_then(|v| v.split('.').next())
                    .unwrap_or("140");
                format!("Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/{version}.0.0.0 Mobile Safari/537.36")
            } else {
                self.agent.clone()
            };
            let _ = self
                .page
                .execute(SetUserAgentOverrideParams::new(agent))
                .await;
            self.device = device;
            Ok(())
        }

        /// Load a page and wait until it looks finished. A page that never
        /// stops loading still gets its picture taken.
        async fn load(&self, url: &Url) -> Result<(), String> {
            match timeout(Duration::from_secs(12), self.page.goto(url.as_str())).await {
                Ok(Err(e)) => {
                    let e = e.to_string();
                    if e.contains("net::ERR") {
                        return Err(e);
                    }
                }
                Ok(Ok(_)) | Err(_) => {}
            }
            self.run(SETTLE_JS, 5).await;
            Ok(())
        }

        async fn run(&self, js: &str, secs: u64) -> Option<serde_json::Value> {
            let params = EvaluateParams::builder()
                .expression(js)
                .await_promise(true)
                .return_by_value(true)
                .build()
                .ok()?;
            timeout(
                Duration::from_secs(secs),
                self.page.evaluate_expression(params),
            )
            .await
            .ok()?
            .ok()?
            .value()
            .cloned()
        }

        async fn capture(
            &self,
            w: f64,
            h: f64,
            scale: f64,
            quality: i64,
        ) -> Result<Vec<u8>, String> {
            let (_, screen) = self.device.screen();
            let params = CaptureScreenshotParams::builder()
                .format(CaptureScreenshotFormat::Webp)
                .quality(quality)
                .clip(Viewport {
                    x: 0.0,
                    y: 0.0,
                    width: w,
                    height: h,
                    scale,
                })
                .capture_beyond_viewport(h > screen as f64)
                .build();
            timeout(Duration::from_secs(12), self.page.screenshot(params))
                .await
                .map_err(|_| "the picture took too long".to_string())?
                .map_err(|e| e.to_string())
        }

        /// The top of the page, small and large.
        pub async fn shoot(&self, url: &Url) -> Result<Shot, String> {
            self.load(url).await?;
            let (w, h) = self.device.screen();
            let (w, h) = (w as f64, h as f64);
            // Pictures come out 320 and 640 wide on desktop, 195 and 390 on phones.
            let (small, large) = match self.device {
                Device::Desktop => (0.25, 0.5),
                Device::Phone => (0.25, 0.5),
            };
            Ok(Shot {
                small: self.capture(w, h, small, 72).await?,
                large: self.capture(w, h, large, 78).await?,
            })
        }

        /// The whole page, top to bottom, and where things sit on it.
        pub async fn whole_page(&self, url: &Url) -> Result<WholePage, String> {
            self.load(url).await?;
            let (w, screen) = self.device.screen();
            let height = self
                .run(SCROLL_JS, 20)
                .await
                .and_then(|v| v.as_f64())
                .unwrap_or(screen as f64);
            let scale = 1.0;
            let top = if self.device == Device::Phone {
                TALLEST * 0.66
            } else {
                TALLEST
            };
            let height = height.clamp(screen as f64, top).round();
            let marks = self
                .run(MARKS_JS, 8)
                .await
                .and_then(|v| serde_json::from_value::<Vec<Mark>>(v).ok())
                .unwrap_or_default();
            Ok(WholePage {
                image: self.capture(w as f64, height, scale, 76).await?,
                width: w,
                height: height as u32,
                marks,
            })
        }

        pub async fn close(self) {
            let _ = timeout(Duration::from_secs(3), self.page.close()).await;
        }
    }

    /// If the app was killed mid-picture its hidden Chrome keeps running. Find
    /// profiles whose app is gone, stop their Chrome and remove them.
    fn sweep() {
        let Ok(entries) = std::fs::read_dir(std::env::temp_dir()) else {
            return;
        };
        for dir in entries.flatten().map(|e| e.path()) {
            let Some(owner) = dir
                .file_name()
                .and_then(|n| n.to_str())
                .and_then(|n| n.strip_prefix(PROFILE))
                .and_then(|n| n.split('-').next())
                .and_then(|n| n.parse::<u32>().ok())
            else {
                continue;
            };
            if owner == std::process::id() || command_of(owner).is_some() {
                continue;
            }
            stop_chrome_using(&dir);
            let _ = std::fs::remove_dir_all(&dir);
        }
    }

    /// Chrome leaves a `SingletonLock` link named `host-pid` in its profile.
    fn stop_chrome_using(profile: &Path) {
        let Some(pid) = std::fs::read_link(profile.join("SingletonLock"))
            .ok()
            .and_then(|l| {
                l.to_string_lossy()
                    .rsplit('-')
                    .next()
                    .and_then(|p| p.parse::<u32>().ok())
            })
        else {
            return;
        };
        // Only stop it if it really is the Chrome we started on this profile.
        if command_of(pid).is_some_and(|c| c.contains(&*profile.to_string_lossy())) {
            let _ = std::process::Command::new("kill")
                .arg(pid.to_string())
                .status();
        }
    }

    #[cfg(unix)]
    fn command_of(pid: u32) -> Option<String> {
        let out = std::process::Command::new("ps")
            .args(["-o", "command=", "-p", &pid.to_string()])
            .output()
            .ok()?;
        let text = String::from_utf8_lossy(&out.stdout).trim().to_string();
        (!text.is_empty()).then_some(text)
    }

    /// Without `ps` we can't tell, so leave other profiles alone.
    #[cfg(not(unix))]
    fn command_of(_pid: u32) -> Option<String> {
        Some(String::new())
    }
}

#[cfg(not(feature = "render"))]
mod stub {
    use super::{Device, Shot, WholePage};
    use url::Url;

    const WHY: &str = "this build of crawlie was compiled without pictures (the `render` feature)";

    pub struct Camera;
    pub struct Tab;

    impl Camera {
        pub fn available() -> bool {
            false
        }
        pub async fn open() -> Result<Self, String> {
            Err(WHY.to_string())
        }
        pub fn pid(&self) -> Option<u32> {
            None
        }
        pub async fn tab(&self, _device: Device) -> Result<Tab, String> {
            Err(WHY.to_string())
        }
        pub async fn close(self) {}
    }

    impl Tab {
        pub async fn use_device(&mut self, _device: Device) -> Result<(), String> {
            Err(WHY.to_string())
        }
        pub async fn shoot(&self, _url: &Url) -> Result<Shot, String> {
            Err(WHY.to_string())
        }
        pub async fn whole_page(&self, _url: &Url) -> Result<WholePage, String> {
            Err(WHY.to_string())
        }
        pub async fn close(self) {}
    }
}
