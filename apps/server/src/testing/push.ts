import { createDecipheriv, createECDH, hkdfSync, randomBytes } from 'node:crypto';
import { pushMessageSchema } from '@bounce/shared';

/** A browser's side of a subscription: the keys it gives out, and the one that reads pushes. */
export function browser(
  endpoint = `https://fcm.googleapis.com/fcm/send/${randomBytes(8).toString('hex')}`,
) {
  const receiver = createECDH('prime256v1');
  receiver.generateKeys();
  const auth = randomBytes(16);
  return {
    endpoint,
    keys: {
      p256dh: receiver.getPublicKey().toString('base64url'),
      auth: auth.toString('base64url'),
    },
    /** Reads a push as this browser would (RFC 8291). */
    read(body: Buffer) {
      const salt = body.subarray(0, 16);
      const length = body.readUInt8(20);
      const sender = body.subarray(21, 21 + length);
      const sealed = body.subarray(21 + length);
      const hkdf = (hkdfSalt: Buffer, key: Buffer, info: string | Buffer, size: number) =>
        Buffer.from(hkdfSync('sha256', key, hkdfSalt, info, size));
      const material = hkdf(
        auth,
        receiver.computeSecret(sender),
        Buffer.concat([Buffer.from('WebPush: info\0'), receiver.getPublicKey(), sender]),
        32,
      );
      const decipher = createDecipheriv(
        'aes-128-gcm',
        hkdf(salt, material, 'Content-Encoding: aes128gcm\0', 16),
        hkdf(salt, material, 'Content-Encoding: nonce\0', 12),
      );
      decipher.setAuthTag(sealed.subarray(-16));
      const plain = Buffer.concat([decipher.update(sealed.subarray(0, -16)), decipher.final()]);
      return pushMessageSchema.parse(JSON.parse(plain.subarray(0, -1).toString()));
    },
  };
}
export type Browser = ReturnType<typeof browser>;
