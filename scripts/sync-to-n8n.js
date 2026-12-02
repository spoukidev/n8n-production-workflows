import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { scrubWorkflowObject } from './scrub-credentials.js';

export function buildApiUrl(baseUrl, endpoint) {
  const cleanBase = String(baseUrl || '').replace(/\/+$/, '');
  const cleanEndpoint = String(endpoint || '').replace(/^\/+/, '');
  return `${cleanBase}/api/v1/${cleanEndpoint}`;
}

export function resolveWorkflowReferences(workflow, nameToIdMap) {
  const cloned = structuredClone(workflow);
  if (cloned.settings?.errorWorkflow && nameToIdMap.has(cloned.settings.errorWorkflow)) {
    cloned.settings.errorWorkflow = nameToIdMap.get(cloned.settings.errorWorkflow);
  }
  for (const node of cloned.nodes || []) {
    if (
      node.type === 'n8n-nodes-base.executeWorkflow' &&
      typeof node.parameters?.workflowId === 'string' &&
      nameToIdMap.has(node.parameters.workflowId)
    ) {
      node.parameters.workflowId = nameToIdMap.get(node.parameters.workflowId);
    }
  }
  return cloned;
}

export function computeDiff(localWorkflows, remoteWorkflows) {
  const remoteByName = new Map(remoteWorkflows.map((w) => [w.name, w]));
  const localByName = new Map(localWorkflows.map((w) => [w.name, w]));

  const create = [];
  const update = [];
  const remoteOnly = [];

  for (const local of localWorkflows) {
    const remote = remoteByName.get(local.name);
    if (!remote) {
      create.push(local.name);
    } else if ((local.nodes?.length || 0) !== (remote.nodes?.length || 0)) {
      update.push({ name: local.name, reason: `node count differs (${local.nodes?.length || 0} local vs ${remote.nodes?.length || 0} remote)` });
    } else {
      update.push({ name: local.name, reason: 'exists remotely (sync ready)' });
    }
  }

  for (const remote of remoteWorkflows) {
    if (!localByName.has(remote.name)) {
      remoteOnly.push(remote.name);
    }
  }

  return { create, update, remoteOnly };
}

function loadLocalWorkflows(rootDir, specificPath) {
  if (specificPath) {
    const abs = path.resolve(specificPath);
    return [{ filePath: abs, workflow: JSON.parse(fs.readFileSync(abs, 'utf8')) }];
  }
  const items = [];
  for (const group of ['sub-workflows', 'workflows']) {
    const dir = path.join(rootDir, group);
    if (!fs.existsSync(dir)) continue;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const wfPath = path.join(dir, entry.name, 'workflow.json');
      if (fs.existsSync(wfPath)) {
        items.push({ filePath: wfPath, workflow: JSON.parse(fs.readFileSync(wfPath, 'utf8')) });
      }
    }
  }
  return items;
}

async function apiRequest(baseUrl, apiKey, endpoint, options = {}) {
  const url = buildApiUrl(baseUrl, endpoint);
  const res = await fetch(url, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      'X-N8N-API-KEY': apiKey,
      ...(options.headers || {})
    }
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`n8n API ${res.status} on ${endpoint}: ${text}`);
  }
  return res.json();
}

export const MAX_LIST_PAGES = 1000;

// n8n's public API caps `limit` at 250 and returns `nextCursor` for further pages.
export async function fetchAllWorkflows(fetchPage, { pageSize = 250, maxPages = MAX_LIST_PAGES } = {}) {
  const all = [];
  const seen = new Set();
  let cursor = null;
  for (let page = 0; page < maxPages; page += 1) {
    const params = new URLSearchParams({ limit: String(pageSize) });
    if (cursor) params.set('cursor', cursor);
    const res = await fetchPage(`workflows?${params.toString()}`);
    all.push(...(res?.data || []));
    cursor = res?.nextCursor || null;
    if (!cursor || seen.has(cursor)) return all;
    seen.add(cursor);
  }
  throw new Error(`Workflow listing exceeded ${maxPages} pages; aborting.`);
}

function printHelp() {
  console.log(`Usage: node scripts/sync-to-n8n.js <command> [options]

Commands:
  list                     List workflows on the remote n8n instance
  diff                     Compare local Git workflows with remote n8n instance
  push [--dry-run] [--path <file>]
                           Push local sub-workflows & workflows to n8n
  pull [--scrub]           Pull remote workflows and optionally scrub secrets

Environment Variables:
  N8N_API_URL              Base URL of your n8n instance (e.g. https://n8n.example.com)
  N8N_API_KEY              n8n Public API key`);
}

async function main() {
  const args = process.argv.slice(2);
  const command = args[0];

  if (!command || args.includes('--help') || args.includes('-h')) {
    printHelp();
    process.exit(0);
  }

  const baseUrl = process.env.N8N_API_URL;
  const apiKey = process.env.N8N_API_KEY;
  if (!baseUrl || !apiKey) {
    console.error('Error: N8N_API_URL and N8N_API_KEY environment variables are required.');
    process.exit(1);
  }

  const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const dryRun = args.includes('--dry-run');
  const shouldScrub = args.includes('--scrub');
  const pathIdx = args.indexOf('--path');
  const specificPath = pathIdx >= 0 ? args[pathIdx + 1] : null;

  const remoteWorkflows = await fetchAllWorkflows((endpoint) => apiRequest(baseUrl, apiKey, endpoint));

  if (command === 'list') {
    for (const wf of remoteWorkflows) {
      console.log(`${wf.id}\t${wf.active ? 'ACTIVE' : 'INACTIVE'}\t${wf.name}`);
    }
    return;
  }

  if (command === 'diff') {
    const locals = loadLocalWorkflows(rootDir, specificPath).map((x) => x.workflow);
    const diff = computeDiff(locals, remoteWorkflows);
    console.log(JSON.stringify(diff, null, 2));
    return;
  }

  if (command === 'pull') {
    const outDir = path.join(rootDir, 'pulled-workflows');
    fs.mkdirSync(outDir, { recursive: true });
    for (const wf of remoteWorkflows) {
      const slug = wf.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
      const data = shouldScrub ? scrubWorkflowObject(wf) : wf;
      fs.writeFileSync(path.join(outDir, `${slug}.json`), JSON.stringify(data, null, 2) + '\n');
    }
    console.log(`Pulled ${remoteWorkflows.length} workflow(s) to ${outDir}`);
    return;
  }

  if (command === 'push') {
    const locals = loadLocalWorkflows(rootDir, specificPath);
    const nameToId = new Map(remoteWorkflows.map((w) => [w.name, w.id]));

    for (const { workflow } of locals) {
      const resolved = resolveWorkflowReferences(workflow, nameToId);
      const existingId = nameToId.get(resolved.name);
      if (dryRun) {
        console.log(`[dry-run] ${existingId ? `UPDATE ${existingId}` : 'CREATE'} "${resolved.name}"`);
        continue;
      }
      if (existingId) {
        await apiRequest(baseUrl, apiKey, `workflows/${existingId}`, {
          method: 'PUT',
          body: JSON.stringify(resolved)
        });
        console.log(`UPDATED ${existingId} (${resolved.name})`);
      } else {
        const created = await apiRequest(baseUrl, apiKey, 'workflows', {
          method: 'POST',
          body: JSON.stringify(resolved)
        });
        if (created?.id) nameToId.set(resolved.name, created.id);
        console.log(`CREATED ${created?.id} (${resolved.name})`);
      }
    }
    return;
  }

  console.error(`Unknown command: ${command}`);
  printHelp();
  process.exit(1);
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  main().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}
