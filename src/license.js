// Server-side license check for the combined ShipGate + Sprint Sentinel Forge app.
// Paid via Atlassian: the license arrives from the platform as context.license.
// A license flag sent by the client (payload) is never read.
//
// context.license is undefined for apps that are not listed on the Marketplace,
// free apps, and custom environments (including development installs without
// --license). Those count as "development" and keep full functionality, so the
// app stays usable before listing. Once listed, an unlicensed production
// install gets license.active === false and paid features are refused.

export const UNLICENSED_CODE = 'UNLICENSED';
export const UNLICENSED_MESSAGE =
  'ShipGate + Sprint Sentinel is not licensed on this site. Ask a site admin to start or renew the subscription in Atlassian Administration.';

/**
 * @param {unknown} context Forge invocation context (resolver context, action context, or trigger event).
 * @returns {{ licensed: boolean, state: 'active'|'trial'|'inactive'|'development', type: string|null, isEvaluation: boolean, trialEndDate: string|null, subscriptionEndDate: string|null }}
 */
export function readLicense(context) {
  const ctx = context && typeof context === 'object' ? context : {};
  const license = ctx.license ?? (ctx.context && typeof ctx.context === 'object' ? ctx.context.license : undefined);
  if (license === undefined || license === null || typeof license !== 'object') {
    return { licensed: true, state: 'development', type: null, isEvaluation: false, trialEndDate: null, subscriptionEndDate: null };
  }
  const active = license.active === true;
  const isEvaluation = license.isEvaluation === true || license.type === 'TRIAL';
  return {
    licensed: active,
    state: active ? (isEvaluation ? 'trial' : 'active') : 'inactive',
    type: typeof license.type === 'string' ? license.type : null,
    isEvaluation,
    trialEndDate: typeof license.trialEndDate === 'string' ? license.trialEndDate : null,
    subscriptionEndDate: typeof license.subscriptionEndDate === 'string' ? license.subscriptionEndDate : null,
  };
}

/** @param {unknown} context */
export function isLicensed(context) {
  return readLicense(context).licensed;
}

export function unlicensedError() {
  return { code: UNLICENSED_CODE, message: UNLICENSED_MESSAGE };
}
