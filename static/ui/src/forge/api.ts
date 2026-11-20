import { invoke, view } from '@forge/bridge';

export interface ForgeContext {
  cloudId?: string;
  extension?: {
    type?: string;
    issue?: { key?: string };
    project?: { key?: string };
  };
}

export async function readContext(): Promise<ForgeContext> {
  return view.getContext() as Promise<ForgeContext>;
}

export async function callForge<T>(name: string, payload: Record<string, unknown>): Promise<T> {
  return invoke(name, payload) as Promise<T>;
}
