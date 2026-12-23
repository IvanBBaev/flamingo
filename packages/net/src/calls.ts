/**
 * Every outbound call memfit can make (overview §3 rule 3, feature F16). A call names its
 * purpose; a purpose that is not listed here, or a host that is not listed for it, is
 * refused. `docs/privacy.md` documents each entry, and a test keeps the two in step.
 */
export type OutboundCall = {
  /** The `purpose` of the request and of its `NetCall` log lines. */
  readonly purpose: string;
  /** The command that makes the call. */
  readonly command: string;
  /**
   * Hosts the call may reach: an exact host (`huggingface.co`, with `:port` when it is not
   * the default) or `*.<domain>` for every subdomain on the default port.
   */
  readonly hosts: readonly string[];
};

export const OUTBOUND_CALLS: readonly OutboundCall[] = [
  {
    purpose: 'model-download',
    command: 'memfit pull',
    // The repository host and the download hosts it redirects to.
    hosts: ['huggingface.co', '*.huggingface.co', '*.hf.co'],
  },
];

const PURPOSE_PATTERN = /^[a-z][a-z0-9-]*$/;

/** True for a purpose a `NetCall` can carry: lower-case letters, digits and dashes. */
export function isPurpose(value: string): boolean {
  return PURPOSE_PATTERN.test(value);
}

const LOOPBACK_HOSTNAMES = new Set(['127.0.0.1', 'localhost', '[::1]']);

/** True when `hostname` (as `URL.hostname` gives it) is this machine. */
export function isLoopback(hostname: string): boolean {
  return LOOPBACK_HOSTNAMES.has(hostname);
}

/** True when `url` goes to a host listed in `hosts`. */
export function hostAllowed(url: URL, hosts: readonly string[]): boolean {
  return hosts.some((pattern) => {
    if (pattern.startsWith('*.')) {
      return url.port === '' && url.hostname.endsWith(pattern.slice(1));
    }
    return url.host === pattern;
  });
}

/**
 * Why memfit may not call `url` for `purpose`, or `null` when it may. Plain http is allowed
 * only to this machine, and a URL never carries a user name or a password.
 */
export function refusalReason(
  url: URL,
  purpose: string,
  calls: readonly OutboundCall[] = OUTBOUND_CALLS,
): string | null {
  const call = calls.find((entry) => entry.purpose === purpose);
  if (call === undefined) return `"${purpose}" is not a documented purpose`;
  if (url.username !== '' || url.password !== '') return 'the URL carries credentials';
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && isLoopback(url.hostname))) {
    return `${url.protocol}//${url.host} is not https`;
  }
  if (!hostAllowed(url, call.hosts)) {
    return `host ${url.host} is not on the allow-list for "${purpose}"`;
  }
  return null;
}
