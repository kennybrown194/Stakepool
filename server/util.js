import crypto from 'node:crypto';

export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; this.expose = true; }
}
export const fail = (status, message) => { throw new HttpError(status, message); };
export const id = () => crypto.randomBytes(9).toString('base64url');
export const sha256 = s => crypto.createHash('sha256').update(s).digest('hex');
export const parse = s => (s ? JSON.parse(s) : null);
export const hash = arr => {
  if (!arr || !arr.length) return null;
  const o = {};
  for (let i = 0; i < arr.length; i += 2) o[arr[i]] = arr[i + 1];
  return o;
};
export function str(value, name, min, max) {
  if (typeof value !== 'string') fail(400, `${name} is required`);
  const s = value.trim();
  if (s.length < min || s.length > max) fail(400, `${name} must be ${min}-${max} characters`);
  return s;
}
export function int(value, name, min, max) {
  if (!Number.isInteger(value) || value < min || value > max) fail(400, `${name} must be a whole number from ${min} to ${max}`);
  return value;
}
