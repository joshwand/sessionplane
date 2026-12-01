# Cloud sandboxes for long-lived coding agents (survey dated 2026-11-01)

Method: vendor pricing/docs pages fetched directly where possible (marked V). Otherwise a third-party comparison, mainly the Upstash roundup dated 2026-09-17 (marked U), which is under 6 months old. Unverified items are flagged. No source older than 6 months was relied on except the Morph launch post (undated, see Morph).

Cost scenario: 2 vCPU / 4 GB, 120 active hours/month (4 h x 30), remainder idle-and-resumable. Figures are rough compute-only unless a plan fee is stated; they assume the process actually pauses or sleeps when idle.

## Comparison table

| Product | Isolation | Max session | Idle / resume | Persistence | Est. monthly cost | Notes |
|---|---|---|---|---|---|---|
| E2B | Firecracker microVM | 1 h Hobby, 24 h Pro per run; pause and resume reset the timer (V) | Pause on timeout only (`onTimeout: 'pause'`, default kill); no idle detection, activity does not extend the timeout; `autoResume` on SDK call or HTTP to sandbox URL (V) | Pause keeps memory, processes and disk; `mode: 'filesystem'` keeps disk only. Paused sandboxes kept indefinitely, no TTL (V) | 120 h x ($0.000014 x 2 + $0.0000045 x 4)/s = ~$20 + $150 Pro = ~$170 | Infra repo e2b-dev/infra is Apache-2.0 and active (V, GitHub), so self-hosting is possible; BYOC Enterprise ($3k/mo min, U). SSH only via a custom template with sshd + websocat over WebSocket (V) |
| Daytona | Container default; Linux VM option for pause | No documented cap | Auto-stop default 15 min, reset by preview requests and active SSH, not by SDK calls or background scripts; auto-archive default 7 d; auto-delete off by default (V) | Container stop and VM stop keep disk, drop memory. VM pause keeps memory and disk (V). Archive moves disk to object storage | ~$20 compute + small disk | Repo daytonaio/daytona is archived on GitHub (V, via API; see notes). SSH via token (`ssh <token>@ssh.app.daytona.io`); Tailscale, OpenVPN, Netbird inside sandboxes at Tier 3+ (V) |
| Modal Sandboxes | gVisor | 24 h per sandbox (5 min default), then snapshot and recreate | `idle_timeout` terminates; activity = running exec, stdin writes, or open TCP over a Tunnel (V); no pause | Filesystem snapshots only (V) | ~$29 (3x list rate) | Tunnels and Connect Tokens (HTTP/WebSocket) documented; no SSH or Tailscale in docs fetched. Outbound domain allowlist (beta) |
| Vercel Sandbox | Firecracker microVM | 24 h per session (Pro); 45 min Hobby; session limit resets on resume | No idle stop; stops at `timeout` (default 5 min, max 24 h) or on explicit `stop()`. Next SDK call auto-resumes (V) | Filesystem snapshot only; processes restart (V). Snapshots expire 30 d after last use by default, configurable or never; sandboxes unable to resume are deleted after 14 d inactivity (V) | Pro: $0.128/CPU-h active, $0.0212/GB-h provisioned memory while running, $0.08/GB-mo snapshots; 2 vCPU/4 GB at 10% CPU, 120 h = ~$24 before $20 monthly credit | 19 regions, TS and Python SDKs. No SSH or Tailscale documented. Max 8 vCPU / 16 GB Pro |
| Fly.io Sprites | Firecracker microVM | None | Idle after ~30 s without activity: warm (VM suspended, memory frozen, free), later cold (stopped). Wake on request (V) | Warm: processes and memory survive. Cold: disk only. Checkpoints disk only (V). Open TCP connections drop on either | <= ~$20 ($0.0385/CPU-h, $0.021875/GB-h, active only) + storage | 100 GB disk, 8 vCPU fixed. `sprite proxy -W :22` tunnels SSH; no Tailscale/WireGuard or regions in docs. Docs disagree on whether an open TCP connection keeps it awake (see notes) |
| Blaxel | microVM | None documented | Standby ~15 s after last connection closes (docs) or ~5 s (pricing page); open WebSocket/TCP held 15 min idle (V) | Standby keeps filesystem and running processes; external connections drop (V). TTL limits on starter quotas, unlimited on higher tiers; values not published | $0.0000115 per GB-s active; standby $0.20/GB-mo snapshot only; $200 free credit | Resume "under 25 ms" (vendor). Tailscale works if iptables enabled via `extraArgs`; no SSH docs, `bl connect sandbox` instead (V) |
| Tensorlake | Firecracker / Cloud Hypervisor (GPU: gVisor) | Free 2 h, Credits 24 h, Pro unlimited | Named sandboxes auto-suspend after `timeout_secs` idle (default 600 s); SSH session, WebSocket PTY, exposed-port request or SDK call counts as activity (V) | Suspend keeps filesystem, memory and processes (V). Terminated sandboxes restartable within 48 h; suspended retention limit not stated | CPU $0.07/core-h Credits, $0.042 Pro; RAM $0.015/$0.009 per GB-h; snapshots $0.07/GB-mo; Pro $250/cycle incl. 25,000 CU; 2 vCPU/4 GB x 120 h = ~$24 Credits | Resume latency not stated. Snapshot-and-resume is Pro-only per pricing page. Tailscale not verified |
| Freestyle | KVM VM | None | Memory + processes via snapshot | FS on stop | ~$16 + $50 Hobby | Deny-by-default egress, no domain rules (a problem for api.anthropic.com unless IP allow) (U) |
| Namespace | microVM on own bare metal | 3/5/24 h by plan | Stopped instances use no units | Devbox volumes | ~$22 + $100 Team | Docker, nested KVM, macOS (U) |
| Northflank | Kata+Cloud Hypervisor or gVisor | None | Volumes only; resume restarts without process memory (U) | Volumes | ~$8 + volume | Status page shows an open "Security incident" (major outage) with secret-rotation updates dated 2026-10-31; cause and start date not stated (V, https://status.northflank.com). Treat as live |
| Morph Cloud | microVM (Infinibranch) | Not stated | Per-instance `ttl_seconds` + `ttl_action` (stop or pause); no default stated (V) | Pause keeps memory and processes; billed only for the snapshot; retention not stated (V) | $0.05/MCU (1 vCPU-h = 1 MCU); plans $0 / $40 / $250 per month | Snapshot/branch "under 250 ms" (vendor). SSH `ssh <vm>@ssh.cloud.morph.so` and port-forward (V); Tailscale not mentioned. Product is live (pricing page current) |
| Cloudflare Sandbox SDK | Container in its own VM | Sleeps after 10 min idle by default | No state by default; backups to R2 | R2 directory backups | ~$22 + $5 Workers Paid | Beta-ish; TS only; access mediated through a Worker |
| Runloop | VM, custom hypervisor | 1 h default, configurable | Suspend/resume needs Pro ($250/mo) | Disk only | $0.108/CPU-h, $0.0252/GB-h => ~$25 + $250 | Enterprise VPC deploy (U) |
| Upstash Box | Hardened container | None | Auto-pause; $0.10/GB-mo paused | fs, env, git | ~$24 | US-east-1 only, no BYOC; built-in agent harnesses (U) |
| Beam | gVisor + runc | None | No pause; snapshots; billed until TTL | Snapshots | ~$0.135/core-h => ~$20 | Beta9 AGPL self-host, BYOC (U) |
| AWS Lambda MicroVMs (new, June 2026) | Firecracker | 8 h per session | Suspend stops compute billing; disk + memory state; snapshot charges | Snapshots | Rates not found; verify | Graviton only; limited regions; has a Claude Managed Agents integration page. Unverified pricing |
| CodeSandbox SDK (Together AI ownership unverified) | microVM | Not verified | Hibernation timeout 1 min to 24 h (default 5 min free, 30 min paid), reset by SDK-protocol activity only; `automaticWakeupConfig` wakes on HTTP/WS (docs excerpt via search) | Resume restores memory and processes; falls back to fresh boot and setup tasks if the memory snapshot is lost; archived sandboxes boot fresh. Retention unverified | Not verified | Resume "a few seconds" (vendor). Engineers propose removing the timeout for explicit hibernate (RFC, SDK 2.3.0). codesandbox.io docs returned 403 to the fetcher |

## Skipped or unverified

- Koyeb: ephemeral, 24 h hard cap then auto-delete, no persistence (U). Unsuitable.
- Morph Cloud (Infinibranch snapshot/branch): launch post only, no 2026 pricing or status found. Unverified; technically interesting (memory-level branching), worth a direct look.
- Ona (ex-Gitpod): pivoted to its own background agents (Ona Agents) and OCU-based pricing (Core $20/mo, $10 per 40 OCUs); runs in Ona Cloud or customer VPC. It is a product, not a primitive to attach our own daemon to. Free-tier status conflicting. Unverified for BYO agent process.
- Coder: self-hosted workspaces (VPC, on-prem, air-gapped) plus its own Coder Agents with LLM credentials kept in the control plane. Good if self-hosting is required; no hibernate-with-memory story. Workspaces are VMs/containers you provision, so cost depends on your infra. Unverified in detail.
- Docker Sandboxes (March 2026, microVMs, mostly local), Novita Sandbox (Apr 2026, Firecracker), CubeSandbox (Tencent, Apache 2.0, Apr 2026), Microsandbox (self-hosted microVM): seen only in secondary news; not evaluated.
- Not checked individually (budget): Koyeb internals, Coder pricing, Ona runner docs, E2B egress policy and SSH detail, Daytona SSH/egress detail.

## Per-product notes

### E2B
Firecracker microVMs with pause that keeps memory, filesystem and running processes; paused state kept indefinitely at no cost. Pro raises the cap to 24 h per run; pause resets it, so an hours-long, idle, resume-later session fits the model. Default timeout behavior is kill, so set onTimeout to pause and autoResume. The Pro fee ($150) dominates cost for one agent. Docs state pause about 4 s per GiB RAM and resume about 1 s (V https://docs.e2b.dev/sandbox/persistence); paused sandboxes have no TTL. Pausing disconnects clients. If the memory snapshot is refused for about 2 minutes, auto-pause falls back to filesystem-only and memory is lost.
Sources: https://e2b.dev/pricing (V), https://docs.e2b.dev/sandbox (V), Upstash (U).

### Daytona
Pricing identical to E2B per hour; $200 free credit. Container isolation by default, VM option required for pause/fork and memory persistence. Org default caps are small (4 vCPU / 8 GB / 10 GB disk). Repo daytonaio/daytona is flagged archived by the GitHub API (V), last push 2026-07-24, last release v0.190.0 on 2026-06-23, so a June 2026 archive is confirmed in substance. Exact archive date, license field (API returns none) and any Daytona announcement of a private codebase were not found; the private-development claim rests on the Nightona fork README only. Lock-in and self-host concern. Series A $24M, Feb 2026 (secondary).
Sources: https://www.daytona.io/pricing (V), https://www.daytona.io/docs/en/sandboxes/ (V, partial), https://cdn.jsdelivr.net/gh/nightona-co/nightona@main/README.md

### Modal Sandboxes
gVisor, up to 24 h timeout, idle_timeout, exec with handles, filesystem snapshots only (no memory snapshot or process continuity). For hours-long sessions you need to re-create from filesystem snapshot after 24 h or after idle teardown, which kills the agent process. Pricing for sandboxes is 3x list: $0.00003942 per physical core-s, $0.00000667 per GiB-s.
Sources: https://modal.com/pricing (V), https://modal.com/docs/guide/sandbox (V).

### Vercel Sandbox
Firecracker; persistent sandboxes auto-snapshot on stop and resume on the next call; per-session cap 24 h but total lifetime unbounded. Billed on Active CPU (I/O wait excluded) plus provisioned memory while running, which suits an agent mostly waiting on LLM calls. Egress from sandbox billable, downloads free. Drives (public beta) for persistent mounts. Customers: Devin Outposts, Herdr per-agent sandboxes (per Vercel docs graph). Processes do not survive stop (V: snapshot is filesystem only; docs show restarting services in onResume). Managed only.
Sources: https://vercel.com/docs/sandbox/pricing (V, updated 2026-09-10), Upstash (U).

### Fly.io Sprites
Persistent Firecracker microVM with exec/console/REST, SDKs including @fly/sprites (TypeScript), a per-Sprite HTTPS URL (private or public), connectors that keep credentials out of the VM, egress-lockable. Wakes on request. Checkpoints are copy-on-write about 1 s, automatic on idle, and restore files only, not processes. Compute free when warm/cold. No session cap. The idle monitor counts an open TCP connection or stdout output as activity, so a long-lived daemon with an attached websocket keeps it running (and billed). Warm wake 100-500 ms with processes intact, cold wake 1-2 s with processes lost (V lifecycle page). Regions undocumented. Docs conflict on open connections: the lifecycle page says an open TCP connection to the Sprite URL is activity; keeping-sprites-running says only live Tasks keep it awake and connections drop on pause. Use the Tasks API (max 1 h each, refreshable) to hold it awake during a turn. Closest match to "daemon + CLI that sleeps when nobody is talking".
Sources: https://fly.io/sprites (V), https://docs.fly.io/sprites (V).

### Blaxel
Vendor docs and pricing fetched (V https://docs.blaxel.ai/Sandboxes/Overview, https://blaxel.ai/pricing). Resume "under 25 ms" is the vendor claim; no measurement found. The two pages disagree on idle delay (15 s vs 5 s). Starter TTL values unpublished.
Sources: https://upstash.com/blog/ai-agent-sandbox-providers-compared-2026 (2026-09-17), https://blaxel.ai/blog/best-cloud-sandboxes-ai-agents-2026

### Others
Northflank is cheapest and offers BYOC and GPU but resume does not restore memory and had a disclosed security incident (page undated: https://northflank.com/blog/best-code-execution-sandbox-for-ai-agents). Cloudflare sandboxes sleep at 10 min idle and need Worker mediation (https://developers.cloudflare.com/sandbox/). AWS Lambda MicroVMs: https://dev.to/aws-builders/introducing-lambda-microvms-isolated-stateful-sandboxes-for-running-untrusted-code-on-aws-5chf, https://theburningmonk.com/2026/06/what-you-need-to-know-about-lambda-microvms.

## Open questions for the SessionPlane use case
- Process survival across idle: E2B, Blaxel, Tensorlake, Morph, CodeSandbox and Daytona VMs keep processes; Sprites keep them only while warm. Vercel, Modal, Northflank restart from disk, so the supervisor must restart `claude`/`codex app-server` and resume the session from its on-disk transcript. Both CLIs persist session history, so this is likely acceptable; confirm.
- Outbound network: all fetched products allow general egress by default; Freestyle and Cloudflare/Sprites can restrict. Verify allow-by-domain for api.anthropic.com, api.openai.com, git hosts, and registries before choosing a locked-down mode.
- Inbound attach: Sprites (URL + exec), E2B (exec + ports), Vercel (up to 15 ports), Modal (tunnels). See the SSH/Tailscale table below.


## Between-turn suspend

Use case: daemon plus `claude`/`codex app-server` idle for minutes to hours waiting on a human. Latencies are vendor claims; none were measured in this pass.

| Product | Idle trigger | What survives | Resume latency (vendor claim) | Paused retention limit | Cost while paused |
|---|---|---|---|---|---|
| Blaxel | Automatic: ~15 s after last connection closes (open WS/TCP: 15 min) | Filesystem and processes; external sockets drop | under 25 ms | Indefinite; TTL on starter quotas (values unpublished) | Snapshot $0.20/GB-mo |
| Fly.io Sprites | Automatic: ~30 s without activity; Tasks API holds awake | Warm: memory and processes; cold: disk only | Warm 100-500 ms, cold 1-2 s | None documented | Free warm; storage only |
| E2B | Timeout only, no idle detection; set `onTimeout: pause` + `autoResume` | Memory, processes, disk | About 1 s (pause about 4 s per GiB) | None, no TTL | Not stated on pricing page |
| Tensorlake | Automatic: `timeout_secs` idle (default 600 s) | Memory, processes, disk | Not stated | Suspended: not stated; terminated: restart within 48 h | Snapshot $0.07/GB-mo; resume needs Pro ($250/cycle) |
| Morph Cloud | TTL action `pause`; no idle detection documented | Memory, processes | Not stated | Not stated | Snapshot storage only |
| CodeSandbox SDK | Automatic hibernation timeout (SDK activity only) or explicit | Memory, processes; fallback fresh boot | A few seconds | Not verified | Not verified |
| Daytona | Auto-stop 15 min (drops memory); VM pause explicit | VM pause: memory and disk; stop/archive: disk | Not stated | Auto-archive 7 d; no auto-delete | Storage; archive frees disk quota |
| Vercel Sandbox | Timeout or explicit stop; no idle detection | Disk only | Not stated | Snapshot 30 d from last use (configurable); unresumable sandbox deleted after 14 d | $0.08/GB-mo snapshot |
| Modal | `idle_timeout` terminates | Manual disk snapshot only | Not applicable | Not applicable | Snapshot storage |
| Northflank | Not verified | Volumes | Not verified | Not verified | Not verified |

## SSH and Tailscale/WireGuard (V unless noted)

| Product | SSH | Tailscale / WireGuard |
|---|---|---|
| E2B | Yes, custom template with sshd + websocat over WebSocket | One fetch summary said the SSH page mentions Tailscale/WireGuard; not independently confirmed |
| Daytona | Yes, token-based `ssh <token>@ssh.app.daytona.io`; active SSH keeps sandbox awake | Tailscale, OpenVPN, Netbird inside sandbox; Tier 3+ |
| Modal | Not in docs fetched | Not in docs fetched; tunnels and Connect Tokens only |
| Vercel Sandbox | Not documented | Not documented |
| Fly.io Sprites | `sprite proxy -W :22` tunnels SSH; no native sshd documented | Not documented |
| Blaxel | Not documented; `bl connect sandbox` | Tailscale works with iptables enabled via `extraArgs` |
| Tensorlake | SSH sessions count as activity (implies support); setup page not read | Not verified |
| Morph Cloud | Yes, `ssh <vm>@ssh.cloud.morph.so`, port-forward | Not mentioned |
| CodeSandbox | Not verified | Not verified |
| Northflank | Not checked | Not checked |

## Still unverified
Sprites regions and cold-state lifetime; E2B paused cost and Tailscale; Tensorlake resume latency, suspended retention, Tailscale; Morph resume latency, retention, snapshot TTL; CodeSandbox retention and Together AI ownership (codesandbox.io returned 403); Daytona VM resume latency and exact archive date; Northflank incident start and cause; Modal SSH/Tailscale; all measured latencies. Sources fetched 2026-11-01; Vercel pages dated 2026-09; the Northflank blog article is dated 2026-01-17 (over 6 months old) but its incident banner is live.
