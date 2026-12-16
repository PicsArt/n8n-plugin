# @picsart/n8n-nodes-picsart-creative-apis

This source prepares version 5.5.0 with six nodes for Picsart image editing,
image and video generation, video editing, audio generation and processing,
color extraction, and AI image recomposition. It is a release candidate: npm
still served 5.4.8 when checked on December 16, 2026. See
[release gates](docs/oauth-audio-release-gates.md) for verification limits.

## Model catalog snapshot

Image/sticker generation and speech/sound model options include the operation-specific
shared catalog captured on 28 October 2026. Existing IDs and defaults are preserved,
including legacy image choices absent from that snapshot; absence does not establish
retirement. Regenerate with `python3 scripts/sync-model-catalog.py /path/to/catalog.json`.
The generated provider is bundled into the package and does not fetch models at runtime.
Tests exercise each captured ID through the relevant request builder with mocked services.
Catalog membership is advertised compatibility, not proof of account access or live output.

The candidate also includes unified video generation operations. Legacy image-edit
and generation IDs remain distinct from unified-gateway IDs; do not substitute IDs
between APIs or infer support from a provider name. Model availability and account
entitlement require operation-specific validation.

## Authentication

The four existing nodes retain API Key authentication as their default. Existing
workflows without an Authentication parameter keep their saved Picsart API credential.
The new Picsart Audio and Picsart AI Resize nodes use OAuth. OAuth errors never
trigger an automatic fallback to an API key.

OAuth2 (Beta) is an optional implementation for testing on compatible n8n instances.
Select it on the node, create a Picsart OAuth2 API credential and use Connect my account.
n8n core performs dynamic client registration, PKCE and token refresh; no client secret
or manual client ID is requested. Dynamic registration requires n8n 1.119 or newer;
current n8n 2.x is recommended for discovery compatibility.

Scope behavior is discovery-controlled: inspected n8n 2.36.9 core overwrites the
credential scope with protected-resource metadata scopes, or otherwise the issuer's
entire advertised scope list. The empty fallback does not mean no scopes and does not
restrict consent. Current issuer scopes are drive, profile, credits.balance, openid,
storage and workflows.execute. Review consent before connecting. A narrower default
in this credential cannot override that core behavior; least-privilege resource
metadata/service scope agreement is a release requirement.

Selected live service calls and a real issuer refresh followed by saved-task retrieval
were verified on December 11 using an existing connection in isolated n8n 2.45.6.
That refresh test injected the initial HTTP 401; it does not prove natural expiry
timing. Fresh sign-in, dynamic registration, scope consent, revocation and complete
service authorization remain release checks. No Docker hook is installed by this
package. Passing selected calls does not establish that every model works.

Run `pnpm run build`, `pnpm test` and `pnpm run lint` before release. The tests exercise
credential routing and submit/poll/download boundaries using mocked services; they do
not replace live login, refresh, revocation and service-entitlement validation.

[![npm version](https://img.shields.io/npm/v/@picsart/n8n-nodes-picsart-creative-apis.svg)](https://www.npmjs.com/package/@picsart/n8n-nodes-picsart-creative-apis)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)

n8n community nodes for Picsart image, video and audio workflows.
## 💻 Development

### Setup
```bash
git clone <repository-url>
cd n8n-nodes-picsart-creative-apis
pnpm install
pnpm run build
```

### Available Scripts
```bash
pnpm run dev        # Watch mode
pnpm run build      # Build
pnpm run lint       # Lint code
pnpm run lintfix    # Fix linting issues
```

### Docker Development
```bash
./rebuild.sh
# Open http://localhost:5678
```

## 🚀 Release

Use the automated release script:

```bash
./release.sh patch    # Bug fixes (0.1.0 → 0.1.1)
./release.sh minor    # New features (0.1.0 → 0.2.0)
./release.sh major    # Breaking changes (0.1.0 → 1.0.0)
```

Then push:
```bash
git push && git push --tags
```

CI/CD will automatically publish to npm.

## 📖 Resources

- [Picsart API Documentation](https://docs.picsart.io/)
- [n8n Documentation](https://docs.n8n.io/)
- [Creating n8n Nodes](https://docs.n8n.io/integrations/creating-nodes/)
  
## Installation

Install this community package on an n8n instance that permits community nodes.
Use n8n's supported community-node installation flow and select the intended
published version. This README does not establish n8n Cloud availability or
verified-node approval. Installing the registry's latest version does not install
unreleased source changes.

**Setup Credentials:**
1. Get API key from [Picsart Console](https://console.picsart.io/dashboard)
2. In n8n: Settings → Credentials → Add "Picsart API"
3. Paste your API key


## Nodes

| Node | Purpose |
| --- | --- |
| Picsart Image AI | Edit images, including background removal and enhancement. |
| Picsart Generative AI-Hub | Generate and edit media using operation-specific image and video models. |
| Picsart Video AI | Process videos, including trimming, fitting and combining clips. |
| Picsart Extract Image Colors | Extract color information from an image. |
| Picsart Audio | Generate or process audio, including speech, music, sound effects and audio isolation. |
| Picsart AI Resize | Recompose images for selected sizes and inspect returned dimensions. Exact dimensions and visual fidelity require result review. |

Generation and processing actions poll for a completed result within bounded waits.
Successful output includes usable media URLs or binary data as defined by the
operation. An accepted task ID alone is not a completed result. If processing fails
or exceeds the wait, preserve the task or transaction ID and use the matching
result operation to recover it; do not automatically submit generation again.

Fields, model choices and output shapes vary by operation. Tests of request mapping
and polling use fixtures; they do not establish live availability for every option.
The release-gates document separates local tests, native runtime checks and live
service evidence, including known provider and output limitations.
