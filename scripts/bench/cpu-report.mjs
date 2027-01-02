// oxlint-disable-next-line unicorn/no-abusive-eslint-disable
/* oxlint-disable */
/** Preloaded into the benched CLI (`--import`): prints its CPU time as it exits (#1735). */
process.on("exit", () => {
  const { user, system } = process.cpuUsage();
  process.stderr.write(`bench-cpu-ms=${Math.round((user + system) / 1000)}\n`);
});
