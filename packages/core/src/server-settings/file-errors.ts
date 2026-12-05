/**
 * The refusal of a server config file (ADR 0056, decision 4). Every problem names a key path, an
 * environment variable or a position in the file, and never a value: the file may hold a credential
 * by mistake, and a refusal ends up in boot logs.
 */

/** A config file that refuses boot, with one line per problem. */
export class ServerConfigError extends Error {
  override readonly name = "ServerConfigError";
  /** Where the file came from: `SHELF_SERVER_CONFIG_JSON` or a path. */
  readonly origin: string;
  /** One line per problem, each naming a key path or a variable, never a value. */
  readonly problems: readonly string[];

  constructor(origin: string, problems: readonly string[]) {
    super(
      [
        `The server config file (${origin}) refuses boot:`,
        ...problems.map((line) => `  - ${line}`),
      ].join("\n"),
    );
    this.origin = origin;
    this.problems = problems;
  }
}

/** Whether `error` is a {@link ServerConfigError} (by name, so a second copy of core counts). */
export function isServerConfigError(error: unknown): error is ServerConfigError {
  return error instanceof Error && error.name === "ServerConfigError" && "problems" in error;
}
