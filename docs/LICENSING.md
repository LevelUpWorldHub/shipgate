# Licensing: ShipGate + Sprint Sentinel

The combined app is meant to be listed on the Atlassian Marketplace as **Paid via Atlassian**. Forge Marketplace apps can only be Free or Paid via Atlassian, so there is no Stripe billing inside the app.

## Manifest
`app.licensing.enabled: true`.

## Server-side check
`src/license.js` reads `context.license` from the Forge invocation context. A license flag sent by the client is never read.

| `context.license` | State | Paid features |
|---|---|---|
| `active: true`, not evaluation | active | allowed |
| `active: true`, evaluation/trial | trial | allowed |
| `active: false` | inactive | refused with `UNLICENSED` and a message telling a site admin to renew in Atlassian Administration |
| missing (`undefined`) | development | allowed. Atlassian documents `license` as undefined for unlisted apps, free apps, and custom environments, which includes development installs without `--license`. |

Gated entry points:
- ShipGate resolvers `getReleaseAssessment`, `getProjectBoard`, `runShipgateAction`, and the four Rovo/MCP actions.
- Sprint Sentinel resolvers `getProjectView`, `getIssueView`, `getConfluenceView`, `scanNow`, `setWatch`, `saveSettings`, `decide`, `writeDigest`, and the nine Rovo/MCP actions.
- Sprint Sentinel scheduled scan, daily digest, issue trigger, and graph connector skip when the event carries an inactive license. The issue trigger and both schedules also set `filter.appIsLicensed: true`.

`getLicenseStatus` stays available when unlicensed so both UIs can show the unlicensed state.

The license check runs before, and does not replace, the security fixes: ShipGate reads run as the calling user (`asUser`), and Sprint Sentinel keeps its admin checks on settings writes and browse checks on project reads.

## Testing license states
In development: `forge install --license active|inactive|trial`. Not run for this PR.

## Before listing
- A licensed version deployed to production cannot be installed until the Marketplace listing is approved.
- Listing, pricing, and production deploys need Mark's decision.
