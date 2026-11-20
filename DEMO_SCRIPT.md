# Demo script

Target length: under 4 minutes 30 seconds. Record against `npm run preview` so the demo does not depend on a tenant. Speak the lines. Click where the beat says to click.

**0:00 — The problem (20s)**

"A release is a pile of tabs. The ticket is in Jira, the runbook is in Confluence, the deploy is in Bitbucket, and the services that will actually break are in someone else's head. ShipGate puts that context on one board and refuses to guess."

**0:20 — Four stamps (50s)**

Open the command board. Point at the four cards as you name them.

"Payments is shipping four things today. The hotfix is a GO at 100. The retry policy is conditional at 86, because the rollback drill was never recorded. The ledger migration is a NO-GO at 9: there is an active SEV1 on ledger-db and an open blocker. The one I care about is the token rotation."

**1:10 — PAY-214, the graph (60s)**

PAY-214 is already selected. Stay on the graph.

"Auth token rotation, version 2.4.0. Score 33. Formula on the stamp: 100 minus 67. The graph is the release, the change, who consumes it, and the evidence. token-service fans out to checkout-api, mobile-session, and partner-gateway. The hop control is investigative. The score uses one hop, so turning it to two adds partner-sandbox and does not rescore the ticket."

Move the hop control to 2, then back to 1.

**2:10 — Why it is a no-go (40s)**

Scroll the findings.

"The runbook was last touched in April and still says version 1.9.0. Communications is missing. The rollback section is there and untested. ADR-041 is still Proposed. PAY-215, the rollback drill, is an open release blocker. Historical incident INC-771 is on the page as history. It is not an active SEV1, and the active SEV1 in this train is on the ledger, which this change does not touch."

**2:50 — One click, a checklist (40s)**

Open the Agent surface. Run **Draft rollback checklist** on PAY-214.

"The agent does not write a verdict. It calls the same action a teammate or another agent can call. The checklist names the last good production deploy, the three downstream owners, and it will not tell you to roll forward while PAY-215 is open. Nothing is executed."

**3:30 — MCP and the skill (40s)**

Open the MCP surface. Run all four tools.

"Those four actions are also the MCP tools, so Cursor, Claude Code, or Grok Bot can call them through `skills/shipgate/SKILL.md` before a merge. Locally, `npm run shipgate:check -- --issue PAY-214` exits 3. Exit 0 would be the hotfix."

**4:10 — Close (15s)**

"Same engine in the panel, the board, Rovo, and MCP. Live mode calls Jira, Confluence, and Teamwork Graph. The preview is the wire format of that mode, so a judge can click the whole product before anyone logs in. ShipGate. Context on the ticket. A stamp you can audit."

Stop by 4:25.
