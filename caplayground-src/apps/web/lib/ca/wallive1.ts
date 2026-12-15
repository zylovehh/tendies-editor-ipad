// WALLIVE1 v1 加密包（原版 Wallive 的格式）：头 32 字节 + AES-GCM 密文。
// 格式与密钥材料和 ~/workspace/wallive-re/wallive1.py 一致（1.1.3 二进制逆向结果，
// 已验证能解真实包；也与 wallive-clone 的 Wallive1Crypto.swift 一致）。
// 只用浏览器 WebCrypto（crypto.subtle 的 HKDF + AES-GCM），不用 Node 专属 crypto，
// 保证 iPad WKWebView 里能跑。
//
// 包结构：
//   头 32 字节 = "WALLIVE1"(8) + 随机 16 字节 + 明文长度大端 8 字节，
//   这 32 字节头是 AES-GCM 的 AAD；
//   32 字节起 = nonce(12) + 密文 + tag(16)。
// 密钥：HKDF-SHA256，IKM = materialA‖materialB，salt = saltC，
//       info = "Wallive-offline-v1"，输出 32 字节。
// 注意：materialB 末尾必须是 da c1 9b 3b 9e 82（2026-11-08 刚修正过的正确值），
// 旧的错值末尾是 ac 19 b3 b9 e8 2e，千万别用错的。

export const WALLIVE1_MAGIC = 'WALLIVE1';
const WALLIVE1_MAGIC_BYTES = new TextEncoder().encode(WALLIVE1_MAGIC);

// 二进制内置的固定密钥材料（公开常量，不是用户凭证；v2 走设备绑定，本模块不处理 v2）。
const MATERIAL_A = new Uint8Array([
  0x54, 0x97, 0xd1, 0x4e, 0x72, 0x0f, 0xaa, 0xa3,
  0xeb, 0x13, 0x69, 0x9f, 0x11, 0x1f, 0x4e, 0x12,
  0xf9, 0xbb, 0x67, 0x59, 0xb5, 0xce, 0x0a, 0xc5,
  0x6d, 0xfd, 0x9e, 0xbd, 0x28, 0xdc, 0xef, 0xc8,
]);
const MATERIAL_B = new Uint8Array([
  0x6a, 0x06, 0xf3, 0xe1, 0x01, 0x37, 0xa0, 0x09,
  0x5b, 0x49, 0xfe, 0x52, 0x1a, 0x1b, 0x64, 0xdd,
  0x74, 0xb4, 0xb3, 0x3b, 0xf5, 0xdc, 0xe4, 0x21,
  0xfd, 0xcf, 0xda, 0xc1, 0x9b, 0x3b, 0x9e, 0x82,
]);
const SALT_C = new Uint8Array([
  0xff, 0x9f, 0xbc, 0xe3, 0xf8, 0xd8, 0xae, 0x22,
  0x1b, 0x6e, 0x16, 0x10, 0x63, 0xec, 0xd0, 0x2f,
]);
const INFO = new TextEncoder().encode('Wallive-offline-v1');

function concatBytes(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return out;
}

function writeBigEndian64(out: Uint8Array, offset: number, value: number): void {
  // 明文长度 < 2^53，用 32 位两段写，不依赖 BigInt。
  const hi = Math.floor(value / 0x100000000);
  const lo = value >>> 0;
  out[offset] = (hi >>> 24) & 0xff;
  out[offset + 1] = (hi >>> 16) & 0xff;
  out[offset + 2] = (hi >>> 8) & 0xff;
  out[offset + 3] = hi & 0xff;
  out[offset + 4] = (lo >>> 24) & 0xff;
  out[offset + 5] = (lo >>> 16) & 0xff;
  out[offset + 6] = (lo >>> 8) & 0xff;
  out[offset + 7] = lo & 0xff;
}

function readBigEndian64(buf: Uint8Array, offset: number): number {
  const hi =
    buf[offset] * 0x1000000 +
    buf[offset + 1] * 0x10000 +
    buf[offset + 2] * 0x100 +
    buf[offset + 3];
  const lo =
    buf[offset + 4] * 0x1000000 +
    buf[offset + 5] * 0x10000 +
    buf[offset + 6] * 0x100 +
    buf[offset + 7];
  return hi * 0x100000000 + lo;
}

function getSubtle(): SubtleCrypto {
  const subtle = (globalThis as any).crypto?.subtle as SubtleCrypto | undefined;
  if (!subtle) {
    throw new Error('WALLIVE1_CRYPTO_UNAVAILABLE: 当前环境不支持 WebCrypto（crypto.subtle），无法加解密 WALLIVE1 包。');
  }
  return subtle;
}

async function deriveKey(subtle: SubtleCrypto): Promise<CryptoKey> {
  const ikm = await subtle.importKey(
    'raw',
    concatBytes(MATERIAL_A, MATERIAL_B) as BufferSource,
    'HKDF',
    false,
    ['deriveKey'],
  );
  return subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: SALT_C as BufferSource, info: INFO as BufferSource },
    ikm,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

/// 头 8 字节是不是 WALLIVE1。
export function isWallive1(data: Uint8Array): boolean {
  if (data.length < 8) return false;
  for (let i = 0; i < 8; i++) {
    if (data[i] !== WALLIVE1_MAGIC_BYTES[i]) return false;
  }
  return true;
}

/// 解密 WALLIVE1 v1 包 -> 明文 zip 的 Blob。不是 WALLIVE1 包、或解密失败时抛错。
export async function decryptWallive1(pkg: Blob): Promise<Blob> {
  const bytes = new Uint8Array(await pkg.arrayBuffer());
  if (!isWallive1(bytes)) {
    throw new Error('WALLIVE1_BAD_MAGIC: 不是 WALLIVE1 包。');
  }
  if (bytes.length < 32 + 12 + 16) {
    throw new Error('WALLIVE1_TOO_SHORT: 包太短，不是合法的 WALLIVE1 包。');
  }
  const header = bytes.slice(0, 32);
  const nonce = bytes.slice(32, 44);
  const ciphertext = bytes.slice(44);
  const subtle = getSubtle();
  const key = await deriveKey(subtle);
  let plaintext: ArrayBuffer;
  try {
    plaintext = await subtle.decrypt(
      { name: 'AES-GCM', iv: nonce as BufferSource, additionalData: header as BufferSource },
      key,
      ciphertext as BufferSource,
    );
  } catch {
    throw new Error('WALLIVE1_DECRYPT_FAILED: 解密失败（密钥不对或包已损坏），这个加密包打不开。');
  }
  const expectedLength = readBigEndian64(bytes, 24);
  if (plaintext.byteLength !== expectedLength) {
    throw new Error('WALLIVE1_LENGTH_MISMATCH: 解出的长度和包头里写的长度对不上，包可能已损坏。');
  }
  return new Blob([plaintext], { type: 'application/zip' });
}

/// 明文 zip 的 Blob -> WALLIVE1 v1 加密包的 Blob。
export async function encryptWallive1(plaintext: Blob): Promise<Blob> {
  const plainBytes = new Uint8Array(await plaintext.arrayBuffer());
  const header = new Uint8Array(32);
  header.set(WALLIVE1_MAGIC_BYTES, 0);
  (globalThis as any).crypto.getRandomValues(header.subarray(8, 24));
  writeBigEndian64(header, 24, plainBytes.length);
  const nonce = new Uint8Array(12);
  (globalThis as any).crypto.getRandomValues(nonce);
  const subtle = getSubtle();
  const key = await deriveKey(subtle);
  const sealed = await subtle.encrypt(
    { name: 'AES-GCM', iv: nonce as BufferSource, additionalData: header as BufferSource },
    key,
    plainBytes as BufferSource,
  );
  return new Blob(
    [header as BlobPart, nonce as BlobPart, new Uint8Array(sealed) as BlobPart],
    { type: 'application/octet-stream' },
  );
}

/// 导入用：如果文件是 WALLIVE1 加密包，先解密再返回；普通 zip 直接原样返回。
/// 解密失败时抛错（不在这里吞掉），调用方按导入失败处理。
export async function maybeDecryptWallive1(file: Blob): Promise<Blob> {
  const head = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  if (!isWallive1(head)) return file;
  return decryptWallive1(file);
}
