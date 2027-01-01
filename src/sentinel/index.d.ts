// Types for the ported Sprint Sentinel entry points (plain JS module).
export declare const handler: unknown;
export declare function scheduledScan(event?: unknown, context?: unknown): Promise<void>;
export declare function scheduledDigest(event?: unknown, context?: unknown): Promise<void>;
export declare function onIssueEvent(event?: unknown): Promise<void>;
export declare function onConnectionChange(event?: unknown): Promise<unknown>;
export declare function actionScanProject(payload: unknown, context?: unknown): Promise<unknown>;
export declare function actionExplainIssue(payload: unknown, context?: unknown): Promise<unknown>;
export declare function actionListPending(payload: unknown, context?: unknown): Promise<unknown>;
export declare function actionProjectHealth(payload: unknown, context?: unknown): Promise<unknown>;
export declare function actionGraphContext(payload: unknown, context?: unknown): Promise<unknown>;
export declare function actionProposeFix(payload: unknown, context?: unknown): Promise<unknown>;
export declare function actionApproveFix(payload: unknown, context?: unknown): Promise<unknown>;
export declare function actionDismissFix(payload: unknown, context?: unknown): Promise<unknown>;
export declare function actionWriteDigest(payload: unknown, context?: unknown): Promise<unknown>;
