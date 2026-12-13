# Vault Update Log

## 2025-12-13

* **Curation**: Removed invented claims from [architecture](/architecture.md),
  [auth-model](/auth-model.md), [database-strategy](/database-strategy.md), and
  ADR 001/003 after a provenance audit against OpenSpec artifacts and shipped code.
  The auth page described token lifetimes, an IdP vendor shortlist, and pairing-code
  expiry that do not exist in code. Analysis added by an agent rather than recorded as
  a decision is now labelled *supplementary*.
* **Creation**: Converted this directory to an OKF v0.2 vault. Renamed `README.md` to
  `index.md`; added required `type` frontmatter to every concept page; converted
  internal links to bundle-relative absolute paths.
* **Creation**: Added [troubleshooting](/troubleshooting.md) as a Playbook and
  [browser-control](/browser-control.md) as a Runbook.