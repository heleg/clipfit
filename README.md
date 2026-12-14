# clipfit

Fit a video into a file size limit. Handy for messengers, issue trackers and
forms that reject files over N MB.

## Usage

```bash
npx clipfit input.mp4
# or
bunx clipfit input.mp4
```

```bash
# Convert input.mov to out.mp4 under 8 MB, audio up to 96 kbit/s
npx clipfit input.mov out.mp4 --size 8 --audio 96
```

```bash
# Crop 10% from the top and bottom, drop audio, save to screen.compressed.mp4 under 5 MB
npx clipfit screen.mp4 --top 10 --bottom 10 --audio 0
```

## Options

| Option          | Default | Description                                |
| --------------- | ------- | ------------------------------------------ |
| `-s, --size`    | `5`     | Size limit in MB (1 MB = 1,000,000 bytes)  |
| `-a, --audio`   | `64`    | Max AAC bitrate in kbit/s, `0` drops audio |
| `--top`         | `0`     | Crop this % of the height from the top     |
| `--bottom`      | `0`     | Crop this % of the height from the bottom  |
| `--left`        | `0`     | Crop this % of the width from the left     |
| `--right`       | `0`     | Crop this % of the width from the right    |
| `-v, --version` |         | Print version                              |
| `-h, --help`    |         | Print help                                 |

Output defaults to `<input>.compressed.mp4` next to the input. Existing files
are never overwritten. Metadata and chapters are stripped.

To skip `npx`, install globally:

```bash
npm i -g clipfit
```

```bash
bun add -g clipfit
```

## Requirements

- Node.js 20+ or Bun
- `ffmpeg` built with `libx264`, and `ffprobe`, available in `PATH`

## How it works

`clipfit` computes the bitrate from the duration, encodes H.264 in two passes
and retries with a lower bitrate (up to three attempts) if the result is still
too big.

The output is never bigger than it needs to be:

- If the video is 8-bit 4:2:0 H.264, is not cropped and already fits the limit,
  the video stream is copied as is. Only the audio is changed, so
  `clipfit in.mp4 --audio 0` just strips the sound. 10-bit and 4:2:2/4:4:4 H.264
  is re-encoded, since many players and messengers cannot play it.
- Otherwise the target bitrate is capped at the source bitrate, so a small video
  is not inflated up to the limit.
- Audio is never encoded above the source bitrate. AAC audio at or below
  `--audio` is copied as is, so it is not degraded by a second encode.
- When cropping, that cap is scaled by the share of the frame that is left:
  `--top 20 --bottom 20` keeps 60% of the pixels, so the cap is 60% of the
  source bitrate. Quality per pixel stays about the same and the file shrinks
  with the crop.

## License

MIT
