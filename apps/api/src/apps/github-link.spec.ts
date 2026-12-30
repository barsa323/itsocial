import { parseGithubLink } from '@itp/types';
import { describe, expect, it } from 'vitest';

const PROJECT = 'https://github.com/bat/my-tool';

describe('parseGithubLink', () => {
  it.each([
    ['the project', PROJECT, PROJECT, null],
    ['a trailing slash and spaces', ` ${PROJECT}/ `, PROJECT, null],
    ['a clone address', `${PROJECT}.git`, PROJECT, null],
    ['a query and a fragment', `${PROJECT}?next=//evil.example#readme`, PROJECT, null],
    ['the releases page', `${PROJECT}/releases`, `${PROJECT}/releases`, null],
    ['the latest release', `${PROJECT}/releases/latest`, `${PROJECT}/releases`, null],
    ['one release', `${PROJECT}/releases/tag/v1.0`, `${PROJECT}/releases/tag/v1.0`, null],
    [
      'a release file, which becomes the page of its release',
      `${PROJECT}/releases/download/v1.0/My%20Tool.exe`,
      `${PROJECT}/releases/tag/v1.0`,
      'My Tool.exe',
    ],
  ])('accepts %s', (_name, raw, url, fileName) => {
    expect(parseGithubLink(raw)).toEqual({ url, repository: 'bat/my-tool', fileName });
    // The stored address must read back the same: the pages parse it again.
    expect(parseGithubLink(url)?.url).toBe(url);
  });

  it.each([
    ['not an address', 'bat/my-tool'],
    ['http', PROJECT.replace('https', 'http')],
    ['a script', 'javascript:alert(1)//github.com/a/b'],
    ['another site', PROJECT.replace('github.com', 'example.com')],
    ['a look-alike host', PROJECT.replace('github.com', 'github.com.evil.example')],
    ['a host hidden behind a user name', PROJECT.replace('github.com', 'github.com@evil.example')],
    ['a user name', PROJECT.replace('github.com', 'user:pass@github.com')],
    ['another port', PROJECT.replace('github.com', 'github.com:8443')],
    ['a raw file host', 'https://raw.githubusercontent.com/a/b/main/tool.zip'],
    ['only a person', 'https://github.com/bat'],
    ['a direct file in the source tree', `${PROJECT}/raw/main/tool.zip`],
    ['a path that climbs out', `${PROJECT}/releases/download/../../../../c`],
    ['broken escapes', `${PROJECT}/releases/download/v1/%E0%A4%A.zip`],
    ['too long', `${PROJECT}/releases/tag/${'a'.repeat(500)}`],
  ])('refuses %s', (_name, url) => {
    expect(parseGithubLink(url)).toBeNull();
  });
});
