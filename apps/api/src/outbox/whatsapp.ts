/** WhatsApp Cloud API. A message the platform starts must use a template that Meta has approved. */
const env = (k: string) => process.env[k] ?? ''
export const whatsappReady = () => !!(env('WHATSAPP_TOKEN') && env('WHATSAPP_PHONE_ID') && env('WHATSAPP_TEMPLATE'))

export async function sendWhatsApp(to: string, text: string): Promise<void> {
  const r = await fetch(`${env('WHATSAPP_URL') || 'https://graph.facebook.com/v21.0'}/${env('WHATSAPP_PHONE_ID')}/messages`, {
    method: 'POST', signal: AbortSignal.timeout(15_000), headers: { authorization: `Bearer ${env('WHATSAPP_TOKEN')}`, 'content-type': 'application/json' },
    // Meta refuses line breaks inside a template value.
    body: JSON.stringify({ messaging_product: 'whatsapp', to: to.replace('+', ''), type: 'template', template: { name: env('WHATSAPP_TEMPLATE'), language: { code: env('WHATSAPP_LANGUAGE') || 'en' }, components: [{ type: 'body', parameters: [{ type: 'text', text: text.replace(/\s+/g, ' ').slice(0, 1000) }] }] } }),
  })
  const b: any = await r.json().catch(() => ({}))
  if (!r.ok || !b.messages?.[0]?.id) throw new Error(`WhatsApp refused: ${String(b.error?.message ?? r.status).slice(0, 200)}`)
}
