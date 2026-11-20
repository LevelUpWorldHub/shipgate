import { parseInput } from './app/input';
import { resolveClient, runNamedAction } from './app/service';

export async function runCli(argv: string[]): Promise<number> {
  const args = parseArgs(argv);
  if (args.help || !args.issueKey) {
    process.stdout.write(
      'Usage: npm run shipgate:check -- --issue PAY-214 [--depth 2]\nExit 0 GO, 2 CONDITIONAL, 3 NO_GO, 1 error.\n',
    );
    return args.help ? 0 : 1;
  }
  const input = parseInput({ issueKey: args.issueKey, maxDepth: args.depth, fixture: true });
  const resolved = await resolveClient({
    fixture: true,
    maxDepth: input.maxDepth ?? undefined,
  });
  const result = await runNamedAction(
    resolved.client,
    'evaluate-release-readiness',
    input.issueKey!,
    resolved.options,
  );
  if (!result.ok || !result.assessment) {
    process.stderr.write(`${result.error?.message ?? result.summary}\n`);
    return 1;
  }
  process.stdout.write(`${result.assessment.verdict} ${result.assessment.score} ${result.assessment.issueKey}\n`);
  process.stdout.write(`${result.summary}\n`);
  if (result.assessment.verdict === 'GO') return 0;
  if (result.assessment.verdict === 'CONDITIONAL') return 2;
  return 3;
}

function parseArgs(argv: string[]): { help: boolean; issueKey: string | null; depth: number | null } {
  let help = false;
  let issueKey: string | null = null;
  let depth: number | null = null;
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--help' || token === '-h') help = true;
    if (token === '--issue') issueKey = argv[i + 1] ?? null;
    if (token === '--depth') depth = Number(argv[i + 1]);
  }
  return { help, issueKey, depth };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  void runCli(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}
