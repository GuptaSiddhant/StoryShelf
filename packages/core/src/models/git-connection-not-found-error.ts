/** Thrown when a link names a git connection that is neither configured nor stored (#1543). */
export class GitConnectionNotFoundError extends Error {
  readonly connectionId: string;

  constructor(connectionId: string) {
    super(`Git connection "${connectionId}" does not exist`);
    this.name = "GitConnectionNotFoundError";
    this.connectionId = connectionId;
  }
}
