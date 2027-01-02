/** A dialect that runs nothing: it records what the shared operations ask for, in order. */
import type { BuildReferenceOwner } from "@storyshelf/core/adapter/database";
import { sql, type SQL } from "drizzle-orm";
import { PgDialect, pgTable } from "drizzle-orm/pg-core";
import type { Dialect, LifecycleTx, Row, TransactionWork } from "../dialect.ts";
import { advance } from "../references.ts";

export interface Recording {
  dialect: Dialect;
  /** Every fence taken and statement sent, as `fence <owner>` or the statement with its values. */
  steps: string[];
  /** How each transaction was opened. */
  work: TransactionWork[];
}

const renderer = new PgDialect();

/** The statement on one line, each parameter in its place. */
function inline(statement: SQL): string {
  const { sql: text, params } = renderer.sqlToQuery(statement);
  return text
    .replaceAll(/\$(?<index>\d+)/gu, (_match, index: string) => String(params[Number(index) - 1]))
    .replaceAll(/\s+/gu, " ")
    .trim();
}

/** `answer` gives the rows of a read; `generations` an owner's generation by id (0 when absent). */
export function recordingDialect(
  answer: (statement: string) => Row[] = () => [],
  generations: Readonly<Record<string, number>> = {},
): Recording {
  const steps: string[] = [];
  const work: TransactionWork[] = [];
  const send = async (statement: SQL): Promise<Row[]> => {
    const text = inline(statement);
    steps.push(text);
    return await Promise.resolve(answer(text));
  };
  const tx: LifecycleTx = {
    query: send,
    run: async (statement) => {
      await send(statement);
    },
    remove: async (statement) => (await send(statement)).length,
    store: { get: async () => await Promise.resolve(null) } as unknown as LifecycleTx["store"],
  };
  const dialect: Dialect = {
    tables: { baselines: pgTable("a", {}), builds: pgTable("b", {}), snapshots: pgTable("c", {}) },
    transaction: async (kind, fn) => {
      work.push(kind);
      return await fn(tx);
    },
    lockFence: async (_tx: LifecycleTx, { projectId, id }: BuildReferenceOwner) => {
      steps.push(`fence ${projectId}/${id}`);
      return await Promise.resolve(generations[id] ?? 0);
    },
    advance,
    forUpdate: sql`FOR UPDATE`,
    forShare: sql`FOR SHARE`,
    ignoreDuplicate: () => sql`ON CONFLICT DO NOTHING`,
    instant: (iso) => sql`${iso}`,
    addReference: async () => await Promise.resolve(true),
    recordReleases: async () => {
      await Promise.resolve();
    },
    content: {
      recordContentUses: async () => await Promise.resolve([]),
      claimContent: async () => await Promise.resolve([]),
    },
  };
  return { dialect, steps, work };
}
