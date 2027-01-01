import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import yaml from 'js-yaml';
import * as actions from '../src/actions';
import * as sentinel from '../src/sentinel/index.js';
import { MCP_TOOLS } from '../src/mcp/protocol';

interface Manifest {
  app?: { id?: string; runtime?: { name?: string }; rovo?: { tag?: string; description?: string; keywords?: string[] } };
  modules: Record<string, unknown>;
  resources: { key: string; path: string }[];
  permissions: { scopes: string[] };
}

const fn0IsSentinel = (functionKey: string) => functionKey.startsWith('fn-') && !['fn-eval-readiness', 'fn-trace-blast', 'fn-draft-rollback', 'fn-runbook-drift'].includes(functionKey);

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
    // ShipGate plus the Sprint Sentinel modules ported in feat/shipgate-sentinel-licensed.
    expect(Object.keys(modules['jira:issuePanel'] as object)).toHaveLength(2);
    expect(Object.keys(modules['jira:projectPage'] as object)).toHaveLength(2);
    expect(Object.keys(modules['rovo:agent'] as object)).toHaveLength(2);
    expect(Object.keys(modules['rovo:mcp'] as object)).toHaveLength(2);
    const mcp = (modules['rovo:mcp'] as { name: string; tools: string[] }[])[0];
    expect(mcp.name.length).toBeLessThanOrEqual(30);
    expect(mcp.tools).toEqual(MCP_TOOLS.map((tool) => tool.key));
    const agent = (modules['rovo:agent'] as { actions: string[] }[])[0];
    expect(agent.actions).toEqual(mcp.tools);
    const sentinelMcp = (modules['rovo:mcp'] as { key: string; name: string; tools: string[] }[])[1];
    const sentinelAgent = (modules['rovo:agent'] as { key: string; actions: string[] }[])[1];
    expect(sentinelMcp.key).toBe('sprint-sentinel-mcp');
    expect(sentinelMcp.name.length).toBeLessThanOrEqual(30);
    for (const tool of sentinelMcp.tools) expect(sentinelAgent.actions).toContain(tool);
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
      'sentinel/index.actionScanProject': sentinel.actionScanProject,
      'sentinel/index.actionExplainIssue': sentinel.actionExplainIssue,
      'sentinel/index.actionListPending': sentinel.actionListPending,
      'sentinel/index.actionProjectHealth': sentinel.actionProjectHealth,
      'sentinel/index.actionGraphContext': sentinel.actionGraphContext,
      'sentinel/index.actionProposeFix': sentinel.actionProposeFix,
      'sentinel/index.actionApproveFix': sentinel.actionApproveFix,
      'sentinel/index.actionDismissFix': sentinel.actionDismissFix,
      'sentinel/index.actionWriteDigest': sentinel.actionWriteDigest,
      'actions.evaluateReleaseReadiness': actions.evaluateReleaseReadiness,
      'actions.traceBlastRadius': actions.traceBlastRadius,
      'actions.draftRollbackChecklist': actions.draftRollbackChecklist,
      'actions.checkRunbookDrift': actions.checkRunbookDrift,
    };
    for (const action of actionModules) {
      // ShipGate actions are read-only (GET). Sprint Sentinel keeps its own verbs; writes still need confirm plus admin/browse checks.
      if (!fn0IsSentinel(action.function)) expect(action.actionVerb).toBe('GET');
      else expect(['GET', 'CREATE', 'TRIGGER']).toContain(action.actionVerb);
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
