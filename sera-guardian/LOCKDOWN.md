# Release lockdown

Sera's signer can only pay saved recipients under the cap. The way around that is to ship code
that changes what users see or sign: a release that swaps a recipient address in the app, or
that asks the user to approve a new signer or policy. Those releases come from the app repo, this
repo, and the deploy hosts. This is how to lock them down.

## Repositories (sera-fx-app, sera-agents, sera-wallet, monetapay)

- Branch protection on `main`: require a pull request, one approving review from code owners,
  passing status checks, and dismiss stale approvals on new commits. Turn on "Do not allow
  bypassing the above settings" so admins are held to it too.
- `CODEOWNERS` on every path that ships to users, and tightest on `.github/`, `Dockerfile`,
  `docker-compose.yml`, `deploy/` and anything that holds keys or builds signing requests.
  sera-agents has one. sera-fx-app does not yet.
- Require signed commits on `main`.
- Restrict who can push tags and create releases to two named people.
- Organisation settings: require 2FA, remove members who have left, and review installed GitHub
  Apps and their repository access every quarter.
- Actions: allow only actions from GitHub and verified creators, set the default `GITHUB_TOKEN` to
  read-only, and require approval for workflows from outside collaborators.
- Secret scanning and push protection on.

The 2026-09-05 incident added a workflow named `send-secrets` to several sera-cx repositories
from an account that has since been revoked. In sera-fx-app it sent `VPS_HOST` and `VPS_USER` to
193.32.204.199 and was reverted on 2026-10-26. Treat those values as known to the attacker: rotate
the deploy host's SSH keys, restrict SSH to known IPs, and check its logs from 5 September for
logins from that address.

## Deploy hosts

- Deploy from CI with a short-lived credential, not from a laptop with a long-lived key.
- The host pulls a signed image by digest; it does not build from a working copy.
- Keep `PRIVY_APP_SECRET`, Sera's signer key and the Privy authorization keys out of the app host.
  They belong to the Guardian service, ideally in a KMS or HSM, and the Guardian host accepts
  connections only from the app backend.

## Signing requests the user sees

- The app builds every signer and policy change from a fixed template, and shows the user, in
  plain words, who is being added and the limits. Any change to that template is a code-owner
  review.
- Recipients come only from the user's saved contacts. The agent never puts a raw address in a
  signing request for tier 1.
- Two people approve any change to the Sera key quorum's membership.
