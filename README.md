# Onenie Control

Android offline-first application. Stage 0 scaffold only; no accounting or invoice operations are implemented.

## Start

Install with a network-connected environment after reviewing pinned SDK compatibility, then run `npm run start` and a custom Android development build. OAuth redirect testing requires a development build, not Expo Go.

## Privacy

Do not put real invoices, XML/PDF documents, Excel downloads, databases, credentials, secrets, or tokens in this repository. Synthetic test artifacts only. The handoff package includes real sample documents and must not be copied into this project or pushed to GitHub.

## Architecture

SQLite is the planned operational source of truth, and its Stage 1 foundation is in progress. The Entra ID and Graph flow is prepared for the tenant test; the app has not yet completed its own Graph connection.

## Current progress

See [`docs/ESTADO_ACTUAL.md`](./docs/ESTADO_ACTUAL.md) for the latest implementation and validation status.
