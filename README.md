<div align="center">

<a href="https://www.spronta.com/crawlie/?utm_source=github&utm_medium=readme&utm_campaign=crawlie-mac"><img src="docs/crawlie-banner.webp" width="100%" alt="Crawlie for Mac. See every page of your website, and what to fix. Download it or learn more."></a>

# crawlie

**The fast, free, open-source SEO, GEO and agent-readiness crawler — built for humans and agents.**

Crawl any site for broken links, redirects, missing metadata, AI-search gaps and blocked AI crawlers: 150+ checks, each with plain-English guidance on the fix. Runs entirely on your machine with no account, ships a CLI, an MCP server, a desktop app and a GitHub Action, and costs nothing.

[![npm](https://img.shields.io/npm/v/crawlie?color=cb3837&logo=npm&label=crawlie)](https://www.npmjs.com/package/crawlie)
[![CI](https://github.com/spronta/crawlie/actions/workflows/ci.yml/badge.svg)](https://github.com/spronta/crawlie/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

<p>
  <a href="#setup">Setup</a> ·
  <a href="#how-to-use-cli">CLI</a> ·
  <a href="#use-with-agents-mcp">MCP &amp; agents</a> ·
   <a href="https://crawlie.dev/changelog" target="_blank">Changelog</a> ·
  <a href="#use-cases">Use cases</a> ·
  <a href="#why-i-built-this">Why I built this</a> ·
  <a href="#desktop-app">Desktop app</a> ·
  <a href="#what-it-checks">Checks</a> ·
  <a href="#how-it-compares">Compare</a> ·
  <a href="#architecture">Architecture</a>
</p>

*[Quickstart and CLI guide →](#setup)*

[💡Share feedback & suggestions here](https://github.com/spronta/crawlie/discussions/2)

</div>

<a href="https://www.youtube.com/watch?v=uPF7E-sLt7s"><img src="docs/crawlie-film.webp" width="100%" alt="Watch the Crawlie film on YouTube, 42 seconds"></a>

### Built by Spronta

Crawlie tells you what's wrong with your site. **[Spronta](https://www.spronta.com/?utm_source=github&utm_medium=readme&utm_campaign=crawlie-to-spronta&utm_content=repo-intro) lets your AI agent fix it.** Connect ChatGPT, Claude, Cursor or Codex, ask for the change in chat, check it in a private preview and publish when you're ready. Host with Spronta or keep your own hosting. It also keeps watch after you ship, with site audits, Search Console and Bing data, AI visibility tracking, and analytics that show AI agent visits separately from human ones.

[**Start free with Spronta →**](https://www.spronta.com/?utm_source=github&utm_medium=readme&utm_campaign=crawlie-to-spronta&utm_content=repo-intro-cta) The Hobby plan is free.

Crawlie doesn't need Spronta, now or ever. It's MIT licensed and runs entirely on your machine with no account.

---

## Setup

**The easy way — npm** (installs the `crawlie` CLI and the `crawlie-mcp` server):

```bash
npm i -g crawlie
```

**The Mac app**: [download Crawlie.dmg](https://github.com/spronta/crawlie/releases/latest/download/Crawlie.dmg), signed and notarized. It works on Apple and Intel Macs with macOS 13.3 or newer.

**From source** — needs [Rust](https://rustup.rs) (engine/CLI/MCP) and, for the desktop app, [pnpm](https://pnpm.io) + Node:

```bash
git clone https://github.com/spronta/crawlie
cd crawlie
cargo build --release
# → target/release/crawlie  and  target/release/crawlie-mcp

# or install onto your PATH:
cargo install --path crates/crawlie-cli      # installs `crawlie`
cargo install --path crates/crawlie-mcp      # installs `crawlie-mcp`
```

> **How it ships:** the **CLI + MCP** come *only* through npm — the right native binary installs automatically as a platform package (nothing to download or unblock). The **desktop app** is the only direct download: a signed, notarized `.dmg` on [Releases](https://github.com/spronta/crawlie/releases).

---

## How to use (CLI)

```bash
# Crawl a whole site (respects robots.txt, seeds from sitemap.xml)
crawlie crawl https://example.com

# Audit a single page, or a specific set of pages
crawlie audit https://example.com/pricing
crawlie audit https://example.com/a https://example.com/b

# Which AI crawlers can reach this page, and what do they see?
crawlie agent https://example.com --probe-bots

# Save a shareable, self-contained HTML report
crawlie crawl https://example.com --format html -o report.html

# Clean JSON on stdout (perfect for piping / scripting / agents)
crawlie crawl https://example.com | jq .summary

# Learn why any finding matters and how to fix it
crawlie explain agent-ai-search-bot-blocked
```

**Output formats:** `pretty` (the default in a terminal), `json` (the default when piped or written to a file), `markdown` (for PR comments and CI summaries), `csv` (issues), `html` (shareable file), `pdf`.

**Common flags:**

| Flag | What it does |
|---|---|
| `--max-pages <n>` | Cap pages fetched (default 500) |
| `--max-depth <n>` | Max click depth from the seed |
| `--concurrency <n>` | Parallel requests (default 16) |
| `--include <glob>` / `--exclude <glob>` | Scope the crawl by URL pattern |
| `--strict-scope` / `--allow-host <host>` | Never send a request outside the start host (or the listed hosts): every redirect hop, robots.txt, sitemap and link check is checked before it is sent |
| `--max-redirects <n>` | Redirect hops followed per page (default 10) |
| `--delay <ms>` / `--no-auto-throttle` | Pace requests; crawlie backs off on 429/503 and honours `Retry-After` and `Crawl-delay` by default |
| `--probe-bots` | Also request the start page with AI crawler user-agents to catch WAF blocks |
| `--no-robots` / `--no-sitemap` / `--no-external-checks` | Turn off robots.txt, sitemap seeding, external link checks |
| `--disable-rule <id>` / `--rule-severity <id>=<sev>` | Tune rules for this site |
| `--severity error\|warning\|notice` | Only output findings at/above a level |
| `--save` | Save to local report history (`crawlie reports`, `crawlie report <id>`) |
| `--fail-on error\|warning` | Non-zero exit code for CI gating |
| `--min-health` / `--min-geo` / `--min-a11y` / `--min-agent <n>` | Fail when a score drops below a threshold |
| `--markdown-summary <path>` | Also write a Markdown report, whatever `--format` is |

Every crawl returns four scores, each reported separately so one kind of problem never hides another: **Health** (technical SEO), **GEO** (can AI search quote your pages), **Accessibility** (WCAG conformance) and **Agent readiness** (can AI crawlers and agents reach and use the site).

### Project config: `crawlie.toml`

Put a `crawlie.toml` in your repo and `crawlie crawl` picks it up from the current directory or any parent. Flags override it.

```toml
url = "https://example.com"

[crawl]
max_pages = 2000
strict_scope = true
allowed_hosts = ["example.com", "*.example.com"]
exclude_paths = ["/search"]

[rules]
disable = ["geo-no-llms-txt"]
severity = { "thin-content" = "error" }

[ci]
fail_on = "error"
min_health = 80
min_agent = 50
```

### In CI: the GitHub Action

```yaml
- uses: spronta/crawlie@v1.0.1
  with:
    url: https://staging.example.com
    fail-on: error
    min-agent: 50
```

The action runs crawlie through `npx`, writes the Markdown report to the job summary, and exposes `report` (Markdown) and `json` outputs you can post as a PR comment.

---

## Use with agents (MCP)

crawlie ships a [Model Context Protocol](https://modelcontextprotocol.io) server so an LLM agent can run a full audit and act on it — no human in the loop. This is the part most SEO tools don't have.

### Connect it

After `npm i -g crawlie`, `crawlie-mcp` is on your `PATH`. For **Claude Desktop**, edit `claude_desktop_config.json`:

```jsonc
{
  "mcpServers": {
    "crawlie": {
      "command": "crawlie-mcp"
    }
  }
}
```

For **Claude Code**:

```bash
claude mcp add crawlie crawlie-mcp
```

(If you built from source instead, use the absolute path to `target/release/crawlie-mcp`.)

(Any MCP-compatible client works — Cursor, Cline, your own agent. It speaks JSON-RPC over stdio.)

### One-step install: the Claude Code plugin

The fastest path. The [`crawlie` plugin](.claude-plugin/plugin.json) bundles the MCP server **and** a set of skills (audit playbooks) in a single install — the MCP server auto-runs via `npx`, so you don't even pre-install the binary:

```bash
# add this repo as a marketplace, then install the plugin
claude plugin marketplace add spronta/crawlie
claude plugin install crawlie@spronta
```

### Skills (works with *any* agent, even without the MCP)

The [`skills/`](skills/) folder holds standalone [Agent Skills](https://agentskills.io) that teach an agent how to run real audits — full-site SEO + GEO, broken-link fixes, pre-launch gates, and AI-search readiness. Each is **self-contained**: it needs neither this repo nor a pre-installed crawlie. Missing the binary? The skill runs it on demand via `npx -y -p crawlie …` (the install *is* the run), and automatically uses the MCP tools when they're present. See [skills/README.md](skills/README.md).

### Tools exposed

| Tool | Purpose |
|---|---|
| `crawl_site` | Crawl + audit a whole site (SEO + GEO), returns scores, issues, per-page data |
| `audit_url` | Audit a single page |
| `audit_urls` | Audit an explicit list of pages |
| `agent_readiness` | AI crawler access, Markdown for Agents, Content Signals and agent discovery files for one page |
| `top_fixes` / `geo_gaps` / `affected_urls` / `link_graph` | Slice a saved report without re-crawling |
| `diff_reports` | What changed between two crawls |
| `explain_issue` | Why a rule matters + how to fix it |
| `list_rules` | The full catalogue of checks |
| `list_reports` / `get_report` | Read saved crawl history |

### Example agent prompts

> *"Crawl crawlie.dev, then give me the top 5 fixes that would most improve my GEO score, with the exact change for each."*

> *"Audit these three landing pages and tell me which is least ready to be cited by AI search, and why."*

> *"Run a crawl with `--fail-on error` semantics — are there any broken links or 5xx pages blocking launch?"*

The agent calls `crawl_site`, reads the structured issues, and uses `explain_issue` to turn findings into a prioritized, actionable plan.

---

## Use cases

- **Pre-launch QA** — catch broken links, redirects, 4xx/5xx, and missing metadata before you ship.
- **GEO optimization** — make pages citable by AI search: structured data, semantic HTML, answer-ready content, authorship/E-E-A-T.
- **Agent workflows** — let a marketing/SEO agent audit a site and propose fixes autonomously via MCP.
- **CI/CD gating** — `crawlie crawl … --fail-on error` in a pipeline to block regressions.
- **Client reporting** — generate a polished, shareable HTML report in one command.
- **Auditing AI-generated sites** — verify that the site your agent just built is actually built for search.

---

## Why I built this

I'm **Sean Ryan**. I've spent 6+ years as a Lead Marketing Engineer, and on the side I build AI tooling for marketers.

With AI, it's faster than ever to ship a marketing site — but most of what gets generated is slop that was never built to be found. And the tools meant to catch that fall short: most SEO auditors cost money, don't play nicely with your agents, or tell you *what's* wrong without telling you *how to actually rank* for SEO **and** GEO (Generative Engine Optimization — being cited by AI search like ChatGPT, Perplexity, and Google AI Overviews).

crawlie fixes that. It's free, it's local-first, it's agent-native, and every issue it finds comes with *why it matters* and *how to fix it*.

**If this is useful to you, [connect with me on LinkedIn →](https://linkedin.com/in/sean-exe)** — I share what I'm learning building AI for marketers and SEO/GEO tooling, and I'd love to hear how you're using crawlie.

---

## Desktop app

![The Crawlie Mac app showing all 116 pages of a website on one map, with a to-do list and four scores](docs/screenshot.png)

[Download Crawlie for Mac](https://github.com/spronta/crawlie/releases/latest/download/Crawlie.dmg). Type in an address and it reads every page, draws the whole site as one map and tells you what to fix.

- **Map:** every page as a small picture, grouped by section. Pictures need Chrome, Chromium or Edge installed.
- **To-do list:** plain English, most important first. Pick a problem and its pages light up.
- **How to fix it:** why it matters, what to do and a prompt to copy for your AI agent.
- **Connect your agent:** one button each for Claude Code, Codex, Cursor and others.
- **Layers:** the site in 3D by how many clicks each page is from home.
- **List:** 25 tables with filters, columns and spreadsheet export.

To work on it (Tauri and React):

```bash
cd apps/desktop
pnpm install
pnpm tauri dev
```

> First run, generate the icon set: `cd src-tauri/icons && python3 generate.py && cd .. && pnpm tauri icon icons/source.png`

---

## What it checks

*150+ rules and counting.*

**Technical SEO** — broken links · 4xx/5xx · redirects & chains · titles & meta descriptions (missing / duplicate / length) · H1s · canonicals · noindex / nofollow / X-Robots-Tag · robots.txt blocking · images missing alt · thin & duplicate content · orphan & deep pages

**Performance & security** — slow responses · large pages · missing compression · HTTPS · mixed content · HSTS

**Accessibility (WCAG)** — links & buttons without an accessible name · form controls without a label · iframes missing a title · zoom-blocking viewport · positive `tabindex` · skipped heading levels

**Mobile, international & social** — viewport · `lang` · hreflang · Open Graph · Twitter cards · structured data

**Structured-data validation** — parses JSON-LD and checks each item against Google's rich-result requirements: invalid markup, missing required fields, and missing recommended fields (Product, Article, Recipe, Event, FAQ, Breadcrumb, and more)

**JavaScript rendering** — crawl with `--render` to audit each page's post-JavaScript DOM via headless Chrome, so client-rendered content (React/Next/Vue) is seen, and `content-requires-js` flags pages whose content only exists after JS runs

**Agent readiness** — which AI crawlers robots.txt lets in, split into search and assistant crawlers (OAI-SearchBot, ChatGPT-User, ClaudeBot, Claude-SearchBot, PerplexityBot…) and training-only crawlers (GPTBot, Google-Extended, CCBot…), so a deliberate training opt-out never costs points · optional edge probe for WAF blocks · Markdown for Agents (`Accept: text/markdown`) · Content Signals · `Link` headers · `/.well-known` discovery files (API catalog, MCP server card, agent skills, Web Bot Auth, OAuth), rolled into an **Agent score**

**GEO — Generative Engine Optimization** — structured data, semantic HTML, answer-readiness, authorship/E-E-A-T, dated content, question-style headings, and extractable blocks, rolled into a per-page **GEO score**.

Every finding links to plain-English guidance: **why it matters**, **how to fix it**, and **what happens if you ignore it**.

---

## How it compares

| | **crawlie** | Screaming Frog | Sitebulb |
|---|:---:|:---:|:---:|
| Price | **Free & open-source** | £259/yr to unlock | from £13.50/mo |
| Engine | **Rust, async, tiny binary** | Java (JVM) | .NET |
| CLI with JSON output | ✅ | partial | ❌ |
| JavaScript rendering | ✅ headless Chrome | ✅ | ✅ |
| **MCP server (agent-native)** | ✅ | ✅ (v24+) | ❌ |
| **No account or licence key** | ✅ | ❌ | ❌ |
| **GEO — AI/answer-engine audit** | ✅ | ❌ | ❌ |
| **"Why it matters" built in** | ✅ every issue | ❌ | partial |
| Shareable HTML report | ✅ | paid | ✅ |
| Source you can read & extend | ✅ | ❌ | ❌ |

---

## Architecture

```
crates/
  crawlie-core    # the engine — crawl, audit, score, knowledge base, reports
  crawlie-cli     # `crawlie` — JSON / pretty / CSV / HTML output
  crawlie-mcp     # `crawlie-mcp` — Model Context Protocol server (stdio)
apps/
  desktop         # Tauri v2 + React (Geist) desktop app
```

`crawlie-core` has zero host dependencies — the same audited engine drops straight into a cloud worker (it already targets `wasm32`). One engine, every surface, identical results.

---

## Roadmap

Shipped in 1.0: strict crawl scope, auto-throttle, the Agent readiness score, `crawlie.toml`, rule tuning, CI score gates, the GitHub Action and an MCP server on the current protocol. Next:

- One module per rule with a fixture test each, so adding a rule is a good first issue
- Declarative rule packs that match selectors, headers and status codes, not only text
- A WebAssembly build of the engine on npm for build-tool integrations
- Windows and Linux desktop builds

Crawlie is and stays fully local: no account, no API key, nothing phoning home except the optional update check.

---

## License & author

**MIT** © **[Spronta Ltd](https://www.spronta.com/?utm_source=github&utm_medium=readme&utm_campaign=crawlie-to-spronta&utm_content=license)**. The crawler engine, CLI, MCP
server, desktop app and skills: everything in this repository is MIT, runs
entirely on your machine, and needs no account. Pull requests are very welcome.

Built by Sean Ryan — Lead Marketing Engineer at Pendo.io, building AI for marketers on the side. **[Connect on LinkedIn →](https://linkedin.com/in/sean-exe)**

If crawlie saves you time, a ⭐ on the repo and a hello on LinkedIn mean a lot.
