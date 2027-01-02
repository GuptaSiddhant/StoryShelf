import { parseArgs } from "node:util";

/** The instance commands, in the order help lists them. */
export const SERVER_COMMANDS = [
  "serve",
  "migrate",
  "purge",
  "check-storage",
  "backup",
  "restore",
  "doctor",
  "invite",
  "config",
] as const;

/** One of {@link SERVER_COMMANDS}. */
export type ServerCommand = (typeof SERVER_COMMANDS)[number];

/** Flags every command may take; each command reads the ones it documents. */
export interface ServerFlags {
  /** Instance project directory (default: the current directory). */
  dir?: string;
  /** The instance module, relative to `dir` (default: `package.json#storyshelf.server`, then a name search). */
  entry?: string;
  /** `serve`: restart on changes of the instance module's files (Node's `--watch`). */
  watch?: boolean;
  /** `serve`: TCP port (default `PORT`, then 3000). */
  port?: number;
  /** `purge`: retention in days (default: the instance's own setting). */
  ttlDays?: number;
  /** `check-storage`: check only the newest n builds. */
  sample?: number;
  /** `backup`: the archive to write, or the directory to write it into. */
  out?: string;
  /** `backup`: how many archives to keep in the `--out` directory. */
  keep?: number;
  /** `restore`: the archive to restore. */
  from?: string;
  /** `restore`: replace an instance that has data. */
  force?: boolean;
  /** `invite`: the display name (default: the part of the email before the `@`). */
  name?: string;
  /** `invite`: the site role (default `member`). */
  role?: string;
  /** `invite`: the address to invite. */
  email?: string;
  /** `config`: what to do with the configuration (`print` or `migrate`). */
  action?: ConfigAction;
}

/** The `config` actions. */
export const CONFIG_ACTIONS = ["print", "migrate"] as const;

/** One of {@link CONFIG_ACTIONS}. */
export type ConfigAction = (typeof CONFIG_ACTIONS)[number];

/** What the arguments ask for: a command to run, help, the version, or an error to print. */
export type ParsedArgs =
  | { kind: "run"; command: ServerCommand; flags: ServerFlags }
  | { kind: "help" }
  | { kind: "version" }
  | { kind: "error"; message: string };

const OPTIONS = {
  dir: { type: "string" },
  entry: { type: "string" },
  watch: { type: "boolean" },
  port: { type: "string" },
  "ttl-days": { type: "string" },
  sample: { type: "string" },
  out: { type: "string" },
  keep: { type: "string" },
  from: { type: "string" },
  force: { type: "boolean" },
  name: { type: "string" },
  role: { type: "string" },
  help: { type: "boolean", short: "h" },
  version: { type: "boolean", short: "v" },
} as const;

function positiveInt(name: string, raw: string | undefined): number | undefined | Error {
  if (raw === undefined) return undefined;
  const value = Number(raw);
  return Number.isInteger(value) && value > 0
    ? value
    : new Error(`--${name} must be a positive whole number, got "${raw}"`);
}

interface RawValues {
  dir?: string | undefined;
  entry?: string | undefined;
  watch?: boolean | undefined;
  port?: string | undefined;
  "ttl-days"?: string | undefined;
  sample?: string | undefined;
  out?: string | undefined;
  keep?: string | undefined;
  from?: string | undefined;
  force?: boolean | undefined;
  name?: string | undefined;
  role?: string | undefined;
}

/** The flags of `values`, or the error of the first bad number. */
function flagsOf(values: RawValues): ServerFlags | Error {
  const parsed = {
    port: positiveInt("port", values.port),
    ttlDays: positiveInt("ttl-days", values["ttl-days"]),
    sample: positiveInt("sample", values.sample),
    keep: positiveInt("keep", values.keep),
  };
  const bad = Object.values(parsed).find((value) => value instanceof Error);
  if (bad instanceof Error) return bad;
  const flags: ServerFlags = {
    ...(values.dir === undefined ? {} : { dir: values.dir }),
    ...(values.entry === undefined ? {} : { entry: values.entry }),
    ...(values.watch === true ? { watch: true } : {}),
    ...(values.out === undefined ? {} : { out: values.out }),
    ...(values.from === undefined ? {} : { from: values.from }),
    ...(values.force === true ? { force: true } : {}),
    ...(values.name === undefined ? {} : { name: values.name }),
    ...(values.role === undefined ? {} : { role: values.role }),
  };
  for (const [key, value] of Object.entries(parsed)) {
    if (value !== undefined) Object.assign(flags, { [key]: value });
  }
  return flags;
}

function isCommand(value: string): value is ServerCommand {
  return (SERVER_COMMANDS as readonly string[]).includes(value);
}

/** What the positionals ask for, apart from flags: the command, help, or an error. */
function commandOf(positionals: readonly string[], help: boolean): ServerCommand | ParsedArgs {
  const [command, ...rest] = positionals;
  if (help || command === undefined || command === "help") return { kind: "help" };
  if (!isCommand(command)) return { kind: "error", message: `unknown command "${command}"` };
  const allowed = command === "invite" || command === "config" ? 1 : 0;
  if (rest.length > allowed) {
    return { kind: "error", message: `unexpected argument "${rest[allowed]}"` };
  }
  return command;
}

/** Parse the options of `argv`, or the error that ends the run. */
function parseOptions(
  argv: readonly string[],
): ReturnType<typeof parseArgs<{ options: typeof OPTIONS; allowPositionals: true }>> | Error {
  try {
    return parseArgs({ args: [...argv], options: OPTIONS, allowPositionals: true });
  } catch (error) {
    return error as Error;
  }
}

function isConfigAction(value: string | undefined): value is ConfigAction {
  return (CONFIG_ACTIONS as readonly (string | undefined)[]).includes(value);
}

/** Bind `config`'s action into `flags`; the problem, if any. */
function configProblem(flags: ServerFlags, action: string | undefined): string | undefined {
  if (!isConfigAction(action)) return `config needs an action: ${CONFIG_ACTIONS.join(", ")}`;
  flags.action = action;
  return undefined;
}

/** `backup` needs `--out`, and `--out` and `--keep` belong to it; the problem, if any. */
function backupProblem(command: ServerCommand, flags: ServerFlags): string | undefined {
  if (command === "backup") {
    return flags.out ? undefined : "backup needs --out <file or directory>";
  }
  return flags.out === undefined && flags.keep === undefined
    ? undefined
    : "--out and --keep are only for `backup`";
}

/** `restore` needs `--from`, and `--from` and `--force` belong to it; the problem, if any. */
function restoreProblem(command: ServerCommand, flags: ServerFlags): string | undefined {
  if (command === "restore") return flags.from ? undefined : "restore needs --from <file>";
  return flags.from === undefined && flags.force === undefined
    ? undefined
    : "--from and --force are only for `restore`";
}

/** Bind `invite`'s email or `config`'s action into `flags`; the problem with the flags, if any. */
function commandProblem(
  command: ServerCommand,
  flags: ServerFlags,
  email: string | undefined,
): string | undefined {
  if (flags.watch === true && command !== "serve") return "--watch is only for `serve`";
  if (command === "config" && flags.name === undefined && flags.role === undefined) {
    return configProblem(flags, email);
  }
  if (command !== "invite") {
    return flags.name === undefined && flags.role === undefined
      ? undefined
      : "--name and --role are only for `invite`";
  }
  if (email === undefined) return "invite needs an email: invite <email>";
  flags.email = email;
  return undefined;
}

/** The run (or the error) for a known command and its parsed options. */
function runOf(
  command: ServerCommand,
  parsed: Exclude<ReturnType<typeof parseOptions>, Error>,
): ParsedArgs {
  const flags = flagsOf(parsed.values);
  if (flags instanceof Error) return { kind: "error", message: flags.message };
  const problem =
    backupProblem(command, flags) ??
    restoreProblem(command, flags) ??
    commandProblem(command, flags, parsed.positionals[1]);
  return problem === undefined
    ? { kind: "run", command, flags }
    : { kind: "error", message: problem };
}

/** Parse `argv` (without the node and script entries). Pure: loads nothing and connects nowhere. */
export function parseServerArgs(argv: readonly string[]): ParsedArgs {
  const parsed = parseOptions(argv);
  if (parsed instanceof Error) return { kind: "error", message: parsed.message };
  if (parsed.values.version) return { kind: "version" };
  const command = commandOf(parsed.positionals, parsed.values.help === true);
  return typeof command === "string" ? runOf(command, parsed) : command;
}
