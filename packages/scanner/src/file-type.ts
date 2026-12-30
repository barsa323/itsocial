/**
 * Checks that a file's bytes look like the type its name claims. A rename (for example a
 * script called setup.exe) is rejected as "invalid_file". Nothing is unpacked or run: only the
 * first and last bytes are compared with each format's fixed signature.
 */

/** How many bytes from the start and the end of a file the checks need. */
export const FILE_HEAD_BYTES = 64;
export const FILE_TAIL_BYTES = 512;

const startsWith = (buffer: Buffer, bytes: number[], offset = 0) =>
  buffer.length >= offset + bytes.length && bytes.every((byte, i) => buffer[offset + i] === byte);
const ascii = (text: string) => [...Buffer.from(text, 'latin1')];

const ZIP_LOCAL = [0x50, 0x4b, 0x03, 0x04];
const ZIP_EMPTY = [0x50, 0x4b, 0x05, 0x06];
const OLE_CFB = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const ELF = [0x7f, 0x45, 0x4c, 0x46];

type Check = (head: Buffer, tail: Buffer) => boolean;

const CHECKS: Record<string, Check> = {
  zip: (head) => startsWith(head, ZIP_LOCAL) || startsWith(head, ZIP_EMPTY),
  // An APK is a ZIP archive.
  apk: (head) => startsWith(head, ZIP_LOCAL),
  '7z': (head) => startsWith(head, [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c]),
  // PE executables start with the DOS header "MZ".
  exe: (head) => startsWith(head, ascii('MZ')),
  // MSI is an OLE compound file.
  msi: (head) => startsWith(head, OLE_CFB),
  // A Debian package is an "ar" archive whose first member is debian-binary.
  deb: (head) => startsWith(head, ascii('!<arch>\ndebian-binary')),
  // An AppImage is an ELF file with "AI" and the AppImage type (1 or 2) at offset 8.
  appimage: (head) =>
    startsWith(head, ELF) && startsWith(head, ascii('AI'), 8) && [1, 2].includes(head[10] ?? 0),
  // A UDIF disk image ends with a 512-byte trailer that starts with "koly".
  dmg: (_head, tail) =>
    tail.length >= FILE_TAIL_BYTES && startsWith(tail.subarray(tail.length - 512), ascii('koly')),
  // Post images (DECISIONS.md, Z1). The worker also decodes them; this only refuses a rename.
  jpeg: (head) => startsWith(head, [0xff, 0xd8, 0xff]),
  png: (head) => startsWith(head, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  gif: (head) => startsWith(head, ascii('GIF87a')) || startsWith(head, ascii('GIF89a')),
  // RIFF container whose form type at offset 8 is WEBP.
  webp: (head) => startsWith(head, ascii('RIFF')) && startsWith(head, ascii('WEBP'), 8),
};

/** True when the type has a signature check here. Other configured types are not checked. */
export function hasSignatureCheck(fileType: string): boolean {
  return fileType.toLowerCase() in CHECKS;
}

/** head: the first FILE_HEAD_BYTES bytes; tail: the last FILE_TAIL_BYTES bytes (or fewer). */
export function matchesFileType(fileType: string, head: Buffer, tail: Buffer): boolean {
  const check = CHECKS[fileType.toLowerCase()];
  return check ? check(head, tail) : true;
}
