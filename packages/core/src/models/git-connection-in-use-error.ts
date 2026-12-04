/** Thrown when a stored git connection still has repository links and so cannot be removed. */
export class GitConnectionInUseError extends Error {
  readonly connectionId: string;
  readonly links: number;

  constructor(connectionId: string, links: number) {
    super(
      `Git connection "${connectionId}" still has ${links} repository link(s); remove them first`,
    );
    this.name = "GitConnectionInUseError";
    this.connectionId = connectionId;
    this.links = links;
  }
}
