/**
 * Mailadresse als Link, die nie umbricht. Reicht der Platz nicht, endet sie mit „…“; die ganze
 * Adresse steht im Tooltip, Klick und Kopieren liefern sie vollständig.
 */
export function MailLink({ address }: { address: string }) {
  return (
    <a href={`mailto:${address}`} className="mail-link" title={address}>
      {address}
    </a>
  );
}
