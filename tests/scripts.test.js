import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findLeakedSecrets, validateRepository, validateWorkflowObject } from '../scripts/validate-workflows.js';
import { scrubWorkflowObject } from '../scripts/scrub-credentials.js';
import { buildApiUrl, computeDiff, fetchAllWorkflows, resolveWorkflowReferences } from '../scripts/sync-to-n8n.js';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('all repository workflows pass strict validation', () => {
  const report = validateRepository(ROOT_DIR, { strict: true });
  assert.equal(report.valid, true, `Validation errors: ${JSON.stringify(report.results, null, 2)}`);
  assert.equal(report.totalWorkflows, 7);
  assert.equal(report.totalErrors, 0);
});

test('validator rejects hardcoded credential id, webhookId, instanceId, and literal secrets', () => {
  const dirtyWorkflow = {
    name: 'Dirty Test Workflow',
    active: true,
    meta: { instanceId: 'abc-123-instance' },
    settings: { executionOrder: 'v1' },
    nodes: [
      {
        id: 'n1',
        name: 'Inbound Webhook',
        type: 'n8n-nodes-base.webhook',
        typeVersion: 2,
        position: [100, 100],
        webhookId: 'hardcoded-wh-id',
        parameters: {}
      },
      {
        id: 'n2',
        name: 'Slack Notify',
        type: 'n8n-nodes-base.slack',
        typeVersion: 2,
        position: [300, 100],
        credentials: {
          slackApi: { id: 'cred-999', name: 'Slack Ops Bot' }
        },
        parameters: {
          apiKey: 'sk-proj-1234567890abcdef1234567890'
        }
      }
    ],
    connections: {
      'Inbound Webhook': {
        main: [[{ node: 'MissingNode', type: 'main', index: 0 }]]
      }
    }
  };

  const result = validateWorkflowObject(dirtyWorkflow, { isSubWorkflow: false, strict: true });
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((e) => e.includes('active')));
  assert.ok(result.errors.some((e) => e.includes('errorWorkflow')));
  assert.ok(result.errors.some((e) => e.includes('MissingNode')));
  assert.ok(result.errors.some((e) => e.includes('Validate/Sanitize')));
  assert.ok(result.errors.some((e) => e.includes('meta.instanceId')));
  assert.ok(result.errors.some((e) => e.includes('webhookId')));
  assert.ok(result.errors.some((e) => e.includes('cred-999')));
  assert.ok(result.errors.some((e) => e.includes('OpenAI/Anthropic key')));
});

test('scrubWorkflowObject strips sensitive metadata and is idempotent', () => {
  const raw = {
    name: 'Test Scrub',
    active: true,
    versionId: 'v-123',
    staticData: { lastRun: 1 },
    meta: { instanceId: 'inst-1' },
    settings: { executionOrder: 'v1', errorWorkflow: 'Global Error Handler' },
    nodes: [
      {
        id: 'n1',
        name: 'HTTP Call',
        type: 'n8n-nodes-base.httpRequest',
        typeVersion: 4.2,
        position: [100, 200],
        webhookId: 'wh-123',
        credentials: {
          httpHeaderAuth: { id: 'secret-id-42', name: 'My Auth' }
        },
        parameters: {
          authHeader: 'Bearer superSecretToken1234567890',
          slackUrl: ['https://hooks.slack.com', 'services', 'T00000000', 'B00000000', 'XXXXXXXXXXXXXXXXXXXXXXXX'].join('/')
        }
      }
    ],
    connections: {}
  };

  const once = scrubWorkflowObject(raw);
  const twice = scrubWorkflowObject(once);

  assert.deepEqual(once, twice);
  assert.equal(once.active, false);
  assert.equal(once.versionId, undefined);
  assert.equal(once.staticData, undefined);
  assert.equal(once.meta, undefined);
  assert.equal(once.nodes[0].webhookId, undefined);
  assert.equal(once.nodes[0].credentials.httpHeaderAuth.id, undefined);
  assert.equal(once.nodes[0].credentials.httpHeaderAuth.name, 'My Auth');
  assert.ok(once.nodes[0].parameters.authHeader.includes('$env.'));
  assert.ok(once.nodes[0].parameters.slackUrl.includes('$env.'));
});

test('sync-to-n8n helpers build URLs, resolve sub-workflow names, and compute diff', () => {
  assert.equal(buildApiUrl('https://n8n.example.com/', '/workflows'), 'https://n8n.example.com/api/v1/workflows');

  const wf = {
    name: 'Main Flow',
    settings: { errorWorkflow: 'Global Error Handler' },
    nodes: [
      {
        id: 'exec-1',
        name: 'Call Notifier',
        type: 'n8n-nodes-base.executeWorkflow',
        typeVersion: 1.1,
        position: [0, 0],
        parameters: { workflowId: 'Reusable Notifier' }
      }
    ]
  };

  const resolved = resolveWorkflowReferences(wf, new Map([
    ['Global Error Handler', 'wf-err-99'],
    ['Reusable Notifier', 'wf-noti-77']
  ]));

  assert.equal(resolved.settings.errorWorkflow, 'wf-err-99');
  assert.equal(resolved.nodes[0].parameters.workflowId, 'wf-noti-77');

  const diff = computeDiff(
    [{ name: 'A', nodes: [1, 2] }, { name: 'B', nodes: [1] }],
    [{ name: 'B', nodes: [1, 2, 3] }, { name: 'Legacy', nodes: [1] }]
  );
  assert.deepEqual(diff.create, ['A']);
  assert.equal(diff.update[0].name, 'B');
  assert.deepEqual(diff.remoteOnly, ['Legacy']);
});

test('an $env reference in a string does not hide a hardcoded secret next to it', () => {
  const stripeKey = ['sk', 'live', 'abcdefghijklmnop1234'].join('_');
  const workflow = {
    name: 'Mixed Env And Secret',
    nodes: [
      {
        id: 'n1',
        name: 'Code',
        type: 'n8n-nodes-base.code',
        typeVersion: 2,
        position: [0, 0],
        parameters: {
          jsCode: `const url = $env.API_URL;\nconst key = '${stripeKey}';`,
          safeHeader: '={{ "Bearer " + $env.API_TOKEN }}'
        }
      }
    ],
    connections: {}
  };

  const issues = findLeakedSecrets(workflow);
  assert.ok(issues.some((e) => e.includes('Stripe secret key') && e.includes('jsCode')));
  assert.ok(!issues.some((e) => e.includes('safeHeader')));

  const scrubbed = scrubWorkflowObject(workflow);
  assert.ok(!scrubbed.nodes[0].parameters.jsCode.includes(stripeKey));
  assert.ok(scrubbed.nodes[0].parameters.jsCode.includes('$env.API_URL'));
  assert.equal(scrubbed.nodes[0].parameters.safeHeader, workflow.nodes[0].parameters.safeHeader);
  assert.deepEqual(findLeakedSecrets(scrubbed), []);
});

test('fetchAllWorkflows follows nextCursor across pages', async () => {
  const requested = [];
  const pages = {
    'workflows?limit=2': { data: [{ id: '1' }, { id: '2' }], nextCursor: 'c1' },
    'workflows?limit=2&cursor=c1': { data: [{ id: '3' }], nextCursor: null }
  };
  const all = await fetchAllWorkflows(async (endpoint) => {
    requested.push(endpoint);
    return pages[endpoint];
  }, { pageSize: 2 });
  assert.deepEqual(all.map((w) => w.id), ['1', '2', '3']);
  assert.deepEqual(requested, Object.keys(pages));
});

test('fetchAllWorkflows stops on a repeated cursor', async () => {
  let calls = 0;
  const all = await fetchAllWorkflows(async () => {
    calls += 1;
    return { data: [{ id: String(calls) }], nextCursor: 'same' };
  });
  assert.equal(calls, 2);
  assert.equal(all.length, 2);
});
