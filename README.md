# Onenie Control

Android offline-first application. Stage 0 scaffold only; no accounting or invoice operations are implemented.

## Start

Install with a network-connected environment after reviewing pinned SDK compatibility, then run `npm run start` and a custom Android development build. OAuth redirect testing requires a development build, not Expo Go.

## Privacy

Do not put real invoices, XML/PDF documents, Excel downloads, databases, credentials, secrets, or tokens in this repository. Synthetic test artifacts only. The handoff package includes real sample documents and must not be copied into this project or pushed to GitHub.

## Architecture

SQLite is intended to be the operational source of truth in a later stage. Graph/auth modules are only interfaces at Stage 0 until the tenant/TI test selects a supported flow.

