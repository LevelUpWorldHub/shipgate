---
name: shipgate
description: Check release readiness, blast radius, Confluence runbook drift, and a rollback checklist before merging a risky change. Use when a pull request or Jira issue touches auth, payments, a migration, or a release ticket, or when someone asks whether a change is safe to ship.
license: Apache-2.0
---

# ShipGate

ShipGate scores a Jira issue for release readiness from the same evidence a human would hunt across Jira, Confluence, Bitbucket, and Teamwork Graph. The score is a published deduction table. An agent must quote the tool result. It must not invent a GO, CONDITIONAL, or NO_GO.

## When to use it

Use ShipGate before you say a change is safe to merge or deploy, especially when the change is auth, payments, or a data migration. Use it when the user names a release ticket, a runbook, a rollback, or "what does this break."

Skip it for copy edits, docs-only diffs, and questions that are not about shipping.

## How to call it

Prefer a connected Atlassian MCP server named **ShipGate** when one is available. The Forge `rovo:mcp` module exposes the same four tools as the Rovo agent. Call the tool, then quote `verdict`, `score`, `formula`, and the finding titles.

| Tool | What it answers |
|---|---|
| `evaluate-release-readiness` | GO, CONDITIONAL, or NO_GO, the points deducted, and the hard rules |
| `trace-blast-radius` | Services that depend on the change, with depth and tier |
| `check-runbook-drift` | Whether the Confluence runbook matches version, age, sections, and downstream scope |
| `draft-rollback-checklist` | An ordered rollback plan. It does not execute anything |

Pass `issueKey` as a project key plus a number, for example `PAY-214`. Pass `fixture: true` only when you are scoring the offline Payments demo train that ships with this repository. On a live site, omit `fixture`.

If the MCP server is not connected and this repository is checked out, run the local gate. It scores the demo train and uses the same engine:

```bash
npm run shipgate:check -- --issue PAY-214
```

Exit 0 is GO. Exit 2 is CONDITIONAL. Exit 3 is NO_GO. Exit 1 is an error. A non-zero exit is the answer. Do not override a NO_GO to make a merge look clean.

Optional hop count, 0 to 4, default 1 (direct consumers only):

```bash
npm run shipgate:check -- --issue PAY-214 --depth 2
```

The local stdio server speaks line-delimited JSON-RPC and stays up:

```bash
npm run mcp
```

## How to read a verdict

The score starts at 100. Every finding subtracts a published weight from `src/engine/rules.ts`. The formula is `100 − N = score`.

- **GO** requires a score of 90 or higher and zero hard rules.
- **CONDITIONAL** is 60–89, or a thin evidence set, with no hard rule.
- **NO_GO** is a hard rule or a score below 60.

Hard rules include an active SEV1 on the blast path, an open release blocker, a missing rollback on auth, payments, or a migration, and a missing runbook on those same classes. A stale runbook is older than 90 days. The hop slider on the board is investigative. The score uses one hop.

Quote the evidence titles the tool returns (runbook page, ADR, incident, blocker, deployment). If the tool returns an error, say what failed. Do not fill the gap with a guess.

## What this skill does not do

ShipGate does not open, close, or comment on Jira issues. It does not deploy. It does not read Bitbucket file contents. A missing service catalog means the blast radius is limited to the components on the issue. Do not invent downstream services. Do not invent a Forge app id or an installation link. Those exist only after `forge register` and `forge install` on a real site.
