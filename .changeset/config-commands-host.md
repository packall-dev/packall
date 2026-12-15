---
"@packall/host": minor
---

Commands built with `makeBundleCommand` support `--print-config` and `--save-config`.
Mixed commands also provide `config init`, `config print` and `config validate`.
Set `schemaUri` to supply a schema reference for new files. When a setting needs
redaction, dry runs direct users to repeat their original command.
