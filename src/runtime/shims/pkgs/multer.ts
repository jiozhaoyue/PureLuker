import { Buffer } from 'buffer';
import * as path from '../path.js';
import { vfs } from '../../vfs/index.js';

export class MulterError extends Error {
  code: string;
  field?: string;
  constructor(code: string, field?: string) {
    super(code);
    this.name = 'MulterError';
    this.code = code;
    this.field = field;
  }
}

interface MulterFile {
  fieldname: string;
  originalname: string;
  encoding: string;
  mimetype: string;
  buffer: Buffer;
  size: number;
  destination: string;
  filename: string;
  path: string;
}

async function parseMultipartRequest(req: any, destDir: string): Promise<{ fields: Record<string, any>; files: MulterFile[] }> {
  const contentType = String(req.headers?.['content-type'] || '');
  if (!contentType.includes('multipart/form-data')) {
    return { fields: req.body || {}, files: [] };
  }
  const chunks: Uint8Array[] = [];
  await new Promise<void>((resolve, reject) => {
    if (req.readableEnded) { resolve(); return; }
    req.on('data', (c: any) => chunks.push(typeof c === 'string' ? Buffer.from(c) : c));
    req.once('end', () => resolve());
    req.once('error', reject);
  });
  const rawBody = Buffer.concat(chunks);
  const webReq = new Request('http://127.0.0.1/upload', {
    method: 'POST',
    headers: { 'content-type': contentType },
    body: rawBody,
  });
  const form = await webReq.formData();
  const fields: Record<string, any> = {};
  const files: MulterFile[] = [];

  if (!vfs.existsSync(destDir)) vfs.mkdirSync(destDir, { recursive: true });

  for (const [key, val] of form.entries()) {
    if (typeof val === 'string') {
      if (key in fields) {
        fields[key] = Array.isArray(fields[key]) ? [...fields[key], val] : [fields[key], val];
      } else {
        fields[key] = val;
      }
    } else {
      const ab = await val.arrayBuffer();
      const buf = Buffer.from(ab);
      const fname = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${val.name || 'upload'}`;
      const fpath = path.join(destDir, fname);
      vfs.writeFileSync(fpath, buf);
      files.push({
        fieldname: key,
        originalname: val.name || 'upload',
        encoding: '7bit',
        mimetype: val.type || 'application/octet-stream',
        buffer: buf,
        size: buf.length,
        destination: destDir,
        filename: fname,
        path: fpath,
      });
    }
  }
  return { fields, files };
}

function createMulter(opts: { dest?: string; storage?: any } = {}) {
  const destDir = opts.dest || '/tmp/uploads';
  const makeMiddleware = (mode: 'single' | 'array' | 'fields' | 'any' | 'none', fieldName?: string) => {
    return (req: any, _res: any, next: (err?: any) => void) => {
      parseMultipartRequest(req, destDir)
        .then(({ fields, files }) => {
          req.body = { ...(req.body || {}), ...fields };
          if (mode === 'single') {
            req.file = files.find((f) => !fieldName || f.fieldname === fieldName) || files[0];
          } else if (mode === 'array') {
            req.files = fieldName ? files.filter((f) => f.fieldname === fieldName) : files;
          } else if (mode === 'fields') {
            const grouped: Record<string, MulterFile[]> = {};
            for (const f of files) {
              if (!grouped[f.fieldname]) grouped[f.fieldname] = [];
              grouped[f.fieldname].push(f);
            }
            req.files = grouped;
          } else if (mode === 'any') {
            req.files = files;
          }
          next();
        })
        .catch((err) => next(err));
    };
  };

  return {
    single: (name: string) => makeMiddleware('single', name),
    array: (name: string) => makeMiddleware('array', name),
    fields: () => makeMiddleware('fields'),
    any: () => makeMiddleware('any'),
    none: () => makeMiddleware('none'),
  };
}

createMulter.memoryStorage = () => ({});
createMulter.diskStorage = (cfg: any) => cfg || {};
createMulter.MulterError = MulterError;
export default createMulter;
