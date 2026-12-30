import { describe, expect, it } from 'vitest';
import { decideVersion, describeScanResult, type FileOutcome, rescanResultOf } from './files';

const outcome = (status: FileOutcome['status'], scanResult: string | null = null): FileOutcome => ({
  status,
  scanResult,
  sha256: null,
  size: null,
});

describe('decideVersion', () => {
  it('is clean only when every file is clean', () => {
    expect(decideVersion([outcome('clean'), outcome('clean')])).toEqual({ status: 'clean' });
  });

  it('rejects for a virus before anything else', () => {
    expect(
      decideVersion([outcome('scan_failed'), outcome('invalid'), outcome('infected')]),
    ).toEqual({ status: 'rejected', rejectCode: 'virus_found' });
  });

  it('rejects an invalid file even when another file could not be scanned', () => {
    expect(decideVersion([outcome('scan_failed'), outcome('invalid')])).toEqual({
      status: 'rejected',
      rejectCode: 'invalid_file',
    });
  });

  it('never calls a version clean when a scan failed or there were no files', () => {
    expect(decideVersion([outcome('clean'), outcome('scan_failed')])).toEqual({
      status: 'scan_failed',
    });
    expect(decideVersion([])).toEqual({ status: 'scan_failed' });
  });
});

describe('describeScanResult', () => {
  it('names known reasons and shows a virus signature', () => {
    expect(describeScanResult('type_mismatch')).toMatch(/төрөлтэй таарахгүй/);
    expect(describeScanResult('Win.Test.EICAR_HDB-1')).toBe('Вирус илэрсэн: Win.Test.EICAR_HDB-1');
  });
});

describe('rescanResultOf', () => {
  const clean = (sha256: string): FileOutcome => ({
    status: 'clean',
    scanResult: null,
    sha256,
    size: 1,
  });

  it('is clean only when the bytes still hash to the stored SHA-256', () => {
    expect(rescanResultOf(clean('a'.repeat(64)), 'a'.repeat(64))).toBe('clean');
    expect(rescanResultOf(clean('b'.repeat(64)), 'a'.repeat(64))).toBe('file_changed');
  });

  it('names viruses, invalid files and failures with their code', () => {
    expect(rescanResultOf(outcome('infected', 'Win.Test.EICAR_HDB-1'), 'x')).toBe(
      'infected:Win.Test.EICAR_HDB-1',
    );
    expect(rescanResultOf(outcome('invalid', 'encrypted_archive'), 'x')).toBe(
      'invalid:encrypted_archive',
    );
    expect(rescanResultOf(outcome('scan_failed', 'scanner_error'), 'x')).toBe(
      'failed:scanner_error',
    );
  });

  it('keeps the stored value within its column', () => {
    expect(rescanResultOf(outcome('infected', 'x'.repeat(500)), 'x')).toHaveLength(200);
  });
});
