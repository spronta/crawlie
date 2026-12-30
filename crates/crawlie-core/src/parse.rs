//! HTML parsing. Runs synchronously (no `.await` while the DOM is alive) so the
//! crawl future stays `Send` and the non-`Send` scraper types never cross an
//! await point. Extracts the full on-page signal set, including GEO signals.

use crate::structured_data;
use crate::types::{
    A11ySignals, ExtractValue, Extractor, GeoSignals, Hreflang, MarkupSignals, SchemaValidation,
    SearchSection,
};
use scraper::{ElementRef, Html, Node, Selector};
use std::collections::hash_map::DefaultHasher;
use std::collections::HashSet;
use std::hash::{Hash, Hasher};
use url::Url;

/// On-page data extracted from one HTML document.
pub struct Parsed {
    pub title: Option<String>,
    pub meta_description: Option<String>,
    pub h1: Vec<String>,
    pub h2_count: usize,
    pub h3_count: usize,
    pub canonical: Option<String>,
    pub meta_robots: Option<String>,
    pub lang: Option<String>,
    pub has_viewport: bool,
    pub word_count: usize,
    pub text_ratio: f32,
    pub text: Option<String>,
    pub search_text: Option<String>,
    pub headings: Vec<String>,
    pub heading_outline: Vec<(u8, String)>,
    pub search_sections: Vec<SearchSection>,
    pub breadcrumbs: Vec<String>,
    pub images_total: usize,
    pub images_missing_alt: usize,
    pub image_urls: Vec<String>,
    pub internal_links: Vec<String>,
    pub external_links: Vec<String>,
    pub link_meta: Vec<crate::types::LinkMeta>,
    pub og_title: Option<String>,
    pub og_image: Option<String>,
    pub og_description: Option<String>,
    pub twitter_card: Option<String>,
    pub schema_types: Vec<String>,
    pub schema_validations: Vec<SchemaValidation>,
    pub invalid_jsonld: usize,
    pub hreflang: Vec<Hreflang>,
    pub mixed_content: usize,
    pub geo: GeoSignals,
    pub a11y: A11ySignals,
    pub markup: MarkupSignals,
    pub content_hash: Option<String>,
    pub simhash: Option<String>,
    pub readability: Option<f32>,
    pub misspellings: Vec<String>,
    pub extractions: Vec<ExtractValue>,
}

/// Anchor texts that tell users and engines nothing about the destination.
const GENERIC_ANCHORS: &[&str] = &[
    "click here",
    "click",
    "here",
    "read more",
    "learn more",
    "more",
    "this",
    "this page",
    "link",
    "details",
    "view",
    "go",
];

/// Error-page phrases in a title/H1 that suggest a soft 404 (an error page
/// served with a 200 status).
const SOFT_404_PHRASES: &[&str] = &[
    "page not found",
    "404 not found",
    "not found",
    "page doesn't exist",
    "page does not exist",
    "no longer available",
    "page unavailable",
];

/// Validate that every extractor's selector/regex compiles, returning a
/// human-readable error for the first bad one. Called before a crawl starts so
/// a typo fails fast instead of silently extracting nothing.
pub fn validate_extractors(extractors: &[Extractor]) -> Result<(), String> {
    for ex in extractors {
        if let Some(css) = &ex.css {
            Selector::parse(css)
                .map_err(|e| format!("extractor '{}': invalid CSS selector — {e:?}", ex.name))?;
        } else if let Some(pat) = &ex.regex {
            regex::Regex::new(pat)
                .map_err(|e| format!("extractor '{}': invalid regex — {e}", ex.name))?;
        } else {
            return Err(format!(
                "extractor '{}': needs a css selector or regex",
                ex.name
            ));
        }
    }
    Ok(())
}

/// Cap on values captured per extractor per page (guards against runaway regex
/// or selectors that match thousands of nodes).
const EXTRACT_CAP: usize = 50;

#[cfg(test)]
mod extract_tests {
    use super::*;

    fn ex(name: &str, css: Option<&str>, attr: Option<&str>, regex: Option<&str>) -> Extractor {
        Extractor {
            name: name.into(),
            css: css.map(Into::into),
            attr: attr.map(Into::into),
            regex: regex.map(Into::into),
        }
    }

    #[test]
    fn empty_alt_marks_a_decorative_image_and_is_not_missing() {
        let html = "<!doctype html><html><head><title>t</title></head><body>\
            <img src=\"swirl.svg\" alt=\"\"><img src=\"chart.png\">\
            <img src=\"team.jpg\" alt=\"The team\"></body></html>";
        let p = parse_html(
            html,
            &Url::parse("https://example.com/").unwrap(),
            "example.com",
            &[],
        );
        assert_eq!(p.images_total, 3);
        assert_eq!(p.images_missing_alt, 1, "only the one with no alt at all");
    }

    #[test]
    fn link_meta_captures_anchor_and_region() {
        let html = "<!doctype html><html><head><title>t</title></head><body>\
            <nav><a href=\"/pricing\">Pricing</a></nav>\
            <main><p><a href=\"/docs\">Read the docs</a></p>\
            <a href=\"/icon\"><img src=\"i.png\" alt=\"Dashboard screenshot\"></a></main>\
            <footer><a href=\"https://twitter.com/x\" aria-label=\"Twitter\"></a></footer>\
            </body></html>";
        let url = Url::parse("https://example.com/p").unwrap();
        let parsed = parse_html(html, &url, "example.com", &[]);
        let by_url: std::collections::HashMap<_, _> = parsed
            .link_meta
            .iter()
            .map(|m| (m.url.as_str(), m))
            .collect();
        let pricing = by_url["https://example.com/pricing"];
        assert_eq!(pricing.anchor, "Pricing");
        assert_eq!(pricing.region, "nav");
        let docs = by_url["https://example.com/docs"];
        assert_eq!(docs.anchor, "Read the docs");
        assert_eq!(docs.region, "content");
        let icon = by_url["https://example.com/icon"];
        assert_eq!(
            icon.anchor, "Dashboard screenshot",
            "img alt names the link"
        );
        let tw = by_url["https://twitter.com/x"];
        assert_eq!(tw.anchor, "Twitter", "aria-label names the link");
        assert_eq!(tw.region, "footer");
    }

    #[test]
    fn heading_outline_keeps_levels_in_document_order() {
        let html = "<!doctype html><html><head><title>t</title></head><body>\
            <h1>Guide</h1><h2>Setup</h2><h3>Install</h3><h2>Usage</h2>\
            <h4>  Spaced   heading  </h4><h5></h5>\
            </body></html>";
        let url = Url::parse("https://example.com/guide").unwrap();
        let parsed = parse_html(html, &url, "example.com", &[]);
        assert_eq!(
            parsed.heading_outline,
            vec![
                (1, "Guide".to_string()),
                (2, "Setup".to_string()),
                (3, "Install".to_string()),
                (2, "Usage".to_string()),
                (4, "Spaced heading".to_string()),
            ],
            "levels kept, whitespace collapsed, empty headings dropped"
        );
    }

    #[test]
    fn a11y_signals_detected() {
        let html = "<!doctype html><html lang=\"en\"><head><title>t</title>\
            <meta name=\"viewport\" content=\"width=device-width, initial-scale=1, user-scalable=no\"></head><body>\
            <a href=\"/a\">Read more</a>\
            <a href=\"/b\"><img src=\"i.png\" alt=\"\"></a>\
            <button></button>\
            <button aria-label=\"Close\"></button>\
            <label for=\"named\">Email</label><input id=\"named\" type=\"text\">\
            <input id=\"bare\" type=\"text\">\
            <iframe src=\"/embed\"></iframe>\
            <div tabindex=\"3\">x</div>\
            <h2>Section</h2><h4>Skipped</h4></body></html>";
        let url = Url::parse("https://example.com/p").unwrap();
        let p = parse_html(html, &url, "example.com", &[]).a11y;
        assert_eq!(p.links_total, 2);
        assert_eq!(p.links_no_text, 1, "icon link with empty alt is unnamed");
        assert_eq!(
            p.buttons_no_text, 1,
            "only the aria-labelled button is named"
        );
        assert_eq!(p.controls_total, 2);
        assert_eq!(p.inputs_no_label, 1, "the bare input has no label");
        assert_eq!(p.iframes_no_title, 1);
        assert_eq!(p.positive_tabindex, 1);
        assert!(p.skipped_heading, "h2 -> h4 skips a level");
        assert!(p.viewport_blocks_zoom, "user-scalable=no blocks zoom");
    }

    #[test]
    fn css_regex_and_attr_extraction() {
        let html = "<!doctype html><html><head><title>t</title></head><body>\
            <div class=\"price\">$19.99</div><div class=\"price\">$5</div>\
            <a class=\"author\" href=\"/jane\">Jane Doe</a>\
            <p>Product SKU-123 in stock</p></body></html>";
        let url = Url::parse("https://shop.example/p").unwrap();
        let extractors = vec![
            ex("price", Some(".price"), None, None),
            ex("author_url", Some("a.author"), Some("href"), None),
            ex("sku", None, None, Some(r"SKU-(\d+)")),
            ex("missing", Some(".nope"), None, None),
        ];
        let parsed = parse_html(html, &url, "shop.example", &extractors);
        let by = |n: &str| parsed.extractions.iter().find(|e| e.name == n).cloned();

        assert_eq!(by("price").unwrap().values, vec!["$19.99", "$5"]);
        assert_eq!(by("author_url").unwrap().values, vec!["/jane"]);
        assert_eq!(by("sku").unwrap().values, vec!["123"]);
        // Extractors that match nothing are omitted entirely.
        assert!(by("missing").is_none());
    }
}

/// Run the configured extractors over one document, returning a value list per
/// extractor (omitting extractors that matched nothing). Selectors/regexes are
/// expected to be pre-validated by the caller; invalid ones are skipped.
fn run_extractors(doc: &Html, body: &str, extractors: &[Extractor]) -> Vec<ExtractValue> {
    let mut out = Vec::new();
    for ex in extractors {
        let mut values: Vec<String> = Vec::new();
        if let Some(css) = &ex.css {
            if let Ok(sel) = Selector::parse(css) {
                for el in doc.select(&sel) {
                    if values.len() >= EXTRACT_CAP {
                        break;
                    }
                    let v = match &ex.attr {
                        Some(a) => el.value().attr(a).map(|s| s.trim().to_string()),
                        None => {
                            let t = collapse(&el.text().collect::<String>());
                            (!t.is_empty()).then_some(t)
                        }
                    };
                    if let Some(v) = v.filter(|s| !s.is_empty()) {
                        values.push(v);
                    }
                }
            }
        } else if let Some(pat) = &ex.regex {
            if let Ok(re) = regex::Regex::new(pat) {
                for caps in re.captures_iter(body).take(EXTRACT_CAP) {
                    // Capture group 1 if the pattern has one, else the whole match.
                    let m = caps.get(1).or_else(|| caps.get(0));
                    if let Some(m) = m {
                        let v = m.as_str().trim();
                        if !v.is_empty() {
                            values.push(v.to_string());
                        }
                    }
                }
            }
        }
        if !values.is_empty() {
            out.push(ExtractValue {
                name: ex.name.clone(),
                values,
            });
        }
    }
    out
}

fn collapse(s: &str) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Accumulate the visible text under `el`, skipping the contents of elements
/// that hold code/data rather than reading content (`script`, `style`,
/// `noscript`, `template`). The space-joining keeps adjacent words separated.
fn collect_visible_text(el: ElementRef, out: &mut String) {
    for child in el.children() {
        match child.value() {
            Node::Text(t) => {
                out.push_str(t);
                out.push(' ');
            }
            Node::Element(e) => {
                if matches!(e.name(), "script" | "style" | "noscript" | "template") {
                    continue;
                }
                if let Some(child_el) = ElementRef::wrap(child) {
                    collect_visible_text(child_el, out);
                }
            }
            _ => {}
        }
    }
}

/// Search content deliberately excludes repeated chrome even when it is
/// nested inside the selected semantic root.
fn collect_search_text(el: ElementRef, out: &mut String) {
    for child in el.children() {
        match child.value() {
            Node::Text(t) => {
                out.push_str(t);
                out.push(' ');
            }
            Node::Element(e) => {
                if matches!(
                    e.name(),
                    "script"
                        | "style"
                        | "noscript"
                        | "template"
                        | "nav"
                        | "header"
                        | "footer"
                        | "aside"
                ) {
                    continue;
                }
                if let Some(child_el) = ElementRef::wrap(child) {
                    if child_el.value().attr("aria-hidden") == Some("true") {
                        continue;
                    }
                    collect_search_text(child_el, out);
                }
            }
            _ => {}
        }
    }
}

fn heading_level(name: &str) -> Option<u8> {
    let bytes = name.as_bytes();
    (bytes.len() == 2 && bytes[0] == b'h' && (b'1'..=b'6').contains(&bytes[1]))
        .then_some(bytes.get(1).copied().unwrap_or(b'0') - b'0')
}

fn search_passages(root: ElementRef, breadcrumbs: &[String]) -> Vec<SearchSection> {
    let mut sections: Vec<SearchSection> = Vec::new();
    let mut hierarchy: Vec<(u8, String)> = Vec::new();
    for node in root.descendants() {
        if let Node::Element(element) = node.value() {
            let Some(level) = heading_level(element.name()) else {
                continue;
            };
            let Some(el) = ElementRef::wrap(node) else {
                continue;
            };
            let value = collapse(&el.text().collect::<String>());
            if value.is_empty() {
                continue;
            }
            while hierarchy.last().map(|(l, _)| *l >= level).unwrap_or(false) {
                hierarchy.pop();
            }
            hierarchy.push((level, value.clone()));
            let anchor = el
                .value()
                .attr("id")
                .map(str::to_string)
                .filter(|s| !s.trim().is_empty());
            sections.push(SearchSection {
                heading: value,
                level,
                anchor,
                text: String::new(),
                breadcrumbs: breadcrumbs
                    .iter()
                    .cloned()
                    .chain(hierarchy.iter().map(|(_, h)| h.clone()))
                    .collect(),
                kind: None,
            });
            continue;
        }
        let Node::Text(raw) = node.value() else {
            continue;
        };
        let hidden = node.ancestors().any(|ancestor| {
            ancestor
                .value()
                .as_element()
                .map(|element| {
                    matches!(
                        element.name(),
                        "script"
                            | "style"
                            | "noscript"
                            | "template"
                            | "nav"
                            | "header"
                            | "footer"
                            | "aside"
                    ) || heading_level(element.name()).is_some()
                        || element.attr("aria-hidden") == Some("true")
                })
                .unwrap_or(false)
        });
        if hidden {
            continue;
        }
        let value = collapse(raw);
        if value.is_empty() {
            continue;
        }
        if sections.is_empty() {
            sections.push(SearchSection {
                heading: String::new(),
                level: 0,
                anchor: None,
                text: String::new(),
                breadcrumbs: breadcrumbs.to_vec(),
                kind: Some("lead".into()),
            });
        }
        let current = sections.last_mut().expect("section exists");
        if !current.text.is_empty() {
            current.text.push(' ')
        }
        current.text.push_str(&value);
    }
    sections.retain(|s| !s.heading.is_empty() || !s.text.is_empty());
    sections
}

fn sel(s: &str) -> Selector {
    Selector::parse(s).expect("valid selector")
}

/// True if the element carries an explicit accessible name via an ARIA/`title`
/// attribute (`aria-label`, `aria-labelledby`, or a non-empty `title`).
fn has_aria_name(el: &ElementRef) -> bool {
    let v = el.value();
    ["aria-label", "aria-labelledby", "title"]
        .iter()
        .any(|a| v.attr(a).map(|s| !s.trim().is_empty()).unwrap_or(false))
}

/// Human-findable label for a link: visible text, else image alt, else
/// aria-label/title. Collapsed whitespace, capped so metadata stays lean.
fn link_anchor(el: &ElementRef) -> String {
    const CAP: usize = 80;
    let mut text = collapse(&el.text().collect::<String>());
    if text.is_empty() {
        text = el
            .select(&sel("img"))
            .find_map(|img| img.value().attr("alt").map(|a| collapse(a)))
            .filter(|a| !a.is_empty())
            .or_else(|| el.value().attr("aria-label").map(collapse))
            .or_else(|| el.value().attr("title").map(collapse))
            .unwrap_or_default();
    }
    if text.chars().count() > CAP {
        let mut t: String = text.chars().take(CAP - 1).collect();
        t.push('…');
        text = t;
    }
    text
}

/// The semantic region a link sits in: the nearest nav/header/footer/aside
/// ancestor (tag or ARIA landmark role), else "content".
fn link_region(el: &ElementRef) -> &'static str {
    for anc in el.ancestors() {
        let Some(e) = ElementRef::wrap(anc) else {
            continue;
        };
        let v = e.value();
        let region = match v.name() {
            "nav" => Some("nav"),
            "header" => Some("header"),
            "footer" => Some("footer"),
            "aside" => Some("aside"),
            "main" | "article" => Some("content"),
            _ => match v.attr("role") {
                Some("navigation") => Some("nav"),
                Some("banner") => Some("header"),
                Some("contentinfo") => Some("footer"),
                Some("complementary") => Some("aside"),
                Some("main") => Some("content"),
                _ => None,
            },
        };
        if let Some(r) = region {
            return r;
        }
    }
    "content"
}

/// True if a descendant `<img>` supplies a non-empty `alt` (so e.g. an icon link
/// is still named for assistive tech).
fn has_named_image(el: &ElementRef) -> bool {
    el.select(&sel("img")).any(|img| {
        img.value()
            .attr("alt")
            .map(|a| !a.trim().is_empty())
            .unwrap_or(false)
    })
}

/// Whether a viewport `content` value blocks the user from zooming —
/// `user-scalable=no/0`, or `maximum-scale` below 2 (WCAG 1.4.4 wants 200%).
fn viewport_blocks_zoom(content: &str) -> bool {
    for part in content.split(',') {
        let mut kv = part.splitn(2, '=');
        let key = kv.next().unwrap_or("").trim().to_ascii_lowercase();
        let val = kv.next().unwrap_or("").trim().to_ascii_lowercase();
        match key.as_str() {
            "user-scalable" if val == "no" || val == "0" => return true,
            "maximum-scale" if val.parse::<f32>().map(|n| n < 2.0).unwrap_or(false) => return true,
            _ => {}
        }
    }
    false
}

/// `www.example.com` and `example.com` count as the same site.
pub fn same_site(seed_host: &str, link_host: &str) -> bool {
    let bare = |h: &str| h.strip_prefix("www.").unwrap_or(h).to_string();
    bare(seed_host) == bare(link_host)
}

fn resolve(base: &Url, href: &str) -> Option<Url> {
    let href = href.trim();
    if href.is_empty()
        || href.starts_with('#')
        || href.starts_with("javascript:")
        || href.starts_with("mailto:")
        || href.starts_with("tel:")
        || href.starts_with("data:")
    {
        return None;
    }
    let mut u = base.join(href).ok()?;
    if u.scheme() != "http" && u.scheme() != "https" {
        return None;
    }
    u.set_fragment(None);
    Some(u)
}

/// Parse one HTML document into structured SEO + GEO data.
pub fn parse_html(body: &str, final_url: &Url, host: &str, extractors: &[Extractor]) -> Parsed {
    let doc = Html::parse_document(body);
    let is_https = final_url.scheme() == "https";

    let title = doc
        .select(&sel("title"))
        .next()
        .map(|e| collapse(&e.text().collect::<String>()))
        .filter(|s| !s.is_empty());

    // --- meta tags (description, robots, viewport, author, og, twitter) ---
    let mut markup = MarkupSignals::default();
    let mut meta_description = None;
    let mut meta_robots = None;
    let mut has_viewport = false;
    let mut viewport_content: Option<String> = None;
    let mut og_title = None;
    let mut og_image = None;
    let mut og_description = None;
    let mut twitter_card = None;
    let mut meta_author = false;
    let mut meta_date = false;
    for el in doc.select(&sel("meta")) {
        let v = el.value();
        let name = v.attr("name").unwrap_or("").to_ascii_lowercase();
        let property = v.attr("property").unwrap_or("").to_ascii_lowercase();
        let content = v.attr("content").unwrap_or("");
        match name.as_str() {
            "description" => {
                markup.meta_description_count += 1;
                meta_description = Some(collapse(content));
            }
            "robots" => meta_robots = Some(content.to_ascii_lowercase()),
            "viewport" => {
                markup.viewport_count += 1;
                has_viewport = true;
                viewport_content = Some(content.to_string());
            }
            "author" => meta_author = !content.trim().is_empty(),
            _ => {}
        }
        if v.attr("charset").is_some() {
            markup.has_charset = true;
        }
        if let Some(he) = v.attr("http-equiv") {
            if he.eq_ignore_ascii_case("refresh") && !content.trim().is_empty() {
                markup.meta_refresh = Some(content.trim().to_string());
            }
            if he.eq_ignore_ascii_case("content-type")
                && content.to_ascii_lowercase().contains("charset")
            {
                markup.has_charset = true;
            }
        }
        if name == "twitter:card" || property == "twitter:card" {
            twitter_card = Some(content.to_string());
        }
        match property.as_str() {
            "og:title" => og_title = Some(content.to_string()),
            "og:image" => og_image = Some(content.to_string()),
            "og:description" => og_description = Some(collapse(content)),
            "article:published_time" | "article:modified_time" => meta_date = true,
            _ => {}
        }
    }
    markup.title_count = doc.select(&sel("head title")).count();

    let h1: Vec<String> = doc
        .select(&sel("h1"))
        .map(|e| collapse(&e.text().collect::<String>()))
        .filter(|s| !s.is_empty())
        .collect();
    let h2_count = doc.select(&sel("h2")).count();
    let h3_count = doc.select(&sel("h3")).count();
    let headings: Vec<String> = doc
        .select(&sel("h1, h2, h3, h4, h5, h6"))
        .map(|e| collapse(&e.text().collect::<String>()))
        .filter(|s| !s.is_empty())
        .collect();
    // The same pass with levels kept, capped so huge docs stay lean: the
    // page's actual outline (h4-h6 included) for structure inspection.
    const OUTLINE_CAP: usize = 80;
    const OUTLINE_TEXT_CAP: usize = 140;
    let heading_outline: Vec<(u8, String)> = doc
        .select(&sel("h1, h2, h3, h4, h5, h6"))
        .filter_map(|e| {
            let mut text = collapse(&e.text().collect::<String>());
            if text.is_empty() {
                return None;
            }
            if text.chars().count() > OUTLINE_TEXT_CAP {
                text = text.chars().take(OUTLINE_TEXT_CAP - 1).collect();
                text.push('…');
            }
            let level = e
                .value()
                .name()
                .as_bytes()
                .get(1)
                .map(|b| b - b'0')
                .unwrap_or(1);
            Some((level, text))
        })
        .take(OUTLINE_CAP)
        .collect();

    let breadcrumbs: Vec<String> = doc
        .select(&sel(
            "[aria-label='breadcrumb'], [aria-label='Breadcrumb'], .breadcrumb, nav.breadcrumbs",
        ))
        .map(|e| collapse(&e.text().collect::<String>()))
        .filter(|s| !s.is_empty())
        .take(3)
        .collect();

    let content_root = doc
        .select(&sel("main, article, [role='main']"))
        .next()
        .or_else(|| doc.select(&sel("body")).next());
    let (search_text, mut search_sections) = content_root
        .map(|root| {
            let mut raw = String::new();
            collect_search_text(root, &mut raw);
            let normalized = collapse(&raw);
            (
                (!normalized.is_empty()).then_some(normalized),
                search_passages(root, &breadcrumbs),
            )
        })
        .unwrap_or((None, Vec::new()));

    // question-style headings (great for AI answer extraction)
    let question_headings = doc
        .select(&sel("h1, h2, h3"))
        .filter(|e| {
            collapse(&e.text().collect::<String>())
                .trim_end()
                .ends_with('?')
        })
        .count();

    // canonical + hreflang + favicon from <link>
    let mut canonical = None;
    let mut hreflang = Vec::new();
    for el in doc.select(&sel("link")) {
        let rel = el.value().attr("rel").unwrap_or("");
        let rels: Vec<String> = rel
            .split_whitespace()
            .map(|r| r.to_ascii_lowercase())
            .collect();
        if rels.iter().any(|r| r.contains("icon")) {
            markup.has_favicon = true;
            // Keep the first resolvable icon URL (data: URIs won't resolve —
            // fine, the boolean still records that an icon was declared).
            if markup.favicon.is_none() {
                if let Some(u) = el.value().attr("href").and_then(|h| resolve(final_url, h)) {
                    markup.favicon = Some(u.to_string());
                }
            }
        }
        if rels.iter().any(|r| r == "prev") {
            if let Some(p) = el.value().attr("href").and_then(|h| resolve(final_url, h)) {
                markup.rel_prev = Some(p.to_string());
            }
        }
        if rels.iter().any(|r| r == "next") {
            if let Some(n) = el.value().attr("href").and_then(|h| resolve(final_url, h)) {
                markup.rel_next = Some(n.to_string());
            }
        }
        if rels.iter().any(|r| r == "amphtml") {
            if let Some(a) = el.value().attr("href").and_then(|h| resolve(final_url, h)) {
                markup.amp_url = Some(a.to_string());
            }
        }
        if rels.iter().any(|r| r == "canonical") {
            if let Some(c) = el.value().attr("href").and_then(|h| resolve(final_url, h)) {
                markup.canonical_count += 1;
                if let Some(prev) = &canonical {
                    if prev != c.as_str() {
                        markup.canonical_conflict = true;
                    }
                }
                canonical = Some(c.to_string());
            }
        }
        if rels.iter().any(|r| r == "alternate") {
            if let (Some(lang), Some(href)) = (el.value().attr("hreflang"), el.value().attr("href"))
            {
                hreflang.push(Hreflang {
                    lang: lang.to_string(),
                    href: final_url
                        .join(href.trim())
                        .map(|u| u.to_string())
                        .unwrap_or_else(|_| href.to_string()),
                });
            }
        }
    }

    let lang = doc
        .select(&sel("html"))
        .next()
        .and_then(|e| e.value().attr("lang"))
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    // images
    const IMAGE_URL_CAP: usize = 50;
    let mut images_total = 0;
    let mut images_missing_alt = 0;
    let mut image_urls: Vec<String> = Vec::new();
    let mut image_seen: HashSet<String> = HashSet::new();
    for el in doc.select(&sel("img")) {
        images_total += 1;
        let v = el.value();
        // An empty alt="" is the right way to mark a decorative image, so only
        // images that leave it out altogether are missing one.
        if v.attr("alt").is_none() {
            images_missing_alt += 1;
        }
        if v.attr("width").is_none() || v.attr("height").is_none() {
            markup.imgs_no_dimensions += 1;
        }
        if image_urls.len() < IMAGE_URL_CAP {
            if let Some(u) = v.attr("src").and_then(|s| resolve(final_url, s)) {
                let key = u.to_string();
                if image_seen.insert(key.clone()) {
                    image_urls.push(key);
                }
            }
        }
    }

    // body text → word count, text ratio, content hash. Excludes the contents of
    // <script>/<style>/<noscript>/<template>: scraper's `.text()` would otherwise
    // count inline JS, JSON data and CSS as "words", inflating the count (and, on
    // client-rendered pages, masking how little real content is in the raw HTML).
    let body_text = doc
        .select(&sel("body"))
        .next()
        .map(|b| {
            let mut s = String::new();
            collect_visible_text(b, &mut s);
            s
        })
        .unwrap_or_default();
    let normalized = collapse(&body_text);
    let word_count = normalized.split_whitespace().count();
    let text_ratio = if body.is_empty() {
        0.0
    } else {
        (normalized.len() as f32 / body.len() as f32).min(1.0)
    };
    let content_hash = if word_count >= 20 {
        let mut hasher = DefaultHasher::new();
        normalized.to_ascii_lowercase().hash(&mut hasher);
        Some(format!("{:016x}", hasher.finish()))
    } else {
        None
    };
    let simhash = crate::dedup::simhash(&normalized).map(|h| format!("{h:016x}"));
    let readability = crate::dedup::flesch_reading_ease(&normalized);
    // Spelling: English pages only (the misspelling table is English).
    let misspellings = if lang
        .as_deref()
        .map(|l| l.to_ascii_lowercase().starts_with("en"))
        .unwrap_or(true)
    {
        crate::spelling::check(&normalized)
    } else {
        Vec::new()
    };

    // links
    let mut internal_links = Vec::new();
    let mut external_links = Vec::new();
    let mut link_meta = Vec::new();
    let mut seen = HashSet::new();
    for el in doc.select(&sel("a[href]")) {
        let v = el.value();
        if let Some(u) = v.attr("href").and_then(|h| resolve(final_url, h)) {
            let internal = u.host_str().map(|h| same_site(host, h)).unwrap_or(false);
            // Anchor-quality signals count every rendered link, not just the
            // first occurrence of each target.
            let anchor = collapse(&el.text().collect::<String>()).to_ascii_lowercase();
            if !anchor.is_empty() && GENERIC_ANCHORS.contains(&anchor.trim()) {
                markup.generic_anchors += 1;
            }
            if internal
                && v.attr("rel")
                    .map(|r| r.to_ascii_lowercase().contains("nofollow"))
                    .unwrap_or(false)
            {
                markup.nofollow_links += 1;
            }
            let key = u.as_str().to_string();
            if !seen.insert(key.clone()) {
                continue;
            }
            if internal || u.host_str().is_some() {
                link_meta.push(crate::types::LinkMeta {
                    url: key.clone(),
                    anchor: link_anchor(&el),
                    region: link_region(&el).to_string(),
                });
            }
            if internal {
                internal_links.push(key);
            } else if u.host_str().is_some() {
                external_links.push(key);
            }
        }
    }

    // forms posting to insecure endpoints + protocol-relative resources
    if is_https {
        markup.form_to_http = doc.select(&sel("form[action]")).any(|f| {
            f.value()
                .attr("action")
                .map(|a| a.trim_start().starts_with("http://"))
                .unwrap_or(false)
        });
    }
    for el in doc.select(&sel(
        "img[src], script[src], link[href], iframe[src], source[src], video[src], audio[src]",
    )) {
        let v = el.value();
        let attr = v.attr("src").or_else(|| v.attr("href")).unwrap_or("");
        if attr.trim_start().starts_with("//") {
            markup.protocol_relative += 1;
        }
    }

    // mixed content: insecure sub-resources on an https page
    let mut mixed_content = 0;
    if is_https {
        for el in doc.select(&sel("img[src], script[src], link[href], iframe[src], source[src], video[src], audio[src], embed[src], object[data]")) {
            let v = el.value();
            let attr = v.attr("src").or_else(|| v.attr("href")).or_else(|| v.attr("data")).unwrap_or("");
            if attr.trim_start().starts_with("http://") {
                mixed_content += 1;
            }
        }
    }

    // structured data (JSON-LD): collect each <script> block separately so we
    // can validate it as standalone JSON, then check it against Google's
    // rich-result requirements.
    let mut json_ld_blocks: Vec<String> = Vec::new();
    let mut json_ld_text = String::new();
    for el in doc.select(&sel(r#"script[type="application/ld+json"]"#)) {
        let block = el.text().collect::<String>();
        json_ld_text.push_str(&block);
        json_ld_text.push('\n');
        json_ld_blocks.push(block);
    }
    let schema_report = structured_data::validate(&json_ld_blocks);
    let mut schema_types = schema_report.types.clone();
    // Union in any types from blocks that failed JSON parsing (the string scan
    // still finds @type), so detection never regresses on malformed markup.
    if schema_report.invalid_blocks > 0 {
        for t in extract_schema_types(&json_ld_text) {
            if !schema_types.contains(&t) {
                schema_types.push(t);
            }
        }
    }
    let schema_validations = schema_report.items;
    let invalid_jsonld = schema_report.invalid_blocks;
    for block in &json_ld_blocks {
        if let Ok(value) = serde_json::from_str::<serde_json::Value>(block) {
            extract_faq_sections(&value, &breadcrumbs, &mut search_sections);
        }
    }
    let structured_data = !schema_types.is_empty();
    let faq_schema = schema_types
        .iter()
        .any(|t| matches!(t.as_str(), "FAQPage" | "QAPage" | "Question"));
    let lc = json_ld_text.to_ascii_lowercase();
    let has_author = meta_author
        || lc.contains("\"author\"")
        || doc
            .select(&sel("[rel~=author], .author, .byline"))
            .next()
            .is_some();
    let has_date = meta_date
        || lc.contains("\"datepublished\"")
        || doc.select(&sel("time[datetime]")).next().is_some();

    // semantic structure & answerability
    let semantic_html = doc.select(&sel("main, article")).next().is_some();
    let structured_blocks = doc.select(&sel("ul, ol, table")).count();
    // "answerable" ≈ a substantial paragraph exists early in the main content.
    let answerable = doc.select(&sel("main p, article p, p")).take(3).any(|p| {
        collapse(&p.text().collect::<String>())
            .split_whitespace()
            .count()
            >= 25
    });

    let geo = GeoSignals {
        semantic_html,
        structured_data,
        has_author,
        has_date,
        faq_schema,
        question_headings,
        structured_blocks,
        answerable,
        score: 0, // filled by scoring::geo_score
    };

    // --- Accessibility (static WCAG checks) ---
    let mut a11y = A11ySignals::default();

    // Links with no accessible name (no text, ARIA/title, or alt-bearing image).
    for el in doc.select(&sel("a[href]")) {
        a11y.links_total += 1;
        let has_text = !collapse(&el.text().collect::<String>()).is_empty();
        if !has_text && !has_aria_name(&el) && !has_named_image(&el) {
            a11y.links_no_text += 1;
        }
    }

    // Buttons with no accessible name. `<button>` reads its text; button-type
    // `<input>` reads its `value` attribute.
    for el in doc.select(&sel(
        r#"button, input[type="button"], input[type="submit"], input[type="reset"]"#,
    )) {
        a11y.buttons_total += 1;
        let v = el.value();
        let has_text = if v.name() == "input" {
            v.attr("value")
                .map(|s| !s.trim().is_empty())
                .unwrap_or(false)
        } else {
            !collapse(&el.text().collect::<String>()).is_empty()
        };
        if !has_text && !has_aria_name(&el) && !has_named_image(&el) {
            a11y.buttons_no_text += 1;
        }
    }

    // Form controls with no associated label. A control is named by a wrapping
    // `<label>`, a `<label for=id>`, an `aria-label`/`aria-labelledby`, or `title`.
    let label_for: HashSet<String> = doc
        .select(&sel("label[for]"))
        .filter_map(|l| l.value().attr("for").map(|s| s.to_string()))
        .collect();
    for el in doc.select(&sel("input, select, textarea")) {
        let v = el.value();
        // Inputs that take no visible label (hidden/buttons/image) don't apply.
        if v.name() == "input" {
            let ty = v.attr("type").unwrap_or("text").to_ascii_lowercase();
            if matches!(
                ty.as_str(),
                "hidden" | "submit" | "button" | "reset" | "image"
            ) {
                continue;
            }
        }
        a11y.controls_total += 1;
        let labelled = has_aria_name(&el)
            || v.attr("id")
                .map(|id| label_for.contains(id))
                .unwrap_or(false)
            || el.ancestors().any(|n| {
                n.value()
                    .as_element()
                    .map(|e| e.name() == "label")
                    .unwrap_or(false)
            });
        if !labelled {
            a11y.inputs_no_label += 1;
        }
    }

    // Iframes with no accessible name.
    for el in doc.select(&sel("iframe")) {
        if !has_aria_name(&el) {
            a11y.iframes_no_title += 1;
        }
    }

    // Positive tabindex (anything > 0 hijacks the natural focus order).
    for el in doc.select(&sel("[tabindex]")) {
        if el
            .value()
            .attr("tabindex")
            .and_then(|t| t.trim().parse::<i32>().ok())
            .map(|n| n > 0)
            .unwrap_or(false)
        {
            a11y.positive_tabindex += 1;
        }
    }

    // Heading order: flag a downward jump of more than one level (e.g. h2 → h4)
    // and headings with no text at all.
    let mut last_level = 0u8;
    for el in doc.select(&sel("h1, h2, h3, h4, h5, h6")) {
        let level = el.value().name().as_bytes()[1] - b'0';
        if last_level != 0 && level > last_level + 1 {
            a11y.skipped_heading = true;
        }
        last_level = level;
        if collapse(&el.text().collect::<String>()).is_empty() && !has_named_image(&el) {
            a11y.empty_headings += 1;
        }
    }

    // Deprecated presentational elements (axe: blink/marquee must not be used).
    a11y.deprecated_tags = doc.select(&sel("marquee, blink, font, center")).count();

    // html lang present but not a plausible BCP-47-ish tag.
    a11y.invalid_lang = lang
        .as_deref()
        .map(|l| {
            let mut parts = l.split('-');
            let base = parts.next().unwrap_or("");
            !(base.len() == 2 || base.len() == 3) || !base.chars().all(|c| c.is_ascii_alphabetic())
        })
        .unwrap_or(false);

    a11y.viewport_blocks_zoom = viewport_content
        .as_deref()
        .map(viewport_blocks_zoom)
        .unwrap_or(false);

    let text = if normalized.is_empty() {
        None
    } else {
        Some(normalized.clone())
    };

    // Soft-404 phrases in the title/H1 and placeholder text in the body.
    {
        let mut headline = title.clone().unwrap_or_default().to_ascii_lowercase();
        if let Some(h) = h1.first() {
            headline.push(' ');
            headline.push_str(&h.to_ascii_lowercase());
        }
        markup.soft404_phrase = SOFT_404_PHRASES.iter().any(|p| headline.contains(p));
        markup.lorem_ipsum = normalized.to_ascii_lowercase().contains("lorem ipsum");
    }

    Parsed {
        title,
        meta_description,
        h1,
        h2_count,
        h3_count,
        canonical,
        meta_robots,
        lang,
        has_viewport,
        word_count,
        text_ratio,
        text,
        search_text,
        headings,
        heading_outline,
        search_sections,
        breadcrumbs,
        images_total,
        images_missing_alt,
        image_urls,
        internal_links,
        link_meta,
        external_links,
        og_title,
        og_image,
        og_description,
        twitter_card,
        schema_types,
        schema_validations,
        invalid_jsonld,
        hreflang,
        mixed_content,
        geo,
        a11y,
        markup,
        content_hash,
        simhash,
        readability,
        misspellings,
        extractions: run_extractors(&doc, body, extractors),
    }
}

/// Pull `@type` string values out of JSON-LD text without a full JSON parse
/// (handles arrays, nesting, and `@graph`).
fn extract_schema_types(json: &str) -> Vec<String> {
    let mut types = Vec::new();
    let mut rest = json;
    while let Some(idx) = rest.find("\"@type\"") {
        rest = &rest[idx + 7..];
        // skip whitespace and ':'
        let after = rest.trim_start();
        let after = after.strip_prefix(':').unwrap_or(after).trim_start();
        if let Some(stripped) = after.strip_prefix('"') {
            if let Some(end) = stripped.find('"') {
                types.push(stripped[..end].to_string());
            }
        } else if let Some(stripped) = after.strip_prefix('[') {
            // array of types
            if let Some(end) = stripped.find(']') {
                for part in stripped[..end].split(',') {
                    let t = part.trim().trim_matches('"').trim();
                    if !t.is_empty() {
                        types.push(t.to_string());
                    }
                }
            }
        }
    }
    types
}

fn json_string<'a>(value: &'a serde_json::Value, key: &str) -> Option<&'a str> {
    value.get(key).and_then(serde_json::Value::as_str)
}

fn plain_json_text(input: &str) -> String {
    let mut out = String::new();
    let mut in_tag = false;
    for c in input.chars() {
        match c {
            '<' => in_tag = true,
            '>' => {
                in_tag = false;
                out.push(' ');
            }
            _ if !in_tag => out.push(c),
            _ => {}
        }
    }
    collapse(&out)
}

/// Pull FAQPage/QAPage question-answer pairs into first-class passages. This
/// preserves useful answers that may exist only in JSON-LD or collapsed UI.
fn extract_faq_sections(
    value: &serde_json::Value,
    breadcrumbs: &[String],
    out: &mut Vec<SearchSection>,
) {
    match value {
        serde_json::Value::Array(items) => {
            for item in items {
                extract_faq_sections(item, breadcrumbs, out);
            }
        }
        serde_json::Value::Object(map) => {
            let ty = map
                .get("@type")
                .and_then(serde_json::Value::as_str)
                .unwrap_or("");
            if matches!(ty, "FAQPage" | "QAPage") {
                let entities: Vec<&serde_json::Value> = match map.get("mainEntity") {
                    Some(serde_json::Value::Array(items)) => items.iter().collect(),
                    Some(item) => vec![item],
                    None => Vec::new(),
                };
                for entity in entities {
                    let question = json_string(entity, "name")
                        .map(plain_json_text)
                        .unwrap_or_default();
                    let answer = entity
                        .get("acceptedAnswer")
                        .or_else(|| entity.get("suggestedAnswer"))
                        .and_then(|answer| {
                            json_string(answer, "text").or_else(|| json_string(answer, "name"))
                        })
                        .map(plain_json_text)
                        .unwrap_or_default();
                    if question.is_empty() || answer.is_empty() {
                        continue;
                    }
                    out.push(SearchSection {
                        heading: question.clone(),
                        level: 2,
                        anchor: None,
                        text: answer,
                        breadcrumbs: breadcrumbs.iter().cloned().chain([question]).collect(),
                        kind: Some("faq".into()),
                    });
                }
            }
            for child in map.values() {
                extract_faq_sections(child, breadcrumbs, out);
            }
        }
        _ => {}
    }
}
