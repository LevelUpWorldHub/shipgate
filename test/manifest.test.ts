import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import yaml from 'js-yaml';
import * as actions from '../src/actions';
import { MCP_TOOLS } from '../src/mcp/protocol';

interface Manifest {
  app?: { id?: string; runtime?: { name?: string }; rovo?: { tag?: string; description?: string; keywords?: string[] } };
  modules: Record<string, unknown>;
  resources: { key: string; path: string }[];
  permissions: { scopes: string[] };
}

const manifest = yaml.load(readFileSync('manifest.yml', 'utf8')) as Manifest;

describe('manifest', () => {
  it('carries only the registered Forge app id and targets a current Node runtime', () => {
    // Registered with `forge register` on 2026-12-24; the id must be that real ARI, never a placeholder.
    expect(manifest.app?.id).toBe('ari:cloud:ecosystem::app/6e53dcc7-4242-4911-bd15-cf574d17aa69');
    expect(manifest.app?.runtime?.name).toBe('nodejs22.x');
  });

  it('declares app.rovo metadata required by forge lint before Jan 5, 2027', () => {
    // Covers fix commit 08b58348: forge lint requires app.rovo tag, description, and keywords.
    const rovo = manifest.app?.rovo;
    expect(rovo).toBeDefined();
    expect(typeof rovo?.tag).toBe('string');
    expect(rovo?.tag?.trim().length).toBeGreaterThan(0);
    expect(typeof rovo?.description).toBe('string');
    expect(rovo?.description?.trim().length).toBeGreaterThan(0);
    expect(Array.isArray(rovo?.keywords)).toBe(true);
    expect(rovo?.keywords?.length).toBeGreaterThan(0);
    for (const keyword of rovo?.keywords ?? []) {
      expect(typeof keyword).toBe('string');
      expect(keyword.trim().length).toBeGreaterThan(0);
    }
  });

  it('registers the issue panel, project page, agent, actions, and one MCP server', () => {
    const modules = manifest.modules;
    expect(Object.keys(modules['jira:issuePanel'] as object)).toHaveLength(1);
    expect(Object.keys(modules['jira:projectPage'] as object)).toHaveLength(1);
    expect(Object.keys(modules['rovo:agent'] as object)).toHaveLength(1);
    expect(Object.keys(modules['rovo:mcp'] as object)).toHaveLength(1);
    const mcp = (modules['rovo:mcp'] as { name: string; tools: string[] }[])[0];
    expect(mcp.name.length).toBeLessThanOrEqual(30);
    expect(mcp.tools).toEqual(MCP_TOOLS.map((tool) => tool.key));
    const agent = (modules['rovo:agent'] as { actions: string[] }[])[0];
    expect(agent.actions).toEqual(mcp.tools);
  });

  it('points every action at a real export and a GET verb', () => {
    const actionModules = manifest.modules.action as {
      key: string;
      function: string;
      actionVerb: string;
      description: string;
      inputs: Record<string, { title: string; type: string; required: boolean; description: string }>;
    }[];
    const functions = manifest.modules.function as { key: string; handler: string }[];
    const handlers: Record<string, unknown> = {
      'actions.evaluateReleaseReadiness': actions.evaluateReleaseReadiness,
      'actions.traceBlastRadius': actions.traceBlastRadius,
      'actions.draftRollbackChecklist': actions.draftRollbackChecklist,
      'actions.checkRunbookDrift': actions.checkRunbookDrift,
    };
    for (const action of actionModules) {
      expect(action.actionVerb).toBe('GET');
      expect(action.description.length).toBeGreaterThan(40);
      const fn = functions.find((item) => item.key === action.function);
      expect(fn).toBeTruthy();
      expect(typeof handlers[fn!.handler]).toBe('function');
      for (const input of Object.values(action.inputs)) {
        expect(input.title).toBeTruthy();
        expect(['string', 'integer', 'number', 'boolean']).toContain(input.type);
        expect(typeof input.required).toBe('boolean');
        expect(input.description.length).toBeGreaterThan(8);
      }
    }
    expect(new Set(actionModules.map((action) => action.key)).size).toBe(actionModules.length);
  });

  it('requests the graph scopes the curated queries return', () => {
    expect(manifest.permissions.scopes).toEqual(
      expect.arrayContaining([
        'read:jira-work',
        'read:page:confluence',
        'search:confluence',
        'read:graph:issue:jira',
        'read:graph:pull-request:external',
        'read:graph:deployment:external',
      ]),
    );
    expect(manifest.resources[0]).toEqual({ key: 'ui', path: 'static/ui/build' });
  });

  it('keeps the open skill aligned with the MCP tools', () => {
    const skill = readFileSync('skills/shipgate/SKILL.md', 'utf8');
    for (const tool of MCP_TOOLS) expect(skill).toContain(tool.key);
    expect(skill).toContain('Exit 0');
    expect(skill).toContain('Apache-2.0');
  });
});
