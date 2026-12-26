import { Suggestions } from './suggest.tsx'
import { InviteSheet } from '@/components/invite-list.tsx'
import { permissionList, PERMISSIONS } from '@/lib/permissions.ts'
import Link from 'next/link'
import { load, me, type Row } from '@/lib/api.ts'
import { Field, Form, Open, Print } from './form.tsx'
import { AccountFields } from './supplier.tsx'
import { AddTask, amountOf, Choices, Countries, countryName, CountrySelect, day, DealFacts, Empty, Head, label, moment, Money, Status, Table, Todo } from './ui.tsx'

/** The office side of an account. `base` is where its pages live. */
type P = { base: '/partner' }

export function Talk({ messages, path, children }: { messages: Row[]; path: string; children?: React.ReactNode }) {
  return <section><h2>Conversation</h2><ul className="thread">{messages.map((m) => <li key={m.id} className={m.mine ? 'mine' : ''}><small>{m.sender ?? (m.mine ? 'You' : 'Us')}, {moment(m.created_at)}</small><p className="pre">{m.body}</p>{m.internal && <Status v="internal" label="Only our team sees this" />}{m.status && m.status !== 'delivered' && <Status v={m.status} label={m.status === 'held' ? 'Held for a check' : 'Not delivered'} />}</li>)}</ul>
    <Form to={{ path, done: 'Sent' }} submit="Send reply"><Field label="Your reply" wide><textarea name="body" rows={3} required /></Field>{children}</Form></section>
}

export async function Tasks({ base }: P) {
  const { tasks, team } = await load('/account/tasks')
  return <><Head title="Tasks">Your own tasks and the ones that come from leads, demos and quotes.</Head>
    <Todo tasks={tasks} base="/account/tasks" hrefOf={(t) => (t.opportunity_id ? `${base}/deals/${t.opportunity_id}` : t.prospect_id ? `${base}/customers/${t.prospect_id}` : t.lead_id ? `${base}/leads` : `${base}/tasks`)} /><AddTask path="/account/tasks" team={team} /></>
}

const KINDS: Record<string, string> = { support: 'Help with the platform or a customer', complaint: 'Complaint about a product or supplier', expansion: 'Customer wants more', change: 'Customer wants to change an order', cancel: 'Customer wants to cancel', renewal: 'Renewal', lead_dispute: 'I disagree with a lead decision', attribution_dispute: 'I disagree about who brought the customer', commission_dispute: 'I disagree with an amount', violation: 'Someone broke the rules', appeal: 'Appeal a decision', co_marketing: 'Joint marketing idea', privacy: 'Personal data', account: 'My account or signing in', payment: 'A payment that is missing or wrong', technical: 'Something is not working', other: 'Something else' }
export async function Support({ base }: P) {
  const [tickets, deals] = await Promise.all([load<Row[]>('/account/tickets'), load<Row[]>(`${base}/deals`)])
  return <><Head title="Support">Ask for help, report a problem or disagree with a decision.</Head>
    <Table cols={['Request', 'About', 'Status', 'Opened']} empty="No requests yet." rows={tickets.map((t) => [<><Link href={`${base}/support/${t.id}`}>{t.subject}</Link><small>{t.ref}{t.customer_name ? `, ${t.customer_name}` : ''}</small></>, KINDS[t.kind] ?? label(t.kind), <Status key="s" v={t.status} label={t.status === 'resolved' ? 'Solved' : 'Open'} />, day(t.created_at)])} />
    <Open label="Open a request"><Form to={{ path: '/account/tickets', next: `${base}/support/:id` }} submit="Send request">
      <Field label="About"><select name="kind"><Choices from={Object.entries(KINDS).filter(([k]) => k !== 'appeal')} /></select></Field>
      <Field label="Priority"><select name="priority" defaultValue="normal"><Choices from={['low', 'normal', 'high']} /></select></Field>
      {deals.length > 0 && <Field label="Deal"><select name="dealId"><option value="">None</option>{deals.map((d) => <option key={d.id} value={d.id}>{d.customer_name}, {d.ref}</option>)}</select></Field>}
      <Field label="Subject" wide><input name="subject" required /></Field><Suggestions field="subject" /><Field label="What happened?" wide><textarea name="body" rows={4} required /></Field></Form></Open></>
}
const STAGES: Record<string, string> = { open: 'Open', assigned: 'Assigned', investigating: 'Under investigation', resolved: 'Solved', closed: 'Closed' }
export async function Ticket({ base, id }: P & { id: string }) {
  const { ticket: t, messages, files } = await load(`/account/tickets/${encodeURIComponent(id)}`), path = `/account/tickets/${t.id}`
  return <><Head crumbs={[['Support', `${base}/support`]]} title={t.subject}>{`${KINDS[t.kind] ?? label(t.kind)}, ${t.ref}${t.customer_name ? `, ${t.customer_name}` : ''}`}</Head>
    <p><Status v={t.status} label={STAGES[t.stage]} /> {t.status !== 'resolved' && <>Answer due {day(t.due_at)}. </>}{t.status === 'waiting' && 'We are waiting for your reply.'}{t.escalated_at && ` Escalated on ${day(t.escalated_at)}.`}</p>
    {t.can_escalate && <Form to={{ path: `${path}/escalate`, done: 'Escalated' }} submit="Escalate to a manager" quiet />}{t.opportunity_id && <p><Link href={`${base}/deals/${t.opportunity_id}`}>Open the deal</Link></p>}
    {t.resolution && <p className="sealed pre">{t.resolution}</p>}<Talk messages={messages} path={`${path}/messages`} />
    {(files.length > 0 || t.status !== 'resolved') && <section><h2>Files</h2>{files.length > 0 && <ul className="notes">{files.map((f: Row) => <li key={f.id}><a href={`/download/account/files/${f.id}`}>{f.label}</a> <small>{day(f.created_at)}</small></li>)}</ul>}
      {t.status !== 'resolved' && <Open label="Attach a file"><Form to={{ path: `${path}/files`, done: 'File added' }} submit="Attach"><Field label="Screenshot or document" hint="PDF or picture, up to 10 MB" wide><input type="file" name="_:file" accept="application/pdf,image/png,image/jpeg,image/webp" required /></Field></Form></Open>}</section>}
    {t.can_reopen && <Open label="Open this again"><Form to={{ path: `${path}/reopen`, done: 'Opened again' }} submit="Open again"><Field label="What is still not right?" wide><textarea name="body" rows={3} required /></Field></Form></Open>}
    {t.status === 'resolved' && t.mine && t.kind !== 'appeal' && <Open label="Appeal this decision"><Form to={{ path: '/account/tickets', next: `${base}/support/:id` }} submit="Send appeal"><input type="hidden" name="kind" value="appeal" /><input type="hidden" name="appealsId" value={t.id} /><input type="hidden" name="subject" value={`Appeal: ${t.subject}`.slice(0, 200)} /><Field label="Why should we look again?" wide><textarea name="body" rows={4} required /></Field></Form></Open>}</>
}

export async function Team({ base }: P) {
  const [{ members, invites, roles, subPartners, teams = [], memberSees, customRoles = [], products = [] }, user] = await Promise.all([load('/account/team'), me()])
  const may = user!.can.includes('team'), owner = user!.role === 'owner', name = (k: string) => roles.find((r: Row) => r.key === k)?.label ?? k, partner = base === '/partner'
  // A unit and everything inside it, listed under the unit above.
  const tree = (parent: string | null, depth: number): Row[] => teams.filter((t: Row) => (t.parent_id ?? null) === parent).flatMap((t: Row) => [{ ...t, depth }, ...tree(t.id, depth + 1)])
  const units = partner ? tree(null, 0) : []
  const under = (id: string): string[] => [id, ...teams.filter((t: Row) => t.parent_id === id).flatMap((t: Row) => under(t.id))]
  const unitForm = (t?: Row) => <><Field label="Name"><input name="name" defaultValue={t?.name} required /></Field><Field label="Kind"><select name="kind" defaultValue={t?.kind ?? 'team'}><option value="department">Department</option><option value="branch">Branch</option><option value="team">Team</option></select></Field>
    <Field label="Sits inside"><select name="parentId" defaultValue={t?.parent_id ?? ''}><option value="">Nothing above it</option>{units.filter((u: Row) => !t || !under(t.id).includes(u.id)).map((u: Row) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></Field>
    <Field label="Leader"><select name="leaderId" defaultValue={t?.leader_id ?? ''}><option value="">Nobody</option>{members.map((m: Row) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></Field></>
  // Only an owner hands out ownership, and nobody is invited straight into it.
  const pick = (now?: string) => <select name="role" defaultValue={now ?? (partner ? 'member' : undefined)}>{roles.filter((r: Row) => r.key !== 'owner' || (now && user!.role === 'owner')).map((r: Row) => <option key={r.key} value={r.key}>{r.label}</option>)}</select>
  const mine = members.find((x: Row) => x.me)?.team_id
  const shown = user!.role === 'leader' ? members.filter((m: Row) => m.team_id && mine && under(mine).includes(m.team_id)) : members
  return <><Head title="Team" />
    <Table cols={['Name', 'Role', ...(partner ? ['Team', { label: 'Leads', num: true as const }, { label: 'Won', num: true as const }] : []), 'Since', ...(may ? ['Change'] : [])]} empty={user!.role === 'leader' ? 'You are not in a team yet. An admin can add you.' : 'Nobody yet.'} keys={shown.map((m: Row) => m.id)} rows={shown.map((m: Row) => [
      <><strong>{m.name}{m.me ? ' (you)' : ''}</strong><small>{m.email}</small>{m.status === 'suspended' && <Status v="suspended" />}</>,
      <>{m.custom_role ?? name(m.role)}{m.granted?.length > 0 && <small>Also: {permissionList(m.granted)}</small>}{m.removed?.length > 0 && <small>Not: {permissionList(m.removed)}</small>}</>, ...(partner ? [m.team_name ?? '', m.leads ?? '', m.won ?? ''] : []), day(m.joined_at),
      ...(may ? [<Open key="o" label="Change">
        <Form to={{ method: 'PUT', path: `/account/team/${m.id}`, done: 'Role saved' }} submit="Save role"><Field label="Role">{pick(m.role)}</Field></Form>
        {partner && owner && m.role !== 'owner' && customRoles.length > 0 && <Form to={{ method: 'PUT', path: `/account/team/${m.id}/custom-role`, done: 'Role saved' }} submit="Save custom role" quiet><Field label="Custom role"><select name="role" defaultValue={m.custom_role_id ?? m.role}>{[...roles.filter((r: Row) => r.key !== 'owner'), ...customRoles.map((r: Row) => ({ key: r.id, label: r.name }))].map((r: Row) => <option key={r.key} value={r.key}>{r.label}</option>)}</select></Field></Form>}
        {partner && owner && m.role !== 'owner' && <Form to={{ method: 'PUT', path: `/account/team/${m.id}/exceptions`, done: 'Permissions saved' }} submit="Save exceptions" quiet keep>
          <Ticks name="granted" legend="Also allow this person to" now={m.granted} /><Ticks name="removed" legend="Do not allow, even if the role does" now={m.removed} /></Form>}
        {partner && teams.length > 0 && <Form to={{ method: 'PUT', path: `/account/team/${m.id}/group`, done: 'Team saved' }} submit="Save team" quiet><Field label="Team"><select name="teamId" defaultValue={m.team_id ?? ''}><option value="">No team</option>{units.map((t: Row) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></Field></Form>}
        {!m.me && partner && <Form to={{ method: 'PUT', path: `/account/team/${m.id}/status`, done: m.status === 'suspended' ? 'Access restored' : 'Access suspended' }} submit={m.status === 'suspended' ? 'Restore access' : 'Suspend access'} danger={m.status !== 'suspended'} confirm="They are signed out at once and cannot sign in until you restore access. Nothing they did is removed."><input type="hidden" name="status" value={m.status === 'suspended' ? 'active' : 'suspended'} /></Form>}
        {!m.me && <Form to={{ method: 'DELETE', path: `/account/team/${m.id}`, done: 'Removed' }} submit="Remove from team" danger confirm="They lose access at once. Their past referrals stay with your organization." />}</Open>] : [])])} />
    {partner && may && <section><h2>Structure</h2>
      <Table cols={['Unit', 'Leader', 'Products it promotes', 'Change']} empty="No units yet. Add departments, branches or teams. A team leader sees the referrals of their own unit and those inside it." keys={units.map((t: Row) => t.id)} rows={units.map((t: Row) => [
        <span key="n" style={{ paddingLeft: `${t.depth * 1.2}rem` }}>{t.name} <small>{({ department: 'Department', branch: 'Branch', team: 'Team' } as Row)[t.kind]}</small></span>, t.leader ?? 'Nobody',
        t.product_ids.length ? products.filter((p: Row) => t.product_ids.includes(p.id)).map((p: Row) => p.name).join(', ') : 'As the unit above',
        <Open key="t" label="Edit"><Form to={{ method: 'PUT', path: `/account/teams/${t.id}`, done: 'Saved' }} submit="Save">{unitForm(t)}</Form>
          <Form to={{ method: 'PUT', path: `/account/teams/${t.id}/products`, done: 'Products saved' }} submit="Save products" quiet keep><fieldset className="wide"><legend>Only these products. Tick none to follow the unit above.</legend>{products.map((p: Row) => <label key={p.id} className="check"><input type="checkbox" name="productIds:many" value={p.id} defaultChecked={t.product_ids.includes(p.id)} /> {p.name}</label>)}</fieldset></Form>
          <Form to={{ method: 'DELETE', path: `/account/teams/${t.id}`, done: 'Removed' }} submit="Delete" danger confirm="People in it stay in your organization, without a team. Units inside it move to the top." /></Open>])} />
      <Open label="Add a unit"><Form to={{ path: '/account/teams', done: 'Added' }} submit="Add unit">{unitForm()}</Form></Open>
      <Form to={{ method: 'PUT', path: '/account/visibility', done: 'Saved' }} submit="Save" quiet keep><Field label="Team members see" hint="Owners, admins, finance and viewers see everything. Team leaders see their own team."><select name="memberSees" key={memberSees} defaultValue={memberSees}><option value="own">Only their own referrals</option><option value="team">Their team's referrals</option><option value="all">All referrals</option></select></Field></Form></section>}
    {may && <Open label="Invite someone"><Form to={{ path: '/account/team/invites', done: 'Invitation made. Share the link if it has not arrived.' }} submit="Send invitation" linkLabel="You can also share this link"><Field label="Email" hint={partner ? 'Or give a mobile number instead' : undefined}><input name="email" type="email" required={!partner} /></Field>{partner && <Field label="Mobile number" hint="With the country code. Used when the email is empty"><input name="mobile" type="tel" /></Field>}<Field label="Role">{pick()}</Field><Field label="Link works for, days"><input name="validDays" type="number" min={1} max={30} defaultValue={14} /></Field></Form></Open>}
    {invites.length > 0 && <section><h2>Open invitations</h2><Table cols={['Email', 'Role', 'Valid until', 'Action']} empty="" keys={invites.map((i: Row) => i.id)} rows={invites.map((i: Row) => [i.email ?? i.phone, i.override_bps !== null && i.override_bps !== undefined ? `Partner, you earn ${i.override_bps / 100}%` : name(i.role), day(i.expires_at), may ? <Form key="d" to={{ method: 'DELETE', path: `/account/team/invites/${i.id}`, done: 'Withdrawn' }} submit="Withdraw" quiet /> : ''])} /></section>}
    <section><h2>What each role can do</h2><DealFacts rows={roles.map((r: Row) => [r.label, permissionList(r.can)])} />{partner && owner && <p><Link href="/partner/team/roles">Make your own roles</Link></p>}</section>
    {partner && may && <Open label="Invite many at once"><InviteSheet roles={roles} /></Open>}
    {base === '/partner' && <section><h2>Partners you brought</h2><p>Invite another sales business and earn a part of their commission. This works for one level only.</p>
      <Table cols={['Partner', 'Status', { label: 'Your part', num: true }, { label: 'Leads', num: true }, { label: 'Active deals', num: true }, { label: 'Won', num: true }]} empty="Nobody yet." rows={subPartners.map((s: Row) => [<><strong>{s.name}</strong><small>{countryName(s.country)}</small></>, <Status key="s" v={s.status} />, `${s.override_bps / 100}%`, s.leads, s.active, s.won])} />
      {may && <Open label="Invite a partner business"><Form to={{ path: '/account/team/partners', done: 'Invitation sent by email' }} submit="Send invitation" linkLabel="You can also share this link"><Field label="Email"><input name="email" type="email" required /></Field><Field label="Your part of their commission, %" hint="Up to 50%"><input name="overrideBps:percent" inputMode="decimal" required /></Field></Form></Open>}</section>}</>
}

/** Tick boxes for the list of permissions. */
export function Ticks({ name, legend, now = [] }: { name: string; legend: string; now?: string[] }) {
  return <fieldset className="wide"><legend>{legend}</legend>{Object.entries(PERMISSIONS).map(([k, label]) => <label key={k} className="check"><input type="checkbox" name={`${name}:many`} value={k} defaultChecked={now.includes(k)} /> {label}</label>)}</fieldset>
}

const TYPES = ['individual', 'freelancer', 'consultant', 'agency', 'implementer', 'reseller', 'distributor', 'creator', 'specialist', 'customer']
export async function Account({ base }: P) {
  const [{ account: a, documents, payoutAccounts }, user] = await Promise.all([load('/account'), me()])
  const may = user!.can.includes('account'), money = user!.can.includes('money')
  const progress = base === '/partner' ? await load('/account/progress') : null
  const blockers = base === '/partner' && may ? await load('/account/blockers') : null
  const { keys, webhooks, allowed } = may ? await load('/account/integrations') : { keys: [], webhooks: [], allowed: false }
  const organization = base === '/partner' && may ? await load('/account/organization') : null
  const asked = base === '/partner' && may ? await load<Row[]>('/account/document-requests') : []
  return <><Head title="Account">{a.ref}</Head>
    {asked.length > 0 && <section className="notice"><h2>Documents we asked for</h2><ul className="bullets">{asked.map((d: Row) => <li key={d.label + d.due_on}>{d.label}, by {day(d.due_on)}{d.late && <strong> (late)</strong>}{d.note && `. ${d.note}`}</li>)}</ul><p>Send it under Identity check below.</p></section>}
    {progress && progress.missing.length > 0 && <section><h2>Still to finish</h2><ul className="bullets">{progress.missing.map((m: string) => <li key={m}>{m}</li>)}</ul></section>}
    {progress?.ownership && <section><h2>Ownership</h2><p>Account: <Status v={user!.orgStatus} /> Ownership: <Status v={progress.ownership === 'approved' ? 'completed' : progress.ownership === 'rejected' ? 'rejected' : 'waiting'} label={progress.ownership === 'approved' ? 'Approved' : progress.ownership === 'rejected' ? 'Not approved' : 'Being checked'} /></p>{progress.ownershipNote && <p>{progress.ownershipNote}</p>}</section>}
    {may && user!.orgStatus === 'suspended' && !user!.reactivationAskedAt && <section><h2>Ask to be reactivated</h2><Form to={{ path: '/account/reactivation', done: 'Sent. We will answer by email.' }} submit="Send request"><Field label="A file that supports your request" hint="Optional. PDF or picture, up to 10 MB" wide><input type="file" name="file:file" /></Field><Field label="What has changed" wide><textarea name="reason" rows={3} required /></Field></Form></section>}
    <div className="split"><div>
      <section><h2>Profile</h2><Form to={{ method: 'PUT', path: '/account', done: 'Profile saved' }} submit="Save profile">
        <Field label="Website"><input name="website" type="url" placeholder="https://" defaultValue={a.website ?? ''} /></Field>
        <Field label="Type of partner"><select name="partnerType" defaultValue={a.partner_type ?? ''}><option value="">Not given</option><Choices from={TYPES} /></select></Field>
        <Field label="Industries" hint="Separated by commas"><input name="industries:list" defaultValue={a.industries.join(', ')} /></Field>
        <Field label="Kinds of customers" hint="For example small business, hospitals"><input name="segments:list" defaultValue={a.segments.join(', ')} /></Field>
        <Field label="Countries you cover" hint="Hold Ctrl or Command to choose several" wide><Countries name="coverage" value={a.coverage} /></Field>
        <Field label="About you" wide><textarea name="about" rows={4} defaultValue={a.about ?? ''} /></Field>
        {base === '/partner' && a.account_type === 'organization' && <>
          {([['legalName', 'Legal name', a.legal_name], ['businessType', 'Type of business', a.business_type], ['contactEmail', 'Business email', a.contact_email], ['contactPhone', 'Business phone', a.contact_phone], ['address', 'Business address', a.address], ['representativeName', 'Authorized representative', a.representative_name], ['representativeRole', 'Their position', a.representative_role]] as const).map(([name, title, value]) =>
            <Field key={name} label={title}><input name={name} type={name === 'contactEmail' ? 'email' : 'text'} defaultValue={value ?? ''} /></Field>)}</>}
        <label className="check wide"><input type="checkbox" name="publicProfile:bool" defaultChecked={a.public_profile} /><span>Show my profile in the public list of sales partners.</span></label></Form>
        {a.public_profile && <p><Link href={`/partners/${a.ref}`}>See your public profile</Link></p>}</section>
      <section><h2>Where we send your money</h2><Table cols={['Account', 'Country', 'Status']} empty="No account yet. We pay out only to an account we have checked." rows={payoutAccounts.filter((x: Row) => x.status !== 'removed' && x.status !== 'replaced').map((x: Row) => [<><strong>{x.institution} {x.hint}</strong><small>{x.holder}{x.is_default ? '. Default account' : ''}</small>
          {money && <div className="moves">{x.status === 'verified' && !x.is_default && <Form to={{ method: 'PUT', path: `/account/payout-accounts/${x.id}/default`, done: 'Default changed' }} submit="Make default" quiet />}
            <Open label="Remove"><Form to={{ method: 'DELETE', path: `/account/payout-accounts/${x.id}`, done: 'Removed' }} submit="Yes, remove it" quiet /></Open></div>}</>, countryName(x.country), <Status key="s" v={x.status === 'blocked' ? 'rejected' : x.status} label={x.status === 'submitted' ? 'Being checked' : x.status === 'blocked' ? 'Blocked after failed payments' : undefined} />])} />
        {money && <><Open label={payoutAccounts.length ? 'Add another account' : 'Add an account'}><Form to={{ path: '/account/payout-accounts', done: 'Saved. We check it before the next payout.' }} submit="Save account"><AccountFields country={a.country} /></Form></Open>
          <Form to={{ method: 'PUT', path: '/account/payout-schedule', done: 'Saved' }} submit="Save" quiet><Field label="When to pay"><select name="schedule" defaultValue={a.payout_schedule}><Choices from={[['automatic', 'With every payout run'], ['on_request', 'Only when I ask']]} /></select></Field></Form>
          {a.payout_schedule === 'on_request' && <p><small>Ask for a payout under Earnings.</small></p>}</>}</section>
    </div><div>
      <section><h2>Identity check</h2><p><Status v={a.verification === 'none' ? 'waiting' : a.verification} label={{ none: 'Not checked yet', submitted: 'We are checking your documents' }[a.verification as string]} /></p>{a.verification_note && <p>{a.verification_note}</p>}
        {documents.length > 0 && <ul className="bullets">{documents.map((d: Row) => <li key={d.id}>{d.label}, {day(d.created_at)}</li>)}</ul>}
        {may && <Open label={a.verification === 'verified' ? 'Send a renewed document' : 'Send a document'}><Form to={{ path: '/account/verification', done: 'Received. We will check it.' }} submit="Send document"><Field label="Which document" wide><select name="label" required>{['Identity card or passport', 'Company registration', 'Trade licence', 'Tax registration', 'Proof of address', 'Letter naming the representative'].map((d) => <option key={d}>{d}</option>)}</select></Field><Field label="File" hint="PDF or picture, up to 10 MB" wide><input type="file" name="_:file" required /></Field><Field label="Valid until" hint="Needed for a trade licence. Otherwise leave empty if it does not run out" wide><input type="date" name="expiresOn" /></Field></Form></Open>}</section>
      {organization && <DocumentDates documents={organization.documents} />}
      {organization && a.account_type === 'organization' && <Contacts contacts={organization.contacts} />}
      {organization && a.account_type === 'individual' && <section><h2>Grow into an organization</h2>
        {organization.conversion?.status === 'requested' ? <p>We are checking your request to start {organization.conversion.name}.</p>
          : organization.conversion?.status === 'approved' ? <p>{organization.conversion.name} is ready. Switch to it from the account menu.</p>
          : <><p>Add a team and share commission. Your own referrals, earnings and links stay in this personal account.</p>{organization.conversion && <p>Your last request was not accepted. {organization.conversion.note}</p>}
            <Open label="Start an organization"><Form to={{ path: '/account/conversion', done: 'Request sent' }} submit="Send request"><Field label="Organization name"><input name="name" required /></Field><Field label="Country"><CountrySelect value={a.country} /></Field></Form></Open></>}</section>}
      {may && base === '/partner' && <section><h2>Take your data with you</h2><p>Referrals, deals, earnings, payments, requests and the people of this account, in one file.</p><a className="button quiet" href="/download/account/export-all">Download account data</a></section>}
      <section><h2>Plan</h2><DealFacts rows={[['Plan', a.plan_name], ['Price', a.plan_minor === '0' ? 'Free' : a.plan_minor && `${amountOf(a.plan_minor, a.plan_currency)} a month`], ['Products', a.max_products ?? 'No limit'], ['People', a.max_team ?? 'No limit'], ['Connect other software', a.api_access ? 'Yes' : 'No']]} /><p><Link href={`${base}/support`}>Ask us to change your plan</Link></p></section>
      {may && <section><h2>Connect other software</h2><p><Link href="/developers">Developer guide</Link></p>{!allowed ? <Empty>Not part of your plan.</Empty> : <>
        <Table cols={['Access key', 'Last used', 'Action']} empty="No keys yet." keys={keys.map((k: Row) => k.id)} rows={keys.map((k: Row) => [<><strong>{k.name}</strong><small>{k.hint}</small></>, day(k.last_used_at) || 'Never', may ? <Form key="d" to={{ method: 'DELETE', path: `/account/api-keys/${k.id}`, done: 'Stopped' }} submit="Stop key" quiet /> : ''])} />
        {may && <Open label="Create a key"><Form to={{ path: '/account/api-keys', done: 'Copy the key now. It is shown once.' }} submit="Create key"><label className="check wide"><input type="checkbox" name="test:bool" /><span>Test key: practice records only, never real ones.</span></label><Field label="Name" wide><input name="name" required /></Field></Form></Open>}
        <Table cols={['Send updates to', 'Status', 'Action']} empty="No address yet." keys={webhooks.map((w: Row) => w.id)} rows={webhooks.map((w: Row) => [<><code>{w.url}</code>{w.failures > 0 && <small className="late">{w.failures} could not be delivered</small>}</>, <Status key="s" v={w.active ? 'active' : 'paused'} />, may ? <Form key="f" to={{ method: 'PUT', path: `/account/webhooks/${w.id}`, done: 'Saved' }} submit={w.active ? 'Pause' : 'Start again'} quiet><input type="hidden" name="active:bool" value={String(!w.active)} /></Form> : ''])} />
        {may && <Open label="Add an address"><Form to={{ path: '/account/webhooks', done: 'Copy the signing secret now. It is shown once.' }} submit="Add address"><Field label="Address" hint="We send a signed message here when something changes" wide><input name="url" type="url" placeholder="https://" required /></Field></Form></Open>}</>}</section>}
    </div></div>
    {may && <section><h2>Close this account</h2>{user!.closeAskedAt
      ? <><p>You asked to close it on {day(user!.closeAskedAt)}. We will answer by email.</p><Form to={{ method: 'DELETE', path: '/account/closing', done: 'The account stays open' }} submit="Keep my account" quiet /></>
      : <><p>We check for unpaid money and open work first. Records of past referrals and payments are kept.</p>
        {blockers && (blockers.deals.length > 0 || blockers.referrals > 0 || blockers.unpaid.length > 0 || blockers.requests > 0) && <div className="notice"><p><strong>To settle first:</strong></p><ul className="bullets">
          {blockers.deals.length > 0 && <li><Link href="/partner/deals">{blockers.deals.length} open {blockers.deals.length === 1 ? 'deal' : 'deals'}</Link>: {blockers.deals.slice(0, 5).map((d: Row) => d.customer_name).join(', ')}</li>}
          {blockers.referrals > 0 && <li><Link href="/partner/leads">Referrals being checked: {blockers.referrals}</Link></li>}
          {blockers.unpaid.map((u: Row) => <li key={u.currency}><Link href="/partner/earnings">Money not yet paid: {amountOf(u.amount, u.currency)}</Link></li>)}
          {blockers.requests > 0 && <li><Link href="/partner/support">Open requests: {blockers.requests}</Link></li>}</ul></div>}<Open label="Ask to close this account"><Form to={{ path: '/account/closing', done: 'Sent. We will answer by email.' }} submit="Ask to close" danger confirm="We will close the account after checking for unpaid money and open work."><Field label="Why are you leaving?" wide><textarea name="reason" rows={3} required /></Field></Form></Open></>}</section>}
  </>
}

const ABOUT: Record<string, string> = { referrals: 'Referrals and deals', earnings: 'Commissions', payments: 'Withdrawals and payouts', products: 'Product, price and terms changes', campaigns: 'Campaigns', team: 'Your team and role' }
function DocumentDates({ documents }: { documents: Row[] }) {
  const dated = documents.filter((d) => d.expires_on && !d.replaced)
  if (!dated.length) return null
  return <section><h2>Document dates</h2><ul className="notes">{dated.map((d) => <li key={d.id}>{d.label}: {d.expired ? <strong>expired {day(d.expires_on)}. Withdrawals are on hold until you send a new one.</strong> : `valid until ${day(d.expires_on)}`}</li>)}</ul></section>
}
function Contacts({ contacts }: { contacts: Row[] }) {
  const PURPOSE: Record<string, string> = { finance: 'Money and payments', operations: 'Daily work', legal: 'Legal and documents' }
  return <section><h2>Contacts</h2><p>Important notices about each matter are also sent to its contact.</p>
    <Table cols={['Name', 'For', 'Action']} empty="No contacts yet." keys={contacts.map((c) => c.id)} rows={contacts.map((c) => [<><strong>{c.name}</strong><small>{c.email}{c.phone ? `, ${c.phone}` : ''}</small></>, PURPOSE[c.purpose], <Form key="d" to={{ method: 'DELETE', path: `/account/contacts/${c.id}`, done: 'Removed' }} submit={`Remove ${c.name}`} quiet />])} />
    <Open label="Add a contact"><Form to={{ path: '/account/contacts', done: 'Contact added' }} submit="Add contact"><Field label="Name"><input name="name" required /></Field><Field label="Email"><input name="email" type="email" required /></Field><Field label="Phone"><input name="phone" /></Field><Field label="For"><select name="purpose"><option value="finance">Money and payments</option><option value="operations">Daily work</option><option value="legal">Legal and documents</option></select></Field></Form></Open></section>
}

export function TwoStep({ on }: { on: boolean }) {
  return <section><h2>Two-step sign-in</h2>{on
      ? <><p>On. Signing in needs your password and a code from your app.</p><Open key="off" label="Turn off two-step sign-in"><Form to={{ path: '/auth/two-step/off', done: 'Two-step sign-in is off' }} submit="Turn off" danger confirm="Your password alone will then be enough to sign in."><Field label="Your password"><input name="password" type="password" autoComplete="current-password" required /></Field></Form></Open></>
      : <><p>Ask for a code from an authenticator app each time you sign in. Keep the backup codes somewhere safe.</p>
        <Open key="setup" label="Set up two-step sign-in"><Form to={{ path: '/auth/two-step', done: 'Add the key to your app, then enter the code it shows' }} submit="Get my key" linkLabel="On a phone, tap to add it to your app" quiet keep />
          <Form to={{ path: '/auth/two-step/confirm', done: 'Two-step sign-in is on' }} submit="Turn on"><Field label="Code from the app"><input name="code" inputMode="numeric" autoComplete="one-time-code" required /></Field></Form></Open></>}</section>
}

export async function Profile() {
  const [user, safety, notices] = await Promise.all([me().then((u) => u!), load('/auth/security'), load<Row[]>('/auth/notification-settings')])
  return <><Head title="Your profile">{user.email}</Head>
    <section><h2>About you</h2><Form to={{ method: 'PUT', path: '/auth/me', done: 'Saved' }} submit="Save"><Field label="Name"><input name="name" defaultValue={user.name} required /></Field><Field label="Phone"><input name="phone" type="tel" defaultValue={user.phone ?? ''} /></Field>
      <Field label="Date of birth"><input name="dateOfBirth" type="date" defaultValue={user.dateOfBirth ?? ''} /></Field><Field label="Address"><input name="address" autoComplete="street-address" defaultValue={user.address ?? ''} /></Field>
      <Field label="Notifications by email"><select name="notifyEmail:bool" defaultValue={String(user.notifyEmail)}><option value="true">Yes</option><option value="false">No, only here</option></select></Field></Form></section>
    {user.kind === 'partner' && !user.accounts.some((a) => a.accountType === 'individual') && <section><h2>Personal account</h2><p>Refer customers in your own name, apart from your organization. The two never share referrals or money.</p>
      <Open label="Open a personal account"><Form to={{ path: '/auth/personal', done: 'Opened. Switch to it at the top of the page.' }} submit="Open account"><Field label="Country"><CountrySelect /></Field><label className="check wide"><input type="checkbox" name="acceptTerms:bool" required /><span>I accept the platform terms and the privacy policy.</span></label></Form></Open></section>}
    <section><h2>What we tell you about</h2><p>Notices about sign-in and where your money goes are always sent.{!user.notifyEmail && ' Email is turned off above, so these appear only here.'}</p>
      <ul className="todo">{notices.map((n) => <li key={n.category}><strong>{ABOUT[n.category]}</strong><Form to={{ method: 'PUT', path: '/auth/notification-settings', done: 'Saved' }} submit="Save" quiet><input type="hidden" name="category" value={n.category} />
        <label className="check"><input type="checkbox" name="inApp:bool" defaultChecked={n.in_app} />Here<span className="sr">, {ABOUT[n.category]}</span></label><label className="check"><input type="checkbox" name="email:bool" defaultChecked={n.email} />Email<span className="sr">, {ABOUT[n.category]}</span></label></Form></li>)}</ul></section>
    <TwoStep on={safety.twoStep} />
    <section><h2>Where you are signed in</h2>
      <Table cols={['Device', 'Since', 'Action']} empty="" keys={safety.sessions.map((s: Row) => s.id)} rows={safety.sessions.map((s: Row) => [<strong key="d">{s.device ?? 'Unknown device'}</strong>, moment(s.created_at), s.here ? 'This device' : <Form key="o" to={{ method: 'DELETE', path: `/auth/sessions/${s.id}`, done: 'Signed out' }} submit="Sign out" quiet />])} />
      {safety.sessions.length > 1 && <Form to={{ path: '/auth/sessions/others', done: 'Signed out everywhere else' }} submit="Sign out everywhere else" danger confirm="Every other device has to sign in again." />}</section>
    <section><h2>Sign-in history</h2><Table cols={['When', 'Device', 'Result']} empty="Nothing recorded yet." keys={safety.signIns.map((s: Row) => s.id)} rows={safety.signIns.map((s: Row) => [moment(s.at), s.device ?? 'Unknown device', s.ok ? 'Signed in' : <Status key="r" v="failed" />])} /></section>
    <section><h2>Your data</h2><p>A copy of your profile, sign-ins, registered referrals and notes.</p><a className="button quiet" href="/download/auth/my-data">Download my data</a></section>
    <section><h2>Password</h2><Form to={{ method: 'PUT', path: '/auth/password', done: 'Password changed' }} submit="Change password"><Field label="Current password"><input name="current" type="password" autoComplete="current-password" required /></Field><Field label="New password" hint="At least 10 characters"><input name="password" type="password" autoComplete="new-password" minLength={10} required /></Field></Form></section></>
}

const PLACE: Record<string, Record<string, string>> = {
  '/partner': { prospects: 'customers', money: 'earnings' }, '/desk': { account: 'approvals', tasks: '' },
}
const GROUP: Record<string, string> = { help: 'Support', money: 'Money', earnings: 'Money', shares: 'Money', support: 'Support', account: 'Account', team: 'Account', training: 'Training', products: 'Products', marketing: 'Products' }
export async function News({ base, group }: { base: P['base'] | '/desk'; group?: string }) {
  const all = await load<Row[]>('/auth/notifications')
  const of = (n: Row) => GROUP[n.place?.split('/')[0] ?? ''] ?? 'Referrals and deals'
  const groups = [...new Set(all.map(of))].sort(), list = group ? all.filter((n) => of(n) === group) : all
  const to = (n: Row) => (n.opportunity_id ? `${base}/deals/${n.opportunity_id}` : n.place ? `${base}/${PLACE[base]![n.place] ?? n.place}` : base)
  return <><Head title="Notifications" />{groups.length > 1 && <p className="moves">{['', ...groups].map((g) => <Link key={g} href={g ? `?group=${encodeURIComponent(g)}` : '?'} aria-current={(group ?? '') === g ? 'page' : undefined}>{g || 'All'}{g && ` (${all.filter((n) => of(n) === g && !n.read_at).length} new)`}</Link>)}</p>}{list.some((n) => !n.read_at) && <Form to={{ path: '/auth/notifications/read', done: '' }} submit="Mark all as read" quiet />}
    {list.length === 0 ? <Empty>Nothing yet.</Empty> : <ul className="todo">{list.map((n) => <li key={n.id}><Link href={to(n)}>{n.read_at ? n.title : <strong>{n.title}</strong>}</Link><small>{moment(n.created_at)}</small></li>)}</ul>}</>
}

/** Links to twelve monthly statements and to the lists as spreadsheets. */
export async function Exports({ base, lists, query = '' }: { base: string; lists: Array<[string, string]>; /** The dates of the report, so that the files cover the same. */ query?: string }) {
  // Statements and money lists are only for people who handle money.
  const money = (await me())!.can.includes('money'), shown = money ? lists : lists.filter(([k]) => !['earnings', 'payouts', 'invoices', 'payables', 'ledger', 'journal'].includes(k))
  const now = new Date(), months = Array.from({ length: 6 }, (_, i) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1)))
  return <section><h2>Statements and spreadsheets</h2><p className="moves">{base && money && months.map((m) => <Link key={m.toISOString()} href={`${base}/statements/${m.toISOString().slice(0, 7)}`}>{m.toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })}</Link>)}</p>
    {money && base === '/partner' && <p className="moves"><a href="/download/account/tax-certificate">Tax withheld this tax year</a><a href={`/download/account/tax-certificate?year=${now.getUTCFullYear() - (now.getUTCMonth() < 6 ? 2 : 1)}`}>Last tax year</a></p>}
    <p className="moves">{shown.map(([k, l]) => <a key={k} href={`/download/insights/export/${k}${query && `?${query}`}`}>{l} as a spreadsheet</a>)}</p></section>
}
export async function Statement({ month }: { month: string }) {
  const s = await load(`/insights/statements/${encodeURIComponent(month)}`)
  const name = new Date(`${s.month}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })
  return <article className="paper"><Head title={`Statement for ${name}`}>{`${s.account.name}, ${countryName(s.account.country)}, ${s.account.ref}`}</Head>
    {s.totals.length === 0 ? <Empty>Nothing happened in this month.</Empty> : s.totals.map((t: Row) => <section key={t.currency}><h2>{t.currency}</h2><div className="sum">{([['Owed at the start', t.opening ?? '0'], ['Earned', t.earned], ['Taken back', t.returned], ['Paid out', t.paid === '0' ? '0' : `-${t.paid}`], ['Owed at the end', t.closing]] as Array<[string, string]>).map(([k, v]) => <div key={k}><span>{k}</span><Money v={v} c={t.currency} /></div>)}</div></section>)}
    {s.items.length > 0 && <section><h2>Changes</h2><Table cols={['Date', 'For', { label: 'Amount', num: true }]} empty="" rows={s.items.map((i: Row) => [day(i.created_at), <><strong>{i.customer_name ?? label(i.kind)}</strong><small>{[i.explanation, i.product_name, i.invoice_ref].filter(Boolean).join(', ')}</small></>, <Money key="m" v={i.amount_minor} c={i.currency} />])} /></section>}
    {s.payouts.length > 0 && <section><h2>Payouts</h2><Table cols={['Payout', 'Paid on', 'Bank reference', { label: 'Tax kept back', num: true }, { label: 'Sent', num: true }]} empty="" rows={s.payouts.map((x: Row) => [x.ref, day(x.paid_at), x.bank_reference, <Money key="t" v={x.tax_minor} c={x.currency} />, <Money key="m" v={(BigInt(x.amount_minor) - BigInt(x.tax_minor)).toString()} c={x.currency} />])} /></section>}
    <Print label="Print or save as PDF" /></article>
}
