//! Minimal robots.txt support: fetch, parse the rules for our user-agent, and
//! answer allow/deny. Also surfaces declared sitemaps.

use crate::fetch::Http;
use url::Url;

#[derive(Clone)]
struct Rule {
    allow: bool,
    path: String,
}

/// Parsed robots.txt rules applicable to our user-agent.
#[derive(Clone, Default)]
pub struct Robots {
    rules: Vec<Rule>,
    pub sitemaps: Vec<String>,
    pub found: bool,
    /// `Crawl-delay` (seconds) from the group that applies to our user-agent.
    pub crawl_delay: Option<f64>,
    /// The robots.txt text as fetched, for per-bot evaluation.
    pub body: Option<String>,
}

/// One `User-agent` group of a robots.txt: its agents (lowercased) and its
/// directives as `(field, value)` pairs, field lowercased.
pub(crate) type Group = (Vec<String>, Vec<(String, String)>);

/// Split robots.txt text into user-agent groups.
pub(crate) fn groups(text: &str) -> Vec<Group> {
    let mut out: Vec<Group> = Vec::new();
    let mut agents: Vec<String> = Vec::new();
    let mut lines: Vec<(String, String)> = Vec::new();
    let mut last_was_agent = false;
    for raw in text.lines() {
        let line = raw.split('#').next().unwrap_or("").trim();
        let Some((field, value)) = line.split_once(':') else {
            continue;
        };
        let field = field.trim().to_ascii_lowercase();
        let value = value.trim().to_string();
        if field == "user-agent" {
            if !last_was_agent && !agents.is_empty() {
                out.push((std::mem::take(&mut agents), std::mem::take(&mut lines)));
            }
            agents.push(value.to_ascii_lowercase());
            last_was_agent = true;
        } else {
            if field != "sitemap" && !agents.is_empty() {
                lines.push((field, value));
            }
            last_was_agent = false;
        }
    }
    if !agents.is_empty() {
        out.push((agents, lines));
    }
    out
}

/// `Crawl-delay` in seconds for `user_agent`: its own group first, else `*`.
pub fn crawl_delay(text: &str, user_agent: &str) -> Option<f64> {
    let token = user_agent
        .split(['/', ' '])
        .next()
        .unwrap_or("")
        .to_ascii_lowercase();
    let gs = groups(text);
    let pick = |want_star: bool| {
        gs.iter()
            .filter(|(agents, _)| {
                agents.iter().any(|a| {
                    if want_star {
                        a == "*"
                    } else {
                        a != "*" && !token.is_empty() && a.contains(&token)
                    }
                })
            })
            .flat_map(|(_, lines)| lines.iter())
            .find(|(f, _)| f == "crawl-delay")
            .and_then(|(_, v)| v.parse::<f64>().ok())
            .filter(|d| d.is_finite() && *d >= 0.0)
    };
    pick(false).or_else(|| pick(true))
}

/// Far more than any real robots.txt; crawlers only have to read 500 KB.
const MAX_ROBOTS_BYTES: usize = 2 * 1024 * 1024;

impl Robots {
    /// Fetch and parse `/robots.txt` for `base`. Always returns a value; on any
    /// failure it's an empty (allow-all) ruleset with `found = false`.
    pub async fn fetch(client: &Http, base: &Url, user_agent: &str) -> Robots {
        let Ok(mut current) = base.join("/robots.txt") else {
            return Robots::default();
        };
        // The client has auto-redirects disabled, so follow them by hand: many
        // sites 301 the apex to `www` (or http→https), and the robots.txt still
        // exists at the destination. Without this it reads as missing.
        for _ in 0..6 {
            let resp = match client.get(&current).await {
                Ok(r) => r,
                Err(_) => return Robots::default(),
            };
            let status = resp.status();
            if status.is_redirection() {
                let next = resp
                    .headers()
                    .get(reqwest::header::LOCATION)
                    .and_then(|v| v.to_str().ok())
                    .and_then(|loc| current.join(loc).ok());
                match next {
                    Some(n) if n != current && client.allows(&n) => {
                        current = n;
                        continue;
                    }
                    _ => return Robots::default(),
                }
            }
            if status.is_success() {
                // The client leaves bodies compressed, so unpack this one. Read
                // as it comes, a brotli or gzip robots.txt is noise: its rules
                // would be ignored and its sitemaps missed.
                let encoding = resp
                    .headers()
                    .get(reqwest::header::CONTENT_ENCODING)
                    .and_then(|v| v.to_str().ok())
                    .map(str::to_owned);
                let raw = crate::fetch::read_body_capped(resp, MAX_ROBOTS_BYTES)
                    .await
                    .unwrap_or_default();
                let text = crate::fetch::decode_body(&raw, encoding.as_deref(), MAX_ROBOTS_BYTES);
                let body = String::from_utf8_lossy(&text).into_owned();
                let mut robots = Robots::parse(&body, user_agent);
                robots.found = true;
                robots.crawl_delay = crawl_delay(&body, user_agent);
                robots.body = Some(body);
                return robots;
            }
            return Robots::default();
        }
        Robots::default()
    }

    /// Parse robots.txt text, selecting the most specific matching user-agent
    /// group (our token, else `*`).
    pub fn parse(text: &str, user_agent: &str) -> Robots {
        // Our agent token is the first word of the UA, lowercased ("crawlie/0.1" -> "crawlie").
        let ua_token = user_agent
            .split(['/', ' '])
            .next()
            .unwrap_or("")
            .to_ascii_lowercase();

        let mut sitemaps = Vec::new();
        // Collect rules per group; track whether the current group applies to us.
        let mut star_rules: Vec<Rule> = Vec::new();
        let mut ua_rules: Vec<Rule> = Vec::new();
        let mut group_agents: Vec<String> = Vec::new();
        let mut group_rules: Vec<Rule> = Vec::new();
        let mut last_was_agent = false;

        let flush =
            |agents: &[String], rules: &[Rule], star: &mut Vec<Rule>, mine: &mut Vec<Rule>| {
                for a in agents {
                    if a == "*" {
                        star.extend(rules.iter().cloned());
                    }
                }
                // matched if our token contains the agent or vice-versa
                let matches_us = agents
                    .iter()
                    .any(|a| a != "*" && (a.contains(&ua_token) && !ua_token.is_empty()));
                if matches_us {
                    mine.extend(rules.iter().cloned());
                }
            };

        for raw in text.lines() {
            let line = raw.split('#').next().unwrap_or("").trim();
            if line.is_empty() {
                continue;
            }
            let Some((field, value)) = line.split_once(':') else {
                continue;
            };
            let field = field.trim().to_ascii_lowercase();
            let value = value.trim().to_string();
            match field.as_str() {
                "user-agent" => {
                    if !last_was_agent && (!group_agents.is_empty() || !group_rules.is_empty()) {
                        flush(&group_agents, &group_rules, &mut star_rules, &mut ua_rules);
                        group_agents.clear();
                        group_rules.clear();
                    }
                    group_agents.push(value.to_ascii_lowercase());
                    last_was_agent = true;
                }
                "disallow" => {
                    if !value.is_empty() {
                        group_rules.push(Rule {
                            allow: false,
                            path: value,
                        });
                    }
                    last_was_agent = false;
                }
                "allow" => {
                    group_rules.push(Rule {
                        allow: true,
                        path: value,
                    });
                    last_was_agent = false;
                }
                "sitemap" => {
                    sitemaps.push(value);
                    last_was_agent = false;
                }
                _ => last_was_agent = false,
            }
        }
        flush(&group_agents, &group_rules, &mut star_rules, &mut ua_rules);

        // Prefer rules that named us; fall back to the wildcard group.
        let rules = if !ua_rules.is_empty() {
            ua_rules
        } else {
            star_rules
        };
        Robots {
            rules,
            sitemaps,
            found: false,
            crawl_delay: None,
            body: None,
        }
    }

    /// The rules that apply to `agent` (a bare token such as `gptbot`), with
    /// Robots Exclusion Protocol (RFC 9309) group selection: every group that
    /// names the agent is merged; only when none does do the `*` groups apply.
    /// Returns the rules and whether a group named the agent explicitly.
    pub fn for_agent(text: &str, agent: &str) -> (Robots, bool) {
        let token = agent.to_ascii_lowercase();
        let gs = groups(text);
        let named: Vec<&Group> = gs
            .iter()
            .filter(|(agents, _)| agents.iter().any(|a| a != "*" && *a == token))
            .collect();
        let explicit = !named.is_empty();
        let chosen: Vec<&Group> = if explicit {
            named
        } else {
            gs.iter()
                .filter(|(agents, _)| agents.iter().any(|a| a == "*"))
                .collect()
        };
        let mut rules = Vec::new();
        for (_, lines) in chosen {
            for (f, v) in lines {
                match f.as_str() {
                    "disallow" if !v.is_empty() => rules.push(Rule {
                        allow: false,
                        path: v.clone(),
                    }),
                    "allow" => rules.push(Rule {
                        allow: true,
                        path: v.clone(),
                    }),
                    _ => {}
                }
            }
        }
        (
            Robots {
                rules,
                sitemaps: Vec::new(),
                found: true,
                crawl_delay: None,
                body: None,
            },
            explicit,
        )
    }

    /// Is `path` (path + query) allowed? Uses longest-match wins, Allow breaking
    /// ties — the de-facto Google behaviour.
    pub fn allowed(&self, path: &str) -> bool {
        let mut best: Option<(&Rule, usize)> = None;
        for rule in &self.rules {
            if path_matches(&rule.path, path) {
                let len = rule.path.len();
                if best.map(|(_, l)| len > l).unwrap_or(true) {
                    best = Some((rule, len));
                }
            }
        }
        match best {
            Some((rule, _)) => rule.allow,
            None => true,
        }
    }
}

/// robots.txt pattern match supporting `*` wildcard and `$` end-anchor.
fn path_matches(pattern: &str, path: &str) -> bool {
    if pattern.is_empty() {
        return false;
    }
    let anchored = pattern.ends_with('$');
    let pat = pattern.trim_end_matches('$');
    let parts: Vec<&str> = pat.split('*').collect();

    let mut pos = 0usize;
    for (i, part) in parts.iter().enumerate() {
        if part.is_empty() {
            continue;
        }
        if i == 0 {
            // first part must match at the start
            if !path[pos..].starts_with(part) {
                return false;
            }
            pos += part.len();
        } else if let Some(found) = path[pos..].find(part) {
            pos += found + part.len();
        } else {
            return false;
        }
    }
    if anchored {
        pos == path.len()
    } else {
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};

    #[tokio::test]
    async fn follows_the_rules_in_a_compressed_robots_file() {
        let text =
            b"User-agent: *\nDisallow: /private\nSitemap: https://example.com/sitemap-index.xml\n";
        let mut packed = Vec::new();
        brotli::CompressorWriter::new(&mut packed, 4096, 5, 22)
            .write_all(text)
            .unwrap();
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut request = [0_u8; 1024];
            let _ = stream.read(&mut request);
            write!(
                stream,
                "HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nContent-Encoding: br\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                packed.len()
            )
            .unwrap();
            stream.write_all(&packed).unwrap();
        });
        let client = crate::fetch::build_client("crawlie-test", 5).unwrap();
        let base = Url::parse(&format!("http://{address}/")).unwrap();
        let robots = Robots::fetch(&client, &base, "crawlie-test").await;
        server.join().unwrap();
        assert!(robots.found);
        assert!(!robots.allowed("/private/page"));
        assert!(robots.allowed("/open"));
        assert_eq!(robots.sitemaps, ["https://example.com/sitemap-index.xml"]);
    }
}
