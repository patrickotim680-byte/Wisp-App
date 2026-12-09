# Wisp Noise Removal Engineering Notes

## What ships now

Wisp currently ships a real on-device DSP denoiser, not a neural model. The production call path is:

```text
microphone -> js/call-denoiser.js -> AudioWorklet wisp-spectral-gate -> MediaStreamDestination -> RTCPeerConnection
```

The same processor family is used by voice-note enhancement through `js/voice-dsp.js`.

## Current engine

The active engine is `wisp-spectral-gate` in `js/voice-worklet.js`.

It uses:

- 1024-point STFT
- 75% overlap
- sqrt-Hann analysis/synthesis windows
- VAD-aware slow noise tracker
- faster secondary noise tracker for room/noise changes
- decision-directed Wiener gain
- speech-presence-shaped spectral floor
- stronger over-subtraction only in likely noise-dominated bins

This version is designed to remove steady noise harder while keeping likely speech bins less aggressively cut, which reduces the robotic/underwater sound that a simple gate can create.

## Noise it is designed to reduce well

- fan noise
- AC / HVAC hum
- low room hiss
- constant road rumble
- steady background noise
- gradual or moderate noise-level changes

## Noise it can reduce but not guarantee to remove

- wind gusts
- passing vehicles
- keyboard taps and clatter
- honks or sirens
- music under speech
- other people speaking behind the user

Those are not the same problem as steady denoising. Other voices and music overlap the target speaker in time and frequency, so a generic single-mic denoiser cannot always know which speech to preserve.

## What would be needed for the next tier

For stronger background speech and music removal, Wisp needs a real neural engine behind the current `js/call-denoiser.js` seam, for example:

- RNNoise WASM for a small real-time neural baseline
- DTLN or DeepFilterNet for stronger enhancement on capable devices
- target-speaker extraction if preserving only one enrolled speaker is required

Do not add a fake `.wasm` or claim neural processing until the model binary, licence, source, build command and SHA-256 hash are present in the repo or documented release process.

## Honest release language

Safe:

> Wisp reduces real background noise like fans, HVAC hum, room hiss and steady traffic during calls and voice notes, on-device.

Unsafe:

> Wisp removes every background sound and leaves only your voice.

The unsafe claim needs objective testing, remote-peer recordings and blind listening results with a real neural or target-speaker model.

## Verification checklist

1. Run `npm run test:voice`.
2. Run `npm run test:calls` after installing Playwright Chromium.
3. Start a real two-account call.
4. Play fan/HVAC/traffic noise near the caller mic.
5. Toggle NR on/off in the call.
6. On the caller side, check:

```javascript
window.__wispDenoiser
```

The processed track should be different from the raw track when the denoiser is active.

7. Record the receiving browser output for a remote-ear proof.
8. Use `tests/denoiser/` for controlled clean+noise mixture checks.

Do not publish measured numbers until they come from an actual test run.
