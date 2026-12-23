---
"@packall/cli": minor
"@packall/npm": minor
---

Commands read user and project configuration files. `--config PATH` reads only that file,
`--no-config` reads none and `--print-config` shows the settings a run would use.

After a successful bundle, `--save-config PATH` saves the project or `--config` file's settings with your
overrides. It leaves out personal defaults, credentials and run controls such as `--out`.
