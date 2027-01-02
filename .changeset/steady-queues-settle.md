---
"@storyshelf/core": patch
---

Fixed: a queue job that was cancelled or finished is no longer put back to running by a late write (#793).

Every status write on a queue job or attempt is now checked against one transition table, in the
same conditional update as its lease and attempt fences (ADR 0046, decision 4). A write that finds
the job already ended leaves it as it is, and the queue logs one debug line ("job status write
refused") with the job id and both statuses. A claim whose job ended at that moment is given back
instead of run. No schema change and no new status; older copies can keep using the same table.
