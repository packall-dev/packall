---
"@packall/host": minor
---

Use `BundleCommandInput.experimental` to declare experimental features. Mixed commands
accept `--experimental`, `--experimental-strict` and `--experimental-policy`. Unapproved
features warn once by default. Under the deny policy, the command refuses them before
registry work. The mixed command's JSON lists the approved experimental features.
