export type LicenseState = 'active' | 'trial' | 'inactive' | 'missing' | 'development';
export interface LicenseInfo {
  licensed: boolean;
  state: LicenseState;
  type: string | null;
  isEvaluation: boolean;
  trialEndDate: string | null;
  subscriptionEndDate: string | null;
}
export declare const UNLICENSED_CODE: 'UNLICENSED';
export declare const UNLICENSED_MESSAGE: string;
export declare const LICENSE_DEV_OVERRIDE_ENV: 'LICENSE_DEV_OVERRIDE';
export declare const TRIAL_UNLOCKS_PAID: boolean;
export declare function licenseContext(event: unknown, context: unknown): unknown;
export declare function readLicense(context: unknown): LicenseInfo;
export declare function localOfflineLicenseContext(): unknown;
export declare function isLicensed(context: unknown): boolean;
export declare function unlicensedError(): { code: 'UNLICENSED'; message: string };
