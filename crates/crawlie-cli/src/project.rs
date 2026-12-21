//! `crawlie.toml` — one project file for crawl settings, rule tuning and CI
//! thresholds. Looked up from the current directory upward, or passed with
//! `--config`. Command-line flags override the file; the file overrides the
//! built-in defaults.
//!
//! ```toml
//! url = "https://example.com"
//!
//! [crawl]
//! max_pages = 2000
//! strict_scope = true
//! allowed_hosts = ["example.com", "*.example.com"]
//! exclude_paths = ["/search"]
//!
//! [rules]
//! disable = ["geo-no-llms-txt"]
//! severity = { "thin-content" = "error" }
//!
//! [ci]
//! fail_on = "error"
//! min_health = 80
//! min_agent = 50
//! ```

use crawlie_core::{CrawlConfig, Severity, UrlFilter};
use serde::Deserialize;
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

pub const FILE_NAME: &str = "crawlie.toml";

#[derive(Debug, Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ProjectFile {
    /// Default start URL for `crawlie crawl` when none is given.
    pub url: Option<String>,
    #[serde(default)]
    pub crawl: CrawlSection,
    #[serde(default)]
    pub rules: RulesSection,
    #[serde(default)]
    pub ci: CiSection,
}

#[derive(Debug, Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CrawlSection {
    pub max_pages: Option<usize>,
    pub max_depth: Option<usize>,
    pub concurrency: Option<usize>,
    pub timeout: Option<u64>,
    pub user_agent: Option<String>,
    pub respect_robots: Option<bool>,
    pub use_sitemap: Option<bool>,
    pub check_external: Option<bool>,
    pub resolve_host: Option<bool>,
    pub include: Option<Vec<String>>,
    pub exclude: Option<Vec<String>>,
    pub exclude_hosts: Option<Vec<String>>,
    pub exclude_paths: Option<Vec<String>>,
    pub allowed_hosts: Option<Vec<String>>,
    pub strict_scope: Option<bool>,
    pub max_redirects: Option<usize>,
    pub auto_throttle: Option<bool>,
    pub delay_ms: Option<u64>,
    pub agent_checks: Option<bool>,
    pub probe_bots: Option<bool>,
    pub render: Option<bool>,
    pub packs: Option<Vec<String>>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RulesSection {
    #[serde(default)]
    pub disable: Vec<String>,
    #[serde(default)]
    pub severity: BTreeMap<String, String>,
}

#[derive(Debug, Default, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CiSection {
    /// "error" | "warning"
    pub fail_on: Option<String>,
    pub min_health: Option<u8>,
    pub min_geo: Option<u8>,
    pub min_a11y: Option<u8>,
    pub min_agent: Option<u8>,
}

/// Walk up from the cwd looking for `crawlie.toml`.
pub fn find() -> Option<PathBuf> {
    let mut cur = std::env::current_dir().ok()?;
    loop {
        let cand = cur.join(FILE_NAME);
        if cand.is_file() {
            return Some(cand);
        }
        if !cur.pop() {
            return None;
        }
    }
}

/// Load `path`, or the nearest `crawlie.toml` when `path` is `None`.
/// `Ok(None)` when there is no file.
pub fn load(path: Option<&Path>) -> Result<Option<(PathBuf, ProjectFile)>, String> {
    let path = match path {
        Some(p) => p.to_path_buf(),
        None => match find() {
            Some(p) => p,
            None => return Ok(None),
        },
    };
    let text = std::fs::read_to_string(&path)
        .map_err(|e| format!("failed to read {}: {e}", path.display()))?;
    let file: ProjectFile =
        toml::from_str(&text).map_err(|e| format!("{}: {e}", path.display()))?;
    Ok(Some((path, file)))
}

pub fn parse_severity(s: &str) -> Result<Severity, String> {
    match s.trim().to_ascii_lowercase().as_str() {
        "error" => Ok(Severity::Error),
        "warning" | "warn" => Ok(Severity::Warning),
        "notice" | "info" => Ok(Severity::Notice),
        "good" | "pass" => Ok(Severity::Good),
        other => Err(format!(
            "unknown severity '{other}' (use error, warning, notice or good)"
        )),
    }
}

fn plain(v: &[String]) -> Vec<UrlFilter> {
    v.iter()
        .map(|value| UrlFilter {
            value: value.clone(),
            regex: false,
        })
        .collect()
}

impl ProjectFile {
    /// Apply the file's settings on top of `c` (built-in defaults).
    pub fn apply(&self, c: &mut CrawlConfig) -> Result<(), String> {
        let s = &self.crawl;
        macro_rules! set {
            ($field:ident, $target:ident) => {
                if let Some(v) = s.$field.clone() {
                    c.$target = v;
                }
            };
        }
        set!(max_pages, max_pages);
        set!(max_depth, max_depth);
        set!(concurrency, concurrency);
        set!(timeout, timeout_secs);
        set!(user_agent, user_agent);
        set!(respect_robots, respect_robots);
        set!(use_sitemap, use_sitemap);
        set!(check_external, check_external);
        set!(resolve_host, resolve_host);
        set!(include, include);
        set!(exclude, exclude);
        set!(allowed_hosts, allowed_hosts);
        set!(strict_scope, strict_scope);
        set!(max_redirects, max_redirects);
        set!(auto_throttle, auto_throttle);
        set!(delay_ms, delay_ms);
        set!(agent_checks, agent_checks);
        set!(probe_bots, probe_bots);
        set!(render, render);
        if let Some(v) = &s.exclude_hosts {
            c.exclude_hosts = plain(v);
        }
        if let Some(v) = &s.exclude_paths {
            c.exclude_paths = plain(v);
        }
        c.rules.disable.extend(self.rules.disable.iter().cloned());
        for (rule, sev) in &self.rules.severity {
            c.rules.severity.insert(
                rule.clone(),
                parse_severity(sev).map_err(|e| format!("rules.severity.{rule}: {e}"))?,
            );
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_and_applies() {
        let f: ProjectFile = toml::from_str(
            r#"
url = "https://example.com"
[crawl]
max_pages = 42
strict_scope = true
allowed_hosts = ["*.example.com"]
exclude_paths = ["/search"]
[rules]
disable = ["geo-no-llms-txt"]
severity = { "thin-content" = "error" }
[ci]
fail_on = "warning"
min_agent = 40
"#,
        )
        .unwrap();
        let mut c = CrawlConfig::new("https://example.com");
        f.apply(&mut c).unwrap();
        assert_eq!(c.max_pages, 42);
        assert!(c.strict_scope);
        assert_eq!(c.allowed_hosts, vec!["*.example.com".to_string()]);
        assert_eq!(c.exclude_paths[0].value, "/search");
        assert_eq!(c.rules.disable, vec!["geo-no-llms-txt".to_string()]);
        assert_eq!(c.rules.severity["thin-content"], Severity::Error);
        assert_eq!(f.ci.min_agent, Some(40));
    }

    #[test]
    fn rejects_unknown_keys() {
        assert!(toml::from_str::<ProjectFile>("[crawl]\nmax_page = 1\n").is_err());
    }
}
