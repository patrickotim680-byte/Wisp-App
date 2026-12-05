# Contributing

## Setup

```
npm install
```

## Before opening a PR

```
npm run lint        # ESLint — catches real bugs (undefined vars, broken
                     # promise/async patterns, etc.), not style nits
npm run test:voice   # offline DSP/audio-graph regression tests (fast, no browser)
npm run test:calls   # multi-party WebRTC call scenarios via Playwright (needs
                     # `npx playwright install --with-deps chromium` once)
```

All three run in CI on every push and pull request (`.github/workflows/ci.yml`).
The call-stack end-to-end suite runs as its own job since installing a
browser makes it noticeably slower than lint + the voice tests.

## Style

Formatting is Prettier's job (`npm run format` / `npm run format:fix`), not
ESLint's — ESLint here is scoped to correctness, deliberately not fighting
this codebase's existing (fairly dense) style. Prettier isn't enforced in CI
yet; see the README/engineering notes for why.
