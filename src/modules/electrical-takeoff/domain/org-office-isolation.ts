/** Composite org+office identity. An office FK alone does not prove same-organization membership. */

export type OrgOfficeRef = {
  readonly organizationId: string;
  readonly officeId: string;
};

export function sameOrgOffice(a: OrgOfficeRef, b: OrgOfficeRef): boolean {
  return a.organizationId === b.organizationId && a.officeId === b.officeId;
}

export function assertLinkedSameOrgOffice(parent: OrgOfficeRef, child: OrgOfficeRef): boolean {
  return sameOrgOffice(parent, child);
}

export function aliasTargetAllowed(input: {
  readonly alias: OrgOfficeRef;
  readonly target: OrgOfficeRef;
}): boolean {
  return sameOrgOffice(input.alias, input.target);
}
