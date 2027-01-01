// Server-side license check for the combined ShipGate + Sprint Sentinel Forge app.
// Paid via Atlassian: the license arrives from the platform as context.license.
// A license flag sent by the client (payload) is never read.
//
// Fail closed: paid features are allowed only when the platform sends a license
// object with active === true (and, for trials, when TRIAL_UNLOCKS_PAID is true).
// A missing, null, or non-object context.license means unlicensed. That is the
// production rule for an unlicensed install and for any invocation that carries
// no license.
//
// Development installs of an unlisted app get no license from the platform.
// They can be unlocked only by the explicit environment variable
// LICENSE_DEV_OVERRIDE=1, and only when the Forge runtime reports DEVELOPMENT or STAGING:
//   forge variables set -e development LICENSE_DEV_OVERRIDE 1
// It is never on by default and is ignored in production and unknown environments.

export const UNLICENSED_CODE = 'UNLICENSED';
export const UNLICENSED_MESSAGE =
  'ShipGate + Sprint Sentinel is not licensed on this site. Ask a site admin to start or renew the subscription in Atlassian Administration.';

export const LICENSE_DEV_OVERRIDE_ENV = 'LICENSE_DEV_OVERRIDE';

/**
 * Policy, pending Mark's decision: an active trial / evaluation license
 * (isEvaluation === true or type === 'TRIAL') unlocks paid features.
 * Set to false to make trials behave like an inactive license.
 */
export const TRIAL_UNLOCKS_PAID = true;

function overrideFlagSet() {
  try {
    return typeof process !== 'undefined' && process?.env?.[LICENSE_DEV_OVERRIDE_ENV] === '1';
  } catch {
    return false;
  }
}

const NON_PRODUCTION_ENVIRONMENTS = new Set(['DEVELOPMENT', 'STAGING']);
const offlineLocalContext = Object.freeze({});

function devOverrideEnabled(ctx) {
  try {
    if (!overrideFlagSet()) return false;
    // The same platform runtime is read by getAppContext() from @forge/api.
    // Client payloads and environment variables cannot select the Forge environment.
    const runtime = globalThis.__forge_runtime__;
    const environment = runtime?.appContext?.environmentType;
    if (!NON_PRODUCTION_ENVIRONMENTS.has(environment)) return false;
    for (const candidate of [ctx?.environmentType, ctx?.context?.environmentType]) {
      if (candidate !== undefined && candidate !== environment) return false;
    }
    return true;
  } catch {
    return false;
  }
}

/** Offline fixture-only stdio MCP support. Never grants access inside a Forge runtime. */
export function localOfflineLicenseContext() {
  try {
    if (globalThis.__forge_runtime__ !== undefined || !overrideFlagSet()) return undefined;
    if (process.env.NODE_ENV === 'production') return undefined;
    return offlineLocalContext;
  } catch {
    return undefined;
  }
}

function hasLicenseField(value) {
  if (!value || typeof value !== 'object') return false;
  if (Object.prototype.hasOwnProperty.call(value, 'license')) return true;
  const nested = value.context;
  return Boolean(nested && typeof nested === 'object' && Object.prototype.hasOwnProperty.call(nested, 'license'));
}

/**
 * Pick the object that carries the platform license for a function invoked as
 * (event, context), such as triggers, scheduled triggers, and the graph connector.
 * The context argument wins when it carries a license field; otherwise the event
 * is used when it carries one. If neither does, the result has no license and
 * fails closed.
 * @param {unknown} event
 * @param {unknown} context
 */
export function licenseContext(event, context) {
  if (hasLicenseField(context)) return context;
  if (hasLicenseField(event)) return event;
  if (context && typeof context === 'object') return context;
  return event;
}

/**
 * @param {unknown} context Forge invocation context (resolver context, action context, or trigger event).
 * @returns {{ licensed: boolean, state: 'active'|'trial'|'inactive'|'missing'|'development', type: string|null, isEvaluation: boolean, trialEndDate: string|null, subscriptionEndDate: string|null }}
 */
export function readLicense(context) {
  if (context === offlineLocalContext) {
    return localOfflineLicenseContext() === offlineLocalContext
      ? { licensed: true, state: 'development', type: null, isEvaluation: false, trialEndDate: null, subscriptionEndDate: null }
      : { licensed: false, state: 'missing', type: null, isEvaluation: false, trialEndDate: null, subscriptionEndDate: null };
  }
  const ctx = context && typeof context === 'object' ? context : {};
  const license = ctx.license ?? (ctx.context && typeof ctx.context === 'object' ? ctx.context.license : undefined);
  if (license === undefined || license === null || typeof license !== 'object' || Array.isArray(license)) {
    if (devOverrideEnabled(ctx)) {
      return { licensed: true, state: 'development', type: null, isEvaluation: false, trialEndDate: null, subscriptionEndDate: null };
    }
    return { licensed: false, state: 'missing', type: null, isEvaluation: false, trialEndDate: null, subscriptionEndDate: null };
  }
  const active = license.active === true;
  const isEvaluation = license.isEvaluation === true || license.type === 'TRIAL';
  const licensed = active && (isEvaluation ? TRIAL_UNLOCKS_PAID === true : true);
  return {
    licensed,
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
