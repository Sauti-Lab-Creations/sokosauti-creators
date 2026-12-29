# Copy path clips (tests/create/videoCopy.test.ts)

Six seconds of `testsrc2` at 48×32 and 10 fps, H.264 (libx264) with a 440 Hz AAC tone, about 16 KB each.

| File | What it is |
|---|---|
| `closed-gop.mp4` | an IDR every second (a camera clip's shape) |
| `open-gop.mp4` | one IDR, then an open-GOP recovery-point I-frame every second; the MP4 marks all six sync |
| `mixed-gop.mp4` | open GOPs with IDRs forced at 0 and 3 s |
| `late-video.mp4` | `closed-gop`'s picture starting 0.3 s after its sound (an empty edit) |

Made with ffmpeg 6:

```sh
SRC="-f lavfi -i testsrc2=size=48x32:rate=10:duration=6 -f lavfi -i sine=frequency=440:sample_rate=16000:duration=6"
COMMON="-c:v libx264 -preset veryfast -crf 40 -pix_fmt yuv420p -c:a aac -b:a 12k -ac 1 -map_metadata -1 -fflags +bitexact -flags:v +bitexact -flags:a +bitexact -movflags +faststart -y"
ffmpeg $SRC $COMMON -x264-params keyint=10:min-keyint=10:scenecut=0 closed-gop.mp4
ffmpeg $SRC $COMMON -x264-params open-gop=1:keyint=10:min-keyint=10:scenecut=0 open-gop.mp4
ffmpeg $SRC $COMMON -x264-params open-gop=1:keyint=10:min-keyint=10:scenecut=0 \
  -force_key_frames 'expr:gte(t,n_forced*3)' -forced-idr 1 mixed-gop.mp4
ffmpeg -f lavfi -i testsrc2=size=48x32:rate=10:duration=6 -c:v libx264 -preset veryfast -crf 40 -pix_fmt yuv420p \
  -x264-params keyint=10:min-keyint=10:scenecut=0 v.mp4
ffmpeg -f lavfi -i sine=frequency=440:sample_rate=16000:duration=6.3 -c:a aac -b:a 12k -ac 1 a.m4a
ffmpeg -itsoffset 0.3 -i v.mp4 -i a.m4a -map 0:v -map 1:a -c copy -map_metadata -1 -fflags +bitexact \
  -movflags +faststart late-video.mp4
```
