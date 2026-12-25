'use client'
import { useEffect, useRef, useState } from 'react'
import { Copy, Field, Form, Open } from './form.tsx'
import { type Format, FORMATS, type Layout, LAYOUTS, paint, pdfOf, pictureOf, type Side, type Spec } from './paint.ts'
import type { Target } from '@/lib/actions.ts'

/** The finished piece, drawn small. */
export function Picture({ spec, width = 720, label }: { spec: Spec; width?: number; label: string }) {
  const ref = useRef<HTMLCanvasElement>(null), key = JSON.stringify(spec), { w, h } = FORMATS[spec.format]
  useEffect(() => {
    // Draws aside first, so a slow older drawing never lands on top of a newer one.
    let live = true
    const draft = document.createElement('canvas')
    void paint(draft, JSON.parse(key), width).then(() => { const c = ref.current; if (!live || !c) return; c.width = draft.width; c.height = draft.height; c.getContext('2d')!.drawImage(draft, 0, 0); c.dataset.ready = 'yes' })
    return () => { live = false }
  }, [key, width])
  return <canvas ref={ref} className="piece" role="img" aria-label={label} style={{ aspectRatio: `${w} / ${h}` }} />
}

export interface Piece { id: string; format: Format; layout: Layout; colour: string; picture?: string; headline: string; body: string; action: string; caption: string; coBranded: boolean; campaign: string }
/** A partner's workbench: words, size and names on one side, the picture on the other. */
export function Studio({ piece, brand, partner, link }: { piece: Piece; brand: Side; partner: Side; link: string }) {
  const [p, setP] = useState(piece), [busy, setBusy] = useState(false), [failed, setFailed] = useState(false)
  const set = (more: Partial<Piece>) => setP({ ...p, ...more })
  const spec: Spec = { format: p.format, layout: p.layout, colour: p.colour, picture: p.picture, headline: p.headline, body: p.body, action: p.action, brand, partner: p.coBranded ? partner : undefined, link }
  const name = `${p.campaign}-${p.format}`.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-')
  const file = async (kind: 'png' | 'pdf') => { const c = document.createElement('canvas'); await paint(c, spec); return new File([kind === 'pdf' ? await pdfOf(c, p.format) : await pictureOf(c)], `${name}.${kind}`, { type: kind === 'pdf' ? 'application/pdf' : 'image/png' }) }
  const run = async (work: () => Promise<unknown>) => { setBusy(true); setFailed(false); try { await work() } catch (e) { if ((e as Error).name !== 'AbortError') setFailed(true) } finally { setBusy(false) } }
  const save = (kind: 'png' | 'pdf') => run(async () => { const a = document.createElement('a'); a.href = URL.createObjectURL(await file(kind)); a.download = `${name}.${kind}`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 10_000) })
  const send = () => run(async () => { const f = await file('png'); if (navigator.canShare?.({ files: [f] })) await navigator.share({ files: [f], text: `${p.caption}\n${link}`.trim() }); else setFailed(true) })
  const [phone, setPhone] = useState(false)
  useEffect(() => setPhone(Boolean(navigator.canShare?.({ files: [new File(['x'], 'x.png', { type: 'image/png' })] }))), [])
  const url = encodeURIComponent(link), words = encodeURIComponent(p.caption), both = encodeURIComponent(`${p.caption}\n${link}`.trim())
  const unsaved = JSON.stringify(p) !== JSON.stringify(piece)
  return <div className="studio">
    <div className="stage"><Picture spec={spec} width={p.format === 'landscape' ? 1000 : 720} label={`Preview: ${p.headline}`} /></div>
    <div>
      <section><h2>Your words</h2><Form keep to={{ method: 'PUT', path: `/partner/marketing/designs/${p.id}`, done: 'Saved' }} submit="Save">
        <Field label="Headline" wide><textarea name="headline" rows={2} maxLength={90} value={p.headline} onChange={(e) => set({ headline: e.target.value })} required /></Field>
        <Field label="Text" wide><textarea name="body" rows={3} maxLength={240} value={p.body} onChange={(e) => set({ body: e.target.value })} /></Field>
        <Field label="Button"><input name="action" maxLength={40} value={p.action} onChange={(e) => set({ action: e.target.value })} /></Field>
        <Field label="Size"><select name="format" value={p.format} onChange={(e) => set({ format: e.target.value as Format })}>{Object.entries(FORMATS).map(([k, f]) => <option key={k} value={k}>{f.name}</option>)}</select></Field>
        <fieldset className="field wide"><legend>Whose name is on it?</legend><label className="check"><input type="radio" name="coBranded:bool" value="true" checked={p.coBranded} onChange={() => set({ coBranded: true })} /><span>{brand.name} and {partner.name}</span></label><label className="check"><input type="radio" name="coBranded:bool" value="false" checked={!p.coBranded} onChange={() => set({ coBranded: false })} /><span>{brand.name} only</span></label></fieldset>
        <Field label="Caption for the post" hint="Your link is added when you share" wide><textarea name="caption" rows={4} maxLength={2200} value={p.caption} onChange={(e) => set({ caption: e.target.value })} /></Field></Form>{unsaved && <p><small>You have changes that are not saved yet.</small></p>}</section>
      <section><h2>Download and share</h2>
        <div className="moves"><button type="button" className="button" disabled={busy} onClick={() => void save('png')}>Download picture</button><button type="button" className="button quiet" disabled={busy} onClick={() => void save('pdf')}>Download PDF</button>{phone && <button type="button" className="button quiet" disabled={busy} onClick={() => void send()}>Share the picture</button>}</div>
        {failed && <p role="alert" className="said error">That did not work. Try the download instead.</p>}
        <p><a href={link}>{link.replace(/^https?:\/\//, '')}</a> <Copy text={link} label="Copy link" /> <Copy text={`${p.caption}\n${link}`.trim()} label="Copy caption with link" /></p>
        <p className="share"><span>Share your link on</span> <a href={`https://www.facebook.com/sharer/sharer.php?u=${url}`} target="_blank" rel="noreferrer">Facebook</a> <a href={`https://www.linkedin.com/sharing/share-offsite/?url=${url}`} target="_blank" rel="noreferrer">LinkedIn</a> <a href={`https://x.com/intent/post?text=${words}&url=${url}`} target="_blank" rel="noreferrer">X</a> <a href={`https://wa.me/?text=${both}`} target="_blank" rel="noreferrer">WhatsApp</a></p>
        <p><small>These sites show your link. To post the picture as well, download it and add it there. Instagram takes pictures only from its own app.</small></p></section>
    </div></div>
}

/** The desk builds a template and sees it as a partner will. */
export function TemplateForm({ to, submit, start, picture, brand, products }: { to: Target; submit: string; start?: { name: string; productId?: string; format: Format; layout: Layout; colour: string; headline: string; body: string; action: string; caption: string }; picture?: string; brand: Side; products: Array<{ id: string; name: string; summary: string }> }) {
  const [t, setT] = useState(start ?? { name: '', productId: undefined, format: 'square' as Format, layout: 'statement' as Layout, colour: brand.colour ?? '#1d4e89', headline: 'Meet {product}', body: '{summary}', action: 'Ask for a demo', caption: '' }), [file, setFile] = useState<string>()
  const set = (more: Partial<typeof t>) => setT({ ...t, ...more }), sample = products.find((p) => p.id === t.productId) ?? products[0]
  const fill = (s: string) => (sample ? s.replaceAll('{product}', sample.name).replaceAll('{summary}', sample.summary) : s)
  return <div className="studio"><div className="stage"><Picture label="Preview of the template" spec={{ ...t, picture: file ?? picture, headline: fill(t.headline), body: fill(t.body), brand, partner: { name: 'Partner name', contact: 'Phone or email', colour: '#17263a' }, link: 'https://example.com/r/partner' }} /></div>
    <Form keep to={to} submit={submit}>
      <Field label="Name" hint="Partners see it on the shelf"><input name="name" value={t.name} maxLength={80} onChange={(e) => set({ name: e.target.value })} required /></Field>
      <Field label="For which product?"><select name="productId" value={t.productId ?? ''} onChange={(e) => set({ productId: e.target.value || undefined })}><option value="">Every product</option>{products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
      <Field label="Layout"><select name="layout" value={t.layout} onChange={(e) => set({ layout: e.target.value as Layout })}>{LAYOUTS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
      <Field label="Size"><select name="format" value={t.format} onChange={(e) => set({ format: e.target.value as Format })}>{Object.entries(FORMATS).map(([k, f]) => <option key={k} value={k}>{f.name}</option>)}</select></Field>
      <Field label="Colour"><input name="colour" type="color" value={t.colour} onChange={(e) => set({ colour: e.target.value })} /></Field>
      <Field label="Picture" hint="Use one you have the right to use"><input name="picture:file" type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => { const f = e.target.files?.[0]; setFile(f && URL.createObjectURL(f)) }} /></Field>
      <Field label="Headline" hint="{product} and {summary} are filled in for each product" wide><input name="headline" value={t.headline} maxLength={90} onChange={(e) => set({ headline: e.target.value })} required /></Field>
      <Field label="Text" wide><textarea name="body" rows={2} maxLength={240} value={t.body} onChange={(e) => set({ body: e.target.value })} /></Field>
      <Field label="Button"><input name="action" maxLength={40} value={t.action} onChange={(e) => set({ action: e.target.value })} /></Field>
      <Field label="Caption for the post" wide><textarea name="caption" rows={3} maxLength={2200} value={t.caption} onChange={(e) => set({ caption: e.target.value })} /></Field></Form></div>
}

export function BrandForm({ path, colour, contact, logo, partner }: { path: string; colour: string; contact?: string; logo?: string; partner?: boolean }) {
  return <Open label={partner ? 'Change your brand' : 'Change logo and colour'}><Form to={{ method: 'PUT', path, done: 'Saved' }} submit="Save brand">
    <Field label="Logo" hint="PNG with a clear background works best"><input name="logo:file" type="file" accept="image/png,image/jpeg,image/webp" /></Field>
    <Field label={partner ? 'Your colour' : 'Main colour'}><input name="colour" type="color" defaultValue={colour} /></Field>
    {partner && <Field label="How people reach you" hint="For example a phone number and an email address" wide><input name="contact" maxLength={90} defaultValue={contact ?? ''} /></Field>}
    {logo && <label className="check wide"><input type="checkbox" name="noLogo:bool" /><span>Remove the logo and show the name instead</span></label>}</Form></Open>
}
