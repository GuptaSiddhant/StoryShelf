/**
 * Test doubles for adapter-contract and router tests.
 *
 * In-memory fakes only — never shipped to production bundles, but published
 * so out-of-tree adapter implementations can run the same contract tests.
 */
export {
  createLatch,
  createReleaseQueue,
  deferred,
  type Deferred,
  type Latch,
  type ReleaseQueue,
} from "./deferred.ts";
export { designContractSuite, type DesignContractSamples } from "./design-contract.ts";
export { createTestBuild, createTestProject } from "./create-project.ts";
export {
  BASELINE_ROW_DEFAULTS,
  BUILD_ROW_DEFAULTS,
  PROJECT_ROW_DEFAULTS,
  SNAPSHOT_ROW_DEFAULTS,
  USER_ROW_DEFAULTS,
} from "./row-defaults.ts";
export { databaseContractSuite, REQUIRED_TABLES } from "./database-contract.ts";
export { FAKE_PNG, fakeUrl, makeFakeDesign, type FakeDesign } from "./fake-design.ts";
export { makeDatabase, makeStorage, stubTables, type FakeStorage } from "./fake-adapters.ts";
export { compareBytes, fakeImageEngine } from "./fake-image-engine.ts";
export { pushSubscriptionContractSuite } from "./push-subscription-contract.ts";
export { notifierContractSuite, stateNotifierContractSuite } from "./notifier-contract.ts";
export {
  queueContractSuite,
  type PollableContractOptions,
  type QueueContractOptions,
  type QueueFactory,
} from "./queue-contract.ts";
export {
  databaseQueueMultiInstanceSuite,
  type MultiInstanceOptions,
  type SharedDatabaseFactory,
} from "./queue-multi-instance.ts";
export { databaseQueueHandBackSuite } from "./queue-hand-back.ts";
export { databaseQueueSingleFlightSuite } from "./queue-single-flight.ts";
export { createManualClock, type ManualClock } from "./manual-clock.ts";
export { runnerContractSuite } from "./runner-contract.ts";
export { storageContractSuite } from "./storage-contract.ts";
export { makeFakeStateNotifier, type FakeStateNotifier } from "./fake-notifier.ts";

export {
  buildLifecycleContractSuite,
  type BuildLifecycleDatabaseFactory,
} from "./build-lifecycle-contract.ts";
export { jobHoldContractSuite, type JobHoldDatabaseFactory } from "./job-hold-contract.ts";
export {
  jobLifecycleContractSuite,
  type JobLifecycleDatabaseFactory,
} from "./job-lifecycle-contract.ts";
export {
  buildReferenceContractSuite,
  type BuildReferenceContractFixture,
  type BuildReferenceContractFixtureRunner,
} from "./build-reference-contract.ts";
export {
  previousBaselineContractSuite,
  type PreviousBaselineFixture,
  type PreviousBaselineRunner,
} from "./previous-baseline-contract.ts";
export {
  retentionSkippedContractSuite,
  type RetentionSkippedRunner,
} from "./retention-skipped-contract.ts";
export {
  retentionReadOnlyContractSuite,
  type RetentionReadOnlyHarness,
  type RetentionReadOnlyHarnessRunner,
} from "./retention-readonly-contract.ts";
export {
  retentionActivationContractSuite,
  type RetentionActivationHarness,
  type RetentionActivationHarnessRunner,
  type SeededBaseline,
  type SeededSnapshot,
} from "./retention-activation-contract.ts";
export {
  compareCoreRowsWithDrizzle,
  compareRequiredWithDdl,
  compareDdlWithDrizzle,
  CORE_ROW_TABLES,
  indexStatementsIn,
  parseDdl,
  readCoreRowFields,
  typeFamily,
  type GetTableConfig,
  type ParityAllowance,
  type ParsedDdl,
} from "./schema-parity.ts";

export { publicNetworkForTests } from "./public-network.ts";
export { publicOriginOf, TEST_ORIGIN } from "./public-origin.ts";
export { describeSchemaLevelContract, type SchemaLevelHarness } from "./schema-level-contract.ts";

export { compareDdlShapes } from "./ddl-diff.ts";
export { ddlShape, type DdlShape, type ShapeDialect } from "./ddl-shape.ts";
