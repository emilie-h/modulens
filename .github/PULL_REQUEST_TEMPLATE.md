## What and why

<!-- What does this change, and why? Link the issue: "Closes #123". -->

## Type of change

- [ ] Feature
- [ ] Bug fix
- [ ] CI/CD or infrastructure
- [ ] Documentation
- [ ] Dependencies

## How it was tested

<!-- Commands you ran, files you tried, screenshots for UI changes. -->

## Checklist

- [ ] `npm run typecheck`, `npm test` and `npm run build` pass in `web/`
- [ ] `python -m pytest` passes in `server/` (if it changed)
- [ ] Tests added or updated
- [ ] README updated (if behaviour, setup or deployment changed)
- [ ] No secrets, personal data or third-party sheet music committed

## Security and deployment

- [ ] The Content Security Policy is unchanged, or `web/vite.config.ts` and `infra/hosting.yml` were changed together
- [ ] `infra/hosting.yml` is unchanged, or the stack needs a manual update after merge (say so below)
- [ ] No new dependency, or its licence and maintenance were checked

<!-- Anything to do after merge, such as updating the CloudFormation stack or setting a repo variable. -->
