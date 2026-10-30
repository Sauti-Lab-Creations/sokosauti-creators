// The XHR transport (src/lib/upload/transportXhr.ts) against a fake XMLHttpRequest: an abort that
// lands while the signed upload URL or the headers are still being fetched never sends the file
// (Stop posting, or Wi-Fi only switched on, during that round trip).
import { describe, expect, it } from "vitest";
import { xhrTransport } from "../../src/lib/upload/transportXhr";

/** A fake XHR that answers 200 as soon as it is sent, and records what was sent. */
function fakeXhr(sent: unknown[]) {
  const xhr = {
    status: 0,
    responseText: "",
    upload: { onprogress: null as ((e: ProgressEvent) => void) | null },
    onload: null as (() => void) | null,
    onerror: null as (() => void) | null,
    ontimeout: null as (() => void) | null,
    onabort: null as (() => void) | null,
    open() {},
    setRequestHeader() {},
    abort() {
      queueMicrotask(() => xhr.onabort?.());
    },
    send(body: unknown) {
      sent.push(body);
      xhr.status = 200;
      queueMicrotask(() => xhr.onload?.());
    },
  };
  return xhr as unknown as XMLHttpRequest;
}

function held<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

const request = (signal: AbortSignal) => ({
  path: "u1/1-abcde-media.mp4",
  blob: new Blob([new Uint8Array(1024)], { type: "video/mp4" }),
  contentType: "video/mp4",
  signal,
  onProgress: () => {},
});

describe("xhrTransport", () => {
  it("sends the file when nothing stopped it", async () => {
    const sent: unknown[] = [];
    const transport = xhrTransport({
      signedUploadUrl: async () => "https://storage.test/upload",
      headers: async () => ({}),
      createXhr: () => fakeXhr(sent),
    });
    await transport.put(request(new AbortController().signal));
    expect(sent).toHaveLength(1);
  });

  it("an abort while the signed URL is fetched never sends the file", async () => {
    const sent: unknown[] = [];
    const url = held<string>();
    const transport = xhrTransport({
      signedUploadUrl: () => url.promise,
      headers: async () => ({}),
      createXhr: () => fakeXhr(sent),
    });
    const ctl = new AbortController();
    const put = transport.put(request(ctl.signal));
    ctl.abort();
    url.resolve("https://storage.test/upload");
    await expect(put).rejects.toMatchObject({ name: "AbortError" });
    expect(sent).toEqual([]);
  });

  it("an abort while the headers are read never sends the file", async () => {
    const sent: unknown[] = [];
    const headers = held<Record<string, string>>();
    const transport = xhrTransport({
      signedUploadUrl: async () => "https://storage.test/upload",
      headers: () => headers.promise,
      createXhr: () => fakeXhr(sent),
    });
    const ctl = new AbortController();
    const put = transport.put(request(ctl.signal));
    await Promise.resolve();
    ctl.abort();
    headers.resolve({});
    await expect(put).rejects.toMatchObject({ name: "AbortError" });
    expect(sent).toEqual([]);
  });
});
