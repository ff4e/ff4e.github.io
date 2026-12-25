/*
 * The platform's media decoders on Android (the NDK's MediaExtractor and MediaCodec): the
 * counterparts of audio_decode_apple.c (the game's AAC, from memory) and movie_apple.m
 * (movie.h: the intro and logo movies, their picture and their sound).
 *
 * Shared by both, `decode_audio_track`: the first audio track of an extractor through
 * MediaCodec to interleaved float PCM, with the encoder's priming and remainder dropped by
 * the track's own `encoder-delay` and `encoder-padding` — which MediaExtractor takes from the
 * MP4's edit list, as Audio Toolbox does — so what comes out is the exact audio the encoder
 * was given, Apple's frame for frame (native/README.md, "Android TV").
 *
 * The picture goes through an AImageReader rather than MediaCodec's byte buffers: a hardware
 * decoder's byte-buffer layout is its own (a vendor's tiling, or a "flexible" YUV the NDK cannot
 * describe), while an AImage describes every plane — its stride and its pixel stride, planar or
 * interleaved chroma alike. Each frame is converted to the BGRA movie.c expects (movie.h)
 * only when it is shown (`movie_frame_pixels`): a frame the player drops costs no conversion.
 *
 * Needs Android 9 (API 28) for AMediaDataSource; the TV build's floor (native/CMakeLists.txt).
 */
#include "audio.h"
#include "movie.h"

#include <SDL3/SDL.h>
#include <android/asset_manager.h>
#include <android/asset_manager_jni.h>
#include <fcntl.h>
#include <jni.h>
#include <media/NdkImage.h>
#include <media/NdkImageReader.h>
#include <media/NdkMediaCodec.h>
#include <media/NdkMediaDataSource.h>
#include <media/NdkMediaExtractor.h>
#include <media/NdkMediaFormat.h>
#include <string.h>
#include <unistd.h>

#define WAIT_US 1000 /* the longest any one wait for the decoder lasts */

/* ── where the bytes come from ─────────────────────────────────────────────────── */

typedef struct {
  const uint8_t *p;
  size_t n;
} Mem;

static ssize_t mem_read_at(void *user, off64_t offset, void *buf, size_t size) {
  const Mem *m = user;
  if (offset < 0) return -1;
  if ((size_t)offset >= m->n) return 0; /* the end */
  size_t k = SDL_min(size, m->n - (size_t)offset);
  memcpy(buf, m->p + offset, k);
  return (ssize_t)k;
}

static ssize_t mem_get_size(void *user) {
  return (ssize_t)((const Mem *)user)->n;
}

static void mem_close(void *user) {
  (void)user;
}

/* The app's AAssetManager, from the activity, once. */
static AAssetManager *assets(void) {
  static AAssetManager *mgr;
  static jobject ref;
  if (mgr) return mgr;
  JNIEnv *env = SDL_GetAndroidJNIEnv();
  jobject activity = SDL_GetAndroidActivity();
  if (!env || !activity) return NULL;
  jclass cls = (*env)->GetObjectClass(env, activity);
  jmethodID get = (*env)->GetMethodID(env, cls, "getAssets", "()Landroid/content/res/AssetManager;");
  jobject am = get ? (*env)->CallObjectMethod(env, activity, get) : NULL;
  if (am) {
    ref = (*env)->NewGlobalRef(env, am);
    mgr = AAssetManager_fromJava(env, ref);
    (*env)->DeleteLocalRef(env, am);
  }
  (*env)->DeleteLocalRef(env, cls);
  (*env)->DeleteLocalRef(env, activity);
  return mgr;
}

/*
 * Point `ex` at the file `path`: an absolute path is a file, a relative one an asset in the APK
 * (the game's root is `public`, main.c). An asset is read through its file descriptor, which
 * needs it stored uncompressed — the build keeps every .mp4 so (android/app/build.gradle).
 */
static bool open_source(AMediaExtractor *ex, const char *path, char *err, size_t errlen) {
  media_status_t st;
  if (path[0] == '/') {
    int fd = open(path, O_RDONLY | O_CLOEXEC);
    if (fd < 0) {
      SDL_snprintf(err, errlen, "cannot open %s", path);
      return false;
    }
    st = AMediaExtractor_setDataSourceFd(ex, fd, 0, lseek(fd, 0, SEEK_END));
    close(fd);
  } else {
    AAssetManager *mgr = assets();
    AAsset *a = mgr ? AAssetManager_open(mgr, path, AASSET_MODE_RANDOM) : NULL;
    if (!a) {
      SDL_snprintf(err, errlen, "no asset %s", path);
      return false;
    }
    off64_t start = 0, len = 0;
    int fd = AAsset_openFileDescriptor64(a, &start, &len);
    AAsset_close(a);
    if (fd < 0) {
      SDL_snprintf(err, errlen, "%s is stored compressed in the APK (it must not be)", path);
      return false;
    }
    st = AMediaExtractor_setDataSourceFd(ex, fd, start, len);
    close(fd);
  }
  if (st != AMEDIA_OK) {
    SDL_snprintf(err, errlen, "MediaExtractor cannot read %s (%d)", path, (int)st);
    return false;
  }
  return true;
}

/* The first track whose MIME type starts with `kind` ("audio/", "video/"), selected; -1 if none. */
static int select_track(AMediaExtractor *ex, const char *kind, AMediaFormat **fmt, const char **mime) {
  const size_t n = AMediaExtractor_getTrackCount(ex);
  for (size_t i = 0; i < n; i++) {
    AMediaFormat *f = AMediaExtractor_getTrackFormat(ex, i);
    const char *m = NULL;
    if (f && AMediaFormat_getString(f, AMEDIAFORMAT_KEY_MIME, &m) && m && !strncmp(m, kind, strlen(kind))) {
      AMediaExtractor_selectTrack(ex, i);
      *fmt = f;
      *mime = m;
      return (int)i;
    }
    if (f) AMediaFormat_delete(f);
  }
  return -1;
}

/*
 * Hand MediaCodec every input buffer it has free, without waiting for one; true once the end
 * has been queued. `*fed` counts what was queued. The callers wait only on the OUTPUT, and only
 * when nothing could be fed: an AAC frame is 1024 samples, so a wait per frame would cost
 * minutes over the game's 100 minutes of speech.
 */
static bool feed(AMediaExtractor *ex, AMediaCodec *codec, bool eos, int *fed) {
  *fed = 0;
  while (!eos) {
    ssize_t i = AMediaCodec_dequeueInputBuffer(codec, 0);
    if (i < 0) break;
    size_t cap = 0;
    uint8_t *buf = AMediaCodec_getInputBuffer(codec, (size_t)i, &cap);
    ssize_t n = buf ? AMediaExtractor_readSampleData(ex, buf, cap) : -1;
    if (n < 0) {
      AMediaCodec_queueInputBuffer(codec, (size_t)i, 0, 0, 0, AMEDIACODEC_BUFFER_FLAG_END_OF_STREAM);
      return true;
    }
    AMediaCodec_queueInputBuffer(codec, (size_t)i, 0, (size_t)n, AMediaExtractor_getSampleTime(ex), 0);
    AMediaExtractor_advance(ex);
    ++*fed;
  }
  return eos;
}

/* ── sound ─────────────────────────────────────────────────────────────────────── */

/*
 * How many frames the MP4 in memory presents, by its edit list: the first edit's duration, in
 * the movie's timescale, at `rate`. The game's AAC reaches here restated by
 * src/platform/nativeAudioTiming.ts, whose movie timescale IS the sample rate, so this is the
 * exact frame count Audio Toolbox decodes to. -1 when the file has no such edit.
 */
static uint32_t be32(const uint8_t *p) { return (uint32_t)p[0] << 24 | (uint32_t)p[1] << 16 | (uint32_t)p[2] << 8 | p[3]; }

static const uint8_t *child(const uint8_t *p, const uint8_t *end, const char *type, const uint8_t **cend) {
  while (end - p >= 8) {
    const uint32_t size = be32(p);
    if (size < 8 || size > (size_t)(end - p)) return NULL;
    if (!memcmp(p + 4, type, 4)) {
      *cend = p + size;
      return p + 8;
    }
    p += size;
  }
  return NULL;
}

static int64_t edit_frames(const uint8_t *p, size_t n, int rate) {
  const uint8_t *end = p + n, *moov_end, *mvhd_end, *trak_end, *edts_end, *elst_end;
  const uint8_t *moov = child(p, end, "moov", &moov_end);
  const uint8_t *mvhd = moov ? child(moov, moov_end, "mvhd", &mvhd_end) : NULL;
  const uint8_t *trak = moov ? child(moov, moov_end, "trak", &trak_end) : NULL;
  const uint8_t *edts = trak ? child(trak, trak_end, "edts", &edts_end) : NULL;
  const uint8_t *elst = edts ? child(edts, edts_end, "elst", &elst_end) : NULL;
  if (!mvhd || !elst || mvhd_end - mvhd < 24 || elst_end - elst < 16) return -1;
  const uint32_t scale = mvhd[0] == 1 ? (mvhd_end - mvhd >= 32 ? be32(mvhd + 20) : 0) : be32(mvhd + 12);
  if (!scale || be32(elst + 4) < 1) return -1;
  uint64_t dur = elst[0] == 1 ? ((uint64_t)be32(elst + 8) << 32 | be32(elst + 12)) : be32(elst + 8);
  return (int64_t)((dur * (uint64_t)rate + scale / 2) / scale);
}

/*
 * The decoder that decodes the game's AAC, kept from one file to the next: making one costs
 * tens of milliseconds, and a room's speech is dozens of files (the whole game's, 1797). Reused
 * for a file of the same type and codec configuration (csd-0), flushed in between.
 */
typedef struct {
  AMediaCodec *codec;
  char mime[48];
  uint8_t csd[64];
  size_t csd_n;
} Decoder;

static AMediaCodec *decoder_for(Decoder *d, const char *mime, AMediaFormat *fmt) {
  void *csd = NULL;
  size_t n = 0;
  AMediaFormat_getBuffer(fmt, "csd-0", &csd, &n);
  if (d && d->codec && !strcmp(d->mime, mime) && n == d->csd_n && n <= sizeof d->csd && (!n || !memcmp(csd, d->csd, n))) {
    AMediaCodec_flush(d->codec);
    return d->codec;
  }
  if (d && d->codec) {
    AMediaCodec_stop(d->codec);
    AMediaCodec_delete(d->codec);
    d->codec = NULL;
  }
  AMediaCodec *c = AMediaCodec_createDecoderByType(mime);
  if (!c || AMediaCodec_configure(c, fmt, NULL, NULL, 0) != AMEDIA_OK || AMediaCodec_start(c) != AMEDIA_OK) {
    if (c) AMediaCodec_delete(c);
    return NULL;
  }
  if (d && n <= sizeof d->csd) {
    d->codec = c;
    SDL_strlcpy(d->mime, mime, sizeof d->mime);
    if (n) memcpy(d->csd, csd, n);
    d->csd_n = n;
  }
  return c;
}

/*
 * Decode the selected audio track of `ex` to interleaved float PCM. `fmt` is the track's format,
 * released here; `reuse` the decoder to keep (NULL: one for this call only); `want` the frames
 * the file presents (edit_frames; -1 unknown).
 *
 * The encoder's priming: Android's decoders differ. Codec2's (Android 10 on) drop it themselves,
 * from the `encoder-delay` MediaExtractor read off the edit list; older ones (OMX) and a reused
 * one past its first file may not. So it is told from what came out: an AAC-LC packet is 1024
 * frames, and an output a whole priming short of packets × 1024 had it dropped. Then the end:
 * the edit list's length when known (MediaExtractor gives no `encoder-padding` for these
 * files, so the last packet's remainder would otherwise stay), else its padding, if any.
 */
static bool decode_audio_track(AMediaExtractor *ex, AMediaFormat *fmt, const char *mime, Decoder *reuse, int64_t want,
                               float **pcm, int64_t *frames, int *channels, int *rate, char *err, size_t errlen) {
  int32_t delay = 0, padding = 0, ch = 0, sr = 0, enc = 2 /* ENCODING_PCM_16BIT */;
  AMediaFormat_getInt32(fmt, "encoder-delay", &delay);
  AMediaFormat_getInt32(fmt, "encoder-padding", &padding);
  AMediaFormat_getInt32(fmt, AMEDIAFORMAT_KEY_CHANNEL_COUNT, &ch);
  AMediaFormat_getInt32(fmt, AMEDIAFORMAT_KEY_SAMPLE_RATE, &sr);
  AMediaCodec *codec = decoder_for(reuse, mime, fmt);
  AMediaFormat_delete(fmt);
  if (!codec) {
    SDL_snprintf(err, errlen, "no decoder for %s", mime);
    return false;
  }
  size_t len = 0, cap = 1 << 16;
  int64_t packets = 0;
  float *buf = SDL_malloc(cap * sizeof *buf);
  bool in_eos = false, ok = buf != NULL;
  while (ok) {
    int fed = 0;
    in_eos = feed(ex, codec, in_eos, &fed);
    packets += fed;
    AMediaCodecBufferInfo info;
    ssize_t o = AMediaCodec_dequeueOutputBuffer(codec, &info, fed ? 0 : WAIT_US);
    if (o == AMEDIACODEC_INFO_OUTPUT_FORMAT_CHANGED) {
      AMediaFormat *out = AMediaCodec_getOutputFormat(codec);
      AMediaFormat_getInt32(out, AMEDIAFORMAT_KEY_CHANNEL_COUNT, &ch);
      AMediaFormat_getInt32(out, AMEDIAFORMAT_KEY_SAMPLE_RATE, &sr);
      AMediaFormat_getInt32(out, "pcm-encoding", &enc);
      AMediaFormat_delete(out);
      continue;
    }
    if (o < 0) continue; /* try again later, or the buffers changed */
    size_t sz = 0;
    const uint8_t *data = AMediaCodec_getOutputBuffer(codec, (size_t)o, &sz);
    const size_t bytes = enc == 4 ? sizeof(float) : sizeof(int16_t);
    const size_t n = data ? (size_t)info.size / bytes : 0;
    if (len + n > cap) {
      while (len + n > cap) cap *= 2;
      float *grown = SDL_realloc(buf, cap * sizeof *buf);
      if (!grown) ok = false;
      else buf = grown;
    }
    if (ok && n) {
      if (enc == 4) memcpy(buf + len, data + info.offset, n * sizeof(float));
      else {
        const int16_t *s = (const int16_t *)(data + info.offset);
        for (size_t k = 0; k < n; k++) buf[len + k] = s[k] / 32768.0f;
      }
      len += n;
    }
    AMediaCodec_releaseOutputBuffer(codec, (size_t)o, false);
    if (info.flags & AMEDIACODEC_BUFFER_FLAG_END_OF_STREAM) break;
  }
  if (!reuse) {
    AMediaCodec_stop(codec);
    AMediaCodec_delete(codec);
  }
  if (!ok || ch <= 0 || sr <= 0) {
    SDL_free(buf);
    SDL_snprintf(err, errlen, ok ? "the audio did not decode" : "out of memory");
    return false;
  }
  const int64_t total = (int64_t)(len / (size_t)ch);
  const bool primed = delay > 0 && total > packets * 1024 - delay / 2; /* the priming is still there */
  const int64_t from = primed ? SDL_min((int64_t)delay, total) : 0;
  int64_t to = want > 0 ? SDL_min(from + want, total) : total - (primed ? SDL_clamp((int64_t)padding, 0, total - from) : 0);
  if (from) memmove(buf, buf + from * ch, (size_t)(to - from) * (size_t)ch * sizeof *buf);
  *pcm = buf;
  *frames = to - from;
  *channels = ch;
  *rate = sr;
  if (*frames <= 0) {
    SDL_free(buf);
    *pcm = NULL;
    SDL_snprintf(err, errlen, "decoded to no audio");
    return false;
  }
  return true;
}

bool audio_decode(const void *bytes, size_t n, float **out, int64_t *frames, char *err, size_t errlen) {
  Mem mem = {bytes, n};
  AMediaDataSource *src = AMediaDataSource_new();
  AMediaExtractor *ex = AMediaExtractor_new();
  bool ok = false;
  if (!src || !ex) {
    SDL_snprintf(err, errlen, "out of memory");
    goto done;
  }
  AMediaDataSource_setUserdata(src, &mem);
  AMediaDataSource_setReadAt(src, mem_read_at);
  AMediaDataSource_setGetSize(src, mem_get_size);
  AMediaDataSource_setClose(src, mem_close);
  if (AMediaExtractor_setDataSourceCustom(ex, src) != AMEDIA_OK) {
    SDL_snprintf(err, errlen, "MediaExtractor cannot read the AAC");
    goto done;
  }
  AMediaFormat *fmt = NULL;
  const char *mime = NULL;
  if (select_track(ex, "audio/", &fmt, &mime) < 0) {
    SDL_snprintf(err, errlen, "no audio track");
    goto done;
  }
  float *pcm = NULL;
  int ch = 0, sr = 0;
  static Decoder aac; /* audio_decode runs on the main thread only */
  if (!decode_audio_track(ex, fmt, mime, &aac, edit_frames(bytes, n, AUDIO_RATE), &pcm, frames, &ch, &sr, err, errlen)) goto done;
  /* The mixer's format, mono at AUDIO_RATE, which every shipped file already is (as on Apple,
     where Audio Toolbox would convert): anything else is a staging mistake, said so. */
  if (sr != AUDIO_RATE || ch != 1) {
    SDL_snprintf(err, errlen, "decoded %d channel(s) at %d Hz, not mono at %d Hz", ch, sr, AUDIO_RATE);
    SDL_free(pcm);
    goto done;
  }
  *out = pcm;
  ok = true;
done:
  if (ex) AMediaExtractor_delete(ex);
  if (src) AMediaDataSource_delete(src);
  return ok;
}

bool movie_decode_audio(const char *path, float **pcm, int64_t *frames, int *channels, int *rate, char *err, size_t errlen) {
  *pcm = NULL;
  *frames = 0;
  err[0] = 0;
  AMediaExtractor *ex = AMediaExtractor_new();
  bool ok = false;
  AMediaFormat *fmt = NULL;
  const char *mime = NULL;
  if (ex && open_source(ex, path, err, errlen) && select_track(ex, "audio/", &fmt, &mime) >= 0)
    ok = decode_audio_track(ex, fmt, mime, NULL, -1, pcm, frames, channels, rate, err, errlen);
  if (ex) AMediaExtractor_delete(ex);
  return ok; /* no audio track: false with no error, as on Apple */
}

/* ── picture ───────────────────────────────────────────────────────────────────── */

struct MovieDecoder {
  AMediaExtractor *ex;
  AMediaCodec *codec;
  AImageReader *reader;
  bool in_eos;
  int64_t start_us;
};

struct MovieFrame {
  AImage *img;
  uint8_t *bgra;
  size_t stride;
};

MovieDecoder *movie_open(const char *path, double start, MovieInfo *info, char *err, size_t errlen) {
  MovieDecoder *m = SDL_calloc(1, sizeof *m);
  AMediaFormat *fmt = NULL;
  const char *mime = NULL;
  if (!m || !(m->ex = AMediaExtractor_new()) || !open_source(m->ex, path, err, errlen)) goto fail;
  /* The movie's duration is its longest track's, as a <video> reports it. */
  int64_t longest = 0;
  for (size_t i = 0, n = AMediaExtractor_getTrackCount(m->ex); i < n; i++) {
    AMediaFormat *f = AMediaExtractor_getTrackFormat(m->ex, i);
    int64_t d = 0;
    if (f && AMediaFormat_getInt64(f, AMEDIAFORMAT_KEY_DURATION, &d)) longest = SDL_max(longest, d);
    if (f) AMediaFormat_delete(f);
  }
  if (select_track(m->ex, "video/", &fmt, &mime) < 0) {
    SDL_snprintf(err, errlen, "no video track (or not a movie)");
    goto fail;
  }
  int32_t w = 0, h = 0, fps = 0;
  float fpsf = 0;
  AMediaFormat_getInt32(fmt, AMEDIAFORMAT_KEY_WIDTH, &w);
  AMediaFormat_getInt32(fmt, AMEDIAFORMAT_KEY_HEIGHT, &h);
  if (!AMediaFormat_getInt32(fmt, AMEDIAFORMAT_KEY_FRAME_RATE, &fps) && AMediaFormat_getFloat(fmt, AMEDIAFORMAT_KEY_FRAME_RATE, &fpsf)) fps = 0;
  info->width = w;
  info->height = h;
  info->duration = (double)longest / 1e6;
  info->frame_rate = fps ? fps : fpsf;
  ANativeWindow *window = NULL;
  if (w <= 0 || h <= 0 || AImageReader_new(w, h, AIMAGE_FORMAT_YUV_420_888, 4, &m->reader) != AMEDIA_OK ||
      AImageReader_getWindow(m->reader, &window) != AMEDIA_OK) {
    SDL_snprintf(err, errlen, "cannot make a %d×%d image reader", w, h);
    goto fail;
  }
  m->codec = AMediaCodec_createDecoderByType(mime);
  if (!m->codec || AMediaCodec_configure(m->codec, fmt, window, NULL, 0) != AMEDIA_OK || AMediaCodec_start(m->codec) != AMEDIA_OK) {
    SDL_snprintf(err, errlen, "no decoder for %s", mime);
    goto fail;
  }
  AMediaFormat_delete(fmt);
  fmt = NULL;
  if (start > 0) {
    m->start_us = (int64_t)(start * 1e6);
    AMediaExtractor_seekTo(m->ex, m->start_us, AMEDIAEXTRACTOR_SEEK_PREVIOUS_SYNC);
  }
  return m;
fail:
  if (fmt) AMediaFormat_delete(fmt);
  movie_close(m);
  return NULL;
}

/*
 * The next frame and its time. A frame before `start` (the keyframe a seek lands on and the
 * frames after it) is decoded and dropped, so the first one returned is the frame at the start,
 * as AVAssetReader's time range gives it. The decoded frame goes to the image reader, and is
 * taken from there as soon as it arrives.
 */
MovieFrame *movie_next_frame(MovieDecoder *m, double *pts) {
  for (int idle = 0; idle < 4000;) { /* ~4 s of a decoder that gives nothing back */
    int fed = 0;
    m->in_eos = feed(m->ex, m->codec, m->in_eos, &fed);
    AMediaCodecBufferInfo info;
    ssize_t o = AMediaCodec_dequeueOutputBuffer(m->codec, &info, fed ? 0 : WAIT_US);
    if (o < 0) {
      if (!fed) idle++;
      continue;
    }
    idle = 0;
    if (info.flags & AMEDIACODEC_BUFFER_FLAG_END_OF_STREAM) {
      AMediaCodec_releaseOutputBuffer(m->codec, (size_t)o, false);
      return NULL;
    }
    if (info.presentationTimeUs + 500 < m->start_us) {
      AMediaCodec_releaseOutputBuffer(m->codec, (size_t)o, false);
      continue;
    }
    AMediaCodec_releaseOutputBuffer(m->codec, (size_t)o, true);
    AImage *img = NULL;
    for (int wait = 0; wait < 200; wait++) { /* the frame reaches the reader shortly after */
      if (AImageReader_acquireNextImage(m->reader, &img) == AMEDIA_OK && img) break;
      img = NULL;
      SDL_DelayNS(500000);
    }
    if (!img) return NULL;
    MovieFrame *f = SDL_calloc(1, sizeof *f);
    if (!f) {
      AImage_delete(img);
      return NULL;
    }
    f->img = img;
    *pts = (double)info.presentationTimeUs / 1e6;
    return f;
  }
  return NULL;
}

/*
 * YUV 4:2:0 to BGRA, by BT.709 at video range: the matrix Core Video and Chromium both take
 * for an HD movie that names none, and the movies name none (ffprobe: color_space unknown).
 * 16.16 fixed point; each chroma sample serves its 2×2 block.
 */
static void yuv_to_bgra(const AImage *img, uint8_t *out, size_t out_stride, int w, int h, int x0, int y0) {
  uint8_t *pl[3];
  int len[3], row[3], px[3] = {1, 1, 1};
  for (int p = 0; p < 3; p++) {
    AImage_getPlaneData(img, p, &pl[p], &len[p]);
    AImage_getPlaneRowStride(img, p, &row[p]);
    if (p) AImage_getPlanePixelStride(img, p, &px[p]);
  }
  for (int y = 0; y < h; y++) {
    const uint8_t *Y = pl[0] + (size_t)(y + y0) * row[0] + x0;
    const uint8_t *U = pl[1] + (size_t)((y + y0) / 2) * row[1] + (size_t)(x0 / 2) * px[1];
    const uint8_t *V = pl[2] + (size_t)((y + y0) / 2) * row[2] + (size_t)(x0 / 2) * px[2];
    uint8_t *d = out + (size_t)y * out_stride;
    for (int x = 0; x < w; x++) {
      const int c = (Y[x] - 16) * 76284; /* 1.164 */
      const int u = U[(x / 2) * px[1]] - 128, v = V[(x / 2) * px[2]] - 128;
      int r = (c + 117489 * v) >> 16;               /* 1.793 */
      int g = (c - 13954 * u - 34903 * v) >> 16;    /* 0.213, 0.533 */
      int b = (c + 138438 * u) >> 16;               /* 2.112 */
      d[4 * x + 0] = (uint8_t)(b < 0 ? 0 : b > 255 ? 255 : b);
      d[4 * x + 1] = (uint8_t)(g < 0 ? 0 : g > 255 ? 255 : g);
      d[4 * x + 2] = (uint8_t)(r < 0 ? 0 : r > 255 ? 255 : r);
      d[4 * x + 3] = 255;
    }
  }
}

const uint8_t *movie_frame_pixels(MovieFrame *f, size_t *stride) {
  if (!f->bgra) {
    AImageCropRect crop = {0};
    int32_t iw = 0, ih = 0;
    AImage_getWidth(f->img, &iw);
    AImage_getHeight(f->img, &ih);
    if (AImage_getCropRect(f->img, &crop) != AMEDIA_OK || crop.right <= crop.left || crop.bottom <= crop.top)
      crop = (AImageCropRect){0, 0, iw, ih};
    const int w = crop.right - crop.left, h = crop.bottom - crop.top;
    f->stride = (size_t)w * 4;
    f->bgra = SDL_malloc(f->stride * (size_t)h);
    if (!f->bgra) return NULL;
    yuv_to_bgra(f->img, f->bgra, f->stride, w, h, crop.left, crop.top);
  }
  *stride = f->stride;
  return f->bgra;
}

void movie_frame_release(MovieFrame *f) {
  if (!f) return;
  if (f->img) AImage_delete(f->img);
  SDL_free(f->bgra);
  SDL_free(f);
}

void movie_close(MovieDecoder *m) {
  if (!m) return;
  if (m->codec) {
    AMediaCodec_stop(m->codec);
    AMediaCodec_delete(m->codec);
  }
  if (m->reader) AImageReader_delete(m->reader);
  if (m->ex) AMediaExtractor_delete(m->ex);
  SDL_free(m);
}
