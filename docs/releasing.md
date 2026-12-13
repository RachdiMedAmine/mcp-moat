# Releasing

For the owner of the repository. ADR 0023 explains why it works this way.

## Every release

1. On a branch, set the version with `npm version <version> --no-git-tag-version`. Give
   `CHANGELOG.md` a section `## <version> - <date>`. Merge it once CI passes.
2. Ask for a held call in Claude Code and look at the question. Tests see what is sent to the
   client, not what it shows (ADR 0025).
3. Tag the merge commit on `main` and push the tag:

   ```sh
   git switch main && git pull
   git tag v<version> && git push origin v<version>
   ```

4. Wait for the Release workflow. It pushes the image, stages the npm package and drafts the
   GitHub release.
5. Compare the staged package with what you expect, then approve it under "Staged Packages" on
   npmjs.com. npm asks for your second factor.
6. Publish the draft release on GitHub.
7. Check what users get:

   ```sh
   npx mcp-moat@<version> bench
   docker run --rm ghcr.io/rachdimedamine/mcp-moat:<version> --version
   gh attestation verify oci://ghcr.io/rachdimedamine/mcp-moat:<version> --owner RachdiMedAmine
   ```

A version cannot be replaced once it is on npm. If something is wrong, run
`npm deprecate mcp-moat@<version> "<reason>"` and release the next one.

## Once, for the first release

- **Before the tag:** on GitHub, turn on private vulnerability reporting (Settings, Security),
  which `SECURITY.md` points to, and add a tag rule that lets only you create `v*` tags.
- **Instead of step 5,** publish by hand from the tagged commit:

  ```sh
  npm ci
  npm run build
  npm login
  npm publish --tag beta
  npm dist-tag ls mcp-moat
  ```

  npm points `latest` at the first version whatever its tag. Until there is a stable version,
  move it along with each beta: `npm dist-tag add mcp-moat@<version> latest`.

- **Then** let the workflow do it from now on. On npmjs.com, in the package's settings, add a
  trusted publisher for GitHub Actions: owner `RachdiMedAmine`, repository `mcp-moat`, workflow
  `release.yml`, staging only. npm drops it if it is not used within two days, so do this shortly
  before the second release. On GitHub, set the repository variable `NPM_TRUSTED_PUBLISHER` to
  `true`.
- **Make the image public** in the settings of the `mcp-moat` package on GitHub. New packages are
  private.
- **Publish the website:** in the repository's settings, under Pages, choose GitHub Actions as the
  source. Then run the Website workflow by hand from `main`. Do the second step again whenever the
  site should change.
