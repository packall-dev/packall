# Security policy

## Supported versions

Security fixes go into the latest published `0.x` release of `@packall/cli`, `@packall/core` and
`@packall/registry-npm`. Earlier releases are not patched.

## Reporting a vulnerability

Report it through GitHub's
[private vulnerability reporting](https://github.com/packall-dev/packall/security/advisories/new),
which only the maintainers can read.

If that page does not offer a report form, open a
[confidential issue](https://gitlab.com/yl-packall/packall/-/issues/new?issue[confidential]=true)
on GitLab instead. Check that **This issue is confidential** is ticked before you submit, so the
report is visible only to people with sufficient project permissions.

Please do not report vulnerabilities in public issues or pull requests.

Include what you can of:

- the affected package and version
- what an attacker can do, and under which conditions
- a command, `.npmrc` or registry response that reproduces it, with credentials removed
