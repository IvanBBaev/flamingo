import { describe, expect, it } from 'vitest';
import { OUTBOUND_CALLS, hostAllowed, isLoopback, isPurpose, refusalReason } from '../src/index.ts';

const reason = (url: string, purpose = 'model-download') => refusalReason(new URL(url), purpose);

describe('OUTBOUND_CALLS', () => {
  it('names each purpose once, in the form a NetCall accepts', () => {
    const purposes = OUTBOUND_CALLS.map((call) => call.purpose);
    expect(new Set(purposes).size).toBe(purposes.length);
    for (const call of OUTBOUND_CALLS) {
      expect(isPurpose(call.purpose), call.purpose).toBe(true);
      expect(call.hosts.length, call.purpose).toBeGreaterThan(0);
      expect(call.command, call.purpose).toMatch(/^memfit /);
    }
  });

  it('lists no loopback host and no bare wildcard', () => {
    for (const host of OUTBOUND_CALLS.flatMap((call) => call.hosts)) {
      expect(host).toMatch(/^(?:\*\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)+$/);
      expect(isLoopback(host)).toBe(false);
    }
  });

  it('lets a model download reach the repository host and its download hosts only', () => {
    for (const url of [
      'https://huggingface.co/org/model/resolve/abc/model.gguf',
      'https://cdn-lfs.huggingface.co/repos/x',
      'https://cdn-lfs-us-1.hf.co/repos/x',
      'https://cas-bridge.xethub.hf.co/xet-bridge-us/x',
    ]) {
      expect(reason(url), url).toBeNull();
    }
    for (const url of [
      'https://example.org/model.gguf',
      'https://huggingface.co.example.org/model.gguf',
      'https://evilhf.co/model.gguf',
      'https://hf.co.example.org/model.gguf',
      'https://nothuggingface.co/model.gguf',
      'https://huggingface.co:8443/model.gguf',
      'https://cdn.hf.co:8443/model.gguf',
    ]) {
      expect(reason(url), url).toContain('is not on the allow-list');
    }
  });

  it('never allows plain http to a documented host', () => {
    expect(reason('http://huggingface.co/model.gguf')).toBe('http://huggingface.co is not https');
  });
});

describe('refusalReason', () => {
  const calls = [{ purpose: 'fixture', command: 'test', hosts: ['127.0.0.1:8080', 'example.org'] }];
  const check = (url: string, purpose = 'fixture') => refusalReason(new URL(url), purpose, calls);

  it('allows http only to this machine, and only when the host is listed', () => {
    expect(check('http://127.0.0.1:8080/x')).toBeNull();
    expect(check('http://127.0.0.1:8081/x')).toContain('is not on the allow-list');
    expect(check('http://localhost:8080/x')).toContain('is not on the allow-list');
    expect(check('http://example.org/x')).toBe('http://example.org is not https');
    expect(check('https://example.org/x')).toBeNull();
  });

  it('refuses credentials and a purpose that is not documented', () => {
    expect(check('https://user@example.org/x')).toBe('the URL carries credentials');
    expect(check('https://example.org/x', 'telemetry')).toBe(
      '"telemetry" is not a documented purpose',
    );
  });
});

describe('hostAllowed', () => {
  it('matches a wildcard on any subdomain depth but not the bare domain', () => {
    const hosts = ['*.hf.co'];
    expect(hostAllowed(new URL('https://a.hf.co/'), hosts)).toBe(true);
    expect(hostAllowed(new URL('https://a.b.hf.co/'), hosts)).toBe(true);
    expect(hostAllowed(new URL('https://hf.co/'), hosts)).toBe(false);
  });

  it('treats the default port as no port', () => {
    expect(hostAllowed(new URL('https://example.org:443/'), ['example.org'])).toBe(true);
    expect(hostAllowed(new URL('https://example.org:444/'), ['example.org'])).toBe(false);
    expect(hostAllowed(new URL('https://example.org:444/'), ['example.org:444'])).toBe(true);
  });
});

describe('isPurpose', () => {
  it('accepts lower-case letters, digits and dashes', () => {
    expect(isPurpose('model-download')).toBe(true);
    for (const bad of ['', 'Model', 'model download', '1st', 'a/b']) {
      expect(isPurpose(bad), bad).toBe(false);
    }
  });
});
