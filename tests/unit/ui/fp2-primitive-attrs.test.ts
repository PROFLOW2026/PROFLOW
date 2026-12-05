import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Breadcrumbs } from '@/components/ui/breadcrumbs';
import { Card, CardFooter, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { EmptyState } from '@/components/ui/empty-state';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { QueryPagination } from '@/components/ui/query-pagination';
import { Separator } from '@/components/ui/separator';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';

describe('FP2 primitive data attributes', () => {
  it('marks core display primitives', () => {
    expect(renderToStaticMarkup(createElement(Badge, null, 'Tag'))).toContain(
      'data-pf-primitive="badge"',
    );
    expect(
      renderToStaticMarkup(
        createElement(Alert, { title: 'Heads up' }, createElement('span', null, 'Body')),
      ),
    ).toContain('data-pf-primitive="alert"');
    expect(renderToStaticMarkup(createElement(Skeleton, { className: 'h-4 w-20' }))).toContain(
      'data-pf-primitive="skeleton"',
    );
    expect(renderToStaticMarkup(createElement(Spinner, null))).toContain(
      'data-pf-primitive="spinner"',
    );
    expect(renderToStaticMarkup(createElement(Breadcrumbs, null, createElement('li', null, 'Home')))).toContain(
      'data-pf-primitive="breadcrumb"',
    );
  });

  it('marks interactive controls and field shell', () => {
    expect(renderToStaticMarkup(createElement(Input, { name: 'q' }))).toContain(
      'data-pf-slot="control"',
    );
    expect(renderToStaticMarkup(createElement(Checkbox, { name: 'ok' }))).toContain(
      'data-pf-primitive="checkbox"',
    );
    expect(
      renderToStaticMarkup(
        // Field's public API is a render-prop `children` function (not React element children).
        // eslint-disable-next-line react/no-children-prop -- render-prop Field API
        createElement(Field, {
          label: createElement(Label, null, 'Name'),
          children: () => createElement(Input, null),
        }),
      ),
    ).toContain('data-pf-primitive="field"');
  });

  it('marks structural blocks on card and empty state', () => {
    expect(
      renderToStaticMarkup(
        createElement(
          Card,
          null,
          createElement(CardTitle, null, 'Title'),
          createElement(CardFooter, null, 'Save'),
        ),
      ),
    ).toContain('data-pf-primitive="card"');
    expect(
      renderToStaticMarkup(
        createElement(
          Card,
          null,
          createElement(CardTitle, null, 'Title'),
          createElement(CardFooter, null, 'Save'),
        ),
      ),
    ).toContain('data-pf-block="actions"');

    expect(
      renderToStaticMarkup(createElement(EmptyState, { title: 'Nothing here', description: 'Add one' })),
    ).toContain('data-pf-block="title"');
  });

  it('marks query pagination shell', () => {
    const markup = renderToStaticMarkup(
      createElement(QueryPagination, {
        basePath: '/projects',
        currentPage: 2,
        totalPages: 5,
        totalCount: 40,
        pageSize: 10,
        currentParams: {},
        previousLabel: 'Prev',
        nextLabel: 'Next',
        pageOfLabel: 'Page 2 of 5',
      }),
    );
    expect(markup).toContain('data-pf-primitive="pagination"');
    expect(markup).toContain('data-pf-block="actions"');
  });

  it('marks separator and label primitives', () => {
    expect(renderToStaticMarkup(createElement(Separator, null))).toContain(
      'data-pf-primitive="separator"',
    );
    expect(renderToStaticMarkup(createElement(Label, null, 'Field'))).toContain(
      'data-pf-primitive="label"',
    );
  });
});