export type LicenseState = 'active' | 'trial' | 'inactive' | 'development';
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
export declare function readLicense(context: unknown): LicenseInfo;
export declare function isLicensed(context: unknown): boolean;
export declare function unlicensedError(): { code: 'UNLICENSED'; message: string };
