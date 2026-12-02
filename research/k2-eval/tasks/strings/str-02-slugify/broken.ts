// Near miss: the trailing hyphen is not removed again after cutting to maxLength.
export function slugify(title: string, maxLength = 64): string {
  const slug = title
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug.slice(0, maxLength);
}
