import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SECRET_PATTERNS = [
  { name: 'OpenAI/Anthropic key', regex: /\bsk-(?:proj-|live-|test-)?[A-Za-z0-9_-]{16,}\b/ },
  { name: 'Stripe secret key', regex: /\b(?:sk_live_|sk_test_|rk_live_|rk_test_|whsec_)[A-Za-z0-9]{12,}\b/ },
  { name: 'Slack token', regex: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/ },
  { name: 'GitHub token', regex: /\bgh[pousr]_[A-Za-z0-9]{16,}\b/ },
  { name: 'AWS Access Key', regex: /\bAKIA[0-9A-Z]{16}\b/ },
  { name: 'Hardcoded Slack Webhook URL', regex: /https:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9/_-]+/i },
  { name: 'Hardcoded Discord Webhook URL', regex: /https:\/\/(?:discord\.com|discordapp\.com)\/api\/webhooks\/\d+\/[A-Za-z0-9_-]+/i },
  { name: 'Hardcoded Bearer Token', regex: /Bearer\s+(?!\[REDACTED\])(?!\\s\+)[A-Za-z0-9._-]{16,}/ }
];

function collectStrings(value, currentPath = '', out = []) {
  if (typeof value === 'string') {
    out.push({ path: currentPath, value });
  } else if (Array.isArray(value)) {
    value.forEach((item, idx) => collectStrings(item, `${currentPath}[${idx}]`, out));
  } else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      collectStrings(v, currentPath ? `${currentPath}.${k}` : k, out);
    }
  }
  return out;
}

export function findLeakedSecrets(workflow) {
  const issues = [];

  if (workflow.meta && typeof workflow.meta === 'object' && workflow.meta.instanceId) {
    issues.push('Found meta.instanceId — strip instance metadata before committing');
  }

  for (const node of workflow.nodes || []) {
    if (node.webhookId) {
      issues.push(`Node "${node.name}" has hardcoded webhookId "${node.webhookId}"`);
    }
    if (node.credentials && typeof node.credentials === 'object') {
      for (const [credType, credVal] of Object.entries(node.credentials)) {
        if (credVal && typeof credVal === 'object' && credVal.id) {
          issues.push(`Node "${node.name}" credential "${credType}" exposes hardcoded id "${credVal.id}"`);
        }
      }
    }
  }

  for (const { path: fieldPath, value } of collectStrings(workflow)) {
    if (value.includes('$env.')) continue;
    for (const pattern of SECRET_PATTERNS) {
      if (pattern.regex.test(value)) {
        issues.push(`Potential ${pattern.name} detected at "${fieldPath}"`);
      }
    }
  }

  return issues;
}

export function validateWorkflowObject(workflow, options = {}) {
  const { isSubWorkflow = false, strict = true } = options;
  const errors = [];
  const warnings = [];

  if (!workflow || typeof workflow !== 'object' || Array.isArray(workflow)) {
    return { valid: false, errors: ['Workflow root must be a JSON object'], warnings };
  }

  if (typeof workflow.name !== 'string' || !workflow.name.trim()) {
    errors.push('Missing or empty top-level "name"');
  }

  if (workflow.active !== false) {
    errors.push('Workflow "active" must be false in Git exports');
  }

  if (!workflow.settings || typeof workflow.settings !== 'object') {
    errors.push('Missing top-level "settings" object');
  } else if (!isSubWorkflow && !workflow.settings.errorWorkflow) {
    errors.push('Main workflow must specify "settings.errorWorkflow" (e.g. "Global Error Handler")');
  }

  if (!Array.isArray(workflow.nodes) || workflow.nodes.length === 0) {
    errors.push('Workflow must contain a non-empty "nodes" array');
  }

  if (!workflow.connections || typeof workflow.connections !== 'object' || Array.isArray(workflow.connections)) {
    errors.push('Missing top-level "connections" object');
  }

  const nodeNames = new Set();
  const nodeIds = new Set();

  for (const [index, node] of (workflow.nodes || []).entries()) {
    if (!node || typeof node !== 'object') {
      errors.push(`Node at index ${index} must be an object`);
      continue;
    }
    if (!node.id || typeof node.id !== 'string') {
      errors.push(`Node at index ${index} missing string "id"`);
    } else if (nodeIds.has(node.id)) {
      errors.push(`Duplicate node id "${node.id}"`);
    } else {
      nodeIds.add(node.id);
    }

    if (!node.name || typeof node.name !== 'string') {
      errors.push(`Node at index ${index} missing string "name"`);
    } else if (nodeNames.has(node.name)) {
      errors.push(`Duplicate node name "${node.name}"`);
    } else {
      nodeNames.add(node.name);
    }

    if (!node.type || typeof node.type !== 'string') {
      errors.push(`Node "${node.name || index}" missing "type"`);
    }
    if (typeof node.typeVersion !== 'number') {
      errors.push(`Node "${node.name || index}" missing numeric "typeVersion"`);
    }
    if (!Array.isArray(node.position) || node.position.length !== 2 || !node.position.every((n) => typeof n === 'number')) {
      errors.push(`Node "${node.name || index}" must have numeric [x, y] "position"`);
    }
  }

  for (const [sourceName, outputs] of Object.entries(workflow.connections || {})) {
    if (!nodeNames.has(sourceName)) {
      errors.push(`Connection source "${sourceName}" does not match any node name`);
    }
    if (!outputs || typeof outputs !== 'object') continue;
    for (const branches of Object.values(outputs)) {
      if (!Array.isArray(branches)) continue;
      for (const branch of branches) {
        if (!Array.isArray(branch)) continue;
        for (const edge of branch) {
          if (!edge || !nodeNames.has(edge.node)) {
            errors.push(`Connection target "${edge?.node}" from "${sourceName}" does not match any node name`);
          }
        }
      }
    }
  }

  // Webhook-triggered workflows must start with an explicit validation/sanitization step
  const webhookNodes = (workflow.nodes || []).filter((n) => n.type === 'n8n-nodes-base.webhook');
  for (const wh of webhookNodes) {
    const firstTargets = (workflow.connections?.[wh.name]?.main?.[0] || []).map((e) => e.node);
    const hasValidationStep = firstTargets.some((targetName) => /validate|sanitize|verify/i.test(targetName));
    if (!hasValidationStep) {
      errors.push(`Webhook node "${wh.name}" must connect directly to a Validate/Sanitize node before downstream calls`);
    }
  }

  const secretIssues = findLeakedSecrets(workflow);
  if (strict) {
    errors.push(...secretIssues);
  } else {
    warnings.push(...secretIssues);
  }

  return { valid: errors.length === 0, errors, warnings };
}

export function validateRepository(rootDir, { strict = true } = {}) {
  const groups = [
    { dir: path.join(rootDir, 'sub-workflows'), isSubWorkflow: true },
    { dir: path.join(rootDir, 'workflows'), isSubWorkflow: false }
  ];

  const results = [];
  let totalErrors = 0;

  for (const group of groups) {
    if (!fs.existsSync(group.dir)) continue;
    const entries = fs.readdirSync(group.dir, { withFileTypes: true }).filter((d) => d.isDirectory());

    for (const entry of entries) {
      const folder = path.join(group.dir, entry.name);
      const wfPath = path.join(folder, 'workflow.json');
      const mockPath = path.join(folder, 'mock-payload.json');
      const readmePath = path.join(folder, 'README.md');
      const errors = [];

      if (!fs.existsSync(wfPath)) {
        errors.push('Missing workflow.json');
      } else {
        try {
          const parsed = JSON.parse(fs.readFileSync(wfPath, 'utf8'));
          const wfResult = validateWorkflowObject(parsed, { isSubWorkflow: group.isSubWorkflow, strict });
          errors.push(...wfResult.errors);
        } catch (err) {
          errors.push(`Invalid JSON in workflow.json: ${err.message}`);
        }
      }

      if (!fs.existsSync(mockPath)) {
        errors.push('Missing mock-payload.json');
      } else {
        try {
          JSON.parse(fs.readFileSync(mockPath, 'utf8'));
        } catch (err) {
          errors.push(`Invalid JSON in mock-payload.json: ${err.message}`);
        }
      }

      if (!fs.existsSync(readmePath)) {
        errors.push('Missing README.md');
      } else {
        const readme = fs.readFileSync(readmePath, 'utf8');
        if (!/```mermaid[\s\S]*?```/i.test(readme)) {
          errors.push('README.md must include a Mermaid architecture diagram');
        }
      }

      totalErrors += errors.length;
      results.push({
        name: `${group.isSubWorkflow ? 'sub-workflows' : 'workflows'}/${entry.name}`,
        valid: errors.length === 0,
        errors
      });
    }
  }

  return {
    valid: totalErrors === 0 && results.length > 0,
    totalWorkflows: results.length,
    totalErrors,
    results
  };
}

function main() {
  const args = process.argv.slice(2);
  const strict = args.includes('--strict') || !args.includes('--no-strict');
  const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const report = validateRepository(rootDir, { strict });

  for (const item of report.results) {
    if (item.valid) {
      console.log(`PASS  ${item.name}`);
    } else {
      console.error(`FAIL  ${item.name}`);
      for (const err of item.errors) {
        console.error(`      - ${err}`);
      }
    }
  }

  console.log(`\nValidated ${report.totalWorkflows} workflow(s) with ${report.totalErrors} error(s).`);
  process.exit(report.valid ? 0 : 1);
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  main();
}
