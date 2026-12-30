//! Serializable data types shared across every crawlie surface (engine, CLI,
//! MCP, desktop UI). Everything is `serde`-friendly with camelCase JSON so the
//! TypeScript frontend and agent tooling can consume it directly.

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

fn default_max_pages() -> usize {
    500
}
fn default_max_depth() -> usize {
    16
}
fn default_concurrency() -> usize {
    16
}
fn default_timeout() -> u64 {
    15
}
fn default_max_body_bytes() -> usize {
    crate::fetch::DEFAULT_MAX_BODY_BYTES
}
fn default_user_agent() -> String {
    "crawlie (+https://crawlie.dev)".to_string()
}
fn default_true() -> bool {
    true
}
fn default_max_redirects() -> usize {
    crate::fetch::DEFAULT_MAX_REDIRECTS
}
fn default_render_wait() -> u64 {
    0
}

/// What to crawl.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum CrawlMode {
    /// Follow links from the seed across the whole site (default).
    #[default]
    Site,
    /// Audit a single URL, no link following.
    Page,
    /// Audit an explicit list of URLs, no link following.
    List,
}

/// Inputs to a crawl.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CrawlConfig {
    /// Seed URL (Site/Page mode). For List mode this is informational.
    pub url: String,
    /// Crawl mode.
    #[serde(default)]
    pub mode: CrawlMode,
    /// Explicit URL list for List mode.
    #[serde(default)]
    pub urls: Vec<String>,
    /// Hard cap on number of pages fetched.
    #[serde(default = "default_max_pages")]
    pub max_pages: usize,
    /// Maximum link depth from the seed (seed = depth 0).
    #[serde(default = "default_max_depth")]
    pub max_depth: usize,
    /// Number of in-flight requests.
    #[serde(default = "default_concurrency")]
    pub concurrency: usize,
    /// Per-request timeout in seconds.
    #[serde(default = "default_timeout")]
    pub timeout_secs: u64,
    /// Maximum bytes buffered per response body (larger bodies are truncated).
    /// Bounds peak memory to ~`concurrency × max_body_bytes` so big crawls can
    /// run at high concurrency on fixed-size hosts.
    #[serde(default = "default_max_body_bytes")]
    pub max_body_bytes: usize,
    /// User-Agent header sent with every request.
    #[serde(default = "default_user_agent")]
    pub user_agent: String,
    /// Verify external (and uncrawled internal) link targets with HEAD requests.
    #[serde(default = "default_true")]
    pub check_external: bool,
    /// Respect robots.txt directives for our user-agent.
    #[serde(default = "default_true")]
    pub respect_robots: bool,
    /// Seed the crawl from the site's sitemap.xml in addition to the homepage.
    #[serde(default = "default_true")]
    pub use_sitemap: bool,
    /// Resolve the seed's redirect to its canonical host before crawling (e.g.
    /// apex → www, http → https). Re-bases scope and the robots/sitemap/llms
    /// checks on the destination host. Disable to audit the literal start host.
    #[serde(default = "default_true")]
    pub resolve_host: bool,
    /// Only crawl URLs whose path contains one of these (substring/glob, `*` ok).
    #[serde(default)]
    pub include: Vec<String>,
    /// Skip URLs whose path matches one of these (substring/glob, `*` ok).
    #[serde(default)]
    pub exclude: Vec<String>,
    /// Custom data extractors run against every crawled HTML page.
    #[serde(default)]
    pub extract: Vec<Extractor>,
    /// Exclude discovered URLs whose **host** matches any of these rules. Each
    /// rule is a substring match by default, or a regular expression when
    /// `regex` is set. The seed/explicit URLs are never excluded.
    #[serde(default)]
    pub exclude_hosts: Vec<UrlFilter>,
    /// Exclude discovered URLs whose **path** matches any of these rules
    /// (substring or regex). Applied to the URL path (e.g. `/share.php`).
    #[serde(default)]
    pub exclude_paths: Vec<UrlFilter>,
    /// Render each HTML page with headless Chrome before parsing, so audits see
    /// JavaScript-injected content, links and meta tags. Requires a build with
    /// the `render` feature and a Chrome/Chromium/Edge install on the host.
    #[serde(default)]
    pub render: bool,
    /// Extra settle delay in milliseconds after navigation, for content that
    /// hydrates late. Only used when `render` is on.
    #[serde(default = "default_render_wait")]
    pub render_wait_ms: u64,
    /// Custom JavaScript evaluated on every rendered page (render mode only);
    /// its JSON-encoded result is captured per page alongside extractions —
    /// the Screaming-Frog-style "custom JavaScript snippet".
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub render_js: Option<String>,
    /// Render mode only: measure lab Web Vitals (LCP/CLS/FCP) on at most this
    /// many pages; pages after the sample render "light" — images, fonts,
    /// media and common analytics scripts blocked, vitals skipped — which is
    /// several times faster on heavy sites. Vitals need real resource loading,
    /// so the two can't mix on one page. `0` (the default) disables sampling:
    /// every rendered page loads full resources and reports vitals, the
    /// historical behavior.
    #[serde(default)]
    pub vitals_sample_pages: usize,
    /// Hosts the crawl may send requests to (`*.example.com` matches the
    /// domain and its subdomains). When non-empty, or when `strict_scope` is
    /// on, every request is checked **before** it is sent: pages, every
    /// redirect hop, robots.txt, sitemaps and link/image checks. A redirect
    /// to any other host is recorded as `redirectBlocked`, never followed.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub allowed_hosts: Vec<String>,
    /// Restrict every request to the start host (plus `allowed_hosts`).
    #[serde(default)]
    pub strict_scope: bool,
    /// Maximum redirect hops followed per page.
    #[serde(default = "default_max_redirects")]
    pub max_redirects: usize,
    /// Back off when a host answers 429/503 (honouring `Retry-After`), then
    /// speed back up as it recovers.
    #[serde(default = "default_true")]
    pub auto_throttle: bool,
    /// Minimum delay between requests to one host, in milliseconds. A larger
    /// robots.txt `Crawl-delay` for our user-agent wins.
    #[serde(default)]
    pub delay_ms: u64,
    /// Run the agent-readiness checks (AI bot access, Markdown for Agents,
    /// discovery files). A handful of extra requests to the start host.
    #[serde(default = "default_true")]
    pub agent_checks: bool,
    /// Agent-readiness edge probe: re-request the start page with AI
    /// crawler user-agent strings to spot WAF blocks. Off by default.
    #[serde(default)]
    pub probe_bots: bool,
    /// Turn rules off or change their severity.
    #[serde(default, skip_serializing_if = "RuleOverrides::is_empty")]
    pub rules: RuleOverrides,
}

/// A host/path exclusion rule: a substring match by default, or a regular
/// expression when `regex` is true.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UrlFilter {
    /// The substring or regex pattern to match.
    pub value: String,
    /// Treat `value` as a regular expression instead of a literal substring.
    #[serde(default)]
    pub regex: bool,
}

/// A user-defined extractor: pull arbitrary data off every page via a CSS
/// selector (optionally an attribute) or a regular expression. The
/// Screaming-Frog-style "custom extraction" feature.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Extractor {
    /// Column name for the extracted values, e.g. `price`.
    pub name: String,
    /// CSS selector (mutually exclusive with `regex`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub css: Option<String>,
    /// Attribute to read from matched elements; `None` extracts text.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub attr: Option<String>,
    /// Regular expression run over the raw HTML (mutually exclusive with `css`).
    /// Capture group 1 is used when present, otherwise the whole match.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub regex: Option<String>,
}

/// The values one [`Extractor`] pulled from a single page (in document order).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExtractValue {
    pub name: String,
    pub values: Vec<String>,
}

impl CrawlConfig {
    /// A sensible default config for the given seed URL.
    pub fn new(url: impl Into<String>) -> Self {
        Self {
            url: url.into(),
            mode: CrawlMode::Site,
            urls: Vec::new(),
            max_pages: default_max_pages(),
            max_depth: default_max_depth(),
            concurrency: default_concurrency(),
            timeout_secs: default_timeout(),
            max_body_bytes: default_max_body_bytes(),
            user_agent: default_user_agent(),
            check_external: true,
            respect_robots: true,
            use_sitemap: true,
            resolve_host: true,
            include: Vec::new(),
            exclude: Vec::new(),
            exclude_hosts: Vec::new(),
            exclude_paths: Vec::new(),
            extract: Vec::new(),
            render: false,
            render_wait_ms: default_render_wait(),
            render_js: None,
            vitals_sample_pages: 0,
            allowed_hosts: Vec::new(),
            strict_scope: false,
            max_redirects: default_max_redirects(),
            auto_throttle: true,
            delay_ms: 0,
            agent_checks: true,
            probe_bots: false,
            rules: RuleOverrides::default(),
        }
    }
}

/// A single redirect hop captured while resolving a URL.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Redirect {
    pub from: String,
    pub to: String,
    pub status: u16,
}

/// A redirect that pointed outside the crawl's allowed hosts and was not
/// followed (see `CrawlConfig::allowed_hosts` / `strict_scope`).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RedirectBlocked {
    pub from: String,
    pub to: String,
    pub status: u16,
}

/// An hreflang alternate declaration.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Hreflang {
    pub lang: String,
    pub href: String,
}

/// A search-ready passage extracted from the semantic page body. Keeping this
/// in the crawl artifact lets hosted search index answers/sections without
/// storing or reparsing customer HTML in the Worker.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchSection {
    pub heading: String,
    pub level: u8,
    pub anchor: Option<String>,
    pub text: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub breadcrumbs: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kind: Option<String>,
}

/// Everything the crawler learned about one URL.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Page {
    // --- request / response ---
    pub url: String,
    pub final_url: String,
    pub status: u16,
    pub redirect_chain: Vec<Redirect>,
    /// A redirect to a host outside the crawl scope that was not followed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub redirect_blocked: Option<RedirectBlocked>,
    pub content_type: Option<String>,
    pub response_time_ms: u64,
    pub size_bytes: usize,
    pub depth: usize,
    pub server: Option<String>,
    pub content_encoding: Option<String>,
    pub cache_control: Option<String>,
    pub x_robots_tag: Option<String>,
    pub hsts: bool,

    // --- on-page SEO ---
    pub title: Option<String>,
    pub meta_description: Option<String>,
    pub h1: Vec<String>,
    pub h2_count: usize,
    pub h3_count: usize,
    pub word_count: usize,
    pub text_ratio: f32,
    /// Normalized visible body text — the input for content/slop/brand rule
    /// packs (`crawlie-rules`). `None` for non-HTML or error responses.
    #[serde(default)]
    pub text: Option<String>,
    /// Visible text from the primary semantic content region (`main`,
    /// `article`, or role=main), with site chrome removed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub search_text: Option<String>,
    /// Ordered H1-H3 labels and search-ready passages.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub headings: Vec<String>,
    /// Full H1–H6 outline as (level, text) pairs, capped — the page's actual
    /// heading structure for outline inspection (older reports omit it).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub heading_outline: Vec<(u8, String)>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub search_sections: Vec<SearchSection>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub breadcrumbs: Vec<String>,
    pub canonical: Option<String>,
    pub meta_robots: Option<String>,
    pub lang: Option<String>,
    pub has_viewport: bool,

    // --- rendering ---
    /// Whether this page was audited from its headless-Chrome-rendered DOM
    /// (`true`) rather than the raw server HTML. Only set when render mode is on.
    #[serde(default)]
    pub rendered: bool,
    /// Word count of the *raw* server HTML, before JavaScript ran. Compared with
    /// `word_count` (post-render) to detect content that only exists after JS.
    /// Equals `word_count` when render mode is off.
    #[serde(default)]
    pub pre_render_word_count: usize,
    /// Differences between the raw server HTML and the rendered DOM —
    /// Sitebulb-style "response vs render". Only present when the page was
    /// rendered and something differed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub render_diff: Option<RenderDiff>,
    /// Lab Core Web Vitals from the headless browser (render mode only).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub web_vitals: Option<WebVitals>,

    // --- indexability (derived) ---
    pub indexable: bool,
    pub indexability: Option<String>,
    pub canonicalized: bool,

    // --- media ---
    pub images_total: usize,
    pub images_missing_alt: usize,
    /// Resolved URLs of the page's `<img>` sources (deduped, capped), for
    /// image weight checks.
    #[serde(default)]
    pub image_urls: Vec<String>,

    // --- links ---
    pub internal_links: Vec<String>,
    pub external_links: Vec<String>,
    /// Where each outgoing link lives on the page (anchor text + region),
    /// keyed by resolved target URL. Powers "where is this broken link".
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub link_meta: Vec<LinkMeta>,
    pub inlinks: usize,
    /// Most-common anchor texts of internal links pointing at this page — how
    /// the site itself describes it. Top few by count; older reports omit it.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub inlink_anchors: Vec<AnchorCount>,
    /// Internal PageRank authority, 0–100 (the most-linked page = 100).
    #[serde(default)]
    pub link_score: f32,
    /// Per-page SEO score, 0–100 (Yoast-style): 100 minus this page's own
    /// technical-SEO issues. 0 for non-200 pages.
    #[serde(default)]
    pub seo_score: u8,

    // --- social / structured data ---
    pub og_title: Option<String>,
    pub og_image: Option<String>,
    /// Open Graph description (`og:description`); older reports omit it.
    #[serde(default)]
    pub og_description: Option<String>,
    pub twitter_card: Option<String>,
    pub schema_types: Vec<String>,
    /// Per-schema-item validation: required/recommended properties Google needs
    /// for rich results that are missing from the page's JSON-LD.
    #[serde(default)]
    pub schema_validations: Vec<SchemaValidation>,
    /// Number of JSON-LD `<script>` blocks that failed to parse as JSON.
    #[serde(default)]
    pub invalid_jsonld: usize,
    pub hreflang: Vec<Hreflang>,

    // --- security ---
    pub mixed_content: usize,
    /// Recommended HTTP security headers present on the response.
    #[serde(default)]
    pub sec_headers: SecurityHeaders,

    // --- markup hygiene signals ---
    /// Head/markup validation signals (tag counts, meta refresh, anchor
    /// quality, soft-404 phrases). `#[serde(default)]` for old reports.
    #[serde(default)]
    pub markup: MarkupSignals,

    // --- accessibility (WCAG) signals ---
    /// Static accessibility signals (missing labels, unnamed controls, zoom
    /// blocking, heading-order breaks). `#[serde(default)]` so reports saved
    /// before the a11y pillar load with an all-zero default.
    #[serde(default)]
    pub a11y: A11ySignals,

    // --- GEO (Generative Engine Optimization) signals ---
    pub geo: GeoSignals,

    // --- custom extraction ---
    /// Values pulled by the configured [`Extractor`]s. Empty unless extractors
    /// were set and matched.
    #[serde(default)]
    pub extractions: Vec<ExtractValue>,

    // --- dedup ---
    pub content_hash: Option<String>,
    pub duplicate_of: Option<String>,
    /// 64-bit simhash of the page text (hex), for near-duplicate detection.
    /// `None` for pages with too little text to fingerprint.
    #[serde(default)]
    pub simhash: Option<String>,
    /// Flesch Reading Ease of the page text (English heuristic), when the
    /// page has enough text to score.
    #[serde(default)]
    pub readability: Option<f32>,
    /// Known misspellings found in the page text ("teh → the"), English pages
    /// only, curated-list matching so every hit is a real typo.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub misspellings: Vec<String>,

    // --- error ---
    pub error: Option<String>,
}

/// Signals that determine how well a page can be cited by AI / generative search
/// engines (ChatGPT, Perplexity, Google AI Overviews, etc).
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GeoSignals {
    /// Uses semantic landmarks (`<main>`, `<article>`, `<section>`).
    pub semantic_html: bool,
    /// Has any JSON-LD structured data.
    pub structured_data: bool,
    /// Declares an author (schema author / meta / rel=author).
    pub has_author: bool,
    /// Declares a published/modified date.
    pub has_date: bool,
    /// Has FAQ / QAPage structured data.
    pub faq_schema: bool,
    /// Number of headings phrased as questions (great for answer extraction).
    pub question_headings: usize,
    /// Number of list/table blocks (extractable, citable chunks).
    pub structured_blocks: usize,
    /// Direct answer present near the top (heading immediately followed by prose).
    pub answerable: bool,
    /// 0–100 readiness score for generative engines.
    pub score: u8,
}

/// Static accessibility signals extracted from one page's HTML. Every check here
/// is decidable from markup alone (no rendering or contrast analysis), so it's
/// cheap and false-positive-resistant. Counts are per-page; `*_total` fields give
/// the denominator for "N of M" reporting.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct A11ySignals {
    /// `<a href>` elements with no accessible name (no text, `aria-label`,
    /// `title`, or alt-bearing image inside).
    pub links_no_text: usize,
    /// Total in-page links considered (denominator for `links_no_text`).
    pub links_total: usize,
    /// `<button>` / button-type `<input>` elements with no accessible name.
    pub buttons_no_text: usize,
    /// Total buttons considered (denominator for `buttons_no_text`).
    pub buttons_total: usize,
    /// Form controls (`input`/`select`/`textarea`) with no associated label,
    /// `aria-label`/`aria-labelledby`, `title`, or wrapping `<label>`.
    pub inputs_no_label: usize,
    /// Total labelable form controls considered (denominator for `inputs_no_label`).
    pub controls_total: usize,
    /// `<iframe>` elements with no `title`/`aria-label` (frame has no name).
    pub iframes_no_title: usize,
    /// Elements with a positive `tabindex` (disrupts natural focus order).
    pub positive_tabindex: usize,
    /// A heading level was skipped going down the document (e.g. h2 → h4).
    pub skipped_heading: bool,
    /// The viewport meta blocks pinch-zoom (`user-scalable=no` or
    /// `maximum-scale` below 2), a WCAG 1.4.4 failure.
    pub viewport_blocks_zoom: bool,
    /// Headings (h1–h6) with no text content.
    #[serde(default)]
    pub empty_headings: usize,
    /// The html lang attribute exists but isn't a valid language tag.
    #[serde(default)]
    pub invalid_lang: bool,
    /// Deprecated presentational elements present (marquee, blink, font, center).
    #[serde(default)]
    pub deprecated_tags: usize,
    /// Text elements failing the WCAG AA contrast ratio (render mode only —
    /// computed from the live styles like axe does).
    #[serde(default)]
    pub contrast_failures: usize,
    /// Text elements whose contrast was checked (denominator; 0 = not run).
    #[serde(default)]
    pub contrast_checked: usize,
    /// 0–100 accessibility score for this page (100 minus weighted penalties for
    /// the failures above). Filled by `scoring::a11y_score`; 0 for non-HTML pages.
    pub score: u8,
}

/// Structural markup signals extracted from one page's HTML — tag counts and
/// hygiene flags that power the head-validation, anchor-quality and soft-404
/// audit rules. All decidable from markup alone. `#[serde(default)]` on the
/// `Page` field keeps reports saved before this pillar loading cleanly.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MarkupSignals {
    /// Number of `<title>` elements in the document.
    pub title_count: usize,
    /// Number of `<meta name="description">` tags.
    pub meta_description_count: usize,
    /// Number of `rel="canonical"` links.
    pub canonical_count: usize,
    /// Multiple canonicals that disagree about the target URL.
    pub canonical_conflict: bool,
    /// Number of viewport meta tags.
    pub viewport_count: usize,
    /// Content of a `<meta http-equiv="refresh">` tag, when present.
    pub meta_refresh: Option<String>,
    /// A favicon (`<link rel="icon">` variant) is declared.
    pub has_favicon: bool,
    /// Resolved URL of the first declared favicon, when present.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub favicon: Option<String>,
    /// A character encoding is declared (`<meta charset>` or http-equiv).
    pub has_charset: bool,
    /// Internal links carrying `rel="nofollow"`.
    pub nofollow_links: usize,
    /// Links whose anchor text is generic ("click here", "read more", …).
    pub generic_anchors: usize,
    /// A form on an HTTPS page posts to an insecure `http://` action.
    pub form_to_http: bool,
    /// `<img>` elements missing explicit width/height attributes (CLS risk).
    pub imgs_no_dimensions: usize,
    /// Sub-resources referenced with protocol-relative URLs (`//host/…`).
    pub protocol_relative: usize,
    /// Title or H1 contains an error-page phrase (possible soft 404 on a 200).
    pub soft404_phrase: bool,
    /// Body contains lorem-ipsum placeholder text.
    pub lorem_ipsum: bool,
    /// Resolved `rel="prev"` pagination target, when declared.
    #[serde(default)]
    pub rel_prev: Option<String>,
    /// Resolved `rel="next"` pagination target, when declared.
    #[serde(default)]
    pub rel_next: Option<String>,
    /// Resolved `rel="amphtml"` alternate, when the page declares an AMP
    /// version.
    #[serde(default)]
    pub amp_url: Option<String>,
}

/// Lab Core Web Vitals captured from the headless browser during a rendered
/// crawl. Lab numbers (no real-user field data), but directly comparable to
/// Lighthouse's.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WebVitals {
    /// Largest Contentful Paint in milliseconds.
    pub lcp_ms: u32,
    /// Cumulative Layout Shift (unitless).
    pub cls: f32,
    /// First Contentful Paint in milliseconds.
    pub fcp_ms: u32,
}

/// How the rendered DOM differs from the raw server HTML for the head signals
/// search engines read before (or without) running JavaScript. Each flag is a
/// mismatch worth auditing; the struct is omitted entirely when nothing
/// differs.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RenderDiff {
    /// noindex present in the raw HTML but not the rendered DOM. Google honours
    /// the raw noindex and never renders — the page stays out of the index.
    pub noindex_raw_only: bool,
    /// noindex injected by JavaScript (absent from the raw HTML).
    pub noindex_rendered_only: bool,
    /// Canonical only exists after JavaScript runs.
    pub canonical_rendered_only: bool,
    /// Raw and rendered canonicals point at different URLs.
    pub canonical_mismatch: bool,
    /// Title only exists in the rendered DOM.
    pub title_rendered_only: bool,
    /// JavaScript changed the title text.
    pub title_modified: bool,
    /// Meta description only exists in the rendered DOM.
    pub description_rendered_only: bool,
    /// JavaScript changed the meta description.
    pub description_modified: bool,
    /// H1 only exists in the rendered DOM.
    pub h1_rendered_only: bool,
    /// JavaScript changed the first H1.
    pub h1_modified: bool,
    /// Internal links present only in the rendered DOM (invisible to non-JS
    /// crawlers).
    pub js_only_links: usize,
}

impl RenderDiff {
    /// True when nothing differs (the struct can be dropped).
    pub fn is_empty(&self) -> bool {
        *self == Self::default()
    }
}

/// Presence of the recommended HTTP security response headers.
/// `#[serde(default)]` on the `Page` field for back-compat with saved reports.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SecurityHeaders {
    /// `Content-Security-Policy` present.
    pub csp: bool,
    /// `X-Content-Type-Options: nosniff` present.
    pub x_content_type_options: bool,
    /// `X-Frame-Options` present (or CSP `frame-ancestors`).
    pub x_frame_options: bool,
    /// `Referrer-Policy` present.
    pub referrer_policy: bool,
}

/// Validation result for one JSON-LD structured-data item (one `@type`),
/// listing the Google rich-result properties it's missing. Empty vectors mean
/// the item is complete for that tier.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SchemaValidation {
    /// The schema.org `@type`, e.g. `Product`, `FAQPage`, `Article`.
    pub type_name: String,
    /// Properties Google requires for this type's rich result — omitting these
    /// makes the page ineligible.
    pub missing_required: Vec<String>,
    /// Recommended properties that strengthen the rich result but aren't required.
    pub missing_recommended: Vec<String>,
}

/// Severity of an audit finding.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Severity {
    Error,
    Warning,
    Notice,
    /// A positive signal worth highlighting (e.g. strong GEO readiness).
    Good,
}

impl Severity {
    pub fn label(&self) -> &'static str {
        match self {
            Severity::Error => "Error",
            Severity::Warning => "Warning",
            Severity::Notice => "Notice",
            Severity::Good => "Good",
        }
    }
}

/// Audit category an issue belongs to.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Category {
    Response,
    Indexability,
    Links,
    Url,
    TitlesMeta,
    Headings,
    Content,
    Images,
    Canonical,
    Security,
    Performance,
    Mobile,
    International,
    Social,
    StructuredData,
    Accessibility,
    Geo,
    /// Agent-readiness: AI crawler access and agent discovery.
    Agent,
    /// User-defined checks from an attached rule pack.
    Custom,
}

impl Category {
    pub fn label(&self) -> &'static str {
        match self {
            Category::Response => "Response Codes",
            Category::Indexability => "Indexability",
            Category::Links => "Links",
            Category::Url => "URLs",
            Category::TitlesMeta => "Titles & Meta",
            Category::Headings => "Headings",
            Category::Content => "Content",
            Category::Images => "Images",
            Category::Canonical => "Canonicals",
            Category::Security => "Security",
            Category::Performance => "Performance",
            Category::Mobile => "Mobile",
            Category::International => "International",
            Category::Social => "Social",
            Category::StructuredData => "Structured Data",
            Category::Accessibility => "Accessibility",
            Category::Geo => "Generative Engine Optimization",
            Category::Agent => "Agent Readiness",
            Category::Custom => "Custom rules",
        }
    }
}

/// A single audit finding tied to one URL.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Issue {
    /// Stable machine id, e.g. `title-missing`.
    pub rule: String,
    /// Human-readable summary, e.g. `Missing Title`.
    pub title: String,
    pub category: Category,
    pub severity: Severity,
    /// The affected URL.
    pub url: String,
    /// Optional extra context (the broken target, lengths, counts, ...).
    pub detail: Option<String>,
}

/// Educational guidance for a rule — *why it matters* and *how to fix it*.
/// This is what makes crawlie teach, not just report.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RuleInfo {
    pub rule: String,
    pub title: String,
    pub category: Category,
    pub severity: Severity,
    /// Why this matters for SEO / GEO / users.
    pub why: String,
    /// Concrete steps to fix it.
    pub how_to_fix: String,
    /// Plain-language impact if left unaddressed.
    pub impact: String,
}

/// Roll-up counts and scores for a finished crawl.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Summary {
    pub total_pages: usize,
    pub errors: usize,
    pub warnings: usize,
    pub notices: usize,
    pub good: usize,
    /// Overall technical-SEO health score, 0–100.
    pub health_score: u8,
    /// Average GEO readiness across indexable HTML pages, 0–100.
    pub geo_score: u8,
    /// Average accessibility score across HTML pages, 0–100. Reported separately
    /// from health — a11y issues don't drag down the technical-SEO score.
    #[serde(default)]
    pub a11y_score: u8,
    /// Agent-readiness score, 0–100: can AI crawlers and agents reach and
    /// use the site. Reported separately from health and GEO.
    #[serde(default)]
    pub agent_score: u8,
    pub avg_response_ms: u64,
    pub indexable_pages: usize,
    pub duplicate_pages: usize,
    /// Status code -> count ("0" = connection error).
    pub by_status: BTreeMap<String, usize>,
    /// Category label -> issue count.
    pub by_category: BTreeMap<String, usize>,
    /// Click depth -> page count.
    pub by_depth: BTreeMap<String, usize>,
    pub duration_ms: u64,
}

/// One outgoing link's location on its page: the anchor text a human would
/// look for, and the semantic region it sits in (nav/header/footer/aside/
/// content) — the difference between "somewhere on the page" and "the footer
/// link that says Docs".
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LinkMeta {
    /// Resolved target URL (matches `internal_links` / `external_links`).
    pub url: String,
    /// Visible anchor text (or image alt / aria-label), collapsed + capped.
    pub anchor: String,
    /// nav | header | footer | aside | content.
    pub region: String,
}

/// One inbound anchor text and how many internal links use it.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AnchorCount {
    pub text: String,
    pub count: usize,
}

/// One place a broken link appears: the page plus where on that page.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LinkOccurrence {
    pub page: String,
    pub anchor: String,
    pub region: String,
}

/// One dead link target aggregated across every page that links to it —
/// powers the target-centric broken-links table in the report UI. Exact
/// counts survive lean reports, where raw `issues` are a capped sample.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrokenLink {
    /// The link target that is broken.
    pub url: String,
    /// HTTP status of the target (0 = connection error).
    pub status: u16,
    /// Total occurrences across the crawl.
    pub count: usize,
    /// Pages containing the link (deduped, capped) — fix these.
    pub sources: Vec<String>,
    /// More linking pages exist than are listed in `sources`.
    #[serde(default)]
    pub sources_truncated: bool,
    /// Where the link sits on each source page (parallel to `sources`,
    /// best-effort — empty for pages crawled before this was recorded).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub at: Vec<LinkOccurrence>,
}

/// The complete output of a crawl: every page, every issue, and a summary.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CrawlResult {
    pub config: CrawlConfig,
    pub pages: Vec<Page>,
    pub issues: Vec<Issue>,
    /// Broken link targets rolled up by URL (count + linking pages), derived
    /// from `broken-link` issues before any lean-report capping.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub broken_links: Vec<BrokenLink>,
    pub summary: Summary,
    /// robots.txt was found and parsed.
    pub robots_found: bool,
    /// Number of URLs discovered from sitemaps.
    pub sitemap_urls: usize,
    /// An XML sitemap was found (declared in robots.txt or at `/sitemap.xml`).
    #[serde(default)]
    pub sitemap_found: bool,
    /// URLs skipped because robots.txt disallowed them.
    pub robots_blocked: Vec<String>,
    /// Whether the site publishes an `/llms.txt` (AI-engine guidance file).
    #[serde(default)]
    pub llms_txt_found: bool,
    /// The site's favicon URL as discovered in the crawl (seed page's declared
    /// icon, else the first page that declares one). UIs prefer this over
    /// favicon-service guesses.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub favicon: Option<String>,
    /// The internal-link graph: nodes, edges, and structure analytics. Rebuilt
    /// on report load, so older reports gain it without a re-crawl.
    #[serde(default)]
    pub link_graph: LinkGraph,
    /// When the seed redirected to a different host and the crawl re-based on it
    /// (apex → www, http → https), the original start URL. `None` otherwise.
    #[serde(default)]
    pub seed_redirected_from: Option<String>,
    /// Unix-ms timestamp the crawl started.
    pub started_at: u64,
    /// Guidance for user-defined check rules whose findings appear in
    /// `issues` — the custom-rule counterpart of the built-in knowledge base,
    /// carried in the report so the UI can explain why/how-to-fix.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub custom_rules: Vec<RuleInfo>,
    /// Agent-readiness facts (AI bot access, Markdown for Agents, discovery
    /// files) behind `summary.agentScore`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub agent: Option<crate::agent::AgentReadiness>,
    /// Report format version. `1` for crawlie 1.x; absent in older reports.
    #[serde(default)]
    pub schema_version: u32,
}

/// The report format version this build writes.
pub const SCHEMA_VERSION: u32 = 1;

/// Per-project rule tuning: turn rules off or change their severity.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RuleOverrides {
    /// Rule ids to drop from the report.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub disable: Vec<String>,
    /// Rule id -> severity to report it at.
    #[serde(default, skip_serializing_if = "std::collections::BTreeMap::is_empty")]
    pub severity: std::collections::BTreeMap<String, Severity>,
}

impl RuleOverrides {
    pub fn is_empty(&self) -> bool {
        self.disable.is_empty() && self.severity.is_empty()
    }

    /// Apply to a finished issue list, in place.
    pub fn apply(&self, issues: &mut Vec<Issue>) {
        if self.is_empty() {
            return;
        }
        issues.retain(|i| !self.disable.iter().any(|d| d == &i.rule));
        for i in issues.iter_mut() {
            if let Some(s) = self.severity.get(&i.rule) {
                i.severity = *s;
            }
        }
    }
}

/// One row of the compact page index emitted for out-of-core crawls: the
/// fields list/table views need, small enough that hundreds of thousands of
/// them fit in a browser tab, plus the chunk number holding the full [`Page`].
/// The full page record is fetched on demand from its chunk.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PageIndexEntry {
    pub url: String,
    /// Terminal URL after redirects (== `url` when none).
    pub final_url: String,
    pub status: u16,
    pub depth: usize,
    pub title: Option<String>,
    pub indexable: bool,
    pub word_count: usize,
    pub inlinks: usize,
    /// Internal-link authority (PageRank). Missing on indexes written before
    /// it was added, so consumers treat it as optional.
    #[serde(default)]
    pub link_score: f32,
    pub seo_score: u8,
    pub geo_score: u8,
    pub a11y_score: u8,
    pub response_time_ms: u64,
    pub size_bytes: usize,
    /// Length of the redirect chain (0 = fetched directly).
    pub redirects: usize,
    /// The page carries custom-extraction values.
    pub has_extractions: bool,
    /// 0-based page-chunk number containing the full page record.
    pub chunk: usize,
}

/// Per-rule aggregate of the audit findings, carried in lean (out-of-core)
/// reports so UIs can show exact counts without shipping every issue row:
/// `count` is the true total; `sample` holds only the first N findings.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IssueRollup {
    pub rule: String,
    pub title: String,
    pub category: Category,
    pub severity: Severity,
    /// True total number of findings for this rule across the whole crawl.
    pub count: usize,
    /// Distinct pages carrying at least one finding for this rule.
    #[serde(default)]
    pub affected_pages: usize,
    /// The first findings for this rule (capped), for drill-down previews.
    pub sample: Vec<Issue>,
}

/// The internal-link graph for a crawl: every crawled page as a node, every
/// resolved internal link as a directed edge, plus structure analytics. The
/// raw signals (`inlinks`, `linkScore`, `depth`) live on each [`Page`]; this
/// assembles them into a graph the desktop can draw and agents can query.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LinkGraph {
    /// One node per crawled page, in `pages` order (so `nodes[i]` ↔ `pages[i]`).
    pub nodes: Vec<LinkNode>,
    /// Directed internal-link edges as `[fromIndex, toIndex]` into `nodes`.
    pub edges: Vec<[u32; 2]>,
    /// Indexable pages with no internal inlinks (reachable only via sitemap).
    pub orphans: usize,
    /// Indexable pages with no internal outlinks (they pass on no authority).
    pub dead_ends: usize,
    /// Greatest click depth from the seed.
    pub max_depth: usize,
    /// Mean resolved internal outlinks per page.
    pub avg_outlinks: f32,
    /// Count of A→B pairs where B also links back to A.
    pub reciprocal_pairs: usize,
    /// Node indices of the highest-authority pages (by `linkScore`), descending.
    pub top_authorities: Vec<u32>,
    /// Node indices of the biggest hubs (by outlinks), descending.
    pub top_hubs: Vec<u32>,
}

/// One page as a node in the [`LinkGraph`].
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LinkNode {
    pub url: String,
    pub depth: usize,
    pub inlinks: usize,
    /// Resolved internal outlinks (edges to other crawled pages).
    pub outlinks: usize,
    /// Internal PageRank authority, 0–100.
    pub link_score: f32,
    pub indexable: bool,
    pub status: u16,
    /// No internal inlinks point here.
    pub orphan: bool,
    /// No internal outlinks leave here.
    pub dead_end: bool,
}

/// Site-wide GEO gap analysis: how many indexable pages lack each AI-readiness
/// signal. Pre-computed so agents don't have to aggregate it themselves.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GeoGaps {
    /// Indexable HTML pages considered.
    pub pages: usize,
    pub missing_author: usize,
    pub missing_date: usize,
    pub no_structured_data: usize,
    pub no_semantic_html: usize,
    pub not_answerable: usize,
    pub no_question_headings: usize,
    pub thin: usize,
}

/// Issues collapsed to one entry per rule, with a sample of affected URLs —
/// the compact shape agents want instead of the raw per-page list.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IssueGroup {
    pub rule: String,
    pub title: String,
    pub category: Category,
    pub severity: Severity,
    pub count: usize,
    pub sample_urls: Vec<String>,
}

/// A prioritized recommended fix — an issue type ranked by impact, with guidance.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Fix {
    pub rule: String,
    pub title: String,
    pub category: Category,
    pub severity: Severity,
    /// Number of affected URLs.
    pub count: usize,
    /// Relative priority score (higher = fix first).
    pub impact: f32,
    pub why: String,
    pub how_to_fix: String,
}

/// Metadata describing a saved report on disk (for history/listing).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportMeta {
    pub id: String,
    pub url: String,
    pub created_at: u64,
    pub total_pages: usize,
    pub errors: usize,
    pub warnings: usize,
    pub health_score: u8,
    pub geo_score: u8,
    /// Average accessibility score, 0–100. `#[serde(default)]` so legacy report
    /// indexes (and DB rows written before the a11y column) still deserialize.
    #[serde(default)]
    pub a11y_score: u8,
}

/// One rule's net change between two crawls — how many URLs newly triggered it
/// (or stopped triggering it), with a sample of those URLs.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IssueDelta {
    pub rule: String,
    pub title: String,
    pub category: Category,
    pub severity: Severity,
    /// Number of URLs that gained (or lost) this issue.
    pub count: usize,
    pub sample_urls: Vec<String>,
}

/// A comparison of two saved crawls of the same site: what got better, what got
/// worse, and which pages appeared or disappeared. This is the crawl-over-crawl
/// trend view (Sitebulb-style) that the SQLite store unlocks.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CrawlDiff {
    pub old_id: String,
    pub new_id: String,
    pub old_created_at: u64,
    pub new_created_at: u64,
    pub health_before: u8,
    pub health_after: u8,
    /// `health_after - health_before` (positive = improved).
    pub health_delta: i16,
    pub geo_before: u8,
    pub geo_after: u8,
    pub geo_delta: i16,
    #[serde(default)]
    pub a11y_before: u8,
    #[serde(default)]
    pub a11y_after: u8,
    /// `a11y_after - a11y_before` (positive = improved).
    #[serde(default)]
    pub a11y_delta: i16,
    pub pages_before: usize,
    pub pages_after: usize,
    /// URLs present in the new crawl but not the old one.
    pub pages_added: Vec<String>,
    /// URLs present in the old crawl but gone from the new one.
    pub pages_removed: Vec<String>,
    /// Issues newly appearing in the new crawl, grouped by rule.
    pub new_issues: Vec<IssueDelta>,
    /// Issues resolved since the old crawl, grouped by rule.
    pub resolved_issues: Vec<IssueDelta>,
}

/// Streaming progress events emitted during a crawl.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum CrawlEvent {
    Started {
        url: String,
    },
    /// One page was read. Sent as it happens, so a UI can show the site filling
    /// in before the audit has finished.
    Page {
        url: String,
        title: Option<String>,
        status: u16,
        depth: usize,
        /// A page people can look at (an HTML answer), not a file or an error.
        html: bool,
    },
    Progress {
        crawled: usize,
        discovered: usize,
        queued: usize,
        current: String,
    },
    Done {
        summary: Summary,
    },
}

/// Errors that abort a crawl before it produces a result.
#[derive(Debug)]
pub enum CrawlError {
    InvalidUrl(String),
    Client(String),
    /// Invalid configuration (e.g. a malformed custom extractor).
    Config(String),
}

impl std::fmt::Display for CrawlError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            CrawlError::InvalidUrl(m) => write!(f, "invalid url: {m}"),
            CrawlError::Client(m) => write!(f, "http client error: {m}"),
            CrawlError::Config(m) => write!(f, "{m}"),
        }
    }
}

impl std::error::Error for CrawlError {}
