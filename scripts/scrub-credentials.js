import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const LITERAL_SECRET_REGEX = /\b(?:sk-(?:proj-|live-|test-)?[A-Za-z0-9_-]{16,}|(?:sk_live_|sk_test_|rk_live_|rk_test_|whsec_)[A-Za-z0-9]{12,}|xox[baprs]-[A-Za-z0-9-]{10,}|gh[pousr]_[A-Za-z0-9]{16,}|AKIA[0-9A-Z]{16})\b/g;
const LITERAL_WEBHOOK_REGEX = /https:\/\/(?:hooks\.slack\.com\/services\/[A-Za-z0-9/_-]+|(?:discord\.com|discordapp\.com)\/api\/webhooks\/\d+\/[A-Za-z0-9_-]+)/gi;

function sanitizeStrings(value) {
  if (typeof value === 'string') {
    if (value.includes('$env.')) return value;
    let next = value.replace(LITERAL_SECRET_REGEX, '={{$env.REPLACE_ME_SECRET}}');
    next = next.replace(LITERAL_WEBHOOK_REGEX, '={{$env.REPLACE_ME_WEBHOOK_URL}}');
    next = next.replace(/Bearer\s+(?!\[REDACTED\])(?!\\s\+)[A-Za-z0-9._-]{16,}/g, 'Bearer ={{$env.REPLACE_ME_TOKEN}}');
    return next;
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeStrings(item));
  }
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = sanitizeStrings(v);
    }
    return out;
  }
  return value;
}

export function scrubWorkflowObject(workflow) {
  const cloned = structuredClone(workflow);

  cloned.active = false;
  delete cloned.versionId;
  delete cloned.staticData;
  delete cloned.pinData;

  if (cloned.meta && typeof cloned.meta === 'object') {
    delete cloned.meta.instanceId;
    if (Object.keys(cloned.meta).length === 0) {
      delete cloned.meta;
    }
  }

  if (Array.isArray(cloned.nodes)) {
    cloned.nodes = cloned.nodes.map((node) => {
      const nextNode = { ...node };
      delete nextNode.webhookId;

      if (nextNode.credentials && typeof nextNode.credentials === 'object') {
        const cleanCreds = {};
        for (const [credType, credObj] of Object.entries(nextNode.credentials)) {
          if (credObj && typeof credObj === 'object') {
            const { id: _removed, ...rest } = credObj;
            cleanCreds[credType] = rest;
          } else {
            cleanCreds[credType] = credObj;
          }
        }
        nextNode.credentials = cleanCreds;
      }

      if (nextNode.parameters) {
        nextNode.parameters = sanitizeStrings(nextNode.parameters);
      }
      return nextNode;
    });
  }

  return cloned;
}

function collectWorkflowFiles(rootDir) {
  const files = [];
  for (const folderName of ['workflows', 'sub-workflows']) {
    const dir = path.join(rootDir, folderName);
    if (!fs.existsSync(dir)) continue;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const wf = path.join(dir, entry.name, 'workflow.json');
      if (fs.existsSync(wf)) files.push(wf);
    }
  }
  return files;
}

function main() {
  const args = process.argv.slice(2);
  const checkOnly = args.includes('--check');
  const write = args.includes('--write') || !checkOnly;
  const all = args.includes('--all');
  const explicitFiles = args.filter((a) => !a.startsWith('--')).map((p) => path.resolve(p));

  const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const targets = all || explicitFiles.length === 0 ? collectWorkflowFiles(rootDir) : explicitFiles;

  let dirtyCount = 0;

  for (const filePath of targets) {
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw);
    const scrubbed = scrubWorkflowObject(parsed);
    const formatted = JSON.stringify(scrubbed, null, 2) + '\n';

    const changed = JSON.stringify(parsed) !== JSON.stringify(scrubbed);
    if (changed) {
      dirtyCount += 1;
      const rel = path.relative(rootDir, filePath);
      if (checkOnly) {
        console.error(`DIRTY ${rel} contains sensitive fields or active flags`);
      } else if (write) {
        fs.writeFileSync(filePath, formatted, 'utf8');
        console.log(`SCRUBBED ${rel}`);
      }
    }
  }

  if (checkOnly) {
    if (dirtyCount > 0) {
      console.error(`\n${dirtyCount} workflow(s) require scrubbing. Run: npm run scrub`);
      process.exit(1);
    }
    console.log(`All ${targets.length} workflow(s) are clean.`);
  } else {
    console.log(`Processed ${targets.length} workflow(s); updated ${dirtyCount}.`);
  }
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  main();
}
