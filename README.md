# ShipGate

Context-aware release readiness and blast-radius guardian for Jira, Confluence, Bitbucket, Rovo, and Teamwork Graph.

ShipGate reads a release ticket and stamps **GO**, **CONDITIONAL**, or **NO-GO** with the arithmetic in the open. The same function feeds the Jira issue panel, the project command board, four Rovo actions, an Atlassian MCP server, and a local check a coding agent can run before merge.

The score starts at 100. Each finding subtracts a weight from `src/engine/rules.ts`. **GO** needs 90 or higher and no hard rule. **CONDITIONAL** is 60–89. Anything below 60, or any hard rule, is **NO-GO**. Hard rules include an active SEV1 on the blast path, an open release blocker, and a missing rollback or runbook on auth, payments, or a migration.

## Preview the product

Requires Node.js 22.

```bash
npm ci
npm run preview
```

The workbench listens on port **4471**: [http://127.0.0.1:4471/](http://127.0.0.1:4471/).

You can click every surface without an Atlassian account. The board loads four Payments issues frozen at 2026-11-20 18:00 UTC:

| Issue | What it is | Stamp |
|---|---|---|
| PAY-214 | Auth token rotation 2.4.0. Stale runbook, untested rollback, open blocker, three downstream services | NO-GO 33 |
| PAY-310 | Payments hotfix 2.4.1. Fresh runbook, accepted ADR, staging deploy of this version | GO 100 |
| PAY-256 | Partner retry policy 2.4.2. Runbook present, rollback drill not recorded | CONDITIONAL 86 |
| PAY-118 | Ledger migration 3.0.0. Active SEV1 on ledger-db, open blocker, failed target deploy | NO-GO 9 |

Surfaces in the top bar:

- **Command board** — blast-radius graph and go/no-go cards. The hop control is investigative. The score uses one hop.
- **Issue panel** — the same assessment in the shape of the Jira issue panel. Switch issues with the chips.
- **Rovo agent** — runs one of the four actions and shows the tool result.
- **MCP trace** — runs the same four tools and shows the JSON-RPC trace.

Inside a real Jira site, the project page has a **Load the PAY demo train** control. That is the only path that substitutes the fixture. A live lookup that fails stays an error.

## Check one issue from the terminal

```bash
npm run shipgate:check -- --issue PAY-214
```

Exit 0 is GO, 2 is CONDITIONAL, 3 is NO-GO, 1 is an error. The CLI scores the demo train. It is the same engine the panel uses.

## How a verdict is built

`src/graph/teamworkGraph.ts` loads one bundle per issue:

- Jira issue, changelog-free fields, issue links, subtasks, and remote links (`requestJira`).
- Confluence runbook and ADR by CQL, then the storage body and labels (`requestConfluence`).
- A service catalog page labeled `service-catalog`. If it is missing, blast radius stays on the components named on the issue. ShipGate does not invent downstream services.
- Teamwork Graph curated relationships for pull requests and deployments linked to the work item (`requestTeamworkGraph`, as the user). The app principal cannot query the graph. If the cloud id is missing, the graph call is skipped and a warning is recorded.

`normalizeBundle` is the only interpreter. The demo train is rendered to those same wire shapes in `src/fixtures/wire.ts` and then normalized. Fixture mode is on only when the caller passes `fixture: true` or sets `SHIPGATE_FIXTURES=1`.

Blast radius walks “who depends on me,” not the service’s own dependencies, so a token rotation does not inherit the ledger’s blast. Cycles stop. A blast is wide when two or more direct consumers are tier 1 or tier 2, or when there are three or more direct consumers.

## Sprint Sentinel access

Only a global Jira administrator can change app-wide Sprint Sentinel settings (digest space and thresholds) or publish a digest. A project administrator can start or stop watching their own project.

The Confluence copy of a digest follows the permissions of the configured Confluence space. The Teamwork Graph copy is visible only to the Jira administrator who last saved the settings or published a digest; scheduled digests and connector reconnections use that same administrator. If no such administrator has been recorded, Teamwork Graph ingestion is skipped until one saves the settings. Changing administrators updates subsequent ingestions, but earlier documents already sent to Teamwork Graph keep their previous permissions unless the same daily document is overwritten. Before deploying, review any digest destination saved by a project administrator under the previous rules.

## Develop

```bash
npm test          # vitest
npm run typecheck
npm run lint
npm run build     # static/ui/build, the Forge resource
npm run smoke     # production bundle has no fixture issue keys
npm run verify    # all of the above, in that order
```

The last local `npm test` run in this repository reported **35 tests passed** across 6 files (readiness and CLI exit codes, live client contract, Forge adapter, manifest, MCP stdio, Custom UI). Re-run `npm test` and trust that output over this sentence if they ever differ.

## Deploy to Forge

These steps need an Atlassian account. This repository does not contain an app id, a site URL, or an installation link, because none has been created.

1. Install the Forge CLI and log in: `npm install -g @forge/cli` then `forge login`.
2. `npm run build` so `static/ui/build` exists. The manifest resource `ui` points at that directory.
3. `forge register` from this directory. Forge writes `app.id` into `manifest.yml`. Commit that id only after it is real.
4. `forge deploy` to the development environment.
5. `forge install --site your-site.atlassian.net --product jira --environment development`.
6. Confirm the scopes when Jira prompts. The app asks for Jira work and user read, Confluence page read and search, and Teamwork Graph read for issues, pull requests, deployments, repositories, and services.
7. To hand a judge a site: `forge install --share` and follow the CLI prompt. The sharing link is printed by Forge. Do not paste a link this repository did not print.

After install:

- Open a Jira issue. The **ShipGate** panel shows the assessment for that issue.
- Open the project and choose **ShipGate**. The command board lists release candidates. Routes `board`, `agent`, and `mcp` are the three pages.
- In Rovo, the agent **ShipGate** can call the four actions. Other agents can call them too, because each action uses `actionVerb: GET`.
- The Rovo action module key in the manifest is `action`. That is the Forge key for what the contest brief calls a `rovo:action` module. There is no separate `rovo:action` key.

`forge lint` is worth running after register. It needs the CLI and a logged-in session, so CI does not run it.

## MCP and the agent skill

The manifest module `rovo:mcp` is named **ShipGate** and exposes the four tools. After the app is installed on a site, an Atlassian MCP client can see that server. Point a coding agent at the open skill:

```text
skills/shipgate/SKILL.md
```

Cursor, Claude Code, and Grok Bot can load that file as a project skill. It tells the agent to call the tool and to quote the verdict, and it documents the local fallback:

```bash
npm run mcp
```

That process speaks line-delimited JSON-RPC and stays up. A `tools/call` without `fixture: false` scores the demo train, so a judge can trace a tool before a site exists. On the Forge server, omit `fixture`. Live failures are not replaced with demo data.

## What was verified here

Verified on this machine, without an Atlassian login:

- `npm run typecheck` for the engine and the Custom UI
- `npm run lint`
- `npm test` (unit, resolver/client, manifest schema, MCP stdio, UI behavior)
- `npm run build` producing `static/ui/build`
- `npm run smoke` confirming the production bundle does not contain `PAY-214` and that `manifest.yml` has no `app.id`
- `npm run preview` serving the workbench on port 4471

Not verified, because each one needs `forge login` on a real site:

- `forge register` (this is what creates the app id)
- `forge deploy`
- `forge install`
- a sharing installation link
- a live call against Jira, Confluence, or Teamwork Graph

The live client is still wired and tested against a scripted `ProductApi`: the Forge adapter test asserts the issue request path, and the client test asserts that a missing cloud id skips Teamwork Graph instead of inventing pull requests.

## Layout

```text
manifest.yml                 Forge modules
src/engine/                  score, blast, drift, checklist
src/graph/teamworkGraph.ts   live API client and the only normalizer
src/fixtures/                demo train rendered as wire payloads
src/actions.ts               the four Rovo / MCP handlers
src/index.ts                 Forge resolver
src/mcp/                     JSON-RPC tools, shared with the Forge actions
static/ui/                   Custom UI and the preview workbench
skills/shipgate/SKILL.md     skill for third-party coding agents
```

License: Apache-2.0. Copyright 2026 LevelUpWorld.

## Trusted cloud identification

ShipGate takes `cloudId` from the trusted Forge invocation context: `context.cloudId`, `context.extension.cloudId`, `context.installContext`, or `context.installation.contexts`. Rovo actions receive `installContext` in the Forge function's second argument.

A `cloudId` supplied in the request payload or in `payload.context` must equal that trusted value; otherwise the request is rejected with `BAD_CLOUD_ID`. If the trusted context identifies a site only through `siteUrl`, an operator can optionally set the Forge environment variable `SHIPGATE_SITE_CLOUD_IDS` to a JSON mapping such as `{"https://site.atlassian.net":"cloud-id"}`.
