import { ownVersion } from "../manifest.ts";
import type { Answers } from "./answers.ts";

/** The schema URL for a release: one file per minor version (ADR 0056), e.g. `0.19`. */
export function serverSchemaUrl(version: string = ownVersion()): string {
  const [major = "0", minor = "0"] = version.split(".");
  return `https://storyshelf.dev/schema/server/${major}.${minor}.json`;
}

/**
 * The starter `storyshelf.server.jsonc` of a scaffold (ADR 0056): every non-secret setting lives
 * here, and the environment holds only secrets. `src/index.ts` reads `dataDir` and `publicBaseUrl`
 * from it, so the two always agree; a key set here must not also be set in the environment.
 */
export function generateServerConfig(answers: Answers): string {
  const signIn = answers.auth !== "none";
  const lines = [
    `{`,
    `  // Every non-secret server setting (ADR 0056). Secrets stay in the environment (.env.example).`,
    `  // Editors complete and check the keys from this schema; the server refuses an unknown key.`,
    `  "$schema": "${serverSchemaUrl()}",`,
    ``,
    `  // Where local uploads and a file database live, relative to the project (/app/data in Docker).`,
    `  "dataDir": "./data"${signIn ? "," : ""}`,
    ...(signIn
      ? [
          ``,
          `  // The URL people open in a browser (no trailing slash): sign-in links and cookies use it.`,
          `  "publicBaseUrl": "http://localhost:3000"`,
        ]
      : []),
    `}`,
    ``,
  ];
  return lines.join("\n");
}
