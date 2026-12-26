import type { Database } from '@app/db'
import { hashPassword } from './identity/identity.service.ts'

/** Records the platform cannot run without. Safe to run again: existing rows are left alone. */
export async function loadReference(db: Database, admin: { name: string; email: string; password: string }, platformName: string): Promise<void> {
  const password = await hashPassword(admin.password)
  await db.system(async (tx) => {
    const settings: Array<[string, number, string]> = [
      ['min_margin_bps', 500, 'Minimum platform margin (basis points, 100 = 1%)'],
      ['gateway_allowance_bps', 300, 'Allowance for payment gateway fees (basis points)'],
      ['refund_hold_days', 30, 'Days to hold money after payment'],
      ['lead_decision_days', 3, 'Working days to decide on a new lead'],
      ['lead_protection_days', 90, 'Days a lead stays protected without activity'],
      ['lead_protection_max_days', 180, 'Longest a lead can stay protected'],
      ['follow_up_days', 3, 'Days without activity before a partner is reminded'],
      ['renewal_notice_days', 30, 'Days before a yearly renewal to start talking to the customer'],
      ['payout_needs_account', 1, 'Pay only to a confirmed payout account (1 = yes, 0 = no)'],
      ['payout_two_people', 0, 'A second person must confirm each payout (1 = yes, 0 = no)'],
      ['second_person', 1, 'Commission changes, large refunds and payout accounts need a second person (1 = yes, 0 = no)'],
      ['large_refund', 500, 'A refund from this amount needs a second person (whole currency units)'],
      ['training_needs_course', 1, 'A product needs a course, or a recorded reason, before partners can sell it (1 = yes, 0 = no)'],
      ['commitment_needed', 1, 'Sellers sign a short commitment for each product after passing (1 = yes, 0 = no)'],
      ['onboarding_step_days', 7, 'Days allowed for each setup step after an order (changeable)'],
      ['device_matching', 0, 'Compare partner devices to spot linked accounts (1 is on; it stores a scrambled device mark)'],
      ['terms_version', 1, 'Version of the platform terms (whole number; raise it to ask every partner to accept again)'],
      ['require_two_step', 1, 'Your team and people who handle money must use two-step sign-in (1 = yes, 0 = no)'],
      ['retention_years', 0, 'Remove contact details of unsuccessful referrals after (years, 0 = keep)'],
    ]
    for (const [i, [key, value, label]] of settings.entries()) await tx.rows(`INSERT INTO core.settings VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`, [key, value, label, i])

    await tx.rows(`INSERT INTO core.legal_entities (code, name, countries, currencies) VALUES
      ('BD', $1 || ' Bangladesh', '{BD}', '{BDT}'), ('INTL', $1 || ' International', NULL, '{USD,EUR,GBP,SGD,AED,INR,AUD,CAD,JPY}') ON CONFLICT DO NOTHING`, [platformName])

    const categories: Array<[slug: string, name: string, regulated: boolean, disclose: boolean]> = [
      ['software', 'Business software', false, false], ['services', 'Professional services', false, false], ['marketing', 'Marketing and creative', false, false], ['logistics', 'Logistics and supply chain', false, false],
      ['travel', 'Travel and hospitality', false, false], ['training', 'Training and education', false, false], ['equipment', 'Machinery and equipment', false, true], ['goods', 'Consumer and packaged goods', false, true],
      ['healthcare', 'Healthcare', true, true], ['insurance', 'Insurance', true, true], ['finance', 'Financial services', true, true],
    ]
    for (const c of categories) await tx.rows(`INSERT INTO core.categories (slug, name, regulated, must_disclose_supplier) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`, c)

    await tx.rows(`INSERT INTO core.agreements (version, body) VALUES (1, $1) ON CONFLICT DO NOTHING`, [
      'DRAFT FOR LEGAL REVIEW. You sell as an independent partner. Commission is paid on money received from the customer, under the terms shown when you register a lead. Those terms stay the same for that customer even if later terms change. Commission ends when the customer stops paying, the order is cancelled, or this agreement is ended for breach. Refunds reduce commission. Keep customer contact and sales activity on the platform. Your right to commission cannot be transferred.'])

    // Starting points. Each one can be changed on the desk.
    for (const [kind, name, monthly, products, team, api, standard] of [
      ['partner', 'Free', 0, null, 5, false, true], ['partner', 'Team', 2900, null, null, true, false],
    ]) await tx.rows(`INSERT INTO core.plans (kind, name, monthly_minor, currency, max_products, max_team, api_access, is_default) VALUES ($1, $2, $3, 'USD', $4, $5, $6, $7) ON CONFLICT DO NOTHING`, [kind, name, monthly, products, team, api, standard])
    for (const [currency, min] of [['USD', 1000], ['EUR', 1000], ['GBP', 1000], ['SGD', 1000], ['AED', 5000], ['INR', 50000], ['AUD', 1500], ['CAD', 1500], ['JPY', 1500], ['BDT', 100000]]) await tx.rows(`INSERT INTO core.currency_rules VALUES ($1, $2) ON CONFLICT DO NOTHING`, [currency, min])
    await tx.rows(`INSERT INTO core.tax_rates VALUES ('BD', 1500, 'Standard VAT. Confirm with an accountant for each product type.') ON CONFLICT DO NOTHING`)

    const hello = 'Hello {name},\n\n', bye = '\n\n{platform}'
    const templates: Array<[key: string, label: string, subject: string, body: string]> = [
      ['update', 'News for partners', '{title}', `{title}\n\nOpen your account: {app}/login${bye}`],
      ['invite', 'Invitation to a team', '{inviter} invited you to {platform}', `Hello,\n\n{inviter} from {organization} invited you to work with them on {platform}.\n\nJoin here within 14 days:\n{link}${bye}`],
      ['reset', 'New password', 'Choose a new password', `${hello}Use this link within one hour to choose a new password:\n{link}\n\nIf you did not ask for this, ignore this email.${bye}`],
      ['resume', 'Finish signing up', 'Finish joining {platform}', `Hello,\n\nCarry on where you left off, on any device, within 7 days:\n{link}\n\nIf you did not ask for this, ignore this email.${bye}`],
      ['verify', 'Confirm email address', 'Confirm your email address', `${hello}Confirm that this is your address:\n{link}${bye}`],
      ['quote', 'Quote for a customer', 'Your quote {quote}', `${hello}Your quote {quote} is ready. You can read, accept or decline it until {until}:\n{link}\n\nThis link is private to you.${bye}`],
      ['invoice', 'Invoice for a customer', 'Invoice {invoice} for {amount}', `${hello}Invoice {invoice} for {amount} is ready. See it and pay here:\n{link}\n\nThis link is private to you.${bye}`],
      ['receipt', 'Payment received', 'We received your payment for {invoice}', `${hello}Thank you. We received {amount} for invoice {invoice}.${bye}`],
      ['meeting', 'Meeting booked, moved, cancelled or tomorrow', '{what}: {when}', `${hello}{intro}\n\n{what}\n{when}\n{where}\n\nSee the details, move it or cancel it:\n{link}${bye}`],
      ['customer_link', 'Private page for a customer', 'Your page at {platform}', `${hello}Follow your enquiry, quotes, orders and support requests here:\n{link}\n\nThis link is private to you.${bye}`],
      ['customer_update', 'News for a customer', '{title}', `{title}${bye}`],
      ['enquiry', 'Enquiry received', 'We received your enquiry about {product}', `${hello}Thank you for asking about {product}. Your reference is {ref}. {partner} will contact you soon.${bye}`],
      ['message', 'Message in a conversation', '{subject}', `{sender} wrote:\n\n{text}\n\n{how}${bye}`],
      ['check_in', 'Planned check-in', 'How is it going?', `${hello}We would like to hear how things are going for you. Pick a time that suits you:\n{link}\n\nIf all is well, you do not have to do anything.${bye}`],
      ['renewal', 'Yearly renewal notice', 'Your {product} subscription renews on {date}', `${hello}Your {product} subscription renews on {date}. If you want to change anything, tell us here:\n{link}${bye}`],
    ]
    for (const t of templates) await tx.rows(`INSERT INTO core.message_templates (key, label, subject, body) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`, t)

    if (await tx.row(`SELECT 1 FROM core.organizations WHERE kind = 'platform'`)) return
    const org = (await tx.row(`INSERT INTO core.organizations (kind, name, country, status) VALUES ('platform', $1, 'BD', 'active') RETURNING id`, [platformName]))!
    const user = (await tx.row(`INSERT INTO core.users (email, name, password_hash) VALUES ($1, $2, $3) RETURNING id`, [admin.email, admin.name, password]))!
    await tx.rows(`INSERT INTO core.memberships (user_id, org_id, role) VALUES ($1, $2, 'admin')`, [user.id, org.id])
  })
}
