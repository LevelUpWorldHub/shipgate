# Devpost submission — ShipGate

Paste the sections below into the Codegeist 2026 form. Do not add an installation link until `forge install --share` has printed one. This repository has not been registered, deployed, or installed. There is no Forge app id to paste.

## Tagline

Context-aware release readiness and blast-radius guardian for Jira, Confluence, Bitbucket, Rovo, and Teamwork Graph.

## About the project

ShipGate is the go/no-go stamp a software team can audit.

A release ticket already knows more than the status field shows. The Confluence runbook might be eight months old. The ADR might still say Proposed. A subtask called “rollback drill” might be sitting in To Do. Three services might depend on the one you are about to rotate. That evidence is split across Jira, Confluence, Bitbucket, and Teamwork Graph, and the person who has to say “ship it” is usually looking at one tab.

ShipGate loads that context into one graph and scores it with a published deduction table. The score starts at 100. GO needs 90 or higher and zero hard rules. An active SEV1 on the blast path, an open release blocker, or a missing rollback on auth, payments, or a migration is a NO-GO even when the rest of the page looks calm. Every deduction names the evidence: the page title, the incident key, the blocker, the deployment.

The same function is the Jira issue panel, the project command board, four Rovo actions, and an Atlassian MCP server. A coding agent with `skills/shipgate/SKILL.md` can run the check before a merge and is told, in the skill, not to invent a verdict the tool did not return.

## The demo moment

Open the command board on the Payments train. PAY-214, Auth token rotation 2.4.0, is stamped NO-GO 33. The graph shows token-service and the three services that consume it: checkout-api, mobile-session, and partner-gateway. The findings name a Confluence runbook last updated in April that still says version 1.9.0, an untested rollback, and the open blocker PAY-215. One click drafts a rollback checklist that names those services and refuses to roll forward while the blocker is open.

## Built with

Atlassian Forge (Jira issue panel, Jira project page, Rovo agent, Rovo actions, Atlassian MCP), Teamwork Graph curated relationships, Confluence, Jira, TypeScript, React.

## How to try it before you have a site

```bash
npm ci
npm run preview
```

Open http://127.0.0.1:4471/ and follow DEMO_SCRIPT.md. `npm test` runs the scoring, client, manifest, MCP, and UI checks. `npm run verify` is the full local gate.

## Testing instructions for judges

1. `npm ci` on Node 22, then `npm run verify`. Expect typecheck, lint, tests, the Custom UI build, and the smoke check to pass. The smoke check fails if the production bundle contains the fixture issue key or if `manifest.yml` has an invented `app.id`.
2. `npm run preview`. On the command board, confirm the four stamps: PAY-214 NO-GO 33, PAY-310 GO 100, PAY-256 CONDITIONAL 86, PAY-118 NO-GO 9.
3. Leave PAY-214 selected. Confirm the downstream roster lists checkout-api, mobile-session, and partner-gateway. Set hops to 2 and confirm partner-sandbox appears. The score stays 33.
4. Open the issue panel and switch to PAY-310. Confirm the stamp is GO and the findings list is empty of deductions.
5. Open the Rovo agent surface, choose **Draft rollback checklist**, and run it for PAY-214. Confirm the steps name the last good production version and the open blocker.
6. Open the MCP surface and run all four tools. Each row should show a result for the same issue. This is the trace the `rovo:mcp` server returns.
7. `npm run shipgate:check -- --issue PAY-214` should print `NO_GO 33 PAY-214` and exit 3. `--issue PAY-310` should exit 0.
8. Forge deploy is the remaining path, and it needs your login. `forge login`, `forge register` (this writes the real app id), `npm run build`, `forge deploy`, `forge install` on your development site. Then open a Jira issue for the panel and the project page for the board. Use **Load the PAY demo train** on the board if the site has no PAY project. A sharing link, if you want one, comes from `forge install --share`. We have not generated one.

## Bonus prize — Best Agents

ShipGate’s Rovo agent is a guardian with a short prompt and four tools. The prompt forbids the agent from inventing a GO, CONDITIONAL, or NO_GO. It has to call a tool and quote the score, the formula, the hard rules, and the evidence titles. If the tool errors, the agent says what failed.

The tools are Forge `action` modules, which is the manifest key for the Rovo actions the contest describes as `rovo:action`:

- `evaluate-release-readiness`
- `trace-blast-radius`
- `draft-rollback-checklist`
- `check-runbook-drift`

Each action is `actionVerb: GET`, so automation rules and other Rovo agents can invoke them without a side effect. The checklist is text. Nothing is deployed, transitioned, or commented. The agent lists the same four keys the MCP server lists, so a teammate and another agent get one contract.

Conversation starters are the demo itself: “Is PAY-214 safe to ship?”, “Trace the blast radius for the ledger migration”, “Draft a rollback checklist for the token rotation”, “Has the payments runbook drifted?”

## Bonus prize — Best app with Atlassian MCP

One `rovo:mcp` module, named ShipGate (under the 30 character limit), exposes the four actions as MCP tools. There is a single MCP module, which is what the platform allows. The tool list in the manifest is the same array the in-process MCP registry uses, and a test fails if they diverge.

Third-party agents do not need to learn a private protocol. `skills/shipgate/SKILL.md` is Apache-2.0 and written for Cursor, Claude Code, and Grok Bot. It says when to call ShipGate, which tool answers which question, how to read the exit codes of `npm run shipgate:check`, and what the agent must not do: invent a verdict, invent downstream services, or invent an installation link.

For a judge without a site, `npm run mcp` is a line-delimited JSON-RPC server that stays up and, by default, scores the demo train through the same handlers the Forge functions export. The preview’s MCP surface shows the trace of a four-tool run.

## Bonus prize — Best apps with Teamwork Graph integration

`src/graph/teamworkGraph.ts` is the integration. It calls the curated Teamwork Graph relationships for pull requests and deployments linked to a Jira work item, using `api.asUser().requestTeamworkGraph`, because the app principal is not allowed to query the graph. The issue is addressed as `ari:cloud:jira:${cloudId}:issue/${numericId}`. A missing cloud id skips the call and records a warning. A missing scope returns an empty connection. The client does not invent a pull request to fill the gap.

Those relationships join a graph the app builds from the rest of the release context: the Jira issue and its blockers, the Confluence runbook and ADR, the service catalog (a Confluence page labeled `service-catalog`), service owners, and incident history. Blast radius is a walk of “who depends on me,” so the token rotation’s consumers stay checkout-api, mobile-session, and partner-gateway, and the ledger’s SEV1 stays on the ledger migration.

ShipGate does not ship a custom Teamwork Graph connector. An app that registers a connector cannot also call the GraphQL API. The product consumes the graph Atlassian already maintains and makes the release question answerable. The offline train is rendered into the same connection shape the live query returns, then passed through the one normalizer, so the preview and the production path cannot drift apart quietly.
