# Wisp Denoiser Test Harness

Tests the same `wisp-spectral-gate` AudioWorklet the live call uses.

## Run
From the repo root:
    python3 -m http.server 5173
Open:
    http://localhost:5173/tests/denoiser/
Pick a clean speech file, a noise file (fan/car/wind/babble), SNR 0 dB, click Run.

## Pass thresholds (suggested)
- siSdrImprovement > 0
- segSnrImprovement > 0
- nullTest_cleanPass: true (clean speech passes through, delta < 0.08)
- nullTest_noisePass: true (pure noise attenuated > 3 dB)
- realTimeFactor < 1 (faster than real time)

This reports SI-SDR, segmental SNR, null tests and runtime. It is NOT official
PESQ/STOI — for those, export the WAVs and score in Python (pystoi, pesq).
