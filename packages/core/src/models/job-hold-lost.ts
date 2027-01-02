import { JobAbortedError } from "../utils/job-aborted.ts";

/** The handler's job went to a later attempt, or ended (`JobHold`): it stops, and records nothing. */
export class JobHoldLostError extends JobAbortedError {
  constructor() {
    super(new Error("the job is no longer held by this attempt"));
    this.name = "JobHoldLostError";
  }
}
