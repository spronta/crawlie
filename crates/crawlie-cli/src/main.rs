//! `crawlie` — command-line SEO + GEO crawler.
//!
//! Designed for humans *and* agents. Default output is the full crawl result as
//! JSON on stdout (progress on stderr), so stdout stays a clean machine stream.
//! `--format pretty` for a human report, `--format html` for a shareable file.

use clap::{Parser, Subcommand, ValueEnum};
use crawlie_core::{
    all_rules, crawl, crawl_to_store, report_html, rule_info, top_fixes, CancelToken, CrawlConfig,
    CrawlMode, CrawlResult, Extractor, PageStore, ReportStore, Severity, UrlFilter,
};
mod project;
mod update;

use crawlie_rules::{Ledger, Resolver, SLOP_DEFAULT_SRC};
use std::io::{Read, Write};
use std::path::PathBuf;
use std::process::ExitCode;

#[derive(Parser)]
#[command(
    name = "crawlie",
    version,
    about = "Fast, free, open-source SEO + GEO crawler"
)]
struct Cli {
    #[command(subcommand)]
    command: Command,
}

#[derive(Subcommand)]
enum Command {
    /// Crawl a whole site and audit every page.
    Crawl(CrawlArgs),
    /// Audit one or more specific URLs (no crawling).
    Audit(AuditArgs),
    /// Agent readiness for one page: which AI crawlers may fetch it, what an
    /// AI fetcher that doesn't run JavaScript sees, and the agent discovery
    /// files the site offers.
    Agent(AgentArgs),
    /// Run a deterministic content rule pack (slop / brand) over a site or text.
    Slop(SlopArgs),
    /// Scaffold a repo-level `.crawlie/` directory with a starter slop pack.
    Init,
    /// Manage installed `.crawlie` rule packs (list / add / new / which / remove).
    Pack(PackArgs),
    /// Check for a newer crawlie release and install it.
    Update(UpdateArgs),
    /// Explain why a rule matters and how to fix it (or list all rules).
    Explain { rule: Option<String> },
    /// List saved reports.
    Reports,
    /// Print or export a saved report by id.
    Report(ReportArgs),
    /// Compare two saved reports — what improved, regressed, and changed.
    Diff(DiffArgs),
    /// Analyze a server access log (Common/Combined format): search/AI bot
    /// traffic, bot-hit errors, and — with a saved report — log-file orphans
    /// and pages bots never visit.
    Logs(LogsArgs),
    /// Cross-reference a Google Search Console Performance→Pages CSV export
    /// with a saved crawl: traffic to noindex/broken/redirecting pages, GSC
    /// orphans, and indexable pages with zero impressions.
    Gsc(GscArgs),
    /// Inspect a streamed crawl database (created with `crawl --store <path>`).
    Store(StoreArgs),
}

#[derive(Parser)]
struct CrawlArgs {
    /// Seed URL to crawl. Optional when `crawlie.toml` sets `url`.
    url: Option<String>,
    /// Cap on pages fetched [default: 500]
    #[arg(long)]
    max_pages: Option<usize>,
    /// Max click depth from the seed [default: 16]
    #[arg(long)]
    max_depth: Option<usize>,
    /// Parallel requests [default: 16]
    #[arg(long, short = 'c')]
    concurrency: Option<usize>,
    /// Per-request timeout in seconds [default: 15]
    #[arg(long)]
    timeout: Option<u64>,
    /// Project file to read instead of the nearest `crawlie.toml`.
    #[arg(long, value_name = "PATH")]
    config: Option<PathBuf>,
    /// Ignore any `crawlie.toml`.
    #[arg(long)]
    no_config: bool,
    /// Only send requests to these hosts (repeatable; `*.example.com` matches
    /// the domain and its subdomains). Redirects elsewhere are recorded, never
    /// followed. Implies strict scope.
    #[arg(long = "allow-host", value_name = "HOST")]
    allow_host: Vec<String>,
    /// Keep every request on the start host (plus any --allow-host): pages,
    /// every redirect hop, robots.txt, sitemaps and link checks.
    #[arg(long)]
    strict_scope: bool,
    /// Maximum redirect hops followed per page [default: 10]
    #[arg(long, value_name = "N")]
    max_redirects: Option<usize>,
    /// Don't back off when a host answers 429/503.
    #[arg(long)]
    no_auto_throttle: bool,
    /// Minimum delay between requests to one host, in milliseconds. A larger
    /// robots.txt Crawl-delay wins.
    #[arg(long, value_name = "MS")]
    delay: Option<u64>,
    /// Agent readiness: also request the start page with AI crawler
    /// user-agents to spot WAF blocks. Sends non-standard user-agent strings.
    #[arg(long)]
    probe_bots: bool,
    /// Skip the agent-readiness checks.
    #[arg(long)]
    no_agent_checks: bool,
    /// Drop a rule from the report (repeatable).
    #[arg(long = "disable-rule", value_name = "RULE")]
    disable_rule: Vec<String>,
    /// Report a rule at another severity: `RULE=error|warning|notice|good`
    /// (repeatable).
    #[arg(long = "rule-severity", value_name = "RULE=SEV")]
    rule_severity: Vec<String>,
    /// Also write a Markdown report to PATH (for CI job summaries and PR
    /// comments), whatever --format is.
    #[arg(long, value_name = "PATH")]
    markdown_summary: Option<String>,
    /// Exit non-zero if the health score is below N.
    #[arg(long, value_name = "N")]
    min_health: Option<u8>,
    /// Exit non-zero if the GEO score is below N.
    #[arg(long, value_name = "N")]
    min_geo: Option<u8>,
    /// Exit non-zero if the accessibility score is below N.
    #[arg(long, value_name = "N")]
    min_a11y: Option<u8>,
    /// Exit non-zero if the agent-readiness score is below N.
    #[arg(long, value_name = "N")]
    min_agent: Option<u8>,
    /// Skip HEAD-checking external/uncrawled links.
    #[arg(long, alias = "no-external")]
    no_external_checks: bool,
    /// Ignore robots.txt.
    #[arg(long)]
    no_robots: bool,
    /// Don't seed the crawl from sitemap.xml.
    #[arg(long)]
    no_sitemap: bool,
    /// Don't follow the seed's redirect to its canonical host (apex→www,
    /// http→https). Audit the literal start host instead.
    #[arg(long)]
    no_resolve_host: bool,
    /// Only crawl URLs matching this glob (repeatable).
    #[arg(long)]
    include: Vec<String>,
    /// Skip URLs matching this glob (repeatable).
    #[arg(long)]
    exclude: Vec<String>,
    /// Exclude discovered URLs whose host contains this string (repeatable).
    #[arg(long = "exclude-host", value_name = "STR")]
    exclude_host: Vec<String>,
    /// Exclude discovered URLs whose host matches this regex (repeatable).
    #[arg(long = "exclude-host-regex", value_name = "RE")]
    exclude_host_regex: Vec<String>,
    /// Exclude discovered URLs whose path contains this string (repeatable).
    #[arg(long = "exclude-path", value_name = "STR")]
    exclude_path: Vec<String>,
    /// Exclude discovered URLs whose path matches this regex (repeatable).
    #[arg(long = "exclude-path-regex", value_name = "RE")]
    exclude_path_regex: Vec<String>,
    /// Output format [default: pretty in a terminal, json when piped or with -o]
    #[arg(long, value_enum)]
    format: Option<Format>,
    #[arg(long, value_enum)]
    severity: Option<Sev>,
    /// Write output to a file instead of stdout.
    #[arg(long, short = 'o')]
    output: Option<String>,
    /// Save the report to the local report store.
    #[arg(long)]
    save: bool,
    /// Custom extraction: `NAME=CSS_SELECTOR` (append `@attr` to read an
    /// attribute instead of text), e.g. `--extract 'price=.product-price'` or
    /// `--extract 'author=meta[name=author]@content'`. Repeatable.
    #[arg(long, value_name = "NAME=SELECTOR")]
    extract: Vec<String>,
    /// Custom extraction via regex over the raw HTML: `NAME=PATTERN` (capture
    /// group 1 if present, else the whole match), e.g. `--extract-regex
    /// 'sku=SKU-(\d+)'`. Repeatable.
    #[arg(long, value_name = "NAME=PATTERN")]
    extract_regex: Vec<String>,
    /// Render each page with headless Chrome before auditing, so JavaScript-
    /// injected content, links and meta tags are seen (for React/Next/Vue and
    /// other client-rendered sites). Requires a Chrome/Chromium/Edge install.
    #[arg(long)]
    render: bool,
    /// Extra settle delay in milliseconds after navigation for late hydration.
    /// Only used with --render.
    #[arg(long, default_value_t = 0, value_name = "MS")]
    render_wait: u64,
    /// Custom JavaScript evaluated on every rendered page; the JSON-encoded
    /// result is captured per page under the `custom-js` extraction. Only used
    /// with --render, e.g. `--render-js 'document.querySelectorAll("video").length'`.
    #[arg(long, value_name = "JS")]
    render_js: Option<String>,
    /// Run a `.crawlie` rule pack's custom audit checks (`check_rule`) on the
    /// crawl; findings appear as issues alongside built-in rules. A pack name
    /// (see `crawlie pack list`) or a path. Repeatable.
    #[arg(long, value_name = "PACK")]
    pack: Vec<String>,
    /// Stream pages to an on-disk SQLite store instead of holding them in
    /// memory — for crawling very large sites without running out of RAM. The
    /// crawl is written to this path and becomes the queryable artifact.
    #[arg(long, value_name = "PATH")]
    store: Option<String>,
    /// Exit non-zero if findings at or above this severity exist.
    #[arg(long, value_enum)]
    fail_on: Option<FailOn>,
    #[arg(long, short = 'q')]
    quiet: bool,
}

#[derive(Parser)]
struct AgentArgs {
    /// The page to check.
    url: String,
    /// Also request the page with AI crawler user-agents to spot WAF blocks.
    #[arg(long)]
    probe_bots: bool,
    /// `pretty` (default) or `json`.
    #[arg(long, value_enum, default_value_t = Format::Pretty)]
    format: Format,
}

#[derive(Parser)]
struct AuditArgs {
    /// One or more URLs to audit.
    #[arg(required = true)]
    urls: Vec<String>,
    #[arg(long, value_enum, default_value_t = Format::Pretty)]
    format: Format,
    #[arg(long, short = 'o')]
    output: Option<String>,
    /// Agent readiness: also request the page with AI crawler user-agents.
    #[arg(long)]
    probe_bots: bool,
    #[arg(long, short = 'q')]
    quiet: bool,
}

#[derive(Parser)]
struct UpdateArgs {
    /// Only check for a newer version; don't install.
    #[arg(long)]
    check: bool,
    /// Skip the confirmation prompt.
    #[arg(long, short = 'y')]
    yes: bool,
}

#[derive(Parser)]
struct PackArgs {
    #[command(subcommand)]
    cmd: PackCmd,
}

#[derive(Subcommand)]
enum PackCmd {
    /// List every pack visible here and where each resolves from.
    List,
    /// Install a `.crawlie` file into the repo (default) or globally.
    Add {
        /// Path to the .crawlie file to install.
        path: String,
        /// Install into `~/.crawlie/packs` instead of the repo.
        #[arg(long)]
        global: bool,
        /// Override the installed pack name (defaults to the file stem).
        #[arg(long)]
        name: Option<String>,
    },
    /// Scaffold a new empty pack to edit.
    New {
        name: String,
        #[arg(long)]
        global: bool,
    },
    /// Show which file a pack name resolves to.
    Which { name: String },
    /// Remove an installed pack (repo by default, or --global).
    Remove {
        name: String,
        #[arg(long)]
        global: bool,
    },
}

#[derive(Parser)]
struct SlopArgs {
    /// URL to crawl and score. Omit when using --file or --stdin.
    url: Option<String>,
    /// Score a local text file instead of crawling.
    #[arg(long)]
    file: Option<String>,
    /// Score text read from stdin instead of crawling.
    #[arg(long)]
    stdin: bool,
    /// Rule pack (.crawlie file). Defaults to the built-in slop pack.
    #[arg(long)]
    pack: Option<String>,
    /// Max pages to crawl (URL mode).
    #[arg(long, default_value_t = 100)]
    max_pages: usize,
    /// Output format.
    #[arg(long, value_enum, default_value_t = Format::Pretty)]
    format: Format,
    /// Exit non-zero if any page/text scores at or above this threshold (CI gate).
    #[arg(long)]
    fail_on_score: Option<f64>,
    #[arg(long, short = 'q')]
    quiet: bool,
}

#[derive(Parser)]
struct GscArgs {
    /// Path to the GSC Performance → Pages CSV export.
    file: String,
    /// Saved report id to cross-reference (see `crawlie reports`).
    #[arg(long, value_name = "ID")]
    report: String,
    /// Output JSON instead of the text summary.
    #[arg(long)]
    json: bool,
}

#[derive(Parser)]
struct LogsArgs {
    /// Path to the access log file (Common or Combined Log Format).
    file: String,
    /// Saved report id to cross-reference (see `crawlie reports`) — enables
    /// orphan detection and never-crawled-by-bots.
    #[arg(long, value_name = "ID")]
    report: Option<String>,
    /// Output JSON instead of the text summary.
    #[arg(long)]
    json: bool,
}

#[derive(clap::Args)]
struct ReportArgs {
    /// Report id (see `crawlie reports`).
    id: String,
    #[arg(long, value_enum, default_value_t = Format::Pretty)]
    format: Format,
    #[arg(long, short = 'o')]
    output: Option<String>,
    /// Delete this report instead of printing it.
    #[arg(long)]
    delete: bool,
}

#[derive(Parser)]
struct StoreArgs {
    /// Path to the streamed crawl database (the `.db` from `crawl --store`).
    db: String,
    #[arg(long, value_enum, default_value_t = Format::Pretty)]
    format: Format,
    /// Only show findings at or above this severity.
    #[arg(long, value_enum)]
    severity: Option<Sev>,
    /// Write output to a file instead of stdout.
    #[arg(long, short = 'o')]
    output: Option<String>,
}

#[derive(Parser)]
struct DiffArgs {
    /// The earlier report id (see `crawlie reports`).
    old: String,
    /// The later report id to compare against.
    new: String,
    #[arg(long, value_enum, default_value_t = Format::Pretty)]
    format: Format,
}

#[derive(Copy, Clone, ValueEnum)]
enum Format {
    Json,
    Pretty,
    Csv,
    Html,
    /// A Markdown report, for pull-request comments and CI summaries.
    Markdown,
    /// Print the HTML report to PDF via headless Chrome (requires a
    /// Chrome/Chromium/Edge install).
    Pdf,
}

#[derive(Copy, Clone, ValueEnum)]
enum Sev {
    Error,
    Warning,
    Notice,
}

#[derive(Copy, Clone, ValueEnum, PartialEq)]
enum FailOn {
    None,
    Error,
    Warning,
}

fn rank(s: Severity) -> u8 {
    match s {
        Severity::Good => 0,
        Severity::Notice => 1,
        Severity::Warning => 2,
        Severity::Error => 3,
    }
}

fn reports_dir() -> PathBuf {
    let home = std::env::var("HOME")
        .or_else(|_| std::env::var("USERPROFILE"))
        .unwrap_or_else(|_| ".".into());
    PathBuf::from(home).join(".crawlie").join("reports")
}

#[tokio::main]
async fn main() -> ExitCode {
    let cli = Cli::parse();
    // `crawlie update` is the explicit flow; it doesn't also get a passive nudge.
    if let Command::Update(a) = &cli.command {
        return ExitCode::from(update::run_update(a.check, a.yes).await);
    }
    let code = match cli.command {
        Command::Crawl(a) => run_crawl(a).await,
        Command::Audit(a) => run_audit(a).await,
        Command::Agent(a) => run_agent(a).await,
        Command::Slop(a) => run_slop(a).await,
        Command::Init => run_init(),
        Command::Pack(a) => run_pack(a),
        Command::Explain { rule } => explain(rule),
        Command::Reports => list_reports(),
        Command::Report(a) => show_report(a).await,
        Command::Logs(a) => analyze_logs(a),
        Command::Gsc(a) => analyze_gsc(a),
        Command::Diff(a) => diff_reports(a),
        Command::Store(a) => show_store(a),
        Command::Update(_) => unreachable!("handled above"),
    };
    // Best-effort, interactive-human-only nudge. Never touches stdout.
    update::maybe_notify().await;
    code
}

async fn run_crawl(a: CrawlArgs) -> ExitCode {
    let mut extract = Vec::new();
    for spec in &a.extract {
        match parse_extractor(spec, false) {
            Ok(e) => extract.push(e),
            Err(m) => {
                eprintln!("crawlie: {m}");
                return ExitCode::from(2);
            }
        }
    }
    for spec in &a.extract_regex {
        match parse_extractor(spec, true) {
            Ok(e) => extract.push(e),
            Err(m) => {
                eprintln!("crawlie: {m}");
                return ExitCode::from(2);
            }
        }
    }
    let filters = |subs: Vec<String>, res: Vec<String>| -> Vec<UrlFilter> {
        subs.into_iter()
            .map(|value| UrlFilter {
                value,
                regex: false,
            })
            .chain(
                res.into_iter()
                    .map(|value| UrlFilter { value, regex: true }),
            )
            .collect()
    };
    // Defaults <- crawlie.toml <- flags.
    let project = if a.no_config {
        None
    } else {
        match project::load(a.config.as_deref()) {
            Ok(p) => p,
            Err(e) => {
                eprintln!("crawlie: {e}");
                return ExitCode::from(2);
            }
        }
    };
    let url = match a
        .url
        .clone()
        .or_else(|| project.as_ref().and_then(|(_, f)| f.url.clone()))
    {
        Some(u) => u,
        None => {
            eprintln!("crawlie: give a URL to crawl, or set `url` in crawlie.toml");
            return ExitCode::from(2);
        }
    };
    let mut config = CrawlConfig::new(&url);
    let mut packs: Vec<String> = Vec::new();
    let mut ci = project::CiSection::default();
    if let Some((path, file)) = &project {
        if let Err(e) = file.apply(&mut config) {
            eprintln!("crawlie: {e}");
            return ExitCode::from(2);
        }
        packs.extend(file.crawl.packs.clone().unwrap_or_default());
        ci = file.ci.clone();
        if !a.quiet {
            eprintln!("  using {}", path.display());
        }
    }
    config.mode = CrawlMode::Site;
    if let Some(v) = a.max_pages {
        config.max_pages = v;
    }
    if let Some(v) = a.max_depth {
        config.max_depth = v;
    }
    if let Some(v) = a.concurrency {
        config.concurrency = v;
    }
    if let Some(v) = a.timeout {
        config.timeout_secs = v;
    }
    if let Some(v) = a.max_redirects {
        config.max_redirects = v;
    }
    if let Some(v) = a.delay {
        config.delay_ms = v;
    }
    if a.no_external_checks {
        config.check_external = false;
    }
    if a.no_robots {
        config.respect_robots = false;
    }
    if a.no_sitemap {
        config.use_sitemap = false;
    }
    if a.no_resolve_host {
        config.resolve_host = false;
    }
    if a.no_auto_throttle {
        config.auto_throttle = false;
    }
    if a.no_agent_checks {
        config.agent_checks = false;
    }
    if a.probe_bots {
        config.probe_bots = true;
    }
    if a.strict_scope {
        config.strict_scope = true;
    }
    config.allowed_hosts.extend(a.allow_host.iter().cloned());
    config.include.extend(a.include.iter().cloned());
    config.exclude.extend(a.exclude.iter().cloned());
    config.exclude_hosts.extend(filters(
        a.exclude_host.clone(),
        a.exclude_host_regex.clone(),
    ));
    config.exclude_paths.extend(filters(
        a.exclude_path.clone(),
        a.exclude_path_regex.clone(),
    ));
    config.extract = extract;
    if a.render {
        config.render = true;
    }
    config.render_wait_ms = a.render_wait;
    config.render_js = a.render_js.clone();
    config.rules.disable.extend(a.disable_rule.iter().cloned());
    for spec in &a.rule_severity {
        let Some((rule, sev)) = spec.split_once('=') else {
            eprintln!("crawlie: --rule-severity expects RULE=SEVERITY, got '{spec}'");
            return ExitCode::from(2);
        };
        match project::parse_severity(sev) {
            Ok(s) => {
                config.rules.severity.insert(rule.trim().to_string(), s);
            }
            Err(e) => {
                eprintln!("crawlie: --rule-severity {spec}: {e}");
                return ExitCode::from(2);
            }
        }
    }
    packs.extend(a.pack.iter().cloned());

    let fail_on = match a.fail_on {
        Some(f) => f,
        None => {
            match ci.fail_on.as_deref() {
                Some("error") => FailOn::Error,
                Some("warning") => FailOn::Warning,
                Some("none") | None => FailOn::None,
                Some(other) => {
                    eprintln!("crawlie: ci.fail_on must be \"error\", \"warning\" or \"none\", got '{other}'");
                    return ExitCode::from(2);
                }
            }
        }
    };
    let gates = Gates {
        markdown_summary: a.markdown_summary.clone(),
        fail_on,
        min_health: a.min_health.or(ci.min_health),
        min_geo: a.min_geo.or(ci.min_geo),
        min_a11y: a.min_a11y.or(ci.min_a11y),
        min_agent: a.min_agent.or(ci.min_agent),
    };
    let format = a
        .format
        .unwrap_or_else(|| default_format(a.output.is_some()));
    let min = a.severity.map(sev_rank);
    execute(
        config, format, min, a.output, a.save, a.store, gates, a.quiet, &packs,
    )
    .await
}

/// Pretty in an interactive terminal; JSON when stdout is piped or a file
/// is written, so scripts and agents keep getting a clean machine stream.
fn default_format(to_file: bool) -> Format {
    use std::io::IsTerminal;
    if !to_file && std::io::stdout().is_terminal() {
        Format::Pretty
    } else {
        Format::Json
    }
}

/// CI exit-code gates, plus the optional extra Markdown report.
#[derive(Clone)]
struct Gates {
    markdown_summary: Option<String>,
    fail_on: FailOn,
    min_health: Option<u8>,
    min_geo: Option<u8>,
    min_a11y: Option<u8>,
    min_agent: Option<u8>,
}

impl Gates {
    fn none() -> Self {
        Gates {
            markdown_summary: None,
            fail_on: FailOn::None,
            min_health: None,
            min_geo: None,
            min_a11y: None,
            min_agent: None,
        }
    }

    /// Reasons the result fails the gates (empty = pass).
    fn failures(&self, r: &CrawlResult) -> Vec<String> {
        let s = &r.summary;
        let mut out = Vec::new();
        match self.fail_on {
            FailOn::None => {}
            FailOn::Error if s.errors > 0 => out.push(format!("{} errors", s.errors)),
            FailOn::Warning if s.errors + s.warnings > 0 => {
                out.push(format!("{} errors, {} warnings", s.errors, s.warnings))
            }
            _ => {}
        }
        let mut min = |name: &str, want: Option<u8>, got: u8| {
            if let Some(w) = want {
                if got < w {
                    out.push(format!("{name} {got} is below {w}"));
                }
            }
        };
        min("health", self.min_health, s.health_score);
        min("GEO", self.min_geo, s.geo_score);
        min("accessibility", self.min_a11y, s.a11y_score);
        min("agent readiness", self.min_agent, s.agent_score);
        out
    }
}

async fn run_agent(a: AgentArgs) -> ExitCode {
    use crawlie_core::agent::{BotTier, EdgeAccess, RobotsAccess};
    let config = CrawlConfig {
        mode: CrawlMode::Page,
        max_depth: 0,
        check_external: false,
        probe_bots: a.probe_bots,
        ..CrawlConfig::new(&a.url)
    };
    let r = match crawl(config, |_| {}, CancelToken::new()).await {
        Ok(r) => r,
        Err(e) => {
            eprintln!("crawlie: {e}");
            return ExitCode::from(2);
        }
    };
    let Some(agent) = r.agent.as_ref() else {
        eprintln!("crawlie: no agent report");
        return ExitCode::from(2);
    };
    let page = r.pages.first();
    if matches!(a.format, Format::Json) {
        let v = serde_json::json!({
            "url": r.config.url,
            "agentScore": r.summary.agent_score,
            "agent": agent,
            "page": page.map(|p| serde_json::json!({
                "status": p.status,
                "title": p.title,
                "h1": p.h1.first(),
                "wordCount": p.word_count,
                "text": p.text.as_deref().map(|t| truncate(t, 2000)),
            })),
            "issues": r.issues.iter().filter(|i| i.category == crawlie_core::types::Category::Agent).collect::<Vec<_>>(),
        });
        println!("{}", serde_json::to_string_pretty(&v).unwrap_or_default());
        return ExitCode::SUCCESS;
    }
    let yn = |b: bool| if b { "yes" } else { "no" };
    println!("\n  crawlie agent · {}", r.config.url);
    println!("  {}", "─".repeat(54));
    println!("  Agent readiness {}/100\n", r.summary.agent_score);
    println!(
        "  AI crawlers (robots.txt{})",
        if agent.probed { " + edge probe" } else { "" }
    );
    for tier in [BotTier::Retrieval, BotTier::Training] {
        println!(
            "    {}",
            match tier {
                BotTier::Retrieval => "Search and assistants",
                BotTier::Training => "Training only",
            }
        );
        for b in agent.bots.iter().filter(|b| b.tier == tier) {
            let robots = match b.robots {
                RobotsAccess::Allowed => "allowed",
                RobotsAccess::Partial => "some pages blocked",
                RobotsAccess::Blocked => "blocked",
            };
            let edge = match (b.edge, b.edge_status) {
                (Some(EdgeAccess::Blocked), Some(s)) => format!(" · edge: refused ({s})"),
                (Some(EdgeAccess::Served), _) => " · edge: served".to_string(),
                (Some(EdgeAccess::Unknown), _) => " · edge: unknown".to_string(),
                _ => String::new(),
            };
            println!("      {:<20} {:<10} {robots}{edge}", b.name, b.operator);
        }
    }
    if agent.probed {
        println!(
            "    (the edge probe only sees user-agent rules; real crawlers are verified by IP)"
        );
    }
    println!();
    println!("  Markdown for Agents   {}", yn(agent.markdown_for_agents));
    println!("  Content Signals       {}", yn(agent.content_signals));
    println!("  Link header           {}", yn(agent.link_header));
    println!("  API catalog           {}", yn(agent.api_catalog));
    println!("  MCP server card       {}", yn(agent.mcp_server_card));
    println!("  Agent skills index    {}", yn(agent.agent_skills));
    println!("  Web Bot Auth keys     {}", yn(agent.web_bot_auth));
    println!("  OAuth discovery       {}", yn(agent.oauth_discovery));
    if let Some(p) = page {
        println!(
            "\n  What a fetcher without JavaScript sees (HTTP {})",
            p.status
        );
        println!("    title  {}", p.title.as_deref().unwrap_or("(none)"));
        println!(
            "    h1     {}",
            p.h1.first().map(String::as_str).unwrap_or("(none)")
        );
        println!("    words  {}", p.word_count);
        if let Some(t) = p.text.as_deref() {
            let t = t.split_whitespace().collect::<Vec<_>>().join(" ");
            println!("    text   {}", truncate(&t, 240));
        }
        if p.word_count < 50 {
            println!("    → very little text without JavaScript; try `crawlie crawl --render` to compare");
        }
    }
    println!();
    ExitCode::SUCCESS
}

async fn run_audit(a: AuditArgs) -> ExitCode {
    let first = a.urls.first().cloned().unwrap_or_default();
    let (mode, urls) = if a.urls.len() == 1 {
        (CrawlMode::Page, Vec::new())
    } else {
        (CrawlMode::List, a.urls.clone())
    };
    let config = CrawlConfig {
        mode,
        urls,
        max_depth: 0,
        probe_bots: a.probe_bots,
        ..CrawlConfig::new(&first)
    };
    execute(
        config,
        a.format,
        None,
        a.output,
        false,
        None,
        Gates::none(),
        a.quiet,
        &[],
    )
    .await
}

#[allow(clippy::too_many_arguments)]
/// `~/.crawlie`.
fn crawlie_home() -> PathBuf {
    let home = std::env::var("HOME")
        .or_else(|_| std::env::var("USERPROFILE"))
        .unwrap_or_else(|_| ".".into());
    PathBuf::from(home).join(".crawlie")
}

/// `~/.crawlie/packs` — where globally-installed packs live.
fn global_packs_dir() -> PathBuf {
    crawlie_home().join("packs")
}

/// Walk up from the cwd looking for a `.crawlie/` directory (the repo packs).
fn find_repo_crawlie_dir() -> Option<PathBuf> {
    let mut cur = std::env::current_dir().ok()?;
    loop {
        let cand = cur.join(".crawlie");
        if cand.is_dir() {
            return Some(cand);
        }
        if !cur.pop() {
            return None;
        }
    }
}

fn make_resolver() -> Resolver {
    Resolver {
        repo_dir: find_repo_crawlie_dir(),
        global_dir: Some(global_packs_dir()),
    }
}

/// Resolve the pack named by `--pack` (a name or a path), or `slop-default`
/// (which a repo can shadow with its own `.crawlie/slop-default.crawlie`).
/// Resolve each `--pack` reference, run its `check_rule` audits over the
/// crawled pages, and merge findings into the result like the hosted crawler.
fn apply_cli_packs(refs: &[String], result: &mut CrawlResult) -> Result<(), String> {
    use crawlie_core::types::{Category, Issue, RuleInfo, Severity};
    use crawlie_rules::{CheckSeverity, PageFacts};

    let sev = |s: CheckSeverity| match s {
        CheckSeverity::Error => Severity::Error,
        CheckSeverity::Warning => Severity::Warning,
        CheckSeverity::Notice => Severity::Notice,
    };
    let mut packs = Vec::new();
    for r in refs {
        packs.push(load_pack(Some(r))?);
    }
    let mut issues: Vec<Issue> = Vec::new();
    for page in result.pages.iter().filter(|p| p.status == 200) {
        let all_links: Vec<String> = page
            .internal_links
            .iter()
            .chain(page.external_links.iter())
            .cloned()
            .collect();
        let extractions: Vec<String> = page
            .extractions
            .iter()
            .filter(|e| !e.values.is_empty())
            .map(|e| e.name.clone())
            .collect();
        let path_owned = url::Url::parse(&page.url)
            .map(|u| u.path().to_string())
            .unwrap_or_else(|_| "/".into());
        let facts = PageFacts {
            url: &page.url,
            path: &path_owned,
            title: page.title.as_deref(),
            description: page.meta_description.as_deref(),
            h1: page.h1.first().map(String::as_str),
            text: page.text.as_deref(),
            canonical: page.canonical.as_deref(),
            lang: page.lang.as_deref(),
            word_count: page.word_count as f64,
            images_total: page.images_total as f64,
            images_missing_alt: page.images_missing_alt as f64,
            inlinks: page.inlinks as f64,
            schema_types: &page.schema_types,
            links: &all_links,
            extraction_names: &extractions,
        };
        for pack in &packs {
            for f in pack.check_page(&facts) {
                issues.push(Issue {
                    rule: format!("custom:{}", f.rule),
                    title: f.title,
                    category: Category::Custom,
                    severity: sev(f.severity),
                    url: f.url,
                    detail: Some(f.detail),
                });
            }
        }
    }
    let infos: Vec<RuleInfo> = packs
        .iter()
        .flat_map(|p| p.check_infos())
        .map(|c| RuleInfo {
            rule: format!("custom:{}", c.rule),
            title: c.title,
            category: Category::Custom,
            severity: sev(CheckSeverity::parse(c.severity).unwrap_or(CheckSeverity::Warning)),
            why: c.why,
            how_to_fix: c.how_to_fix,
            impact: c.impact,
        })
        .collect();
    crawlie_core::scoring::apply_custom_issues(result, issues, infos);
    Ok(())
}

fn load_pack(reference: Option<&str>) -> Result<crawlie_rules::RulePack, String> {
    let resolver = make_resolver();
    let reference = reference.unwrap_or("slop-default");
    resolver
        .resolve(reference)
        .map(|r| r.pack)
        .map_err(|e| e.to_string())
}

fn run_init() -> ExitCode {
    let dir = PathBuf::from(".crawlie");
    if let Err(e) = std::fs::create_dir_all(&dir) {
        eprintln!("crawlie: {e}");
        return ExitCode::from(2);
    }
    let dest = dir.join("slop-default.crawlie");
    if dest.exists() {
        eprintln!(
            "crawlie: {} already exists — leaving it untouched",
            dest.display()
        );
    } else if let Err(e) = std::fs::write(&dest, SLOP_DEFAULT_SRC) {
        eprintln!("crawlie: {e}");
        return ExitCode::from(2);
    } else {
        eprintln!("  created {}", dest.display());
    }
    eprintln!(
        "\nrepo packs live in .crawlie/ and override the built-ins. Edit them, commit them,\n\
         and run:  crawlie slop <url>            (uses .crawlie/slop-default.crawlie)\n\
         in CI:    crawlie slop <url> --fail-on-score 8"
    );
    ExitCode::SUCCESS
}

fn run_pack(a: PackArgs) -> ExitCode {
    match a.cmd {
        PackCmd::List => {
            let resolver = make_resolver();
            let entries = resolver.available();
            if entries.is_empty() {
                println!("no packs found");
            }
            for e in entries {
                println!("  {:<20} {}", e.name, e.origin.label());
            }
            ExitCode::SUCCESS
        }
        PackCmd::Which { name } => match make_resolver().resolve(&name) {
            Ok(r) => {
                println!("{}", r.origin.label());
                ExitCode::SUCCESS
            }
            Err(e) => {
                eprintln!("crawlie: {e}");
                ExitCode::from(1)
            }
        },
        PackCmd::Add { path, global, name } => {
            let src = match std::fs::read_to_string(&path) {
                Ok(s) => s,
                Err(e) => {
                    eprintln!("crawlie: {path}: {e}");
                    return ExitCode::from(2);
                }
            };
            let stem = name.unwrap_or_else(|| {
                std::path::Path::new(&path)
                    .file_stem()
                    .and_then(|s| s.to_str())
                    .unwrap_or("pack")
                    .to_string()
            });
            // Validate before installing — never install a broken pack.
            if let Err(e) = crawlie_rules::load(&stem, &src) {
                eprintln!("crawlie: {path}:{e}");
                return ExitCode::from(2);
            }
            let dir = if global {
                global_packs_dir()
            } else {
                find_repo_crawlie_dir().unwrap_or_else(|| PathBuf::from(".crawlie"))
            };
            if let Err(e) = std::fs::create_dir_all(&dir) {
                eprintln!("crawlie: {e}");
                return ExitCode::from(2);
            }
            let dest = dir.join(format!("{stem}.crawlie"));
            if let Err(e) = std::fs::write(&dest, src) {
                eprintln!("crawlie: {e}");
                return ExitCode::from(2);
            }
            eprintln!("  installed `{stem}` → {}", dest.display());
            ExitCode::SUCCESS
        }
        PackCmd::New { name, global } => {
            let dir = if global {
                global_packs_dir()
            } else {
                find_repo_crawlie_dir().unwrap_or_else(|| PathBuf::from(".crawlie"))
            };
            if let Err(e) = std::fs::create_dir_all(&dir) {
                eprintln!("crawlie: {e}");
                return ExitCode::from(2);
            }
            let dest = dir.join(format!("{name}.crawlie"));
            if dest.exists() {
                eprintln!("crawlie: {} already exists", dest.display());
                return ExitCode::from(1);
            }
            let template = format!(
                "# {name}.crawlie — edit these rules to match your voice.\n\n\
                 phrase_rule(\"banned-terms\", weight = 5, phrases = [\n\
                 \x20   \"disrupt\", \"revolutionary\", \"synergy\",\n\
                 ])\n\n\
                 metric_rule(\"too-uniform\", weight = 3,\n\
                 \x20   metric = sentence_variance(), when = below(12))\n"
            );
            if let Err(e) = std::fs::write(&dest, template) {
                eprintln!("crawlie: {e}");
                return ExitCode::from(2);
            }
            eprintln!("  created {}", dest.display());
            ExitCode::SUCCESS
        }
        PackCmd::Remove { name, global } => {
            let dir = if global {
                global_packs_dir()
            } else {
                match find_repo_crawlie_dir() {
                    Some(d) => d,
                    None => {
                        eprintln!("crawlie: no repo .crawlie/ directory found");
                        return ExitCode::from(1);
                    }
                }
            };
            let target = dir.join(format!("{name}.crawlie"));
            match std::fs::remove_file(&target) {
                Ok(_) => {
                    eprintln!("  removed {}", target.display());
                    ExitCode::SUCCESS
                }
                Err(e) => {
                    eprintln!("crawlie: {}: {e}", target.display());
                    ExitCode::from(1)
                }
            }
        }
    }
}

fn print_ledger_pretty(label: &str, ledger: &Ledger) {
    println!("\n{label}  ·  slop score {:.1}", ledger.score);
    if ledger.hits.is_empty() {
        println!("  clean — no rules fired");
        return;
    }
    for hit in &ledger.hits {
        println!("  +{:<4.1} {}", hit.points, hit.rule);
        for ev in &hit.evidence {
            println!("        {ev}");
        }
    }
}

async fn run_slop(a: SlopArgs) -> ExitCode {
    let pack = match load_pack(a.pack.as_deref()) {
        Ok(p) => p,
        Err(e) => {
            eprintln!("crawlie: {e}");
            return ExitCode::from(2);
        }
    };

    // ---- text modes: --file / --stdin ----
    if a.stdin || a.file.is_some() {
        let text = if a.stdin {
            let mut s = String::new();
            if std::io::stdin().read_to_string(&mut s).is_err() {
                eprintln!("crawlie: could not read stdin");
                return ExitCode::from(2);
            }
            s
        } else {
            match std::fs::read_to_string(a.file.as_deref().unwrap()) {
                Ok(s) => s,
                Err(e) => {
                    eprintln!("crawlie: {e}");
                    return ExitCode::from(2);
                }
            }
        };
        let ledger = pack.evaluate(&text);
        match a.format {
            Format::Json => println!("{}", serde_json::to_string_pretty(&ledger).unwrap()),
            _ => print_ledger_pretty("(input)", &ledger),
        }
        return slop_exit(&[ledger.score], a.fail_on_score);
    }

    // ---- URL mode: crawl, then score each page's text ----
    let Some(url) = a.url.clone() else {
        eprintln!("crawlie: provide a URL, or use --file / --stdin");
        return ExitCode::from(2);
    };
    let config = CrawlConfig {
        mode: CrawlMode::Site,
        max_pages: a.max_pages,
        ..CrawlConfig::new(&url)
    };
    let quiet = a.quiet;
    let on_event = move |evt: crawlie_core::CrawlEvent| {
        if quiet {
            return;
        }
        if let crawlie_core::CrawlEvent::Progress {
            crawled,
            queued,
            current,
            ..
        } = evt
        {
            eprint!(
                "\r\x1b[2K  crawled {crawled} · queued {queued} · {}",
                truncate(&current, 56)
            );
            let _ = std::io::stderr().flush();
        }
    };
    let result = match crawl(config, on_event, CancelToken::new()).await {
        Ok(r) => r,
        Err(e) => {
            eprintln!("\rcrawlie: {e}");
            return ExitCode::from(2);
        }
    };
    if !quiet {
        eprintln!("\r\x1b[2K  done · {} pages", result.summary.total_pages);
    }

    // Evaluate every page that has body text, score-descending.
    let mut scored: Vec<(String, Ledger)> = result
        .pages
        .iter()
        .filter_map(|p| p.text.as_ref().map(|t| (p.url.clone(), pack.evaluate(t))))
        .collect();
    scored.sort_by(|a, b| {
        b.1.score
            .partial_cmp(&a.1.score)
            .unwrap_or(std::cmp::Ordering::Equal)
    });

    let scores: Vec<f64> = scored.iter().map(|(_, l)| l.score).collect();

    match a.format {
        Format::Json => {
            let arr: Vec<_> = scored
                .iter()
                .map(|(u, l)| serde_json::json!({"url": u, "score": l.score, "hits": l.hits}))
                .collect();
            println!("{}", serde_json::to_string_pretty(&arr).unwrap());
        }
        _ => {
            let avg = if scores.is_empty() {
                0.0
            } else {
                scores.iter().sum::<f64>() / scores.len() as f64
            };
            println!(
                "\nslop report · pack `{}` · {} pages · avg {:.1} · worst {:.1}",
                scored
                    .first()
                    .map(|(_, l)| l.pack.as_str())
                    .unwrap_or("slop-default"),
                scored.len(),
                avg,
                scores.first().copied().unwrap_or(0.0),
            );
            for (u, l) in scored.iter().take(20) {
                let rules: Vec<&str> = l.hits.iter().map(|h| h.rule.as_str()).collect();
                println!("  {:>5.1}  {}", l.score, truncate(u, 64));
                if !rules.is_empty() {
                    println!("         {}", rules.join(", "));
                }
            }
        }
    }
    slop_exit(&scores, a.fail_on_score)
}

/// Apply the `--fail-on-score` CI gate.
fn slop_exit(scores: &[f64], threshold: Option<f64>) -> ExitCode {
    match threshold {
        Some(t) if scores.iter().any(|&s| s >= t) => ExitCode::from(1),
        _ => ExitCode::SUCCESS,
    }
}

#[allow(clippy::too_many_arguments)]
async fn execute(
    config: CrawlConfig,
    format: Format,
    min: Option<u8>,
    output: Option<String>,
    save: bool,
    store: Option<String>,
    gates: Gates,
    quiet: bool,
    packs: &[String],
) -> ExitCode {
    let on_event = move |evt: crawlie_core::CrawlEvent| {
        if quiet {
            return;
        }
        if let crawlie_core::CrawlEvent::Progress {
            crawled,
            queued,
            current,
            ..
        } = evt
        {
            eprint!(
                "\r\x1b[2K  crawled {crawled} · queued {queued} · {}",
                truncate(&current, 56)
            );
            let _ = std::io::stderr().flush();
        }
    };

    // Streaming (out-of-core) mode spills pages to an on-disk store; the default
    // mode keeps them in memory.
    let mut result = if let Some(path) = store.as_deref() {
        match crawl_to_store(config, path, on_event, CancelToken::new()).await {
            Ok((r, _store)) => {
                if !quiet {
                    eprintln!(
                        "\r\x1b[2K  streamed {} pages → {path}",
                        r.summary.total_pages
                    );
                }
                r
            }
            Err(e) => {
                eprintln!("\rcrawlie: {e}");
                return ExitCode::from(2);
            }
        }
    } else {
        match crawl(config, on_event, CancelToken::new()).await {
            Ok(r) => r,
            Err(e) => {
                eprintln!("\rcrawlie: {e}");
                return ExitCode::from(2);
            }
        }
    };
    // Custom audit checks from attached rule packs (local parity with the
    // hosted crawler): findings merge into issues + scores like built-ins.
    if !packs.is_empty() {
        if store.is_some() {
            eprintln!("crawlie: --pack checks are skipped in --store mode (pages live on disk)");
        } else if let Err(e) = apply_cli_packs(packs, &mut result) {
            eprintln!("crawlie: {e}");
            return ExitCode::from(2);
        }
    }
    if !quiet {
        eprintln!(
            "\r\x1b[2K  done · {} pages · health {}/100 · GEO {}/100 · a11y {}/100 · agent {}/100 · {} ms",
            result.summary.total_pages,
            result.summary.health_score,
            result.summary.geo_score,
            result.summary.a11y_score,
            result.summary.agent_score,
            result.summary.duration_ms
        );
        if !result.config.extract.is_empty() {
            let names: Vec<&str> = result
                .config
                .extract
                .iter()
                .map(|e| e.name.as_str())
                .collect();
            let hit = result
                .pages
                .iter()
                .filter(|p| !p.extractions.is_empty())
                .count();
            eprintln!(
                "  extracted {} ({}) from {} pages · --format csv for the table",
                names.len(),
                names.join(", "),
                hit
            );
        }
    }

    if save {
        if store.is_some() {
            // In streaming mode the pages live in the --store database, not in
            // the in-memory result, so saving to history would store an empty
            // report. The .db is the artifact — inspect it with `crawlie store`.
            if !quiet {
                eprintln!("  note: --save ignored in --store mode; the crawl is in the database. Inspect it with `crawlie store <path>`.");
            }
        } else {
            match ReportStore::new(reports_dir()).save(&result) {
                Ok(meta) => {
                    if !quiet {
                        eprintln!("  saved report {}", meta.id)
                    }
                }
                Err(e) => eprintln!("  warning: could not save report: {e}"),
            }
        }
    }

    let rendered = render(&result, format, min);
    if let Err(code) = emit(rendered, output, quiet) {
        return code;
    }
    if let Some(path) = &gates.markdown_summary {
        if let Err(e) = std::fs::write(path, render_markdown(&result, min)) {
            eprintln!("crawlie: failed to write {path}: {e}");
            return ExitCode::from(2);
        }
    }

    let failures = gates.failures(&result);
    if failures.is_empty() {
        ExitCode::SUCCESS
    } else {
        if !quiet {
            eprintln!("  failed: {}", failures.join("; "));
        }
        ExitCode::from(1)
    }
}

fn sev_rank(s: Sev) -> u8 {
    match s {
        Sev::Error => 3,
        Sev::Warning => 2,
        Sev::Notice => 1,
    }
}

fn emit(rendered: String, output: Option<String>, quiet: bool) -> Result<(), ExitCode> {
    match output {
        Some(path) => {
            if let Err(e) = std::fs::write(&path, rendered) {
                eprintln!("crawlie: failed to write {path}: {e}");
                return Err(ExitCode::from(2));
            }
            if !quiet {
                eprintln!("  written to {path}");
            }
        }
        None => println!("{rendered}"),
    }
    Ok(())
}

fn render(r: &CrawlResult, format: Format, min: Option<u8>) -> String {
    match format {
        Format::Json => render_json(r, min),
        Format::Pretty => render_pretty(r, min),
        // With extractors, CSV is the extraction table (url + a column per
        // extractor); otherwise it's the issue list.
        Format::Csv if !r.config.extract.is_empty() => render_extract_csv(r),
        Format::Csv => render_csv(r, min),
        Format::Html => report_html::render(r),
        Format::Markdown => render_markdown(r, min),
        // PDF is handled by the async export path before render() is reached;
        // fall back to the HTML source here.
        Format::Pdf => report_html::render(r),
    }
}

/// One row per crawled page: `url` plus a column for each extractor (multiple
/// matches joined by ` | `).
fn render_extract_csv(r: &CrawlResult) -> String {
    let names: Vec<&str> = r.config.extract.iter().map(|e| e.name.as_str()).collect();
    let mut out = String::from("url");
    for n in &names {
        out.push(',');
        out.push_str(&csv(n));
    }
    out.push('\n');
    for p in r.pages.iter().filter(|p| p.status == 200) {
        out.push_str(&csv(&p.url));
        for n in &names {
            let v = p
                .extractions
                .iter()
                .find(|e| &e.name == n)
                .map(|e| e.values.join(" | "))
                .unwrap_or_default();
            out.push(',');
            out.push_str(&csv(&v));
        }
        out.push('\n');
    }
    out
}

fn filtered<'a>(r: &'a CrawlResult, min: Option<u8>) -> Vec<&'a crawlie_core::Issue> {
    r.issues
        .iter()
        .filter(|i| i.severity != Severity::Good)
        .filter(|i| min.map(|m| rank(i.severity) >= m).unwrap_or(true))
        .collect()
}

fn render_json(r: &CrawlResult, min: Option<u8>) -> String {
    if min.is_none() {
        return serde_json::to_string_pretty(r).unwrap_or_default();
    }
    let issues = filtered(r, min);
    let value = serde_json::json!({
        "config": r.config, "pages": r.pages, "issues": issues, "summary": r.summary,
        "robotsFound": r.robots_found, "sitemapUrls": r.sitemap_urls, "sitemapFound": r.sitemap_found, "startedAt": r.started_at,
        "agent": r.agent, "schemaVersion": r.schema_version,
    });
    serde_json::to_string_pretty(&value).unwrap_or_default()
}

/// One line on AI crawler access and agent features, for terminal output.
fn agent_line(a: &crawlie_core::agent::AgentReadiness) -> String {
    use crawlie_core::agent::{BotTier, EdgeAccess, RobotsAccess};
    let search: Vec<_> = a
        .bots
        .iter()
        .filter(|b| b.tier == BotTier::Retrieval)
        .collect();
    let allowed = search
        .iter()
        .filter(|b| b.robots == RobotsAccess::Allowed && b.edge != Some(EdgeAccess::Blocked))
        .count();
    let yn = |b: bool| if b { "yes" } else { "no" };
    format!(
        "AI search crawlers: {allowed}/{} allowed · markdown: {} · content signals: {}{}",
        search.len(),
        yn(a.markdown_for_agents),
        yn(a.content_signals),
        if a.probed { " · edge probed" } else { "" }
    )
}

/// A Markdown report: scores, top fixes and issues grouped by rule. Built for
/// pull-request comments and CI job summaries.
fn render_markdown(r: &CrawlResult, min: Option<u8>) -> String {
    use std::collections::BTreeMap;
    let s = &r.summary;
    let mut out = String::new();
    out.push_str(&format!("## crawlie · {}\n\n", r.config.url));
    out.push_str(
        "| Health | GEO | Accessibility | Agent readiness | Pages | Errors | Warnings |\n",
    );
    out.push_str("|---:|---:|---:|---:|---:|---:|---:|\n");
    out.push_str(&format!(
        "| {} | {} | {} | {} | {} | {} | {} |\n\n",
        s.health_score,
        s.geo_score,
        s.a11y_score,
        s.agent_score,
        s.total_pages,
        s.errors,
        s.warnings
    ));
    if let Some(a) = &r.agent {
        out.push_str(&format!("{}\n\n", agent_line(a)));
    }
    let fixes = top_fixes(&r.issues, 5);
    if !fixes.is_empty() {
        out.push_str("### Top fixes\n\n");
        for (n, f) in fixes.iter().enumerate() {
            out.push_str(&format!(
                "{}. **{}** ({})",
                n + 1,
                md_escape(&f.title),
                f.count
            ));
            if !f.how_to_fix.is_empty() {
                out.push_str(&format!(": {}", md_escape(&f.how_to_fix)));
            }
            out.push('\n');
        }
        out.push('\n');
    }
    let mut by_rule: BTreeMap<(u8, String), Vec<&crawlie_core::Issue>> = BTreeMap::new();
    for i in filtered(r, min) {
        by_rule
            .entry((3 - rank(i.severity), i.rule.clone()))
            .or_default()
            .push(i);
    }
    if !by_rule.is_empty() {
        out.push_str("### Issues\n\n");
        for ((_, rule), list) in &by_rule {
            let first = list[0];
            out.push_str(&format!(
                "<details><summary>{} · {} · {} ({})</summary>\n\n",
                first.severity.label(),
                md_escape(&first.title),
                rule,
                list.len()
            ));
            for i in list.iter().take(25) {
                match &i.detail {
                    Some(d) => out.push_str(&format!("- {} · {}\n", i.url, md_escape(d))),
                    None => out.push_str(&format!("- {}\n", i.url)),
                }
            }
            if list.len() > 25 {
                out.push_str(&format!("- …and {} more\n", list.len() - 25));
            }
            out.push_str("\n</details>\n\n");
        }
    }
    out.push_str("<sub>Generated by [crawlie](https://github.com/spronta/crawlie), the free, open-source SEO + GEO crawler.</sub>\n");
    out
}

fn md_escape(s: &str) -> String {
    s.replace('|', "\\|")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
}

fn render_csv(r: &CrawlResult, min: Option<u8>) -> String {
    let mut out = String::from("severity,category,rule,title,url,detail\n");
    for i in filtered(r, min) {
        out.push_str(&format!(
            "{},{},{},{},{},{}\n",
            i.severity.label(),
            i.category.label(),
            i.rule,
            csv(&i.title),
            csv(&i.url),
            csv(i.detail.as_deref().unwrap_or("")),
        ));
    }
    out
}

fn render_pretty(r: &CrawlResult, min: Option<u8>) -> String {
    use std::collections::BTreeMap;
    let s = &r.summary;
    let mut out = String::new();
    out.push_str(&format!("\n  crawlie · {}\n", r.config.url));
    out.push_str(&format!("  {}\n", "─".repeat(54)));
    out.push_str(&format!(
        "  Health {}/100   GEO {}/100   A11y {}/100   Agent {}/100\n",
        s.health_score, s.geo_score, s.a11y_score, s.agent_score
    ));
    out.push_str(&format!(
        "  {} pages · {} ms · {} indexable · {} duplicate\n",
        s.total_pages, s.duration_ms, s.indexable_pages, s.duplicate_pages
    ));
    out.push_str(&format!(
        "  {} errors · {} warnings · {} notices\n",
        s.errors, s.warnings, s.notices
    ));
    out.push_str(&format!(
        "  robots.txt: {} · sitemap: {} · llms.txt: {}\n",
        if r.robots_found { "found" } else { "none" },
        if r.sitemap_found {
            if r.sitemap_urls > 0 {
                format!("{} URLs", r.sitemap_urls)
            } else {
                "found".to_string()
            }
        } else {
            "none".to_string()
        },
        if r.llms_txt_found { "found" } else { "none" }
    ));
    if let Some(a) = &r.agent {
        out.push_str(&format!("  {}\n", agent_line(a)));
    }
    if let Some(from) = &r.seed_redirected_from {
        out.push_str(&format!(
            "  ↪ {from} redirects to its canonical host — audited {}\n",
            r.config.url
        ));
    }
    out.push('\n');

    // Prioritized action plan — the highest-impact fixes first.
    let fixes = top_fixes(&r.issues, 5);
    if !fixes.is_empty() {
        out.push_str("  Top fixes\n");
        for (n, f) in fixes.iter().enumerate() {
            out.push_str(&format!("    {}. {} ({})\n", n + 1, f.title, f.count));
            if !f.how_to_fix.is_empty() {
                out.push_str(&format!("       → {}\n", truncate(&f.how_to_fix, 86)));
            }
        }
        out.push('\n');
    }

    if !s.by_status.is_empty() {
        out.push_str("  Status codes\n");
        for (code, n) in &s.by_status {
            out.push_str(&format!("    {code:<6} {n}\n"));
        }
        out.push('\n');
    }

    let g = &r.link_graph;
    if !g.nodes.is_empty() {
        out.push_str("  Link graph\n");
        out.push_str(&format!(
            "    {} nodes · {} edges · {:.1} avg outlinks · max depth {}\n",
            g.nodes.len(),
            g.edges.len(),
            g.avg_outlinks,
            g.max_depth
        ));
        out.push_str(&format!(
            "    {} orphans · {} dead ends · {} reciprocal pairs\n",
            g.orphans, g.dead_ends, g.reciprocal_pairs
        ));
        let auth: Vec<_> = g
            .top_authorities
            .iter()
            .filter_map(|&i| g.nodes.get(i as usize))
            .take(3)
            .collect();
        if !auth.is_empty() {
            out.push_str("    Top authority\n");
            for node in auth {
                out.push_str(&format!(
                    "      {:>3.0}  {}\n",
                    node.link_score,
                    truncate(&node.url, 58)
                ));
            }
        }
        out.push('\n');
    }

    let issues = filtered(r, min);
    let mut by_rule: BTreeMap<&str, (Severity, &str, usize)> = BTreeMap::new();
    for i in &issues {
        let e = by_rule.entry(&i.rule).or_insert((i.severity, &i.title, 0));
        e.2 += 1;
    }
    let mut rows: Vec<_> = by_rule.into_iter().collect();
    rows.sort_by(|a, b| rank(b.1 .0).cmp(&rank(a.1 .0)).then(b.1 .2.cmp(&a.1 .2)));
    if rows.is_empty() {
        out.push_str("  No issues found 🎉\n");
    } else {
        out.push_str("  Issues\n");
        for (_, (sev, title, count)) in rows {
            out.push_str(&format!(
                "    [{}] {:<30} {}\n",
                sev.label().chars().next().unwrap(),
                title,
                count
            ));
        }
        out.push_str("\n  Run `crawlie explain <rule>` to learn why any issue matters.\n");
    }
    out.push('\n');
    out
}

fn explain(rule: Option<String>) -> ExitCode {
    match rule {
        None => {
            println!("\n  crawlie knowledge base — {} rules\n", all_rules().len());
            let mut rules = all_rules();
            rules.sort_by(|a, b| a.category.label().cmp(b.category.label()));
            let mut cat = "";
            for info in &rules {
                if info.category.label() != cat {
                    cat = info.category.label();
                    println!("  {cat}");
                }
                println!(
                    "    {:<26} [{}] {}",
                    info.rule,
                    info.severity.label().chars().next().unwrap(),
                    info.title
                );
            }
            println!("\n  Run `crawlie explain <rule>` for the full guidance.\n");
            ExitCode::SUCCESS
        }
        Some(rule) => match rule_info(&rule) {
            Some(i) => {
                println!(
                    "\n  {}  [{}]  ·  {}\n",
                    i.title,
                    i.severity.label(),
                    i.category.label()
                );
                println!("  WHY IT MATTERS\n  {}\n", wrap(&i.why));
                println!("  HOW TO FIX\n  {}\n", wrap(&i.how_to_fix));
                println!("  IF IGNORED\n  {}\n", wrap(&i.impact));
                ExitCode::SUCCESS
            }
            None => {
                eprintln!(
                    "crawlie: unknown rule '{rule}'. Run `crawlie explain` to list all rules."
                );
                ExitCode::from(2)
            }
        },
    }
}

fn list_reports() -> ExitCode {
    let reports = ReportStore::new(reports_dir()).list();
    if reports.is_empty() {
        println!("\n  No saved reports yet. Run `crawlie crawl <url> --save`.\n");
        return ExitCode::SUCCESS;
    }
    println!("\n  Saved reports\n");
    println!(
        "  {:<20} {:>6} {:>7} {:>5} {:>5}  {:<34} URL",
        "DATE", "PAGES", "HEALTH", "GEO", "A11Y", "ID"
    );
    for m in reports {
        println!(
            "  {:<20} {:>6} {:>6}/100 {:>3}/100 {:>3}/100  {:<34} {}",
            crawlie_core::timefmt::format_utc(m.created_at),
            m.total_pages,
            m.health_score,
            m.geo_score,
            m.a11y_score,
            m.id,
            m.url
        );
    }
    println!(
        "\n  Print one with `crawlie report <id>` · delete with `crawlie report <id> --delete`.\n"
    );
    ExitCode::SUCCESS
}

fn analyze_gsc(a: GscArgs) -> ExitCode {
    let text = match std::fs::read_to_string(&a.file) {
        Ok(t) => t,
        Err(e) => {
            eprintln!("crawlie: could not read '{}': {e}", a.file);
            return ExitCode::from(2);
        }
    };
    let Some(report) = ReportStore::new(reports_dir()).load(&a.report) else {
        eprintln!("crawlie: report '{}' not found.", a.report);
        return ExitCode::from(2);
    };
    let rows = crawlie_core::gsc::parse_csv(&text);
    if rows.is_empty() {
        eprintln!("crawlie: no rows parsed — is this a GSC Performance→Pages export?");
        return ExitCode::from(2);
    }
    let g = crawlie_core::gsc::analyze(&rows, &report.pages);
    if a.json {
        println!("{}", serde_json::to_string_pretty(&g).unwrap_or_default());
        return ExitCode::SUCCESS;
    }
    println!(
        "\n  {} GSC rows × {} crawled pages\n",
        g.gsc_rows, g.crawled_pages
    );
    let section = |title: &str, rows: &[(String, u64)], unit: &str| {
        if rows.is_empty() {
            return;
        }
        println!("  {title}:");
        for (u, n) in rows.iter().take(15) {
            println!("    {n:>7} {unit}  {u}");
        }
        println!();
    };
    if !g.traffic_to_error.is_empty() {
        println!("  Search traffic landing on error pages:");
        for (u, n, s) in g.traffic_to_error.iter().take(15) {
            println!("    {n:>7} clicks  [{s}]  {u}");
        }
        println!();
    }
    section(
        "Search traffic landing on NOINDEXED pages",
        &g.traffic_to_noindex,
        "clicks",
    );
    section(
        "Search traffic landing on redirecting URLs",
        &g.traffic_to_redirect,
        "clicks",
    );
    section(
        "Search traffic landing on canonicalised pages",
        &g.traffic_to_canonicalized,
        "clicks",
    );
    section(
        "GSC orphans (Google shows these, the crawl never found them)",
        &g.gsc_orphans,
        "impr.",
    );
    if !g.zero_impressions.is_empty() {
        println!("  Indexable pages with zero impressions:");
        for u in g.zero_impressions.iter().take(15) {
            println!("    {u}");
        }
        println!();
    }
    ExitCode::SUCCESS
}

fn analyze_logs(a: LogsArgs) -> ExitCode {
    use std::io::BufRead;
    let file = match std::fs::File::open(&a.file) {
        Ok(f) => f,
        Err(e) => {
            eprintln!("crawlie: could not open '{}': {e}", a.file);
            return ExitCode::from(2);
        }
    };
    // Crawl paths from the saved report, when given.
    let crawl_paths: Option<std::collections::HashSet<String>> = match &a.report {
        Some(id) => match ReportStore::new(reports_dir()).load(id) {
            Some(r) => Some(
                r.pages
                    .iter()
                    .map(|p| {
                        // scheme://host/path → /path, query dropped (log paths
                        // are grouped the same way).
                        let path = p
                            .url
                            .splitn(4, '/')
                            .nth(3)
                            .map(|rest| format!("/{rest}"))
                            .unwrap_or_else(|| "/".into());
                        path.split('?').next().unwrap_or("/").to_string()
                    })
                    .collect(),
            ),
            None => {
                eprintln!("crawlie: report '{id}' not found.");
                return ExitCode::from(2);
            }
        },
        None => None,
    };

    let lines = std::io::BufReader::new(file).lines().map_while(Result::ok);
    let analysis = crawlie_core::logs::analyze(lines, crawl_paths.as_ref());

    if a.json {
        println!(
            "{}",
            serde_json::to_string_pretty(&analysis).unwrap_or_default()
        );
        return ExitCode::SUCCESS;
    }

    println!(
        "\n  {} lines · {} parsed · {} bot hits\n",
        analysis.total_lines, analysis.parsed_lines, analysis.bot_hits
    );
    if !analysis.by_bot.is_empty() {
        println!("  Bot traffic:");
        for (bot, n) in &analysis.by_bot {
            println!("    {bot:<16} {n}");
        }
        println!();
    }
    if !analysis.bot_status.is_empty() {
        let statuses: Vec<String> = analysis
            .bot_status
            .iter()
            .map(|(k, v)| format!("{k}: {v}"))
            .collect();
        println!("  Bot responses: {}\n", statuses.join(" · "));
    }
    if !analysis.top_paths.is_empty() {
        println!("  Most-crawled paths:");
        for (p, n) in analysis.top_paths.iter().take(15) {
            println!("    {n:>6}  {p}");
        }
        println!();
    }
    if !analysis.bot_errors.is_empty() {
        println!("  Bots hitting errors:");
        for (p, s, n) in analysis.bot_errors.iter().take(15) {
            println!("    {s}  ×{n:<5} {p}");
        }
        println!();
    }
    if a.report.is_some() {
        if analysis.orphans.is_empty() {
            println!("  Log-file orphans: none — every bot-hit path is in the crawl.");
        } else {
            println!("  Log-file orphans (bots hit these, the crawl didn't find them):");
            for p in analysis.orphans.iter().take(15) {
                println!("    {p}");
            }
        }
        if !analysis.never_crawled_by_bots.is_empty() {
            println!("\n  Crawled pages bots never visited in this log:");
            for p in analysis.never_crawled_by_bots.iter().take(15) {
                println!("    {p}");
            }
        }
        println!();
    }
    ExitCode::SUCCESS
}

/// Render the HTML report in headless Chrome and print it to PDF.
async fn export_pdf(result: &CrawlResult, output: Option<&str>, id: &str) -> ExitCode {
    let html = report_html::render(result);
    let tmp = std::env::temp_dir().join(format!("crawlie-report-{id}.html"));
    if let Err(e) = std::fs::write(&tmp, html) {
        eprintln!("crawlie: could not write temp report: {e}");
        return ExitCode::from(2);
    }
    let renderer = match crawlie_core::render::Renderer::launch(None, 60).await {
        Ok(r) => r,
        Err(e) => {
            eprintln!("crawlie: {e}");
            return ExitCode::from(2);
        }
    };
    let url = match url::Url::from_file_path(&tmp) {
        Ok(u) => u,
        Err(_) => {
            eprintln!("crawlie: bad temp path");
            return ExitCode::from(2);
        }
    };
    match renderer.pdf(&url).await {
        Ok(bytes) => {
            let out = output
                .map(|o| o.to_string())
                .unwrap_or_else(|| format!("crawlie-report-{id}.pdf"));
            let _ = std::fs::remove_file(&tmp);
            match std::fs::write(&out, bytes) {
                Ok(()) => {
                    println!("  written to {out}");
                    ExitCode::SUCCESS
                }
                Err(e) => {
                    eprintln!("crawlie: could not write '{out}': {e}");
                    ExitCode::from(2)
                }
            }
        }
        Err(e) => {
            let _ = std::fs::remove_file(&tmp);
            eprintln!("crawlie: {e}");
            ExitCode::from(2)
        }
    }
}

async fn show_report(a: ReportArgs) -> ExitCode {
    let store = ReportStore::new(reports_dir());
    if a.delete {
        return match store.delete(&a.id) {
            Ok(()) => {
                println!("  deleted report {}", a.id);
                ExitCode::SUCCESS
            }
            Err(e) => {
                eprintln!("crawlie: could not delete '{}': {e}", a.id);
                ExitCode::from(2)
            }
        };
    }
    match store.load(&a.id) {
        Some(result) => {
            if matches!(a.format, Format::Pdf) {
                return export_pdf(&result, a.output.as_deref(), &a.id).await;
            }
            let rendered = render(&result, a.format, None);
            emit(rendered, a.output, false)
                .err()
                .unwrap_or(ExitCode::SUCCESS)
        }
        None => {
            eprintln!("crawlie: report '{}' not found.", a.id);
            ExitCode::from(2)
        }
    }
}

fn show_store(a: StoreArgs) -> ExitCode {
    let store = match PageStore::open(&a.db) {
        Ok(s) => s,
        Err(e) => {
            eprintln!("crawlie: can't open '{}': {e}", a.db);
            return ExitCode::from(2);
        }
    };
    // Pretty/CSV render from issues + summary only; JSON/HTML need the pages.
    let need_pages = matches!(a.format, Format::Json | Format::Html);
    let result = match store.to_result(need_pages) {
        Ok(Some(r)) => r,
        Ok(None) => {
            eprintln!(
                "crawlie: '{}' isn't a finalized crawl store (no metadata). Was the crawl interrupted?",
                a.db
            );
            return ExitCode::from(2);
        }
        Err(e) => {
            eprintln!("crawlie: {e}");
            return ExitCode::from(2);
        }
    };
    let min = a.severity.map(sev_rank);
    let rendered = render(&result, a.format, min);
    emit(rendered, a.output, false)
        .err()
        .unwrap_or(ExitCode::SUCCESS)
}

fn diff_reports(a: DiffArgs) -> ExitCode {
    let store = ReportStore::new(reports_dir());
    let diff = match store.diff(&a.old, &a.new) {
        Ok(Some(d)) => d,
        Ok(None) => {
            eprintln!(
                "crawlie: one or both reports not found ('{}', '{}'). Run `crawlie reports`.",
                a.old, a.new
            );
            return ExitCode::from(2);
        }
        Err(e) => {
            eprintln!("crawlie: {e}");
            return ExitCode::from(2);
        }
    };
    match a.format {
        Format::Json => {
            println!(
                "{}",
                serde_json::to_string_pretty(&diff).unwrap_or_default()
            );
        }
        _ => print_diff_pretty(&diff),
    }
    ExitCode::SUCCESS
}

fn signed(n: i16) -> String {
    if n > 0 {
        format!("+{n}")
    } else {
        n.to_string()
    }
}

fn print_diff_pretty(d: &crawlie_core::CrawlDiff) {
    println!("\n  crawlie diff");
    println!("  {}", "─".repeat(54));
    println!(
        "  {}  →  {}",
        crawlie_core::timefmt::format_utc(d.old_created_at),
        crawlie_core::timefmt::format_utc(d.new_created_at)
    );
    println!(
        "  Health {} → {} ({})    GEO {} → {} ({})    A11y {} → {} ({})",
        d.health_before,
        d.health_after,
        signed(d.health_delta),
        d.geo_before,
        d.geo_after,
        signed(d.geo_delta),
        d.a11y_before,
        d.a11y_after,
        signed(d.a11y_delta),
    );
    println!(
        "  Pages {} → {}   (+{} new, -{} gone)",
        d.pages_before,
        d.pages_after,
        d.pages_added.len(),
        d.pages_removed.len(),
    );

    let total = |v: &[crawlie_core::IssueDelta]| v.iter().map(|d| d.count).sum::<usize>();
    println!(
        "\n  Resolved: {} issues across {} rules",
        total(&d.resolved_issues),
        d.resolved_issues.len()
    );
    for delta in d.resolved_issues.iter().take(10) {
        println!("    ✓ {:<30} {}", delta.title, delta.count);
    }
    println!(
        "\n  New: {} issues across {} rules",
        total(&d.new_issues),
        d.new_issues.len()
    );
    for delta in d.new_issues.iter().take(10) {
        println!(
            "    [{}] {:<28} {}",
            delta.severity.label().chars().next().unwrap(),
            delta.title,
            delta.count
        );
    }

    if !d.pages_added.is_empty() {
        println!("\n  New pages");
        for u in d.pages_added.iter().take(10) {
            println!("    + {}", truncate(u, 70));
        }
        if d.pages_added.len() > 10 {
            println!("    … and {} more", d.pages_added.len() - 10);
        }
    }
    println!();
}

/// Parse a `NAME=SELECTOR` (or `NAME=PATTERN` for regex) extractor spec. For CSS,
/// a trailing `@attr` reads that attribute instead of the element text. Splits on
/// the first `=`, so selectors/patterns may contain `=` freely.
fn parse_extractor(spec: &str, is_regex: bool) -> Result<Extractor, String> {
    let (name, rest) = spec.split_once('=').ok_or_else(|| {
        format!("extractor '{spec}' must be NAME=VALUE — e.g. price=.product-price")
    })?;
    let name = name.trim();
    let rest = rest.trim();
    if name.is_empty() || rest.is_empty() {
        return Err(format!("extractor '{spec}' needs both a name and a value"));
    }
    if is_regex {
        Ok(Extractor {
            name: name.to_string(),
            css: None,
            attr: None,
            regex: Some(rest.to_string()),
        })
    } else {
        let (sel, attr) = split_attr(rest);
        Ok(Extractor {
            name: name.to_string(),
            css: Some(sel.trim().to_string()),
            attr,
            regex: None,
        })
    }
}

/// Peel a trailing `@attr` off a CSS selector. Only treats it as an attribute
/// when `attr` looks like an attribute name, so selectors containing `@` in a
/// value (e.g. `a[href*="@"]`) aren't mangled.
fn split_attr(sel: &str) -> (&str, Option<String>) {
    if let Some(idx) = sel.rfind('@') {
        let attr = &sel[idx + 1..];
        if !attr.is_empty()
            && attr
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
        {
            return (&sel[..idx], Some(attr.to_string()));
        }
    }
    (sel, None)
}

fn csv(s: &str) -> String {
    if s.contains(',') || s.contains('"') || s.contains('\n') {
        format!("\"{}\"", s.replace('"', "\"\""))
    } else {
        s.to_string()
    }
}

fn truncate(s: &str, max: usize) -> String {
    if s.chars().count() <= max {
        s.to_string()
    } else {
        format!("{}…", s.chars().take(max).collect::<String>())
    }
}

fn wrap(s: &str) -> String {
    // simple 76-col wrap with 2-space hanging indent
    let mut out = String::new();
    let mut len = 0;
    for word in s.split_whitespace() {
        if len + word.len() + 1 > 76 {
            out.push_str("\n  ");
            len = 0;
        } else if len > 0 {
            out.push(' ');
            len += 1;
        }
        out.push_str(word);
        len += word.len();
    }
    out
}
