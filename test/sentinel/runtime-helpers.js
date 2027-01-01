// Shared mocked Forge API for runtime client tests.
import { mock } from 'node:test';

export const state = { calls: [], user: null, app: null };

function client(principal) {
  const request = (service) => async (url, options) => {
    state.calls.push({ principal, service, url: String(url), options });
    const handler = state[principal];
    if (!handler) throw new Error('Unexpected ' + principal + ' request');
    return handler(String(url), options);
  };
  return { requestJira: request('jira'), requestConfluence: request('confluence') };
}

export function response(status, body = {}) {
  return { status, ok: status >= 200 && status < 300, text: async () => JSON.stringify(body), json: async () => body };
}

const apiMock = {
  asUser: () => client('user'),
  asApp: () => client('app'),
  route: (strings, ...values) => String.raw({ raw: strings }, ...values.map(String)),
};
if (Number(process.versions.node.split('.')[0]) >= 24) mock.module('@forge/api', { exports: { default: apiMock } });
else mock.module('@forge/api', { defaultExport: apiMock, namedExports: { route: apiMock.route } });

export function reset() {
  state.calls = [];
  state.user = null;
  state.app = null;
}
