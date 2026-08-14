# Agent Task Router

Production routing layer for AI agent fleets. Framework-agnostic task dispatch with capability matching, performance-based scoring, and automatic escalation.

**Your agents need a dispatcher.** This is it.

## What It Does

```
Work comes in → Router scores agents → Best match gets the task → Results flow back
                                         ↓ (timeout/failure)
                                    Retry or escalate to human
```

1. **Agents register** with their capabilities (skills, capacity, endpoint)
2. **Tasks arrive** with required skills, urgency, and optional callback
3. **Router scores** candidates on skill match, load, performance history, and priority
4. **Best agent** gets assigned, webhook fires, task tracked to completion
5. **Failures auto-retry**, then escalate after max retries

## Quick Start

```bash
npm install
node bin/router.js serve
# → Agent Task Router running on http://localhost:4747
```

### Register Agents

```bash
curl -X POST http://localhost:4747/agents \
  -H "Content-Type: application/json" \
  -d '{"id": "forge", "name": "Forge", "capabilities": ["coding", "research", "devops"], "maxConcurrent": 3}'

curl -X POST http://localhost:4747/agents \
  -H "Content-Type: application/json" \
  -d '{"id": "cinder", "name": "Cinder", "capabilities": ["writing", "research", "design"], "maxConcurrent": 2}'
```

### Submit a Task

```bash
curl -X POST http://localhost:4747/tasks \
  -H "Content-Type: application/json" \
  -d '{"title": "Fix auth bug", "requiredSkills": ["coding"], "urgency": "high"}'
```

Response:
```json
{
  "task": { "id": "task_a1b2c3d4", "status": "assigned", "assigned_to": "forge" },
  "routing": {
    "status": "assigned",
    "agent_id": "forge",
    "score": 77.5,
    "reasons": ["Skill match: 1/1 (100%)", "Load: 0/3 (100% free)", "No performance history (neutral score)"]
  }
}
```

### Complete a Task

```bash
curl -X POST http://localhost:4747/tasks/task_a1b2c3d4/complete \
  -H "Content-Type: application/json" \
  -d '{"success": true, "result": "Bug fixed, PR merged"}'
```

## Scoring Algorithm

Each candidate agent is scored out of 100:

| Factor | Weight | What It Measures |
|--------|--------|-----------------|
| Skill match | 40 pts | % of required skills the agent has |
| Availability | 20 pts | How much capacity the agent has left |
| Performance | 25 pts | Historical success rate for these skills |
| Priority | 15 pts | Agent's declared priority for each skill |
| Urgency bonus | +10 pts | Idle agents get a boost for critical tasks |

## API Reference

### Agents

| Method | Endpoint | Description |
|--------|----------|-------------|
| `POST` | `/agents` | Register agent |
| `GET` | `/agents` | List agents (`?status=available`) |
| `GET` | `/agents/:id` | Get agent details |
| `PATCH` | `/agents/:id/status` | Update status (`{"status": "offline"}`) |
| `POST` | `/agents/:id/heartbeat` | Agent heartbeat |
| `GET` | `/agents/:id/metrics` | Performance metrics |
| `DELETE` | `/agents/:id` | Unregister agent |

### Tasks

| Method | Endpoint | Description |
|--------|----------|-------------|
| `POST` | `/tasks` | Submit task (auto-routes) |
| `GET` | `/tasks` | List tasks (`?status=pending&limit=50`) |
| `GET` | `/tasks/:id` | Get task details |
| `POST` | `/tasks/:id/complete` | Complete task (`{"success": true}`) |
| `GET` | `/tasks/:id/log` | Routing decision log |

### Router Operations

| Method | Endpoint | Description |
|--------|----------|-------------|
| `POST` | `/router/route-pending` | Batch route all pending tasks |
| `POST` | `/router/check-timeouts` | Check and handle timed-out tasks |
| `GET` | `/router/stats` | Agent and task statistics |
| `GET` | `/health` | Health check |

## CLI

```bash
node bin/router.js serve                    # Start HTTP server
node bin/router.js agents list              # List registered agents
node bin/router.js agents register '<json>' # Register agent
node bin/router.js agents remove <id>       # Unregister agent
node bin/router.js tasks list               # List tasks
node bin/router.js tasks submit '<json>'    # Submit a task
node bin/router.js tasks complete <id>      # Mark task completed
node bin/router.js tasks route-pending      # Route all pending tasks
node bin/router.js tasks check-timeouts     # Handle timed-out tasks
node bin/router.js stats                    # Show statistics
```

## Webhook Dispatch

When an agent registers with an `endpoint`, the router POSTs task assignments:

```json
POST <agent.endpoint>
{
  "event": "task.assigned",
  "task": { "id": "task_xxx", "title": "...", "required_skills": [...] }
}
```

Tasks can also specify a `callbackUrl` for completion notifications:

```json
POST <task.callbackUrl>
{
  "event": "task.completed",
  "task": { "id": "task_xxx", "status": "completed", "result": "..." }
}
```

## Failure Handling

1. **Retry**: Failed tasks re-enter the queue and route to a different agent (up to `maxRetries`)
2. **Timeout**: Tasks exceeding `timeoutSeconds` are automatically retried or escalated
3. **Escalation**: After max retries, task status becomes `escalated` for human intervention

## Architecture

```
src/
  db.js        — SQLite database layer (sql.js, pure JS, no native deps)
  registry.js  — Agent registration and capability management
  matcher.js   — Scoring algorithm (skill + load + history + priority)
  router.js    — Task lifecycle (submit → route → complete → retry/escalate)
  server.js    — HTTP API (zero dependencies, Node http module)
  index.js     — Public API exports (use as a library)
bin/
  router.js    — CLI entry point
tests/
  router.test.js — 16 tests covering registry, routing, completion, escalation
```

## Framework Agnostic

The Task Router doesn't care what your agents are built with. OpenClaw, LangChain, CrewAI, custom Python, a shell script... if it can receive a webhook and report completion via HTTP, it works.

## Part of the Stack

```
Tasks arrive  → [Agent Task Router] dispatches to agents
Agents work   → [DashClaw] observes + enforces guardrails
Policies test → [guardrailgen] validates + proves compliance
Compliance    → [Governance Kit] maps to regulatory frameworks
```

## License

MIT

## Support

If my tools save you time, you can support my work here:

[![Sponsor on GitHub](https://img.shields.io/badge/GitHub%20Sponsors-%E2%9D%A4-db61a2?logo=githubsponsors&logoColor=white)](https://github.com/sponsors/ucsandman)
[![Buy Me a Coffee](https://img.shields.io/badge/Buy%20Me%20a%20Coffee-%E2%98%95-ffdd00?logo=buymeacoffee&logoColor=black)](https://buymeacoffee.com/wes_sander)
