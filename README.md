# System One models on EdTech chat: a small benchmark

Work in progress. Compares Cloudflare's System One models (Clef for decisions, Clairic for extraction) with a generative baseline (GLM-5.3) on synthetic learner turns from a chat-based English course for Spanish speakers.

- Routing: continue / confused / needs help / off-topic
- Extraction: survey answers (name, zip code)
- Grading: lesson answers, where the wording is the answer

Measures accuracy, calibration, latency and cost. Model versions and dates are pinned in the results.

## Setup

Copy `.env.example` to `.env` and fill in a Cloudflare account ID and an API token with Workers AI permissions only. Never commit `.env`.

`docs/schemas/` holds the Workers AI input/output schemas for each model, as fetched on 2026-12-01.
