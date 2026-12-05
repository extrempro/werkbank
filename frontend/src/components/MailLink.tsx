/**
 * Mailadresse als Link, die sinnvoll umbricht: nach dem „@“, nie am Bindestrich der Domain
 * (sonst sähe „firma-a.example.com“ wie zwei Teile aus). Die Zeichen bleiben unverändert,
 * damit Kopieren die echte Adresse liefert.
 */
export function MailLink({ address }: { address: string }) {
  const at = address.lastIndexOf("@");
  return (
    <a href={`mailto:${address}`} className="mail-link">
      {at > 0 ? (
        <>
          {address.slice(0, at)}
          <wbr />
          <span className="mail-domain">{address.slice(at)}</span>
        </>
      ) : (
        address
      )}
    </a>
  );
}
