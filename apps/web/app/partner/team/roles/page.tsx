import { redirect } from 'next/navigation'
import { Field, Form, Open } from '@/components/form.tsx'
import { Ticks } from '@/components/office.tsx'
import { Head, Table } from '@/components/ui.tsx'
import { load, me, type Row } from '@/lib/api.ts'
import { permissionList } from '@/lib/permissions.ts'

export default async function Roles() {
  const user = (await me())!
  if (!user.can.includes('team')) redirect('/partner')
  const { roles, customRoles } = await load('/account/team'), owner = user.role === 'owner'
  const others = (id: string) => [...roles.filter((r: Row) => r.key !== 'owner'), ...customRoles.filter((r: Row) => r.id !== id).map((r: Row) => ({ key: r.id, label: r.name }))]
  return <><Head title="Roles">Make a role that fits how your organization works, then give it to people on the People page.</Head>
    <section><h2>Your roles</h2><Table cols={['Role', 'Can', { label: 'People', num: true }, ...(owner ? ['Change'] : [])]} empty="No roles of your own yet. The built-in roles below are always there." keys={customRoles.map((r: Row) => r.id)}
      rows={customRoles.map((r: Row) => [r.name, permissionList(r.actions), r.people, ...(owner ? [<Open key="c" label="Change">
        <Form to={{ method: 'PUT', path: `/account/roles/${r.id}`, done: 'Role saved' }} submit="Save role" keep><Field label="Name"><input name="name" defaultValue={r.name} required /></Field><Ticks name="actions" legend="People with this role can" now={r.actions} /></Form>
        <Form to={{ path: `/account/roles/${r.id}/delete`, done: 'Role deleted' }} submit="Delete role" danger confirm="The role is removed for good.">{r.people > 0 && <Field label={`Give its ${r.people === 1 ? 'person' : `${r.people} people`} this role instead`}><select name="replacement">{others(r.id).map((o: Row) => <option key={o.key} value={o.key}>{o.label}</option>)}</select></Field>}</Form></Open>] : [])])} />
      {owner ? <Open label="Create a role"><Form to={{ path: '/account/roles', done: 'Role created' }} submit="Create role"><Field label="Name"><input name="name" required /></Field><Ticks name="actions" legend="People with this role can" /></Form></Open> : <p>Only an owner can create or change roles.</p>}</section>
    <section><h2>Built-in roles</h2><Table cols={['Role', 'Can']} empty="" keys={roles.map((r: Row) => r.key)} rows={roles.map((r: Row) => [r.label, permissionList(r.can)])} /></section></>
}
