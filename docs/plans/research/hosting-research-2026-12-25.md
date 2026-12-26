# Hosting research for Overhype.me — 25 December 2026

Ten research agents each read vendor docs, status histories, forums, reviews and surveys. Claude then re-opened the sources the decision rests on. Each claim below is marked:

- **[V]** re-opened and confirmed by Claude today
- **[R]** reported by a research agent with a source, not re-opened
- **[J]** judgement

No independent, like-for-like uptime measurement exists for any of these hosts. Forum and review-site evidence over-represents complaints. No first-hand account was found of a small team running production long-term with AI agents and no human administrator.

## 1. What other people use

Stack Overflow Developer Survey 2026, "used in the past year", all respondents, n = 10,889 **[V]** ([data](https://survey.stackoverflow.co/2026/technology/data/cloud-plat)):

| Platform | Share |
|---|---|
| AWS | 41.8% |
| Microsoft Azure | 25.1% |
| Cloudflare | 24.6% |
| Google Cloud | 24.5% |
| Vercel | 10.7% |
| DigitalOcean | 9.6% |
| Hetzner | 7.8% |
| Heroku | 3.6% |
| Fly.io | 3.2% |
| Render | 3.0% |
| Railway | 2.6% |

- The survey includes many enterprise developers, which inflates the big clouds. DigitalOcean's figure is mostly plain servers, not its App Platform.
- A scan of 99 Y Combinator Summer 2026 products found 38 on Vercel and 38 on AWS, Google or Azure, and reported no Render, Railway or Fly share **[R]** ([source](https://www.riveterhq.com/blog/yc-s26-tech-stack)).
- Among managed platforms, Render, Fly and Railway are statistically level. "What others use" separates AWS from everyone, and does not separate the small platforms from each other.
- The common lifecycle is to start on a managed platform and move to AWS for reliability, scale or compliance. No account of the reverse move was found **[R]**.

## 2. Eliminated, and the fact that eliminated each

| Host | Decisive fact |
|---|---|
| Railway | 20–21 Oct 2026: an attacker decrypted customer secrets, "at most 1.85% of workspaces, about 100,000"; builds were halted until 22 Oct; every token was invalidated **[V]** ([report](https://blog.railway.com/p/incident-report-october-security-incident)). 19–20 May 2026: "all Railway workloads across all regions were rendered unreachable" for about 8 hours after Google suspended Railway's account **[V]** ([report](https://blog.railway.com/p/incident-report-may-19-2026-gcp-account-outage)). Pro support replies "usually within 72 hours" **[R]**. |
| Fly.io | Cutting 17 regions to 6; "Managed Postgres clusters will begin moving on January 15, 2027", other workloads 1 Feb, finished by end of March **[V]** ([changelog](https://fly.io/changelog/2027-region-consolidation/)). Its status feed lists 48 entries since 26 Sep 2026 **[V]**. No built-in metric alerts **[R]**. Revisit after March 2027. |
| Heroku | In sustaining engineering since Feb 2026; about $550/month for this app **[R]**. |
| Vercel | Containers and background "Daemons" are both beta; 4.5 MB request cap **[R]**. |
| Cloudflare as host | Plain Workers cannot load the app's native image libraries; Containers have no autoscaling yet **[R]**. Cloudflare stays in front. |
| Self-managed server | Leaves patching, firewall, backups and failover to us; the popular deploy tools had critical security advisories in 2026 **[R]**. |
| Replit Reserved VM | No API or CLI for logs, rollback, restart or secrets **[R]**. Fails the hard requirement. |
| Northflank | 30 Oct 2026 breach exfiltrated customer secrets **[R]**. |
| Koyeb, Azure Container Apps, Sevalla, others | Acquired and refocused, no advantage over the finalists, or no independent production evidence **[R]**. |

## 3. The four finalists

| | AWS (ECS Fargate + RDS) | Google Cloud Run + Cloud SQL | Render | DigitalOcean App Platform |
|---|---|---|---|---|
| Adoption | 41.8% **[V]** | 24.5% **[V]** | 3.0% **[V]** | 9.6%, mostly servers **[V]** |
| Fits the app unchanged | Yes | Yes; worker pools "do not support autoscaling" **[V]** | Yes | Yes |
| Monthly cost, production setup, before data transfer | about $290 with standby database and support **[R]** | about $230, plus $100 support **[R]** | about $210 with standby database **[R]**; plans $25, 2 GB instance $25 **[V]** | about $110–210; 2 GB instance $25 shared, $39 dedicated **[V]** |
| Data transfer out, per GB | about $0.09 **[R]** | $0.12 **[R]** | $0.15 after 25 GB **[V]** | $0.02 **[V]** |
| Human support | Business Support+ from $29/month **[V]**; production down answered in under 1 hour **[R]** | Enhanced about $100/month, 1 hour for critical **[R]** | Email and chat, no response target; response and uptime guarantees are Enterprise only **[V]** | $24/month under 8 hours; $99/month under 2 hours **[V]** |
| Uptime guarantee | 99.99% compute across zones, 99.95% standby database **[R]** | 99.95% services; database only with standby **[R]** | None below Enterprise **[V]** | Not found |
| Operations by token | Everything; official MCP server GA May 2026; finest permission control **[R]** | Everything; official MCP; default blocks long-lived keys for organisations created after 3 May 2024 **[V]** | Nearly everything by API; keys scoped per workspace with read-only option, created in the dashboard only **[V]**; a read-only key still shows secrets **[R]** | API has rollback, restart, logs, exec, alerts, jobs **[V]** |
| Test site per pull request | Scripted by us | Scripted by us | Built in on Pro **[V]** | Not verified |
| Worst documented events | us-east-1, 19–20 Oct 2025, about 14 hours **[R]**; avoidable by region choice | Global outage 12 Jun 2025 **[R]**; automated account suspensions, including a startup in Dec 2026 **[R]** | 5 Dec 2025: "all incoming web traffic in every region failed" for 24 minutes **[V]**; 24 Jul 2026 Oregon, 2h14m **[R]**; builds stalled in all regions 14 Oct 2026 **[V]** | Mostly build and deploy delays; AMS3 network fault 10 Dec 2026 **[V]** |
| Reputation | Reliable; complaints are complexity and surprise bills **[R]** | Capable; suspension and billing fears **[R]** | Praised by developers leaving Heroku **[R]**; Trustpilot 2.2 from 67 reviews, mostly billing and support **[V]**; April 2026 repricing raised bandwidth-heavy bills **[R]** | Established public company; little recent evidence either way **[R]** |
| Work left to the operator | Most | Much | Least | Little |

## 4. What the evidence says about AI agents running production

- The documented disasters are all deletions by an agent holding a broad credential: Replit, Jul 2025; a `terraform destroy` on AWS by Claude Code, Feb 2026, restored by AWS support after about 24 hours; a Railway volume and its backups, Apr 2026 **[R]**.
- The safeguards practitioners converged on: a read-only credential by default; no account-wide token within the agent's reach; deletion protection; infrastructure changes reviewed in pull requests; nightly backups at a second vendor that the agent's tokens cannot delete; tested restores **[R]**.
- Things that need the owner on every host: sign-up, payment, two-factor prompts, issuing the top-level credential, identity checks, suspension appeals, the domain registrar **[R]**.
- Spend caps are partial or absent everywhere; where they exist, hitting one is an outage **[R]**.

## 5. Database and media storage

- Database: with AWS, RDS PostgreSQL with a standby (pgvector 0.8.6 on 16.x; about $100/month) keeps one vendor, one support contract and one permission system. Neon stays an option on AWS only; its technical support and uptime guarantee need the Scale plan, and it has no idle standby **[R]**.
- Media: Cloudflare R2 has free delivery and no object versioning; S3 and Google Cloud Storage have versioning and charge for delivery. Cloudflare's terms restrict serving video through its CDN from non-Cloudflare storage on non-Enterprise plans **[R]** — to be re-read before video ships.
- Whatever is chosen: a nightly database dump and a media copy at a second vendor.

## 6. Still unmeasured, and only a trial settles it

1. Whether this cloud session can hold a headless credential and open a shell into a running container on each host.
2. Real build and deploy times for this repository.
3. Whether a timed database restore works from tokens alone.
4. Whether a production delete is refused by the permission system.
5. How fast each vendor's support actually answers a ticket.
