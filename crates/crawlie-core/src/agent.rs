//! Agent-readiness: can AI crawlers and agents reach and use this site?
//!
//! GEO asks whether AI search can *quote* a page. Agent-readiness asks the
//! step before: whether AI crawlers are allowed in at all, and whether the site
//! offers what agents look for (Markdown on request, Content Signals, and the
//! `/.well-known` discovery files). It gets its own 0–100 score.
//!
//! Every check is decidable from responses the site actually returns. The
//! optional edge probe (`probe_bots`) re-requests the start page with AI
//! user-agent strings to spot WAF blocks; it can only see user-agent rules,
//! never IP-based ones, and says so.

use crate::fetch::{check_status, Http};
use crate::robots::Robots;
use crate::types::{Category, Issue, Severity};
use reqwest::Method;
use serde::{Deserialize, Serialize};
use url::Url;

/// Whether a bot's access matters for AI visibility or is a training choice.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum BotTier {
    /// Fetches pages to answer or cite in AI search and assistants.
    Retrieval,
    /// Collects training data only. Blocking it is a policy choice.
    Training,
}

/// A known AI crawler.
pub struct AiBot {
    /// robots.txt token, lowercased.
    pub token: &'static str,
    /// Display name.
    pub name: &'static str,
    pub operator: &'static str,
    pub tier: BotTier,
    /// A representative User-Agent string, for the opt-in edge probe.
    pub user_agent: &'static str,
}

/// The AI crawlers crawlie evaluates.
pub const AI_BOTS: &[AiBot] = &[
    AiBot { token: "oai-searchbot", name: "OAI-SearchBot", operator: "OpenAI", tier: BotTier::Retrieval, user_agent: "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; OAI-SearchBot/1.0; +https://openai.com/searchbot" },
    AiBot { token: "chatgpt-user", name: "ChatGPT-User", operator: "OpenAI", tier: BotTier::Retrieval, user_agent: "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; ChatGPT-User/1.0; +https://openai.com/bot" },
    AiBot { token: "claudebot", name: "ClaudeBot", operator: "Anthropic", tier: BotTier::Retrieval, user_agent: "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; ClaudeBot/1.0; +claudebot@anthropic.com)" },
    AiBot { token: "claude-searchbot", name: "Claude-SearchBot", operator: "Anthropic", tier: BotTier::Retrieval, user_agent: "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Claude-SearchBot/1.0; +https://www.anthropic.com)" },
    AiBot { token: "claude-user", name: "Claude-User", operator: "Anthropic", tier: BotTier::Retrieval, user_agent: "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Claude-User/1.0; +https://www.anthropic.com)" },
    AiBot { token: "perplexitybot", name: "PerplexityBot", operator: "Perplexity", tier: BotTier::Retrieval, user_agent: "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; PerplexityBot/1.0; +https://perplexity.ai/perplexitybot)" },
    AiBot { token: "perplexity-user", name: "Perplexity-User", operator: "Perplexity", tier: BotTier::Retrieval, user_agent: "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Perplexity-User/1.0; +https://perplexity.ai/perplexity-user)" },
    AiBot { token: "gptbot", name: "GPTBot", operator: "OpenAI", tier: BotTier::Training, user_agent: "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; GPTBot/1.1; +https://openai.com/gptbot" },
    AiBot { token: "anthropic-ai", name: "anthropic-ai", operator: "Anthropic", tier: BotTier::Training, user_agent: "anthropic-ai" },
    AiBot { token: "google-extended", name: "Google-Extended", operator: "Google", tier: BotTier::Training, user_agent: "Google-Extended" },
    AiBot { token: "applebot-extended", name: "Applebot-Extended", operator: "Apple", tier: BotTier::Training, user_agent: "Applebot-Extended" },
    AiBot { token: "ccbot", name: "CCBot", operator: "Common Crawl", tier: BotTier::Training, user_agent: "CCBot/2.0 (https://commoncrawl.org/faq/)" },
    AiBot { token: "bytespider", name: "Bytespider", operator: "ByteDance", tier: BotTier::Training, user_agent: "Mozilla/5.0 (compatible; Bytespider; spider-feedback@bytedance.com)" },
    AiBot { token: "meta-externalagent", name: "meta-externalagent", operator: "Meta", tier: BotTier::Training, user_agent: "meta-externalagent/1.1 (+https://developers.facebook.com/docs/sharing/webmasters/crawler)" },
];

/// robots.txt verdict for one bot.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum RobotsAccess {
    /// Every sampled page is allowed.
    Allowed,
    /// Some sampled pages are disallowed.
    Partial,
    /// The start page is disallowed.
    Blocked,
}

/// Edge (WAF / bot-protection) probe verdict for one bot.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum EdgeAccess {
    /// Served the same as a normal request.
    Served,
    /// Refused or challenged for this user-agent.
    Blocked,
    /// The probe couldn't tell (the baseline request failed too).
    Unknown,
}

/// One bot's access to the site.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BotAccess {
    pub name: String,
    pub operator: String,
    pub tier: BotTier,
    pub robots: RobotsAccess,
    /// A robots.txt group names this bot explicitly.
    pub named_in_robots: bool,
    /// Sampled crawl paths this bot may not fetch.
    pub disallowed_paths: usize,
    /// Edge probe result; `None` unless `probe_bots` was on.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub edge: Option<EdgeAccess>,
    /// The status code the probe got, when probed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub edge_status: Option<u16>,
}

/// Site-level agent-readiness facts and score.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentReadiness {
    /// 0–100.
    pub score: u8,
    pub bots: Vec<BotAccess>,
    /// The start page answers `Accept: text/markdown` with Markdown.
    pub markdown_for_agents: bool,
    /// robots.txt declares `Content-Signal` preferences.
    pub content_signals: bool,
    /// The start page sends an RFC 8288 `Link` header.
    pub link_header: bool,
    /// `/.well-known/api-catalog` (RFC 9727) exists.
    pub api_catalog: bool,
    /// `/.well-known/mcp/server-card.json` exists.
    pub mcp_server_card: bool,
    /// `/.well-known/agent-skills/index.json` exists.
    pub agent_skills: bool,
    /// `/.well-known/http-message-signatures-directory` (Web Bot Auth) exists.
    pub web_bot_auth: bool,
    /// OAuth discovery (RFC 8414 / RFC 9728) metadata exists.
    pub oauth_discovery: bool,
    /// The edge probe ran.
    pub probed: bool,
}

impl AgentReadiness {
    fn retrieval(&self) -> impl Iterator<Item = &BotAccess> {
        self.bots.iter().filter(|b| b.tier == BotTier::Retrieval)
    }

    /// Recompute `score` from the facts.
    ///
    /// Weights: retrieval-bot access 50 (robots.txt, and the edge when
    /// probed), Markdown for Agents 20, Content Signals 10, Link header 5,
    /// any capability discovery file 15. Training bots never cost points.
    pub fn compute_score(&mut self) {
        let retrieval: Vec<&BotAccess> = self.retrieval().collect();
        let access = if retrieval.is_empty() {
            1.0
        } else {
            let ok: f32 = retrieval
                .iter()
                .map(|b| {
                    let robots = match b.robots {
                        RobotsAccess::Allowed => 1.0,
                        RobotsAccess::Partial => 0.5,
                        RobotsAccess::Blocked => 0.0,
                    };
                    let edge = match b.edge {
                        Some(EdgeAccess::Blocked) => 0.0,
                        _ => 1.0,
                    };
                    robots * edge
                })
                .sum();
            ok / retrieval.len() as f32
        };
        let discovery = self.api_catalog
            || self.mcp_server_card
            || self.agent_skills
            || self.web_bot_auth
            || self.oauth_discovery;
        let score = access * 50.0
            + if self.markdown_for_agents { 20.0 } else { 0.0 }
            + if self.content_signals { 10.0 } else { 0.0 }
            + if self.link_header { 5.0 } else { 0.0 }
            + if discovery { 15.0 } else { 0.0 };
        self.score = score.round().clamp(0.0, 100.0) as u8;
    }

    /// The findings this report implies, keyed at `site_url`.
    pub fn issues(&self, site_url: &str) -> Vec<Issue> {
        let mut out = Vec::new();
        let mk = |rule: &str, title: &str, sev: Severity, detail: Option<String>| Issue {
            rule: rule.into(),
            title: title.into(),
            category: Category::Agent,
            severity: sev,
            url: site_url.to_string(),
            detail,
        };
        for b in &self.bots {
            match (b.tier, b.robots) {
                (BotTier::Retrieval, RobotsAccess::Blocked) => out.push(mk(
                    "agent-ai-search-bot-blocked",
                    "AI Search Crawler Blocked by robots.txt",
                    Severity::Warning,
                    Some(format!("{} ({})", b.name, b.operator)),
                )),
                (BotTier::Retrieval, RobotsAccess::Partial) => out.push(mk(
                    "agent-ai-search-bot-partial",
                    "AI Search Crawler Blocked From Some Pages",
                    Severity::Notice,
                    Some(format!(
                        "{} ({}): {} sampled pages disallowed",
                        b.name, b.operator, b.disallowed_paths
                    )),
                )),
                (BotTier::Training, RobotsAccess::Blocked) => out.push(mk(
                    "agent-ai-training-bot-blocked",
                    "AI Training Crawler Blocked",
                    Severity::Good,
                    Some(format!("{} ({})", b.name, b.operator)),
                )),
                _ => {}
            }
            if b.tier == BotTier::Retrieval && b.edge == Some(EdgeAccess::Blocked) {
                out.push(mk(
                    "agent-bot-blocked-at-edge",
                    "AI Crawler Refused at the Edge",
                    Severity::Warning,
                    Some(format!(
                        "{} got HTTP {} where a normal request succeeded",
                        b.name,
                        b.edge_status.unwrap_or(0)
                    )),
                ));
            }
        }
        if !self.markdown_for_agents {
            out.push(mk(
                "agent-no-markdown",
                "No Markdown for Agents",
                Severity::Notice,
                None,
            ));
        }
        if !self.content_signals {
            out.push(mk(
                "agent-no-content-signals",
                "No Content Signals in robots.txt",
                Severity::Notice,
                None,
            ));
        }
        if !self.link_header {
            out.push(mk(
                "agent-no-link-header",
                "No Link Header on the Home Page",
                Severity::Notice,
                None,
            ));
        }
        if !(self.api_catalog
            || self.mcp_server_card
            || self.agent_skills
            || self.web_bot_auth
            || self.oauth_discovery)
        {
            out.push(mk(
                "agent-no-discovery",
                "No Agent Discovery Files",
                Severity::Notice,
                None,
            ));
        }
        out
    }
}

/// Evaluate each AI bot against robots.txt `text`, checking the start path
/// plus a sample of crawled paths.
pub fn evaluate_robots(text: Option<&str>, start_path: &str, sample: &[String]) -> Vec<BotAccess> {
    AI_BOTS
        .iter()
        .map(|bot| {
            let (rules, named) = match text {
                Some(t) => Robots::for_agent(t, bot.token),
                None => (Robots::default(), false),
            };
            let start_ok = rules.allowed(start_path);
            let disallowed = sample.iter().filter(|p| !rules.allowed(p)).count();
            let robots = if !start_ok {
                RobotsAccess::Blocked
            } else if disallowed > 0 {
                RobotsAccess::Partial
            } else {
                RobotsAccess::Allowed
            };
            BotAccess {
                name: bot.name.into(),
                operator: bot.operator.into(),
                tier: bot.tier,
                robots,
                named_in_robots: named,
                disallowed_paths: disallowed,
                edge: None,
                edge_status: None,
            }
        })
        .collect()
}

/// Does robots.txt declare Content Signals?
pub fn has_content_signals(text: Option<&str>) -> bool {
    text.map(|t| {
        t.lines().any(|l| {
            l.split('#')
                .next()
                .unwrap_or("")
                .trim()
                .to_ascii_lowercase()
                .starts_with("content-signal:")
        })
    })
    .unwrap_or(false)
}

fn is_edge_block(status: u16, mitigated: bool) -> bool {
    mitigated || matches!(status, 401 | 403 | 429 | 503) || status == 0
}

/// Run the site-level agent-readiness checks.
///
/// `sample_paths` are crawled paths (path + query) used to spot partial
/// robots.txt blocks. `probe` turns on the edge probe.
pub async fn audit(
    client: &Http,
    seed: &Url,
    robots: &Robots,
    sample_paths: &[String],
    probe: bool,
) -> AgentReadiness {
    let start_path = match seed.query() {
        Some(q) => format!("{}?{q}", seed.path()),
        None => seed.path().to_string(),
    };
    let text = robots.body.as_deref();
    let mut bots = evaluate_robots(text, &start_path, sample_paths);

    // Baseline request: Link header + the status the edge probe compares to.
    let (base_status, link_header) = match client.get(seed).await {
        Ok(r) => (
            r.status().as_u16(),
            r.headers().contains_key(reqwest::header::LINK),
        ),
        Err(_) => (0, false),
    };

    // Markdown for Agents: same URL, `Accept: text/markdown`.
    let markdown_for_agents = match client
        .send(Method::GET, seed, &[("accept", "text/markdown")])
        .await
    {
        Ok(r) => {
            r.status().is_success()
                && r.headers()
                    .get(reqwest::header::CONTENT_TYPE)
                    .and_then(|v| v.to_str().ok())
                    .map(|c| c.to_ascii_lowercase().contains("markdown"))
                    .unwrap_or(false)
        }
        Err(_) => false,
    };

    let exists = |path: &'static str| {
        let u = seed.join(path).ok();
        async move {
            match u {
                Some(u) => check_status(client, &u).await == 200,
                None => false,
            }
        }
    };
    let (api_catalog, mcp_server_card, agent_skills, web_bot_auth, oauth_as, oauth_pr) = tokio::join!(
        exists("/.well-known/api-catalog"),
        exists("/.well-known/mcp/server-card.json"),
        exists("/.well-known/agent-skills/index.json"),
        exists("/.well-known/http-message-signatures-directory"),
        exists("/.well-known/oauth-authorization-server"),
        exists("/.well-known/oauth-protected-resource"),
    );

    if probe && base_status != 0 {
        for (bot, access) in AI_BOTS.iter().zip(bots.iter_mut()) {
            if bot.tier != BotTier::Retrieval {
                continue;
            }
            let (status, mitigated) = match client
                .send(Method::GET, seed, &[("user-agent", bot.user_agent)])
                .await
            {
                Ok(r) => (
                    r.status().as_u16(),
                    r.headers().contains_key("cf-mitigated"),
                ),
                Err(_) => (0, false),
            };
            access.edge_status = Some(status);
            access.edge = Some(if !(200..400).contains(&base_status) {
                EdgeAccess::Unknown
            } else if is_edge_block(status, mitigated) {
                EdgeAccess::Blocked
            } else {
                EdgeAccess::Served
            });
        }
    }

    let mut report = AgentReadiness {
        score: 0,
        bots,
        markdown_for_agents,
        content_signals: has_content_signals(text),
        link_header,
        api_catalog,
        mcp_server_card,
        agent_skills,
        web_bot_auth,
        oauth_discovery: oauth_as || oauth_pr,
        probed: probe,
    };
    report.compute_score();
    report
}

#[cfg(test)]
mod tests {
    use super::*;

    fn bot<'a>(v: &'a [BotAccess], name: &str) -> &'a BotAccess {
        v.iter().find(|b| b.name == name).unwrap()
    }

    #[test]
    fn named_group_overrides_star() {
        let txt = "User-agent: *\nDisallow: /\n\nUser-agent: ClaudeBot\nDisallow:\n";
        let v = evaluate_robots(Some(txt), "/", &[]);
        assert_eq!(bot(&v, "ClaudeBot").robots, RobotsAccess::Allowed);
        assert!(bot(&v, "ClaudeBot").named_in_robots);
        // Not named: the blanket block applies.
        assert_eq!(bot(&v, "PerplexityBot").robots, RobotsAccess::Blocked);
    }

    #[test]
    fn path_blocks_are_partial() {
        let txt = "User-agent: OAI-SearchBot\nDisallow: /pricing\n";
        let v = evaluate_robots(Some(txt), "/", &["/pricing".into(), "/blog".into()]);
        let b = bot(&v, "OAI-SearchBot");
        assert_eq!(b.robots, RobotsAccess::Partial);
        assert_eq!(b.disallowed_paths, 1);
    }

    #[test]
    fn no_robots_means_allowed_and_training_blocks_cost_nothing() {
        let v = evaluate_robots(None, "/", &[]);
        assert!(v.iter().all(|b| b.robots == RobotsAccess::Allowed));

        let txt = "User-agent: GPTBot\nDisallow: /\n";
        let mut r = AgentReadiness {
            bots: evaluate_robots(Some(txt), "/", &[]),
            ..Default::default()
        };
        r.compute_score();
        assert_eq!(r.score, 50);
        let issues = r.issues("https://x.test/");
        let training = issues
            .iter()
            .find(|i| i.rule == "agent-ai-training-bot-blocked")
            .unwrap();
        assert_eq!(training.severity, Severity::Good);
    }

    #[test]
    fn detects_content_signals() {
        assert!(has_content_signals(Some(
            "User-agent: *\nContent-Signal: ai-train=no, search=yes\nAllow: /\n"
        )));
        assert!(!has_content_signals(Some("User-agent: *\nAllow: /\n")));
    }
}
