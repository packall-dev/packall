import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";

import colors from "picocolors";

const html = execFileSync(".venv/bin/python", ["render.py"], { encoding: "utf8" });
writeFileSync("notes.html", html);
process.stdout.write(`${colors.green("✓ built notes.html")} with markdown-it-py and picocolors\n`);
