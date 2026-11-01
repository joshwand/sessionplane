import { describe, expect, it } from 'vitest';
import { isAllowedRemoteImageUrl, validRemoteImageHosts } from '../src/remote-image-hosts.js';

describe('remote image host allowlist', () => {
  it('accepts bare hostnames and subdomain wildcards, lower-cased and de-duplicated', () => {
    expect(validRemoteImageHosts(['Example.com', 'example.com', '*.cdn.example.org', 'localhost', 'a-b.c1.io'])).toEqual([
      'example.com',
      '*.cdn.example.org',
      'a-b.c1.io',
    ]);
  });

  it('rejects schemes, paths, ports, bare wildcards and non-strings, reporting each', () => {
    const invalid: unknown[] = [];
    const bad = ['https://example.com', 'example.com/x', 'example.com:8080', '*', '*.', 'a*.com', '-a.com', 'a..com', '', 'a.com;b.com', "a.com 'unsafe-inline'", 42, null];
    expect(validRemoteImageHosts(bad, (entry) => invalid.push(entry))).toEqual([]);
    expect(invalid).toEqual(bad);
  });

  it('rejects wildcards with fewer than two labels after the star', () => {
    const invalid: unknown[] = [];
    const bad = ['*.com', '*.io', '*.localhost'];
    expect(validRemoteImageHosts([...bad, '*.example.com'], (entry) => invalid.push(entry))).toEqual(['*.example.com']);
    expect(invalid).toEqual(bad);
  });

  it('rejects IP literals and localhost names', () => {
    const invalid: unknown[] = [];
    const bad = ['127.0.0.1', '10.0.0.5', '*.1.2.3.4', 'localhost', 'LOCALHOST', 'a.localhost', '*.a.localhost', '[::1]', '::1', 'fe80::1'];
    expect(validRemoteImageHosts([...bad, 'example.com'], (entry) => invalid.push(entry))).toEqual(['example.com']);
    expect(invalid).toEqual(bad);
  });

  it('treats a non-array setting value as empty', () => {
    expect(validRemoteImageHosts(undefined)).toEqual([]);
    expect(validRemoteImageHosts('example.com')).toEqual([]);
  });

  it('matches exact hosts, wildcard subdomains and https only', () => {
    const hosts = ['example.com', '*.cdn.example.org'];
    const allowed = (url: string) => isAllowedRemoteImageUrl(new URL(url), hosts);
    expect(allowed('https://example.com/a.png')).toBe(true);
    expect(allowed('https://x.cdn.example.org/a.png')).toBe(true);
    expect(allowed('https://cdn.example.org/a.png')).toBe(false);
    expect(allowed('https://sub.example.com/a.png')).toBe(false);
    expect(allowed('http://example.com/a.png')).toBe(false);
  });
});
