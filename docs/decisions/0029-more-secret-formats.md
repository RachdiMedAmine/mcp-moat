# 29. More secret formats

Date: 2026-12-16

Status: accepted. Adds to ADR 0014.

## Context

ADR 0014 started with twelve formats: the keys of the largest clouds, code hosts and AI
providers, JWTs, private keys and passwords in URLs. Agents reach far more services than that
through MCP, and a token for any of them in a tool result is as bad as a GitHub token. Other
gateways ship several dozen formats.

## Decision

**50 formats, each with a fixed prefix or a fixed frame.** The new ones are package registries
(npm, PyPI, Docker Hub), CI and secret stores (Vault, Terraform Cloud, Doppler), more GitLab
token types, work tools (Slack and Discord webhooks, Telegram bots, Atlassian, Linear, Notion,
Figma, Postman), payments and mail (Stripe webhook secrets, Square, Shopify, SendGrid, Mailgun,
Mailchimp), monitoring (Grafana, Sentry, New Relic, Supabase), more cloud keys (Azure storage
keys after `AccountKey=`, Google OAuth secrets and tokens, DigitalOcean, Heroku, Databricks),
more AI providers (OpenRouter, Hugging Face, Groq, xAI, Replicate, Perplexity), PGP private key
blocks and age secret keys.

The rule from ADR 0014 holds: a format is added only if its shape is rare in ordinary text. The
built-in set was run over the 5,500 text files in this project's dependencies (43 MB of code
and documentation); none of the new formats matched anything.

## Options rejected

- **Checksums.** GitHub and npm tokens end in a checksum, and checking it would avoid matching
  a string that only looks like a token. With prefixes this distinctive, that case barely
  happens, and a checksum implemented slightly wrong would silently miss every real token. The
  checksum cannot be verified here without real tokens.
- **Card numbers, IBANs and other financial identifiers.** They are personal data rather than
  credentials, often appear in tool results on purpose (an invoice, a payment), and redacting
  them would break ordinary use. A user who needs them can add a pattern.
- **Formats without a prefix** (Twilio, Azure OpenAI, older Cloudflare tokens), which are
  32-character hex or base64 strings like any hash.

## Consequences

- Each kind can be turned off by name with `redaction.disable`.
- Prefixes change. A provider that moves to a new format is missed until the list follows.
