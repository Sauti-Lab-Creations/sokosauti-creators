// The copy path's mediabunny side (create-v3 5.7 and 5.11): what the support check learns about a
// video, where a copy-only cut really starts, and whether the copy that was written starts there.
// Imported only by videoEdit.worker.ts, so mediabunny stays in the worker's chunk; kept apart from
// the worker's messages and OPFS so node tests it on real clips (tests/create/videoCopy.test.ts).
//
// Keyframes are read the way the copy reads them. The Conversion picks the packet a copy starts on
// with `verifyKeyPackets` (it looks inside the packet); the MP4's own sync flags are not enough: an
// open-GOP or intra-refresh H.264 file marks its recovery-point I-frames as sync, and in Chromium
// (the TWA) mediabunny counts those as delta frames. Listing the flags offered starts the copy
// can't use: it then quietly started at the next real IDR, or copied no picture at all, and still
// reported every track kept. So the list holds only verified keyframes, a cut is checked against
// the packet the Conversion will pick before it runs, and the written copy is read back.
import {
  BlobSource,
  Conversion,
  EncodedPacketSink,
  Input,
  MP4,
  Mp4OutputFormat,
  QTFF,
  type EncodedPacket,
  type InputVideoTrack,
  type Output,
} from "mediabunny";
import type { VideoFacts } from "./videoEdit";

/** The copy can't be made the way the creator was shown it: the trim fails closed. */
export class Unsupported extends Error {
  constructor(message: string) {
    super(message);
    this.name = "Unsupported";
  }
}

/**
 * How much later than the start the creator was shown a copy may begin (packet timing, and the
 * thousandths the trim keeps). Anything later is a different cut.
 */
export const START_SLACK_S = 0.05;

const VERIFY = { verifyKeyPackets: true } as const;

export function openInput(file: Blob): Input {
  return new Input({ source: new BlobSource(file), formats: [MP4, QTFF] });
}

async function videoSink(
  input: Input,
): Promise<{ track: InputVideoTrack; sink: EncodedPacketSink }> {
  const track = await input.getPrimaryVideoTrack();
  if (!track) throw new Unsupported("No video track");
  return { track, sink: new EncodedPacketSink(track) };
}

/**
 * The track's first real keyframe, which must be its first packet: a clip whose first frame isn't
 * one (cut out of an open-GOP stream) can't be copied from its start, so it is unsupported.
 */
async function cleanHead(sink: EncodedPacketSink): Promise<EncodedPacket> {
  const first = await sink.getFirstKeyPacket(VERIFY);
  const head = await sink.getFirstPacket({ metadataOnly: true });
  if (!first || !head || head.sequenceNumber !== first.sequenceNumber) {
    throw new Unsupported("The clip doesn't start on a clean frame");
  }
  return first;
}

/**
 * The support check's reading of an opened file (spec 5.7): a video track (and any sound) that can
 * be copied into an MP4, its length, and the times a copy can start at (verified keyframes, at most
 * `limit`). Throws Unsupported otherwise.
 */
export async function probeInput(input: Input, limit: number): Promise<VideoFacts> {
  if (!(await input.canRead())) throw new Unsupported("Not an MP4 or MOV this can read");
  const mp4 = new Mp4OutputFormat();
  const { track, sink } = await videoSink(input);
  const codec = await track.getCodec();
  if (!codec || !mp4.getSupportedVideoCodecs().includes(codec)) {
    throw new Unsupported("No video track that can be copied");
  }
  const audio = await input.getPrimaryAudioTrack();
  const audioCodec = audio ? await audio.getCodec() : null;
  if (audio && (!audioCodec || !mp4.getSupportedAudioCodecs().includes(audioCodec))) {
    // Its sound couldn't be kept in a trim, and a trim never drops sound by itself.
    throw new Unsupported("Sound that can't be copied");
  }
  const keyframes: number[] = [];
  let p: EncodedPacket | null = await cleanHead(sink);
  while (p && keyframes.length < limit) {
    keyframes.push(p.timestamp);
    p = await sink.getNextKeyPacket(p, VERIFY);
  }
  keyframes.sort((a, b) => a - b);
  const duration = await input.computeDuration();
  return { duration, keyframes, hasAudio: !!audio };
}

/**
 * Where a copy of `input` from `start` (null: nothing cut, Sound off alone) really begins, worked
 * out as the Conversion works it out (`copy: { boundaryPolicy: "shrink" }`: the last verified
 * keyframe at or before the start, or the next one when it ends before the start). Throws
 * Unsupported unless that is the start the creator was shown (within START_SLACK_S), or the
 * video's very first frame for a start before it (no picture is lost). Answers `lead`: where the
 * copy's first frame sits in the output, in seconds.
 */
export async function copyStart(
  input: Input,
  start: number | null,
  mute: boolean,
): Promise<{ lead: number }> {
  const { track, sink } = await videoSink(input);
  const first = await cleanHead(sink);
  // The Conversion's own start when nothing is cut: the first time of the tracks it keeps, not
  // before 0.
  const at = start ?? Math.max(await input.getFirstTimestamp(mute ? [track] : undefined), 0);
  let k: EncodedPacket | null = (await sink.getKeyPacket(at, VERIFY)) ?? first;
  if (k.timestamp < at && k.timestamp + k.duration <= at) {
    k = await sink.getNextKeyPacket(k, VERIFY);
  }
  if (!k) throw new Unsupported("No clean cut at or after the start");
  const lead = Math.max(k.timestamp, at) - at;
  if (lead > START_SLACK_S && k.sequenceNumber !== first.sequenceNumber) {
    throw new Unsupported("The start isn't a clean cut");
  }
  return { lead };
}

/** A cut to copy: the range (both null: the whole clip) and whether the sound goes. */
export type Cut = { start: number | null; end: number | null; mute: boolean };

/**
 * The copy-only Conversion of a cut (spec 5.11), checked before anything is written: the video
 * copied (`copy: { mode: "forced", boundaryPolicy: "shrink" }`: nothing outside the range is
 * written), the sound copied or discarded. Throws Unsupported when the copy wouldn't start where
 * the creator was shown (copyStart), or when the video, or sound that should stay, can't be
 * copied. Answers the conversion to run and the `lead` checkCopy holds the written file to.
 */
export async function prepareCopy(
  input: Input,
  output: Output,
  cut: Cut,
): Promise<{ conversion: Conversion; lead: number }> {
  const { lead } = await copyStart(input, cut.start, cut.mute);
  const conversion = await Conversion.init({
    input,
    output,
    ...(cut.start !== null && cut.end !== null ? { trim: { start: cut.start, end: cut.end } } : {}),
    video: {},
    audio: cut.mute ? { discard: true } : {},
    // Copy only: the start is the keyframe the creator was shown, and "shrink" never lets a frame
    // from outside the range in.
    copy: { mode: "forced", boundaryPolicy: "shrink" },
    showWarnings: false,
  });
  const kept = conversion.utilizedTracks.map((t) => t.type);
  if (!conversion.isValid || !kept.includes("video")) {
    throw new Unsupported("The video can't be copied");
  }
  // Sound that should stay and can't be copied fails the trim: it is never dropped quietly.
  if (!cut.mute && (await input.getPrimaryAudioTrack()) && !kept.includes("audio")) {
    throw new Unsupported("The sound can't be copied");
  }
  return { conversion, lead };
}

/**
 * The time of a written copy's first video frame, read back from the file (null when it holds no
 * picture). The copy is posted only when this is the `lead` copyStart promised.
 */
export async function firstVideoAt(file: Blob): Promise<number | null> {
  const input = openInput(file);
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track) return null;
    const p = await new EncodedPacketSink(track).getFirstPacket({ metadataOnly: true });
    return p ? p.timestamp : null;
  } finally {
    input.dispose();
  }
}

/** Throws Unsupported unless a written copy starts with picture where copyStart said it would. */
export async function checkCopy(file: Blob, lead: number): Promise<void> {
  const at = await firstVideoAt(file);
  if (at === null) throw new Unsupported("The copy has no picture");
  if (at > lead + START_SLACK_S) throw new Unsupported("The copy starts later than its cut");
}
