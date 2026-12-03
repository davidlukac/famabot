import { execFile } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import {
  DEFAULT_TIMEOUT_MS,
  EvalProviderError,
  type CompleteOptions,
  type CompleteResult,
  type EvalProvider,
} from "./types.js";

const execFileAsync = promisify(execFile);

/** Scratch cwd — same reasoning as claude-cli.ts: no project context leaks in. */
const DEVIN_CLI_CWD = mkdtempSync(join(tmpdir(), "famabot-devin-"));

// Mid tier of the SWE-2 family — a per-listing yes/no call doesn't need Max,
// and the free non-lightning tiers carry no metered cost. Override via
// FAMABOT_DEVIN_CLI_MODEL (e.g. swe-2-flash-medium, swe-2-max).
export const DEVIN_CLI_DEFAULT_MODEL = "swe-2-medium";

// A `devin -p` turn is an agentic call — noticeably slower than a raw API
// completion, and ~5% of them legitimately exceed the generic 120s
// DEFAULT_TIMEOUT_MS (observed: recurring SIGTERM kills at exactly 120s).
const DEVIN_CLI_TIMEOUT_MS = 300_000;

// execFile errors: `code` is the numeric exit code on non-zero exit (despite
// the ErrnoException typing), "ENOENT"-style strings for spawn failures;
// `killed`+`signal` mark a timeout kill.
type ExecFailure = {
  code?: number | string;
  stderr?: string;
  killed?: boolean;
  signal?: string;
};

/**
 * Compacts an execFile failure into a one-line reason. `e.message` would echo
 * the whole command line — including the multi-KB prompt — into the log.
 * Timeout kills surface as `killed=true` + `signal=SIGTERM`; non-zero exits
 * carry `code` and possibly a stderr tail worth keeping.
 */
export function devinCliFailureReason(e: ExecFailure, timeoutMs: number): string {
  if (e.killed) {
    return `timed out after ${Math.round(timeoutMs / 1000)}s (signal ${e.signal ?? "?"})`;
  }
  const stderr = e.stderr?.trim();
  return `exit ${e.code ?? "?"}${stderr ? ` — ${stderr.slice(-400)}` : ""}`;
}

/**
 * Runs one non-interactive `devin -p` turn via the local Devin CLI (account
 * auth — no API key needed). The printed response is plain assistant text;
 * `devin -p` reports no token counts, so `usage` is null (same as the CLI
 * backends that can't meter themselves — this is subscription usage anyway).
 *
 * `--permission-mode auto` only auto-approves read-only tools, and the scratch
 * cwd is empty, so an eval stays a single in/out turn; `--respect-workspace-trust
 * false` is required because non-interactive mode can't show the trust prompt.
 */
export class DevinCliProvider implements EvalProvider {
  constructor(readonly model: string) {}

  // Shells out to the real `devin` binary — same reasoning as
  // claude-cli.ts's ClaudeCliProvider.complete for excluding this from
  // coverage. There's no parsing logic here: `devin -p` emits the reply
  // verbatim on stdout, so there's no `findCodexError`-style function to
  // extract and test separately.
  /* node:coverage disable */
  async complete(prompt: string, opts: CompleteOptions = {}): Promise<CompleteResult> {
    const fullPrompt = opts.systemPrompt
      ? `${opts.systemPrompt}\n\n---\n\n${prompt}`
      : prompt;
    const args = [
      "-p",
      fullPrompt,
      "--respect-workspace-trust",
      "false",
      "--permission-mode",
      "auto",
    ];
    if (this.model) args.push("--model", this.model);

    let stdout: string;
    try {
      const child = execFileAsync("devin", args, {
        cwd: DEVIN_CLI_CWD,
        timeout: opts.timeoutMs ?? DEVIN_CLI_TIMEOUT_MS,
        maxBuffer: 16 * 1024 * 1024,
      });
      // Close stdin — same reason as codex-cli.ts: don't let the CLI append
      // piped stdin as extra context or wait on it.
      child.child.stdin?.end();
      ({ stdout } = await child);
    } catch (err) {
      const e = err as ExecFailure;
      if (e.code === "ENOENT") {
        throw new EvalProviderError(
          "`devin` CLI not found on PATH. Install Devin CLI, or set FAMABOT_EVALUATOR to another backend.",
        );
      }
      const timeoutMs = opts.timeoutMs ?? DEVIN_CLI_TIMEOUT_MS;
      throw new EvalProviderError(
        `devin CLI failed: ${devinCliFailureReason(e, timeoutMs)}`,
      );
    }

    const text = stdout.trim();
    if (!text) {
      throw new EvalProviderError("devin CLI produced no output");
    }
    return { text, usage: null };
  }
  /* node:coverage enable */
}
