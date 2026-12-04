// oxlint-disable-next-line unicorn/no-abusive-eslint-disable
/* oxlint-disable */
/**
 * What the bench reports about story switching (ADR 0052, #1050), and the check that keeps an
 * "on" run honest: a run that switched nothing measured nothing.
 */

/** Sum the switching log lines of one build's capture window (`lines` are pino JSON strings). */
export function switchingOf(lines) {
  const parse = (needle) =>
    lines.filter((line) => line.includes(needle)).map((line) => JSON.parse(line));
  const taken = parse("captures taken by switching");
  const sessionsEnded = {};
  for (const entry of taken)
    for (const [reason, count] of Object.entries(entry.sessionsEnded ?? {}))
      sessionsEnded[reason] = (sessionsEnded[reason] ?? 0) + count;
  return {
    switched: taken.reduce((sum, entry) => sum + (entry.switched ?? 0), 0),
    renderedAgain: parse("switched captures confirmed").reduce(
      (sum, entry) => sum + (entry.renderedAgain ?? 0),
      0,
    ),
    sessionsEnded,
  };
}

/**
 * Throw when an "on" run's full capture of the unchanged build switched no capture: the flag was a
 * no-op (the runner declined, or there was no baseline to switch against).
 */
export function assertSwitched(switchStories, switching) {
  if (switchStories && (switching?.switched ?? 0) === 0) {
    throw new Error(
      "--switch-stories: the unchanged build switched 0 captures, so this run measures nothing " +
        "(is the runner offering switching, and does the first build have an approved baseline?)",
    );
  }
}
