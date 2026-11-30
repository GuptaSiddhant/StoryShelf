---
"@storyshelf/storage": patch
---

Fixed: S3 storage retries a 408 Request Timeout instead of failing on the first answer

The SDK's standard retry strategy retries 500/502/503/504 and errors named `RequestTimeout`. A 408 on a request with no response body (`HeadObject`, so `exists`) is deserialized as `Unknown`, so it failed at once. The client the adapter builds itself now marks a 408 as retryable, and the client's own retry strategy (attempts, backoff and retry quota) handles it. A client passed in through `client` is left as it is. Tigris answers 408 now and then; this is the likely cause of intermittent upload failures on the demo (#1443).

Schema: none
