# Roadmap

## Interruption and cleanup

- [ ] Run ffmpeg asynchronously (`spawn` instead of `execFileSync`) so signals
      are handled while it runs:
  - `SIGTERM` sent only to Node (`kill <pid>`) currently kills it at once and
    leaves the `.clipfit-*` temp dir in the output directory.
  - Ctrl+C that lands between two ffmpeg runs is only handled after the whole
    run finishes.

## Quality

- [ ] HDR sources: 10-bit HDR (e.g. iPhone HLG/PQ) is converted to 8-bit
      `yuv420p` without tone mapping, so colors look washed out. Tone map to
      SDR, or at least warn.
- [ ] Downscale automatically when the bitrate is too low for the resolution
      (too few bits per pixel), e.g. 1080p → 720p → 480p.
- [ ] Downmix multichannel audio (5.1 and more) to stereo with `-ac 2`: a few
      channels at 64 kbit/s sound bad.

## UX and behavior

- [ ] Replace raw ffmpeg failures (`Command failed: ffmpeg ...` with the full
      command) with a short message including the exit code.
- [ ] Fix `sourceVideoRate` overestimation when some audio streams have an
      unknown `bit_rate`.
- [ ] Add a `--preset` option for libx264: `medium` in two passes, with up to
      three attempts, is slow on long videos.
- [ ] Show overall progress (pass and attempt out of total) instead of raw
      per-pass ffmpeg `-stats`.
- [ ] Document in README that only the first video and first audio stream are
      kept; subtitles and other streams are dropped.

## Code quality

- [ ] Add tests with `bun test`: extract pure helpers (`parseLimit`,
      `buildCrop`, `sourceVideoRate`, bitrate retry calculation) and cover them;
      CI currently only smoke-tests `--help` and `--version`.
- [ ] Split `main()` into smaller functions for readability and testability.
