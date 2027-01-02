/** `storyshelf-server --help`: the instance commands. Static text, so help loads nothing. */
export const SERVER_HELP = `Usage: storyshelf-server <command> [options]

Operate a StoryShelf instance. Run it in the instance project, with the instance's own
environment (a .env next to it is loaded; the shell's variables win). It reads no
.storybook/storyshelf.json.

Commands:
  serve           Start the instance (--port, default PORT or 3000; --watch restarts on changes)
  migrate         Run the database migrations and exit: setup of the database only (migrate, then roll)
  purge           Purge expired builds (--ttl-days)
  check-storage   Read-only: report blobs, baseline images and snapshot images (current, baseline
                  copy, diff) of available builds that the database references but storage lacks
                  (--sample <n>; exits 1 when something is missing)
  backup          Write the SQLite database and local storage to one .tar.gz while the server runs
                  (--out <file or directory>; --keep <n> keeps the newest n archives in that
                  directory, one directory per instance). Files in the data directory that are not
                  StoryShelf storage are left out and named. Other databases and storage: use
                  their own tools
  restore         Put a backup archive back (--from <file>), then check storage. The server must be
                  stopped. --force replaces an instance that has data: the old data is moved aside,
                  never deleted, and put back if the restore fails
  doctor          Check the installed @storyshelf/* packages and their peers, the instance module, its
                  settings and the schema level (no side effects)
  invite <email>  Invite someone: stage their account and print a one-time link, once (--name, --role
                  member|viewer|admin; default member). The link is not stored or logged anywhere else.
  config print    Print the effective configuration, each value with its source (file, env or
                  default): secrets as set/unset, URLs as their origin only
  config migrate  Print the storyshelf.server.jsonc the current environment stands for, then the
                  secret variables that stay in the environment (names only, never values)

purge, check-storage, backup, restore and doctor never migrate and start no job consumer, timer or replay; config
print and config migrate load no instance module at all.

Configuration: storyshelf.server.jsonc, found through SHELF_SERVER_CONFIG_JSON (its content), then
SHELF_SERVER_CONFIG (its path), then /app/config/storyshelf.server.jsonc, then the file beside the
project's package.json. No file is valid. A key the file sets must not also be set by its variable.
The stock image reads every non-secret setting from the file only: it refuses to start while a
moved variable is set. config migrate prints the file on stdout:
storyshelf-server config migrate > storyshelf.server.jsonc

Options:
  --dir <dir>     Instance project directory (default: the current directory)
  --entry <file>  The instance module, relative to --dir (default: "storyshelf": { "server": ... }
                  in package.json, then src/index.ts and the other usual names)
  -h, --help      Show this help
  -v, --version   Show the version

The instance module's default export is \`defineShelfInstance(async (env, file) => options)\` from
@storyshelf/app: configuration, never a constructed app. Project commands are in \`storyshelf\`.
`;
