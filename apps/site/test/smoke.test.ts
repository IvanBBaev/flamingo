import { describe, expect, it } from 'vitest';
import { renderPlaceholder } from '../src/index.ts';

describe('@memfit/site', () => {
  it('renders a page deterministically', () => {
    expect(renderPlaceholder()).toContain('<title>memfit results</title>');
    expect(renderPlaceholder()).toBe(renderPlaceholder());
  });
});
