# Licensing: ShipGate + Sprint Sentinel

The combined app is meant to be listed on the Atlassian Marketplace as **Paid via Atlassian**. Forge Marketplace apps can only be Free or Paid via Atlassian, so there is no Stripe billing inside the app.

## Manifest
`app.licensing.enabled: true`.

## Server-side check (fail closed)
`src/license.js` reads `context.license` from the Forge invocation context. A license flag sent by the client is never read.

| `context.license` | State | Paid features |
|---|---|---|
| `active: true`, not evaluation | active | allowed |
| `active: true`, evaluation/trial (`isEvaluation: true` or `type: 'TRIAL'`) | trial | allowed while `TRIAL_UNLOCKS_PAID` is `true` (pending Mark's decision) |
| `active: false`, or an object without `active: true` | inactive | refused with `UNLICENSED` and a message telling a site admin to renew in Atlassian Administration |
| missing, `null`, or not an object (`false`, a string, a number, an array) | missing | refused, unless the development override below is set |

In production, a missing license means unlicensed.

## Development override
Development installs of an unlisted app receive no license from the platform. To keep working on them, set the environment variable only in the development environment:

```
forge variables set -e development LICENSE_DEV_OVERRIDE 1
```

- Only the exact value `1` unlocks a missing license, and the state is reported as `development`.
- It is never on by default.
- It never turns an explicit inactive license into a licensed one.
- The Forge runtime environment, read from the same platform value as `getAppContext().environmentType`, must be `DEVELOPMENT` or `STAGING`. In `PRODUCTION`, or when the runtime or environment is missing or unknown, the override is ignored.
- The local stdio MCP server (`npm run mcp`) runs outside Forge and only serves offline fixtures. It needs the same variable in the local shell. That local exception does not apply inside a Forge runtime or when `NODE_ENV=production`.

## Background handlers
`scheduledScan`, `scheduledDigest`, `onIssueEvent`, and `onConnectionChange` are called as `(event, context)`. Each checks the license from the context argument (or from the event when the context carries none) before any KVS read or write. The issue trigger and both schedules also set `filter.appIsLicensed: true`. The `graph:connector` manifest schema has no `filter` and rejects `unlicensedAccess`, so the connector relies on the code check in `onConnectionChange`.

## Gated entry points
- ShipGate resolvers `getReleaseAssessment`, `getProjectBoard`, `runShipgateAction`, and the four Rovo/MCP actions.
- Sprint Sentinel resolvers `getProjectView`, `getIssueView`, `getConfluenceView`, `scanNow`, `setWatch`, `saveSettings`, `decide`, `writeDigest`, and the nine Rovo/MCP actions.
- Sprint Sentinel scheduled scan, daily digest, issue trigger, and graph connector.

`getLicenseStatus` stays available when unlicensed so both UIs can show the unlicensed state.

The license check runs before, and does not replace, the security fixes: ShipGate reads run as the calling user (`asUser`), and Sprint Sentinel keeps its admin checks on settings writes and browse checks on project reads.

Property tests in `test/license-properties.test.ts` (fast-check, seed 20261226) cover random license states for every entry point.

## Testing license states
In development: `forge install --license active|inactive|trial`. Not run for this PR.

## Before listing
- A licensed version deployed to production cannot be installed until the Marketplace listing is approved.
- Listing, pricing, and production deploys need Mark's decision.
