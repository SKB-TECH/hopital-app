export function receptionTicketHtml({ queueNumber, facilityName, timestamp, service }) {
  const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]);
  const date = new Intl.DateTimeFormat('fr', { dateStyle: 'medium', timeStyle: 'short' }).format(timestamp);
  return `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>Ticket de réception Doclyn</title>
<style>
  @page { margin: 5mm; }
  body { margin: 0; color: #111; font: 14px system-ui, sans-serif; }
  main { width: 100%; max-width: 72mm; text-align: center; padding: 4mm; box-sizing: border-box; break-inside: avoid; }
  h1 { margin: 0 0 2mm; font-size: 18px; }
  strong { display: block; font-size: 32px; margin: 3mm 0; }
  p { margin: 0 0 2mm; overflow-wrap: anywhere; }
</style>
</head>
<body>
<main>
  <h1>Ticket de réception</h1>
  ${facilityName ? `<p>${escape(facilityName)}</p>` : ''}
  <strong>${escape(queueNumber)}</strong>
  <p>${escape(service)}</p>
  <p>${escape(date)}</p>
</main>
</body>
</html>`;
}
