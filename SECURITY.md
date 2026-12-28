# Security policy

## Report a vulnerability

Report it privately through GitHub:

1. Open the [Security tab](https://github.com/INTENTIUS/chant/security) of this repository.
2. Choose **Report a vulnerability**.

Only the maintainers can read the report, and the discussion stays private until an advisory is published. Please keep the details out of public issues, pull requests and discussions.

A report that is quick to act on has:

- the package and version, such as `@intentius/chant 0.124.34`
- the forge, cloud or runtime involved
- the steps that show the problem, on a project of your own
- the access an attacker needs first, and the access they gain

Leave real credentials out of the report. If one was exposed, revoke it.

## Supported versions

Fixes go into the latest release of each package. Earlier versions get none, so upgrade to the latest release first.

## Scope

This policy covers the packages and lexicons published from this repository, the CI pipelines they generate, and the documentation in `docs/`.

[Choosing where an apply runs](https://intentius.io/chant/reference/security-apply-locations/) states the access that remains open by design in each place an apply can run. A way past one of the limits it states is a vulnerability, so please report it.
