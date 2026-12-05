/** Test doubles of the adapter constructors: each records what it was given. */
import { vi, type Mock } from "vitest";
import type { Factories } from "./database.ts";

/** A recording constructor. */
type Recorder = Mock<(arg: unknown) => never>;

const make = (name: string): Recorder => vi.fn((_arg: unknown) => ({ name }) as never);

/** The recording constructors (`set`) and the same object as `Factories` (`as`). */
export function factories(): { set: Record<keyof Factories, Recorder>; as: Factories } {
  const set = {
    sqlite: make("sqlite"),
    postgres: make("postgres"),
    rdsIam: make("rds-iam"),
    mysql: make("mysql"),
    s3: make("s3"),
    gcs: make("gcs"),
    azure: make("azure"),
    local: make("local"),
  };
  return { set, as: set };
}
