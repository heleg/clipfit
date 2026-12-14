# Roadmap

## UX and behavior

- [ ] Replace raw ffmpeg failures (`Command failed: ffmpeg ...` with the full
      command) with a short message including the exit code.
- [ ] Fix `sourceVideoRate` overestimation when some audio streams have an
      unknown `bit_rate`.

## Code quality

- [ ] Add tests with `bun test`: extract pure helpers (`parseLimit`,
      `buildCrop`, `sourceVideoRate`, bitrate retry calculation) and cover them;
      CI currently only smoke-tests `--help` and `--version`.
- [ ] Split `main()` into smaller functions for readability and testability.
