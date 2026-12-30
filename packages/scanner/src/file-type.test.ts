import { describe, expect, it } from 'vitest';
import { hasSignatureCheck, matchesFileType } from './file-type';

const bytes = (...parts: (string | number[])[]) =>
  Buffer.concat(
    parts.map((p) => (typeof p === 'string' ? Buffer.from(p, 'latin1') : Buffer.from(p))),
  );
const empty = Buffer.alloc(0);

describe('matchesFileType', () => {
  it.each([
    ['exe', bytes('MZ\x90\x00')],
    ['zip', bytes([0x50, 0x4b, 0x03, 0x04, 0x14])],
    ['zip', bytes([0x50, 0x4b, 0x05, 0x06])],
    ['apk', bytes([0x50, 0x4b, 0x03, 0x04])],
    ['7z', bytes([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c, 0x00])],
    ['msi', bytes([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])],
    ['deb', bytes('!<arch>\ndebian-binary   ')],
    ['AppImage', bytes([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1, 0], 'AI', [2])],
  ])('accepts a real %s header', (type, head) => {
    expect(matchesFileType(type, head, empty)).toBe(true);
  });

  it.each([
    ['exe', bytes('#!/bin/sh\n')],
    ['zip', bytes('MZ')],
    ['apk', bytes([0x50, 0x4b, 0x05, 0x06])],
    ['msi', bytes('MZ')],
    ['deb', bytes('!<arch>\nother')],
    ['AppImage', bytes([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1, 0, 0, 0, 0])],
    ['exe', empty],
  ])('rejects a %s whose bytes are something else', (type, head) => {
    expect(matchesFileType(type, head, empty)).toBe(false);
  });

  it('checks a dmg by its trailer at the end of the file', () => {
    const tail = Buffer.concat([Buffer.from('koly', 'latin1'), Buffer.alloc(508)]);
    expect(matchesFileType('dmg', bytes('anything'), tail)).toBe(true);
    expect(matchesFileType('dmg', bytes('anything'), Buffer.alloc(512))).toBe(false);
    expect(matchesFileType('dmg', bytes('anything'), Buffer.from('koly'))).toBe(false);
  });

  it('recognises the four post image formats and refuses a rename', () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16]);
    const webp = Buffer.concat([bytes('RIFF'), Buffer.from([1, 2, 3, 4]), bytes('WEBPVP8 ')]);
    expect(matchesFileType('png', png, empty)).toBe(true);
    expect(matchesFileType('jpeg', jpeg, empty)).toBe(true);
    expect(matchesFileType('gif', bytes('GIF89a....'), empty)).toBe(true);
    expect(matchesFileType('gif', bytes('GIF87a....'), empty)).toBe(true);
    expect(matchesFileType('webp', webp, empty)).toBe(true);
    // A PNG declared as JPEG, a ZIP declared as PNG, a WAV (also RIFF) declared as WebP.
    expect(matchesFileType('jpeg', png, empty)).toBe(false);
    expect(matchesFileType('png', bytes('PK\x03\x04'), empty)).toBe(false);
    const wav = Buffer.concat([bytes('RIFF'), Buffer.from([1, 2, 3, 4]), bytes('WAVEfmt ')]);
    expect(matchesFileType('webp', wav, empty)).toBe(false);
    expect(matchesFileType('gif', bytes('GIF90a'), empty)).toBe(false);
  });

  it('lets a configured type without a known signature through, and says so', () => {
    expect(hasSignatureCheck('tar.gz')).toBe(false);
    expect(matchesFileType('tar.gz', bytes('x'), empty)).toBe(true);
    expect(hasSignatureCheck('EXE')).toBe(true);
  });
});
