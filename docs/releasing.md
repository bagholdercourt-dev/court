# Releasing to npm

Nothing here has been published. These are the steps for the owner of the npm account to run by hand. Publishing cannot be fully undone, so read the last section first.

## What gets published

| Package | Contains | Needs from npm |
|---|---|---|
| `casefile` | The Case File checks as one JavaScript file, types, schema and fixtures | Nothing |
| `mcp` | The server as one JavaScript file | Nothing |

The server does not install the `casefile` package. The build copies the Case File code into the server, so either package can be published first or alone. When the Case File code changes, publish a new version of both.

## Before the first release

1. The npm organization exists on the free plan and owns the scope. If its name is not the one in package.json under `config.scope`, run `npm run scope -- @new-scope`.
2. Two-factor sign-in is on for the npm account.
3. The public GitHub repository exists and holds the commit you are releasing.
4. The working tree is clean and `npm ci && npm test` passes.

## Prepare the release commit

Run this once in `packages/casefile` and once in `packages/mcp`, with the folder's own name in `repository.directory`:

```bash
npm pkg delete private
npm pkg set repository.type=git repository.url=git+https://github.com/bagholdercourt-dev/court.git repository.directory=packages/casefile
npm pkg set homepage=https://github.com/bagholdercourt-dev/court#readme bugs.url=https://github.com/bagholdercourt-dev/court/issues
npm pkg set publishConfig.access=public
npm version patch --no-git-tag-version
```

Always raise the version when a packed file changes, even before the first release, so one version never means two different files.

Then update the text that says the packages are not on npm: README.md and the Install section of packages/mcp/README.md. Once published, the server can be started with `npx -y @SCOPE/mcp@VERSION`. Keep the exact version in every example.

Commit, then build the files:

```bash
npm ci
npm test
npm run pack
```

`npm run pack` prints the SHA-256 of each file. Write them in the release notes.

## Check before publishing

```bash
tar -tzf artifacts/PACKED-FILE.tgz
npm publish ./artifacts/PACKED-FILE.tgz --dry-run
```

The dry run lists the contents and sends nothing. It does not notice a leftover `"private": true`, but a real publish stops on it.

## Publish

```bash
npm login
npm whoami
npm publish ./artifacts/CASEFILE-FILE.tgz --access public
npm publish ./artifacts/MCP-FILE.tgz --access public
```

npm asks for the two-factor code each time. Publish the packed files and not the folders, so what goes out is exactly what was tested. For later versions add `--tag next`, check the result, then move the default with `npm dist-tag add @SCOPE/mcp@VERSION latest`.

## Check after publishing

In an empty folder:

```bash
npm view @SCOPE/mcp@VERSION dist.integrity
npm pack @SCOPE/mcp@VERSION
npx -y @SCOPE/mcp@VERSION --version
```

The SHA-256 of the file from `npm pack` must equal the one in the release notes. Repeat for `casefile`. Then tag the commit in Git.

## If something is wrong

| Situation | What to do |
|---|---|
| A newer version is bad and an older one is good | `npm dist-tag add @SCOPE/mcp@GOOD latest`, then `npm deprecate @SCOPE/mcp@BAD "Use GOOD"` |
| It should not be used, but may stay visible | `npm deprecate @SCOPE/mcp@BAD "Reason"`. An empty message takes the warning away again |
| It must be removed, within 72 hours | `npm unpublish @SCOPE/mcp@BAD`. Refused if another public package depends on it |
| It must be removed, after 72 hours | Only if nothing depends on it, it had fewer than 300 downloads in the last week and it has one owner |

Limits to know:

- A version number can never be used again, even after it was removed.
- Removing every version blocks the package name for 24 hours.
- Copies that people or mirrors already downloaded stay out there. If something private was published, treat it as public and replace it.

After the first release, trusted publishing from GitHub Actions can replace the login on a personal computer. It is set up in the package's settings on npm.

Rules checked on 26 December 2026: [publishing](https://docs.npmjs.com/cli/v11/commands/npm-publish), [two-factor sign-in](https://docs.npmjs.com/requiring-2fa-for-package-publishing-and-settings-modification), [removing](https://docs.npmjs.com/policies/unpublish), [deprecating](https://docs.npmjs.com/deprecating-and-undeprecating-packages-or-package-versions), [trusted publishing](https://docs.npmjs.com/trusted-publishers).
