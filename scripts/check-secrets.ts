import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export interface SecretFinding {
  path: string;
  line: number;
  ruleId: string;
}

export const SECRET_RULES: { id: string; regex: RegExp }[] = [
  { id: 'pem-private-key', regex: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  { id: 'aws-access-key-id', regex: /AKIA[0-9A-Z]{16}/ },
  { id: 'github-token', regex: /(?:ghp_|github_pat_)[A-Za-z0-9_]{20,}/ },
  { id: 'openai-style-key', regex: /sk-[A-Za-z0-9_-]{20,}/ },
  { id: 'bearer-token', regex: /Bearer [A-Za-z0-9._~+/=-]{20,}/ },
  { id: 'credential-assignment', regex: /(?:password|secret|api[_-]?key|token)["'`]?\s*[:=]\s*["'`][^"'`\s]{8,}["'`]/i },
];

export function scanContent(path: string, content: string): SecretFinding[] {
  const findings: SecretFinding[] = [];
  content.split(/\r?\n/).forEach((text, index) => {
    for (const rule of SECRET_RULES) {
      if (rule.regex.test(text)) findings.push({ path, line: index + 1, ruleId: rule.id });
    }
  });
  return findings;
}

export function isForbiddenPath(path: string): boolean {
  const name = path.split('/').pop() ?? path;
  if (name === '.env.example') return false;
  return name === '.env' || name.startsWith('.env.') || name.endsWith('.pem') || name.endsWith('.key') || name.startsWith('id_rsa');
}

const SKIPPED = /\.(pdf|png|jpe?g|gif|ico|webp)$|(^|\/)package-lock\.json$/i;

function main(): void {
  const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8' })
    .split('\n')
    .filter((f) => f !== '');
  let failed = false;
  let scanned = 0;
  for (const file of files) {
    if (isForbiddenPath(file)) {
      console.log(`${file} forbidden-path`);
      failed = true;
      continue;
    }
    if (SKIPPED.test(file)) continue;
    let content: string;
    try {
      content = readFileSync(file, 'utf8');
    } catch {
      continue;
    }
    scanned++;
    for (const f of scanContent(file, content)) {
      console.log(`${f.path}:${f.line} ${f.ruleId}`);
      failed = true;
    }
  }
  if (failed) process.exit(1);
  console.log(`check-secrets: OK (${scanned} files scanned)`);
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) main();
