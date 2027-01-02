import {
  buildLifecycleContractSuite,
  databaseContractSuite,
  jobHoldContractSuite,
  jobLifecycleContractSuite,
  pushSubscriptionContractSuite,
} from "@storyshelf/core/test-helpers";
import { createSqliteDatabase } from "./index.ts";

databaseContractSuite("sqlite", () => createSqliteDatabase(":memory:"));
buildLifecycleContractSuite("sqlite", () => createSqliteDatabase(":memory:"));
jobHoldContractSuite("sqlite", () => createSqliteDatabase(":memory:"));
jobLifecycleContractSuite("sqlite", () => createSqliteDatabase(":memory:"));
pushSubscriptionContractSuite("sqlite", () => createSqliteDatabase(":memory:"));
