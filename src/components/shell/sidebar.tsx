'use client';

import { useTranslations } from 'next-intl';
import type * as React from 'react';
import { usePathname } from '@/shared/i18n/navigation';
import { NavAccordionSections } from './nav-accordion';
import {
  isNavItemActive,
  partitionNavItems,
  type NavItem,
} from './navigation';
import { ShellNavLink } from './shell-nav-link';
import { OrgShellMark } from './org-shell-mark';
import { OrganizationSwitcher, type OrganizationSwitcherProps } from './organization-switcher';
import { usePfDsNavProps } from './ds-nav-mode';

export interface SidebarProps {
  items: NavItem[];
  organizationName: string;
  organizationLogoUrl?: string | null;
  organizationSwitcher?: OrganizationSwitcherProps;
  footer?: React.ReactNode;
}

/**
 * Desktop navigation. The rail sits on the inline-start edge, so it lands on
 * the right in Hebrew and the left in English without a second layout.
 * Experience groups use an exclusive accordion (one open group at a time).
 */
export function Sidebar({
  items,
  organizationName,
  organizationLogoUrl,
  organizationSwitcher,
  footer,
}: SidebarProps) {
  const t = useTranslations('nav');
  const tCommon = useTranslations('common');
  const pathname = usePathname();
  const { core, groups, standalone } = partitionNavItems(items);
  const dsNavProps = usePfDsNavProps();

  return (
    <nav
      data-pf-slot="sidebar"
      {...dsNavProps}
      aria-label={tCommon('a11y.mainNavigation')}
      className="hidden w-[var(--pf-sidebar-width)] shrink-0 flex-col border-e border-[var(--pf-border-default)] bg-[var(--pf-bg-surface)] print:hidden lg:flex"
    >
      <div className="flex h-[var(--pf-topbar-height)] items-center gap-2 border-b border-[var(--pf-border-default)] px-4">
        <OrgShellMark organizationName={organizationName} logoUrl={organizationLogoUrl} />
        {organizationSwitcher ? (
          <OrganizationSwitcher {...organizationSwitcher} variant="sidebar" />
        ) : (
          <span className="min-w-0 truncate text-sm font-semibold" title={organizationName}>
            {organizationName}
          </span>
        )}
      </div>

      <div className="flex flex-1 flex-col gap-2 overflow-y-auto p-2">
        {core.length > 0 ? (
          <ul className="flex flex-col gap-0.5">
            {core.map((item) => {
              const active = isNavItemActive(pathname, item.href);
              return (
                <li key={item.key}>
                  <ShellNavLink
                    href={item.href}
                    label={t(item.labelKey)}
                    iconKey={item.iconKey}
                    active={active}
                    variant="sidebar"
                  />
                </li>
              );
            })}
          </ul>
        ) : null}

        {groups.length > 0 ? (
          <NavAccordionSections
            groups={groups}
            pathname={pathname}
            groupLabel={(group) => t(`moreGroups.${group}`)}
            itemLabel={(item) => t(item.labelKey)}
            expandLabel={t('accordion.expand')}
            collapseLabel={t('accordion.collapse')}
          />
        ) : null}

        {standalone.length > 0 ? (
          <ul className="flex flex-col gap-0.5">
            {standalone.map((item) => {
              const active = isNavItemActive(pathname, item.href);
              return (
                <li key={item.key}>
                  <ShellNavLink
                    href={item.href}
                    label={t(item.labelKey)}
                    iconKey={item.iconKey}
                    active={active}
                    variant="sidebar"
                  />
                </li>
              );
            })}
          </ul>
        ) : null}
      </div>

      {footer ? <div className="border-t border-[var(--pf-border-default)] p-2">{footer}</div> : null}
    </nav>
  );
}
