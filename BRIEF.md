# ShipGate brief

**ShipGate** is a release gate for software teams. It reads the Jira issue, the Confluence runbook and ADR, the Bitbucket pull request and deployment history that Teamwork Graph already linked, and the service catalog, then stamps GO, CONDITIONAL, or NO_GO with the arithmetic in the open.

Category: Apps for Software Teams. Bonus targets: Best Agents, Best app with Atlassian MCP, Best apps with Teamwork Graph integration.

## Finish-first scope

One pipeline, four surfaces.

1. A published scoring policy in `src/engine/rules.ts`. Same function for the preview, the Forge resolvers, the Rovo actions, the MCP tools, and the CLI.
2. A context graph in `src/graph/teamworkGraph.ts`. Live calls use `api.asApp().requestJira`, `requestConfluence`, and `api.asUser().requestTeamworkGraph`. The offline PAY train is rendered to the same wire shapes and passed through `normalizeBundle`. A live failure stays a failure.
3. Four read-only tools: `evaluate-release-readiness`, `trace-blast-radius`, `draft-rollback-checklist`, `check-runbook-drift`. They are Forge `action` modules (the Rovo action key), listed on the `rovo:agent`, and listed again on the single `rovo:mcp` server.
4. Two Jira surfaces that share the Custom UI: the issue panel, and the project page command board with the blast-radius graph.

The demo train is four issues in project PAY, frozen at 2026-11-20T18:00:00Z:

| Issue | Change | Verdict | Score |
|---|---|---|---|
| PAY-214 | Auth token rotation 2.4.0 | NO_GO | 33 |
| PAY-310 | Payments hotfix 2.4.1 | GO | 100 |
| PAY-256 | Partner retry 2.4.2 | CONDITIONAL | 86 |
| PAY-118 | Ledger migration 3.0.0 | NO_GO | 9 |

## The demo moment

Open the command board. PAY-214 is already selected and stamped **NO-GO 33**. The graph shows token-service and three downstream services: checkout-api, mobile-session, and partner-gateway. The findings name the stale Confluence runbook, the untested rollback, and the open blocker PAY-215. One click on **Draft rollback checklist** writes an ordered plan that names those three services and the blocker. That is the product.

## Cut list

- No Marketplace listing and no forged installation link. `app.id` is omitted until `forge register`.
- Read-only. ShipGate does not transition issues, post comments, or deploy.
- No model inside the score. Rovo may explain a tool result. It may not invent one. The agent prompt says so.
- No Bitbucket file API. Changed paths come from the issue description. Test evidence is what the runbook and the issue record, not a file-level coverage scan.
- No Teamwork Graph connector module. An app that ships a custom connector cannot also call the GraphQL API. ShipGate consumes curated relationships and builds the release graph in app code.
- No multi-project portfolio, no write-back of the checklist, no second scoring model.
