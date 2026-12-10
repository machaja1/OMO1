import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

export function hashHesla(heslo) {
  const sul = randomBytes(16);
  return sul.toString('hex') + ':' + scryptSync(heslo, sul, 32).toString('hex');
}
export function overHeslo(heslo, ulozeny) {
  const [sul, hash] = ulozeny.split(':').map((x) => Buffer.from(x, 'hex'));
  return timingSafeEqual(scryptSync(heslo, sul, 32), hash);
}
