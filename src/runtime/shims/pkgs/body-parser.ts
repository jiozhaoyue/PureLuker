import { Buffer } from 'buffer';

function readRawBody(req: any): Promise<Buffer> {
  if (req._plRawBody !== undefined) return Promise.resolve(req._plRawBody);
  return new Promise((resolve, reject) => {
    const chunks: Uint8Array[] = [];
    if (req.readableEnded) {
      const buf = Buffer.alloc(0);
      req._plRawBody = buf;
      resolve(buf);
      return;
    }
    req.on('data', (c: any) => chunks.push(typeof c === 'string' ? Buffer.from(c) : c));
    req.once('end', () => {
      const buf = Buffer.concat(chunks);
      req._plRawBody = buf;
      resolve(buf);
    });
    req.once('error', reject);
  });
}

function matchesType(contentType: string, expected: string | string[] | ((req: any) => boolean) | undefined, req: any): boolean {
  const ct = (contentType || '').split(';')[0].trim().toLowerCase();
  if (!expected) return false;
  if (typeof expected === 'function') return Boolean(expected(req));
  const list = Array.isArray(expected) ? expected : [expected];
  return list.some((t) => {
    const norm = String(t).toLowerCase();
    if (norm === '*/*' || norm === ct) return true;
    if (norm.endsWith('/*')) return ct.startsWith(norm.slice(0, -1));
    if (norm.startsWith('*/')) return ct.endsWith(norm.slice(1));
    return ct.includes(norm);
  });
}

export function json(opts: { type?: any; verify?: (req: any, res: any, buf: Buffer, enc: string) => void } = {}) {
  const type = opts.type || ['application/json', 'application/*+json'];
  return (req: any, res: any, next: (err?: any) => void) => {
    if (req._body) { next(); return; }
    const ct = String(req.headers?.['content-type'] || '');
    if (!matchesType(ct, type, req)) {
      if (req.body === undefined) req.body = {};
      next();
      return;
    }
    readRawBody(req)
      .then((buf) => {
        req._body = true;
        if (opts.verify) opts.verify(req, res, buf, 'utf8');
        const txt = buf.toString('utf8').trim();
        req.body = txt ? JSON.parse(txt) : {};
        next();
      })
      .catch((err) => {
        err.status = 400;
        next(err);
      });
  };
}

export function urlencoded(opts: { type?: any; verify?: (req: any, res: any, buf: Buffer, enc: string) => void } = {}) {
  const type = opts.type || 'application/x-www-form-urlencoded';
  return (req: any, res: any, next: (err?: any) => void) => {
    if (req._body) { next(); return; }
    const ct = String(req.headers?.['content-type'] || '');
    if (!matchesType(ct, type, req)) {
      if (req.body === undefined) req.body = {};
      next();
      return;
    }
    readRawBody(req)
      .then((buf) => {
        req._body = true;
        if (opts.verify) opts.verify(req, res, buf, 'utf8');
        const params = new URLSearchParams(buf.toString('utf8'));
        const obj: Record<string, any> = {};
        params.forEach((v, k) => {
          if (k in obj) obj[k] = Array.isArray(obj[k]) ? [...obj[k], v] : [obj[k], v];
          else obj[k] = v;
        });
        req.body = obj;
        next();
      })
      .catch((err) => next(err));
  };
}

export function text(opts: { type?: any; verify?: (req: any, res: any, buf: Buffer, enc: string) => void } = {}) {
  const type = opts.type || 'text/plain';
  return (req: any, res: any, next: (err?: any) => void) => {
    if (req._body) { next(); return; }
    const ct = String(req.headers?.['content-type'] || '');
    if (!matchesType(ct, type, req)) { next(); return; }
    readRawBody(req)
      .then((buf) => {
        req._body = true;
        if (opts.verify) opts.verify(req, res, buf, 'utf8');
        req.body = buf.toString('utf8');
        next();
      })
      .catch((err) => next(err));
  };
}

export function raw(opts: { type?: any; verify?: (req: any, res: any, buf: Buffer, enc: string) => void } = {}) {
  const type = opts.type || 'application/octet-stream';
  return (req: any, res: any, next: (err?: any) => void) => {
    if (req._body) { next(); return; }
    const ct = String(req.headers?.['content-type'] || '');
    if (!matchesType(ct, type, req)) { next(); return; }
    readRawBody(req)
      .then((buf) => {
        req._body = true;
        if (opts.verify) opts.verify(req, res, buf, 'utf8');
        req.body = buf;
        next();
      })
      .catch((err) => next(err));
  };
}

export default { json, urlencoded, text, raw };
