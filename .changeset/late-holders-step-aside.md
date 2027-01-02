---
"@storyshelf/core": patch
---

Fixed: a worker that lost its lease can no longer finish or requeue a job another instance is running (#1192).

Every write a worker makes on a queue job now carries its attempt number in the same statement. When
a later attempt, or the recovery of an exhausted job, holds the job, a late finish, failure or retry
from the earlier worker changes nothing and is logged once with both attempt numbers. A job that
failed is also no longer turned into a finished one by a late worker while its build stays failed.
No schema change; older copies can keep using the same table.
