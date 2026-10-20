---
"@packall/web": minor
---

The flag reference and the runner's form show `--ecosystem` and `--spec`. The form keeps one list
of packages, written as positional specs and shared as `?spec=`, and the `--spec` row takes you to
it; a package that starts with `-` is written as `--spec=<spec>`. The API reference documents the
ecosystem router and `NpmEcosystem`, and the library examples parse specs with an `NpmEcosystem`.

The API reference documents `Registries`, `layerRegistries`, `specEcosystem` and
`Ecosystem.formatSpec`, and `formatSpec` with the ecosystem router.
