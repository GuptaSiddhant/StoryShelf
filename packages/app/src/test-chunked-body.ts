/** Test helper: a request body that names no length, and how much of it was asked for. */
export function chunked(bytes: number): {
  body: ReadableStream<Uint8Array>;
  pulls: () => number;
} {
  let left = bytes;
  let pulls = 0;
  const body = new ReadableStream<Uint8Array>(
    {
      pull(controller): void {
        pulls += 1;
        const size = Math.min(left, 64 * 1024);
        left -= size;
        if (size === 0) controller.close();
        else controller.enqueue(new Uint8Array(size));
      },
    },
    { highWaterMark: 0 },
  );
  return { body, pulls: () => pulls };
}
