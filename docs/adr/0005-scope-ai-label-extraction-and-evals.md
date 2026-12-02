# 0005 — Scope: AI label extraction, with evals

- Status: accepted
- Date: 2026-12-02
- Supersedes, for milestone M-AI only: the "no OCR / no LLM before M5" rule (PITCH §2 and §7, CLAUDE.md "Things to avoid")

## Context

Vinomatrix is also the author's AI-engineering portfolio. Typing "Pinot noir, Auvernier, 2023" works (ADR 0004), but reading it from a photo of the label is the natural entry point for a buyer in front of a shelf, and a well-measured extraction pipeline is a stronger portfolio piece than an unmeasured one.

The risk is the usual one: a demo that works on five labels and silently invents a commune on the sixth. The decision is therefore as much about evaluation as about extraction.

## Decision

- **New milestone M-AI — Label reading & evals**, scheduled after M1. Its issues carry the `later` label until M1 is closed; `later` with a milestone means "planned, not before M1", not "unscheduled".
- **Extraction:** a vision model reads a label photo and returns JSON `{ producer, cuvee, grape, vintage, commune, lieuDit }`, every field optional. The JSON is decoded with an Effect Schema in `packages/domain`; a response that does not decode is a typed error, never a partial guess.
- **Matching is deterministic:** extracted commune and lieu-dit strings are matched against the official names (ADR 0004) after normalisation (case, accents, hyphens, "St-"/"Saint-") and a fuzzy match with a fixed threshold. No match, or two candidates within the margin → the UI asks the user to choose. We never guess.
- **Evals:**
  - a set of about 50 Neuchâtel labels with hand-written ground truth;
  - photos taken by the author; ground truth JSON in the repo; no images copied from the web;
  - metrics: accuracy per field, match rate against official names, cost and latency per label, error taxonomy (misread, hallucinated, missing, wrong match);
  - compared across 2–3 models, with a report committed for each run.
- **No RAG** for now. The only retrieval is the deterministic name matching.
- The decoder stays a rules engine: no LLM in the decoder (PITCH §2). The model only turns a photo into the same input a user could type.

## Consequences

- The rule "no OCR / LLM before M5" still holds everywhere except the M-AI milestone.
- New dependency on a vision model API: keys live in env / secrets, the call sits behind a service with a memory layer for tests (ADR 0001), and evals run on demand, not in CI on every PR.
- The eval report becomes a portfolio artefact next to the README: numbers, failure examples, and the trade-off chosen between models.
- Label photos and ground truth must not contain personal data; producer names are public business names.
