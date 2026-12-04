import { vi } from 'vitest';

export interface FakeXhrRequest {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: FormData | null;
  xhr: FakeXhr;
}

type Reply = { status: number; body?: unknown; statusText?: string } | 'network-error' | 'hold';

/** Minimal XMLHttpRequest stand-in: `reply(req)` decides each response; 'hold' leaves it pending. */
export class FakeXhr {
  static requests: FakeXhrRequest[] = [];
  static reply: (req: FakeXhrRequest) => Reply = () => ({ status: 200, body: {} });

  method = '';
  url = '';
  status = 0;
  statusText = '';
  responseText = '';
  withCredentials = false;
  headers: Record<string, string> = {};
  upload: {
    onprogress: ((e: { lengthComputable: boolean; loaded: number; total: number }) => void) | null;
  } = {
    onprogress: null,
  };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;

  open(method: string, url: string) {
    this.method = method;
    this.url = url;
  }
  setRequestHeader(k: string, v: string) {
    this.headers[k] = v;
  }
  abort() {
    this.onabort?.();
  }
  progress(loaded: number, total: number) {
    this.upload.onprogress?.({ lengthComputable: true, loaded, total });
  }
  respond(status: number, body?: unknown, statusText = '') {
    this.status = status;
    this.statusText = statusText;
    this.responseText =
      body === undefined ? '' : typeof body === 'string' ? body : JSON.stringify(body);
    this.onload?.();
  }
  send(body: FormData | null) {
    const req = { method: this.method, url: this.url, headers: this.headers, body, xhr: this };
    FakeXhr.requests.push(req);
    const r = FakeXhr.reply(req);
    if (r === 'hold') return;
    queueMicrotask(() => {
      if (r === 'network-error') this.onerror?.();
      else {
        this.progress(1, 2);
        this.respond(r.status, r.body, r.statusText);
      }
    });
  }
}

export function installFakeXhr(reply: (req: FakeXhrRequest) => Reply) {
  FakeXhr.requests = [];
  FakeXhr.reply = reply;
  vi.stubGlobal('XMLHttpRequest', FakeXhr);
  return FakeXhr;
}

export const pngFile = (name = 'me.png', size = 1000) =>
  new File([new Uint8Array(size)], name, { type: 'image/png' });
