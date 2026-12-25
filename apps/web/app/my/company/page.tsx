import { Field, Form, Open } from '@/components/form.tsx'
import { Choices, CountrySelect, day, Head, Status, Table } from '@/components/ui.tsx'
import { load, me, type Row } from '@/lib/api.ts'

export default async function Company() {
  const [{ company: c, members, invites, roles }, user] = await Promise.all([load('/my/account'), me()])
  const admin = user!.can.includes('team'), choices = roles.map((r: Row) => [r.key, r.label] as [string, string])
  return <><Head title="Company and team">Everyone in your team sees the same questions, quotes, orders and invoices.</Head>
    <section><h2>Company</h2>{admin ? <Form to={{ method: 'PUT', path: '/my/account', done: 'Saved' }} submit="Save"><Field label="Company"><input name="name" defaultValue={c.name} required /></Field><Field label="Country"><CountrySelect value={c.country} /></Field><Field label="Website"><input name="website" defaultValue={c.website ?? ''} /></Field></Form> : <p>{c.name}</p>}</section>
    <section><h2>Team</h2><Table cols={['Name', 'Role', '']} empty="" keys={members.map((m: Row) => m.id)} rows={members.map((m: Row) => [<>{m.name}<small>{m.email}</small>{!m.verified && <small>Email not confirmed yet</small>}</>, choices.find(([k]: [string, string]) => k === m.role)?.[1],
      admin && m.id !== user!.id ? <Open label="Change"><Form to={{ method: 'PUT', path: `/my/team/${m.id}`, done: 'Saved' }} submit="Save role" quiet><Field label="Role"><select name="role" defaultValue={m.role}><Choices from={choices} /></select></Field></Form><Form to={{ method: 'DELETE', path: `/my/team/${m.id}`, done: 'Removed' }} submit="Remove from the team" danger /></Open> : ''])} />
      {invites.length > 0 && <Table cols={['Invited', 'Until', '']} empty="" keys={invites.map((i: Row) => i.id)} rows={invites.map((i: Row) => [i.email, day(i.expires_at), admin ? <Form key="c" to={{ method: 'DELETE', path: `/my/team/invites/${i.id}`, done: 'Cancelled' }} submit="Cancel" quiet /> : <Status key="s" v="pending" />])} />}
      {admin && <Open label="Invite a colleague"><Form to={{ path: '/my/team/invites', done: 'Invitation sent' }} submit="Send invitation" linkLabel="Link for your colleague"><Field label="Email"><input name="email" type="email" required /></Field><Field label="Role" hint="An admin can also change the company and the team"><select name="role" defaultValue="member"><Choices from={choices} /></select></Field></Form></Open>}</section></>
}
