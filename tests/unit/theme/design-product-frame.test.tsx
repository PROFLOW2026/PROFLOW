/** @vitest-environment jsdom */
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DesignProductFrame } from '@/shared/theme/design/design-product-frame';
import { useDs } from '@/shared/theme/ds/ds-context';
import { useMountedDesign } from '@/shared/theme/design/use-mounted-design';
import { usePathname } from '@/shared/i18n/navigation';

vi.mock('@/shared/theme/ds/ds-context', () => ({
  useDs: vi.fn(),
}));

vi.mock('@/shared/theme/design/use-mounted-design', () => ({
  useMountedDesign: vi.fn(),
}));

vi.mock('@/shared/i18n/navigation', () => ({
  usePathname: vi.fn(),
}));

const mockUseDs = vi.mocked(useDs);
const mockUseMountedDesign = vi.mocked(useMountedDesign);
const mockUsePathname = vi.mocked(usePathname);

afterEach(() => {
  cleanup();
});

beforeEach(() => {
  mockUseDs.mockReturnValue({ ds: 'off', setDs: vi.fn() });
  mockUseMountedDesign.mockReturnValue('current');
  mockUsePathname.mockReturnValue('/he-IL/vendors');
});

describe('DesignProductFrame active design system', () => {
  it('sets data-pf-region from the pathname while DS is on', () => {
    mockUseDs.mockReturnValue({ ds: 'b', setDs: vi.fn() });
    mockUseMountedDesign.mockReturnValue('v9');
    mockUsePathname.mockReturnValue('/he-IL/financials');

    const { container } = render(
      <DesignProductFrame>
        <span>body</span>
      </DesignProductFrame>,
    );

    const frame = container.querySelector('[data-pf-design-scope="product"]');
    expect(frame).toHaveAttribute('data-pf-region', 'finance');
    expect(screen.getByText('body')).toBeVisible();
  });

  it('suppresses V9 landmarks and structural chrome when ds is not off', () => {
    mockUseDs.mockReturnValue({ ds: 'a', setDs: vi.fn() });
    mockUseMountedDesign.mockReturnValue('v9');

    render(
      <DesignProductFrame>
        <span>body</span>
      </DesignProductFrame>,
    );

    const bodyWrap = document.querySelector('[data-pf-design-family-body]');
    expect(bodyWrap).not.toHaveAttribute('data-pf-design-landmark');
    expect(screen.queryByText(/טבלה מלאה/)).not.toBeInTheDocument();
  });

  it('mounts V9 landmarks and structural chrome when ds is off', () => {
    mockUseDs.mockReturnValue({ ds: 'off', setDs: vi.fn() });
    mockUseMountedDesign.mockReturnValue('v9');

    render(
      <DesignProductFrame>
        <span>body</span>
      </DesignProductFrame>,
    );

    const bodyWrap = document.querySelector('[data-pf-design-family-body]');
    expect(bodyWrap).toHaveAttribute('data-pf-design-landmark', 'v9-table');
    expect(screen.getByText(/טבלה מלאה/)).toBeVisible();
  });

  it('suppresses V10 landmarks when ds is c', () => {
    mockUseDs.mockReturnValue({ ds: 'c', setDs: vi.fn() });
    mockUseMountedDesign.mockReturnValue('v10');

    render(
      <DesignProductFrame>
        <span>body</span>
      </DesignProductFrame>,
    );

    const bodyWrap = document.querySelector('[data-pf-design-family-body]');
    expect(bodyWrap).not.toHaveAttribute('data-pf-design-landmark');
    expect(screen.queryByRole('button', { name: 'פירוט משני' })).not.toBeInTheDocument();
  });
});