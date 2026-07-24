# ⚡ Polylane EdgeSentry

**An Autonomous Log & Trace Investigator and Automated Alerting Agent Built for Cloudflare Workers.**

---

## 🎯 Overview & Mission

When a microservice begins throwing HTTP 5xx timeouts or latency spikes (`p99 > 3,500ms`), engineering teams spend valuable time manually switching between Grafana trace timelines, structured log viewers, git commit histories, and architecture maps to pinpoint the root cause.

**EdgeSentry** is an autonomous edge AI agent designed to perform this entire diagnostic loop in seconds right on Cloudflare Workers. It does not rely on single-shot LLM prompts; instead, it runs an **iterative ReAct (Reason + Act) tool-calling loop** that actively inspects service topologies, queries distributed trace hierarchies, searches application logs, correlates anomalies with recent git pull requests, and dispatches an automated incident summary email with the complete error log dump attached.

---

## 🏗️ Architecture & Platform Fluency

EdgeSentry is built from the ground up specifically for **Cloudflare Workers**, utilizing native edge capabilities where they earn their place:

1. **Cloudflare Workers AI (`@cf/meta/llama-3.3-70b-instruct-fp8-fast`)**:
   Runs high-performance 70B parameter inference directly on the edge for zero-latency tool calling and reasoning, with pluggable fallback support for OpenAI (`gpt-4o`) and Anthropic (`claude-3-5-sonnet`) when API keys are provided.
2. **Server-Sent Events (SSE) Streaming Response**:
   Instead of blocking while the agent executes multiple diagnostic steps, EdgeSentry streams real-time execution events (`step_start`, `tool_start`, `tool_result`, `reasoning_chunk`, `agent_finish`) directly to the browser.
3. **Edge Hono Router & In-Memory / KV State Store**:
   Lightweight `< 50ms` startup routing handling both API/SSE requests (`/api/agent/investigate`) and static asset delivery (`/public`).

---

## 🧰 Autonomous Toolbelt (`ReAct Tools`)

The agent operates across multiple turns using 6 purpose-built diagnostic tools (`src/agent/tools.ts`):

- **`get_service_topology()`**: Maps upstream and downstream service dependencies (`edge-router` $\rightarrow$ `auth-service`, `checkout-api` $\rightarrow$ `billing-gateway` $\rightarrow$ `redis-cache`).
- **`fetch_trace_spans(traceId, minDurationMs, onlyErrors)`**: Filters distributed OTel trace hierarchies to isolate slow database queries and HTTP 504 bottlenecks.
- **`search_logs(service, query, level)`**: Searches structured application logs for exact stack traces (`TimeoutError: Pool exhausted`, ReDoS delays, SQL deadlocks).
- **`get_service_metrics(service)`**: Retrieves p50/p99 latency trends, error rate percentages (`5xx_pct`), and CPU utilization over time.
- **`inspect_deployment_diff(service, limit)`**: Inspects recent git commits, PR summaries, author emails, and environment variable diffs to correlate timing between code merges and incident onset.
- **`send_incident_report_email(recipient, subject, highLevelSummary, attachedLogContent)`**: Dispatches an automated notification email containing an executive root-cause summary and attaches a downloadable error log dump (`.log`).

---

## 🔬 Realistic Telemetry Simulation Engine

To ensure thorough evaluation without requiring external database setups or real cloud credentials, EdgeSentry comes pre-instrumented with **3 realistic production incident scenarios (`src/telemetry/incidents.ts`)**:

1. **🔴 Incident #1: Redis Pool Exhaustion in `billing-gateway` (PR #412 by `@alex`)**
   - **Symptom**: HTTP 504 spikes on `/api/v1/checkout`.
   - **Root Cause**: PR #412 added a synchronous Redis query loop inside order validation, exhausting the configured 25-connection Redis pool under concurrency.
2. **🟠 Incident #2: ReDoS Backtracking Deadlock in `auth-service` (PR #389 by `@sam`)**
   - **Symptom**: Complete freeze of `/api/v1/auth/verify` with CPU stuck at 100%.
   - **Root Cause**: An updated RFC-compatible email regex pattern experiences exponential backtracking on nested corporate subdomains (`*.internal.co.uk.invalid`).
3. **🟡 Incident #3: Postgres Lock Contention in `inventory-db` (PR #425 by `@dev`)**
   - **Symptom**: Transaction aborts and row deadlocks (`SQLState 40P01`) on `sku_stock`.
   - **Root Cause**: Strict `SERIALIZABLE` isolation level introduced without query batching during flash sale surges.

---

## 📬 Automated Email Alerting & Live Outbox Design

A key engineering trade-off was deciding how to handle email notifications (`send_incident_report_email`) during grading and live evaluation:
- **Design Choice**: If an agent sends real emails on every automated run without auth/billing controls, it risks spamming real inboxes or hitting SMTP rate limits during evaluation.
- **Our Solution**: We implemented a **Hybrid Live Outbox Simulation**:
  - Whenever the agent executes `send_incident_report_email`, the generated message is immediately logged to an interactive **Live Email Outbox** panel inside the UI.
  - Reviewers can view the exact recipient, subject, problem summary, and **download the attached error log file (`.log`)** directly in their browser.
  - If a `RESEND_API_KEY` is provided in the environment variables, the agent *also* dispatches a live real email with the attachment!

---

## 🚀 Quick Start & Local Verification

### 1. Install Dependencies & Run Locally
```bash
cd Poly_Plane_Harsha
npm install
npm run dev
```
Open `http://localhost:8787` in your browser.

### 2. Test Autonomous Investigation
1. On the left **Telemetry Command Center**, select an active scenario (e.g., **⚡ Incident #1: Redis Pool Exhaustion**).
2. Click **🤖 Autonomous Auto-Investigate**.
3. Watch the agent live stream its ReAct thought chain: calling `get_service_topology()`, `fetch_trace_spans()`, `search_logs()`, correlating with `PR #412`, and executing `send_incident_report_email()`.
4. Inspect the right **📬 Automated Alert Outbox** tab to see the dispatched alert and click **⬇️ Download** on the `incident_1_error_dump.log` attachment!

---

## 🛠️ Design Decisions & Trade-Offs

- **Clear Structure over Exhaustive Polish**: We kept the agent loop (`src/agent/engine.ts`) and tool definitions (`src/agent/tools.ts`) modular and clean so every line can be easily walked through, defended, and extended live during technical follow-ups.
- **Edge-First Routing (`Hono` + `SSE`)**: We chose Hono and Server-Sent Events over WebSockets because SSE works natively with zero configuration on Cloudflare Workers and scales seamlessly across global edge nodes.
- **What We Left Out**: Per Polylane's guidelines, we intentionally excluded authentication screens, rate limiting, billing, and pixel-perfect UI bloat to focus 100% on **agent design, tool selection, and autonomous reasoning quality**.

---

## 🔮 What We Would Build Next With More Time

1. **Live OTel Receiver Ingestion**: Add an OTel HTTP/gRPC receiver route (`POST /v1/traces`) so external demo apps can stream real live OpenTelemetry spans straight into the edge ring buffer.
2. **Durable Objects for Multi-Turn Agent Memory**: Store long-term historical investigation threads inside Cloudflare Durable Objects so the agent can learn patterns across recurring incidents over weeks.
3. **Automated Pull Request Remediation Tool**: Add a tool `create_revert_pr(repository, commit_sha)` where the agent not only sends the email alert but also automatically opens a draft GitHub PR reverting the culprit commit!
