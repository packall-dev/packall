---
"@packall/web": patch
---

The browser runner uses the shared host for `packall`, `npmb` and `pypib`. Switching the
default ecosystem updates flag names while keeping each manifest and lockfile with its
reader. Shared links keep repeated flags separate so experimental approvals and explicit
overrides survive a round trip alongside config paths.
You can inspect settings without a package and download a config after a successful run.
