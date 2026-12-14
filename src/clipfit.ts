#!/usr/bin/env node
import { execFileSync, type ExecFileSyncOptions } from "node:child_process";
import {
  constants as fsConstants,
  copyFileSync,
  existsSync,
  linkSync,
  mkdtempSync,
  rmSync,
  statSync,
} from "node:fs";
import { dirname, join, parse, resolve } from "node:path";
import { parseArgs } from "node:util";

import pkg from "../package.json" with { type: "json" };

const help = `clipfit ${pkg.version} - fit a video into a file size limit

Usage: clipfit input.mp4 [output.mp4] [options]

Options:
  -s, --size 5       Size limit in MB (1 MB = 1,000,000 bytes)
  -a, --audio 64     Max AAC bitrate in kbit/s, 0 drops audio
  --top 20           Crop 20% of the height from the top
  --bottom 20        Crop 20% of the height from the bottom
  --left 10          Crop 10% of the width from the left
  --right 10         Crop 10% of the width from the right
  -v, --version      Print version
  -h, --help         Print this help

Defaults: no crop, 5 MB, 64 kbit/s, output input.compressed.mp4.
8-bit 4:2:0 H.264 video that already fits and is not cropped is copied
without re-encoding. Otherwise the bitrate never exceeds the source bitrate,
scaled by the share of the frame left after cropping. Audio is never
encoded above the source bitrate; AAC audio that fits is copied.
Requires ffmpeg (with libx264) and ffprobe in PATH.
Existing files are never overwritten.`;

class Interrupted extends Error {
  override message = "Interrupted";
}

function errorCode(error: unknown) {
  return (error as NodeJS.ErrnoException).code;
}

function run(command: string, args: string[], options: ExecFileSyncOptions) {
  try {
    return execFileSync(command, args, options);
  } catch (error) {
    if (errorCode(error) === "ENOENT") {
      throw Error(`${command} not found. Install ffmpeg and add it to PATH`);
    }
    // ffmpeg and ffprobe exit with 255 when stopped by a signal (Ctrl+C).
    const { status, signal } = error as { status?: number; signal?: string };
    if (status === 255 || signal) {
      throw new Interrupted();
    }
    throw error;
  }
}

function createTempDir(parent: string) {
  try {
    return mkdtempSync(join(parent, ".clipfit-"));
  } catch (error) {
    if (errorCode(error) === "ENOENT") {
      throw Error("Output directory not found: " + parent);
    }
    if (errorCode(error) === "EACCES" || errorCode(error) === "EPERM") {
      throw Error("Cannot write to output directory: " + parent);
    }
    throw error;
  }
}

const noLinkCodes = new Set([
  "EPERM",
  "ENOTSUP",
  "EOPNOTSUPP",
  "EXDEV",
  "ENOSYS",
]);

function publishFile(file: string, output: string) {
  try {
    linkSync(file, output);
    return;
  } catch (error) {
    const code = errorCode(error);
    if (code === "EEXIST") {
      throw Error("File already exists: " + output);
    }
    if (!code || !noLinkCodes.has(code)) {
      throw error;
    }
  }
  try {
    copyFileSync(file, output, fsConstants.COPYFILE_EXCL);
  } catch (error) {
    if (errorCode(error) === "EEXIST") {
      throw Error("File already exists: " + output);
    }
    throw error;
  }
}

/** 8-bit 4:2:0, what the encoder produces; yuvj420p is its full-range twin. */
const copyablePixFmts = new Set(["yuv420p", "yuvj420p"]);

const options = {
  size: { type: "string", short: "s", default: "5" },
  audio: { type: "string", short: "a", default: "64" },
  top: { type: "string" },
  bottom: { type: "string" },
  left: { type: "string" },
  right: { type: "string" },
  version: { type: "boolean", short: "v" },
  help: { type: "boolean", short: "h" },
} as const;

/** `--size` and `-s` for every option that takes a value. */
const valueFlags = new Set(
  Object.entries(options).flatMap(([long, o]) =>
    o.type === "string"
      ? ["--" + long, ...("short" in o ? ["-" + o.short] : [])]
      : [],
  ),
);

/**
 * parseArgs refuses `--size -5` as ambiguous. Glue a negative number to its
 * option (`--size=-5`, `-s-5`) so validation reports a clear error instead.
 */
function glueNegativeValues(args: string[]) {
  const result: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    const next = args[i + 1];
    if (arg === "--") {
      result.push(...args.slice(i));
      break;
    }
    if (valueFlags.has(arg) && next !== undefined && /^-\.?\d/.test(next)) {
      result.push(arg.startsWith("--") ? arg + "=" + next : arg + next);
      i++;
    } else {
      result.push(arg);
    }
  }
  return result;
}

/** Like Number, but a blank value is NaN instead of 0. */
function toNumber(value: string) {
  return value.trim() ? Number(value) : NaN;
}

function main() {
  const { values: v, positionals } = parseArgs({
    args: glueNegativeValues(process.argv.slice(2)),
    allowPositionals: true,
    options,
  });
  if (v.version) {
    return console.log(pkg.version);
  }
  const [first, second, ...rest] = positionals;
  if (v.help || first === undefined) {
    return console.log(help);
  }
  if (rest.length) {
    throw Error(help);
  }
  const input = resolve(first);

  const { dir, name } = parse(input);
  const output = resolve(second ?? join(dir, name + ".compressed.mp4"));
  if (!existsSync(input) || !statSync(input).isFile()) {
    throw Error("Input video not found: " + input);
  }
  if (!/\.mp4$/i.test(output)) {
    throw Error("Output file must have the .mp4 extension");
  }
  if (existsSync(output)) {
    throw Error("File already exists: " + output);
  }
  const outputDir = dirname(output);
  if (!existsSync(outputDir) || !statSync(outputDir).isDirectory()) {
    throw Error("Output directory not found: " + outputDir);
  }

  // toFixed drops float noise: 0.29 * 1e6 is 289999.99999999994.
  const limit = Math.floor(Number((toNumber(v.size) * 1e6).toFixed(3)));
  let audio = toNumber(v.audio);
  if (!Number.isSafeInteger(limit) || limit <= 0) {
    throw Error("Invalid --size: expected a positive number of MB");
  }
  if (!Number.isInteger(audio) || audio < 0 || audio > 512) {
    throw Error("Invalid --audio: expected an integer from 0 to 512");
  }
  const t = toNumber(v.top ?? "0");
  const b = toNumber(v.bottom ?? "0");
  const l = toNumber(v.left ?? "0");
  const r = toNumber(v.right ?? "0");
  if (![t, b, l, r].every((x) => x >= 0) || t + b >= 100 || l + r >= 100) {
    throw Error(
      "Crop must leave part of the frame. Use percentages from 0 to 100",
    );
  }
  // yuv420p needs even sizes and offsets. A tiny frame could round down to
  // a zero size, so keep at least 2 px; `\,` escapes commas in the filter.
  const even = (side: string, percent: number) =>
    "trunc(" + side + "*" + percent + "/200)*2";
  const crop = [
    "max(2\\," + even("iw", 100 - l - r) + ")",
    "max(2\\," + even("ih", 100 - t - b) + ")",
    even("iw", l),
    even("ih", t),
  ].join(":");

  const cropped = t + b + l + r > 0;

  // oxfmt-ignore
  const info: Probe = JSON.parse(
    run("ffprobe", [
      "-v", "error",
      "-show_entries",
      "format=duration,size,bit_rate" +
        ":stream=codec_type,codec_name,pix_fmt,bit_rate" +
        ":stream_disposition=attached_pic",
      "-of", "json",
      input,
    ], { encoding: "utf8" }) as string,
  );
  const seconds = Number(info.format?.duration);
  if (!Number.isFinite(seconds) || seconds <= 0) {
    throw Error("Could not determine video duration");
  }
  const streams = info.streams ?? [];
  const video = streams.find(
    (s) => s.codec_type === "video" && !s.disposition?.attached_pic,
  );
  if (!video) {
    throw Error("Input has no video stream");
  }
  const audioStreams = streams.filter((s) => s.codec_type === "audio");
  if (!audioStreams.length) {
    audio = 0;
  }
  const source = sourceVideoRate(info, video, audioStreams, seconds);

  // Never raise the audio bitrate above the source: it only inflates the file.
  // AAC that already fits is copied, so it is not degraded by a second encode.
  const sourceAudio = audioStreams[0];
  const sourceAudioRate = Math.ceil(Number(sourceAudio?.bit_rate) / 1000) || 0;
  const copyAudio =
    audio > 0 &&
    sourceAudio?.codec_name === "aac" &&
    sourceAudioRate > 0 &&
    sourceAudioRate <= audio;
  if (sourceAudioRate > 0 && sourceAudioRate < audio) {
    audio = sourceAudioRate;
  }
  const audioInfo = `audio ${audio} kbit/s` + (copyAudio ? " (copy)" : "");

  // Reserve 5% for container overhead and average bitrate deviation.
  const budget = Math.floor((limit * 8 * 0.95) / seconds / 1000 - audio);

  const temp = createTempDir(outputDir);
  const file = join(temp, "video.mp4");
  const sound = !audio
    ? ["-an"]
    : copyAudio
      ? ["-map", "0:a:0", "-c:a", "copy"]
      : ["-map", "0:a:0", "-c:a", "aac", "-b:a", audio + "k"];
  // oxfmt-ignore
  const base = [
    // Runtime: no stdin, overwrite temp file, errors and progress only
    "-nostdin", "-y",
    "-loglevel", "error", "-stats",

    // Input: first non-attached-picture video stream, no metadata/chapters
    "-i", input,
    "-map", "0:V:0",
    "-map_metadata", "-1",
    "-map_chapters", "-1",
  ];
  const finish = () => {
    const bytes = statSync(file).size;
    if (bytes > limit) {
      return bytes;
    }
    publishFile(file, output);
    console.log(`${output} · ${bytes} bytes`);
  };

  try {
    // The H.264 stream already fits: keep it as is, only change the audio.
    // 10-bit and 4:2:2/4:4:4 H.264 is re-encoded: many players reject it.
    const copyable =
      video.codec_name === "h264" && copyablePixFmts.has(video.pix_fmt ?? "");
    if (!cropped && copyable && source && source <= budget) {
      console.log(
        `Copy video · ${seconds} s · video ${source} kbit/s · ${audioInfo}`,
      );
      run(
        "ffmpeg",
        [...base, "-c:v", "copy", ...sound, "-movflags", "+faststart", file],
        { stdio: "inherit" },
      );
      if (finish() === undefined) {
        return;
      }
    }

    // Never encode above the source bits per pixel: it only inflates the file.
    const area = ((100 - t - b) / 100) * ((100 - l - r) / 100);
    const cap = Math.max(1, Math.floor(source * area));
    let rate = source ? Math.min(budget, cap) : budget;
    for (let attempt = 1; attempt <= 3; attempt++) {
      if (rate < 1) {
        throw Error("Limit too small: increase --size or lower --audio");
      }
      console.log(
        `Attempt ${attempt} · ${seconds} s · video ${rate} kbit/s · ${audioInfo}`,
      );
      // oxfmt-ignore
      const common = [
        ...base,

        // Filters: crop, widely compatible pixel format
        "-vf", "crop=" + crop,
        "-pix_fmt", "yuv420p",

        // Video encoder: H.264 at target average bitrate, two-pass stats
        "-c:v", "libx264",
        "-preset", "medium",
        "-b:v", rate + "k",
        "-passlogfile", join(temp, "stats"),
      ];

      run("ffmpeg", [...common, "-pass", "1", "-an", "-f", "null", "-"], {
        stdio: "inherit",
      });

      run(
        "ffmpeg",
        [...common, "-pass", "2", ...sound, "-movflags", "+faststart", file],
        { stdio: "inherit" },
      );

      const bytes = finish();
      if (bytes === undefined) {
        return;
      }
      // Only the video bitrate can shrink; audio and container overhead stay.
      const excess = Math.max(
        1,
        Math.ceil(((bytes - limit * 0.95) * 8) / seconds / 1000),
      );
      rate = Math.floor(rate - excess * 1.05);
    }
    throw Error("Could not fit the limit in three attempts");
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

type Stream = {
  codec_type?: string;
  codec_name?: string;
  pix_fmt?: string;
  bit_rate?: string;
  disposition?: { attached_pic?: number };
};

type Probe = {
  format?: { duration?: string; size?: string; bit_rate?: string };
  streams?: Stream[];
};

/** Source video bitrate in kbit/s, or 0 when it cannot be determined. */
function sourceVideoRate(
  info: Probe,
  video: Stream,
  audioStreams: Stream[],
  seconds: number,
) {
  const kbps = (bits: number) =>
    Number.isFinite(bits) && bits > 0 ? Math.floor(bits / 1000) : 0;

  // Many containers (MKV, WebM) do not store per-stream bitrates.
  const own = kbps(Number(video.bit_rate));
  if (own) {
    return own;
  }
  const audioBits = audioStreams.reduce(
    (sum, s) => sum + (Number(s.bit_rate) || 0),
    0,
  );
  const total =
    Number(info.format?.bit_rate) || (Number(info.format?.size) * 8) / seconds;
  return kbps(total - audioBits);
}

// Ctrl+C reaches the whole process group, so ffmpeg stops too and
// execFileSync throws, letting `finally` remove the temp dir. Without a
// listener Node would die at once and leave the temp dir behind. A second
// Ctrl+C falls back to the default and kills Node immediately.
process.once("SIGINT", () => {});

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = error instanceof Interrupted ? 130 : 1;
}
