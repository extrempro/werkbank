/** Mitglieder einer Gruppe im Entra Admin Center (braucht dort eigene Rechte). */
export function entraGroupUrl(oid: string): string {
  return `https://entra.microsoft.com/#view/Microsoft_AAD_IAM/GroupDetailsMenuBlade/~/Members/groupId/${encodeURIComponent(oid)}`;
}
