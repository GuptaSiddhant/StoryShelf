// ZAP httpsender script for the nightly scan (#1652), loaded by scripts/zap/hook.py. StoryShelf
// rate-limits each client address (100 API requests a minute), which would turn most of an active
// scan into 429s. The scanned instance trusts one proxy hop (SHELF_TRUST_PROXY=1), so a random
// X-Forwarded-For per request gives each request its own bucket. Only for the instance the job
// starts; never point a scan at a live deployment.

/** Random octet, 1-254. */
const octet = () => 1 + Math.floor(Math.random() * 254);

// ZAP looks its entry points up by name on the global object.
/** ZAP calls this before each request it sends. */
globalThis.sendingRequest = (msg) => {
  msg.getRequestHeader().setHeader("X-Forwarded-For", `10.${octet()}.${octet()}.${octet()}`);
};

/** ZAP calls this after each response; nothing to do. */
globalThis.responseReceived = () => {};
