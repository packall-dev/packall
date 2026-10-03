// `pnpm run` starts every script in the repository root, while `INIT_CWD` is the
// directory the command was typed in. Moving there first gives a relative
// `--out`, an input file and the `.npmrc` lookup the directory the installed
// command would see.
process.chdir(process.env.INIT_CWD ?? process.cwd());

await import("../packages/cli/dist/bin/packall.js");
