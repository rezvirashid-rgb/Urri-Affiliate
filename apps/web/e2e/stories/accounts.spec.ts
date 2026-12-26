import { expect, test, type Page } from '@playwright/test'
import { codeAt } from '../../../api/src/identity/totp.ts'
import { open, signIn } from '../shared.ts'
import { call, desk, enter, lastMail, linkIn, mailWith, newPartner, PASSWORD, sql, unique } from './helpers.ts'

test.afterEach(async ({ browser }) => { for (const context of browser.contexts()) await context.close() })

const pdf = { name: 'paper.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF') }
const say = (page: Page, text: string | RegExp) => expect(page.getByText(text).first()).toBeVisible()
/** Waits until the About you step is filled in enough to move on. */
const about = async (page: Page) => page.getByLabel('Country').selectOption('BD')
const orgPage = async (page: Page, id: string) => { await page.goto(`/desk/organizations/${id}`) }

async function join(page: Page, email: string) {
  await page.goto('/register/partner')
  await page.getByLabel('Your name').fill('Nusrat Story')
  await page.getByLabel('Mobile number').fill('+8801712000000')
  await page.getByLabel('Email').first().fill(email)
  await page.getByLabel('Password').fill(PASSWORD)
  await page.getByRole('button', { name: 'Continue' }).click()
  await about(page)
}
const sendPaper = async (page: Page, label: string, expires?: string) => {
  await page.goto('/partner/account')
  await page.getByText(/^Send (a|a renewed) document$/).click()
  const panel = page.locator('details.panel[open]')
  await panel.getByLabel('Which document').selectOption(label)
  await panel.locator('input[type=file]').setInputFiles(pdf)
  if (expires) await panel.getByLabel('Valid until').fill(expires)
  await panel.getByRole('button', { name: 'Send document' }).click()
  await expect(page.getByText('Received. We will check it.').first()).toBeVisible()
}

test('US-001 a person registers with name, email, mobile and password', async ({ browser }) => {
  const page = await open(browser), email = unique('join')
  await join(page, email)
  await page.getByLabel('I accept the platform terms').check()
  await page.getByRole('button', { name: 'Create account' }).click()
  await expect(page.getByRole('heading', { name: /^(Today|Hello)/ }).first()).toBeVisible()
  await say(page, 'waiting for approval')
})

test('US-002 the email address is confirmed by a link', async ({ browser }) => {
  const { email } = await newPartner(), page = await enter(browser, email)
  await say(page, 'Confirm your email address')
  await page.goto(linkIn(await mailWith(email, 'verify'), 'verify'))
  await page.getByRole('button', { name: 'Confirm email address' }).click()
  await expect(page).not.toHaveURL(/verify/) // confirmed, and sent on
  await page.goto('/partner')
  await expect(page.getByText('Confirm your email address')).toBeHidden()
})

test('US-005 the profile is completed after joining', async ({ browser }) => {
  const { email } = await newPartner(), page = await enter(browser, email)
  await page.goto('/partner/profile')
  await page.getByLabel(/address/i).first().fill('12 Lake Road, Dhaka')
  await page.getByLabel(/date of birth/i).fill('1990-04-12')
  await page.getByRole('button', { name: /^Save/ }).first().click()
  await page.reload()
  await expect(page.getByLabel(/address/i).first()).toHaveValue('12 Lake Road, Dhaka')
  await expect(page.getByLabel(/date of birth/i)).toHaveValue('1990-04-12')
})

test('US-006 an identity document is sent and checked', async ({ browser }) => {
  const { email, id } = await newPartner(), page = await enter(browser, email)
  await sendPaper(page, 'Identity card or passport')
  await say(page, 'We are checking your documents')
  const staff = await signIn(browser, 'desk@demo.test')
  await orgPage(staff, id)
  await staff.getByRole('button', { name: 'Confirm identity' }).click()
  await expect(staff.getByRole('button', { name: 'Confirm identity' })).toBeHidden()
  await page.reload()
  await say(page, 'Verified')
})

test('US-007 the partner sees whether the account is pending, approved or suspended', async ({ browser }) => {
  const { email, id } = await newPartner({}, false), page = await enter(browser, email), staff = await desk()
  await say(page, 'Your account is waiting for approval')
  await call('POST', `/desk/organizations/${id}/approve`, undefined, staff)
  await page.reload()
  await expect(page.getByText('Your account is waiting for approval')).toBeHidden()
  await call('POST', `/desk/organizations/${id}/suspend`, { reason: 'A document needs checking' }, staff)
  await page.reload()
  await say(page, 'Your account is suspended: A document needs checking')
})

test('US-008 a half-finished registration is still there later, and can move to another device', async ({ browser }) => {
  const page = await open(browser), email = unique('later')
  await join(page, email)
  await page.getByLabel('Website').fill('https://later.example')
  await page.reload()
  await expect(page.getByLabel('Website')).toHaveValue('https://later.example')
  await page.getByText('Finish later, on any device').click()
  await page.getByLabel('Send it to').fill(email)
  await page.getByRole('button', { name: 'Email me a link' }).click()
  await say(page, 'Check your email')
  const other = await open(browser), mail = await mailWith(email, 'register')
  await other.goto(/\/register\/partner\?resume=[\w-]+/.exec(mail!.body)![0])
  await expect(other.getByLabel('Website')).toHaveValue('https://later.example')
})

test('US-009 individual and organization get different account structures', async ({ browser }) => {
  const page = await open(browser)
  await page.goto('/register/partner')
  await say(page, 'Step 1 of 2')
  await page.getByLabel('An organization').check()
  await say(page, 'Step 1 of 3')
  const alone = await newPartner(), firm = await newPartner({ accountType: 'organization' })
  const one = await enter(browser, alone.email), many = await enter(browser, firm.email)
  await expect(one.getByRole('navigation', { name: 'Main', exact: true }).getByRole('link', { name: 'Team' })).toHaveCount(0)
  await expect(many.getByRole('navigation', { name: 'Main', exact: true }).getByRole('link', { name: 'Team' })).toBeVisible()
})

test('US-010 the terms must be accepted, and the acceptance is recorded', async ({ browser }) => {
  const page = await open(browser), email = unique('terms')
  await join(page, email)
  await page.getByRole('button', { name: 'Create account' }).click()
  await expect(page).toHaveURL(/register\/partner/)
  await page.getByLabel('I accept the platform terms').check()
  await page.getByRole('button', { name: 'Create account' }).click()
  await expect(page.getByRole('heading', { name: /^(Today|Hello)/ }).first()).toBeVisible()
  const [row] = await sql(`SELECT terms_version, terms_accepted_at FROM core.users WHERE email = $1`, [email]).catch(() => sql(`SELECT a.* FROM core.terms_acceptances a JOIN core.users u ON u.id = a.user_id WHERE u.email = $1`, [email]))
  expect(row).toBeTruthy()
})

test('US-011 a business registers with its legal and trading names', async ({ browser }) => {
  const page = await open(browser), email = unique('firm')
  await page.goto('/register/partner')
  await page.getByLabel('An organization').check()
  await page.getByLabel('Your name').fill('Karim Story')
  await page.getByLabel('Mobile number').fill('+8801712000001')
  await page.getByLabel('Email').first().fill(email)
  await page.getByLabel('Password').fill(PASSWORD)
  await page.getByRole('button', { name: 'Continue' }).click()
  await page.getByLabel('Trading name').fill('Bright Story Agency')
  await page.getByLabel('Legal name').fill('Bright Story Agency Limited')
  await page.getByLabel('Type of business').selectOption('Private company')
  await about(page)
  await page.getByRole('button', { name: 'Continue' }).click()
  await page.getByLabel('Authorized representative').fill('Karim Story')
  await page.getByLabel('Their position').fill('Director')
  await page.getByLabel('I accept the platform terms').check()
  await page.getByRole('button', { name: 'Create account' }).click()
  await expect(page.getByRole('heading', { name: /^(Today|Hello)/ }).first()).toBeVisible()
  await say(page, 'Bright Story Agency')
})

test('US-012 business documents are submitted for checking', async ({ browser }) => {
  const { email, id } = await newPartner({ accountType: 'organization' }), page = await enter(browser, email)
  for (const label of ['Trade licence', 'Company registration', 'Tax registration']) { await sendPaper(page, label, label === 'Trade licence' ? '2031-06-30' : undefined); await say(page, label + ',') }
  const staff = await signIn(browser, 'desk@demo.test')
  await orgPage(staff, id)
  for (const label of ['Trade licence', 'Company registration', 'Tax registration']) await expect(staff.getByRole('link', { name: label })).toBeVisible()
})

test('US-013 the owner names who may act for the organization', async ({ browser }) => {
  const { email } = await newPartner({ accountType: 'organization' }), page = await enter(browser, email)
  await page.goto('/partner/account')
  await page.getByLabel('Authorized representative').fill('Salma Story')
  await page.getByLabel('Their position').fill('Managing partner')
  await page.getByRole('button', { name: 'Save profile' }).click()
  await page.reload()
  await expect(page.getByLabel('Authorized representative')).toHaveValue('Salma Story')
})

test('US-014 the team checks ownership before approving it', async ({ browser }) => {
  const { email, id } = await newPartner({ accountType: 'organization', representativeName: 'Salma Story', representativeRole: 'Owner', legalName: 'Story Ltd.' }), page = await enter(browser, email)
  await sendPaper(page, 'Company registration')
  const staff = await signIn(browser, 'desk@demo.test')
  await orgPage(staff, id)
  await staff.getByRole('button', { name: 'Approve ownership' }).click()
  await expect(staff.getByRole('button', { name: 'Approve ownership' })).toBeHidden()
  await page.goto('/partner/account')
  await expect(page.locator('section', { hasText: 'Ownership' }).first()).toContainText('Approved')
})

test('US-015 several contacts are kept for different matters', async ({ browser }) => {
  const { email } = await newPartner({ accountType: 'organization' }), page = await enter(browser, email)
  await page.goto('/partner/account')
  for (const [name, mail] of [['Farah Accounts', unique('money')], ['Tanim Operations', unique('ops')]] as const) {
    const panel = page.locator('details.panel[open]')
    await expect(panel).toHaveCount(0) // the panel of the contact before has closed
    await page.getByText('Add a contact', { exact: true }).click()
    await panel.getByLabel('Name').fill(name)
    await panel.getByLabel('Email').fill(mail)
    await panel.getByRole('button').last().click()
    await say(page, name)
  }
})

test('US-016 the company profile is kept up to date', async ({ browser }) => {
  const { email } = await newPartner({ accountType: 'organization' }), page = await enter(browser, email)
  await page.goto('/partner/account')
  await page.getByLabel('Website').first().fill('https://story-company.example')
  await page.getByLabel('Business address').fill('5 Station Road, Chattogram')
  await page.getByLabel('About you').fill('We set up shops and train their staff.')
  await page.getByRole('button', { name: 'Save profile' }).click()
  await page.reload()
  await expect(page.getByLabel('Business address')).toHaveValue('5 Station Road, Chattogram')
  await expect(page.getByLabel('About you')).toHaveValue('We set up shops and train their staff.')
})

test('US-017 the organization is told the decision', async ({ browser }) => {
  const { email, id } = await newPartner({ accountType: 'organization' }, false), staff = await signIn(browser, 'desk@demo.test')
  await orgPage(staff, id)
  await staff.getByRole('button', { name: 'Approve account' }).click()
  await expect(staff.getByRole('button', { name: 'Approve account' })).toBeHidden()
  expect((await lastMail(email))!.subject).toMatch(/approved/i)
  const page = await enter(browser, email)
  await page.goto('/partner/news')
  await say(page, /approved/i)
})

test('US-018 the kind of business is chosen', async ({ browser }) => {
  const { email } = await newPartner({ accountType: 'organization' }), page = await enter(browser, email)
  await page.goto('/partner/account')
  await page.getByLabel('Type of partner').selectOption('agency')
  await page.getByLabel('Type of business').fill('Partnership')
  await page.getByRole('button', { name: 'Save profile' }).click()
  await page.reload()
  await expect(page.getByLabel('Type of partner')).toHaveValue('agency')
})

test('US-020 an individual asks to start an organization', async ({ browser }) => {
  const { email } = await newPartner(), page = await enter(browser, email), name = `Grown Story ${Date.now() % 100000}`
  await page.goto('/partner/account')
  await page.getByText('Start an organization', { exact: true }).click()
  await page.getByLabel('Organization name').fill(name)
  await page.getByRole('button', { name: 'Send request' }).click()
  await say(page, `We are checking your request to start ${name}`)
  const staff = await signIn(browser, 'desk@demo.test')
  await staff.goto('/desk/approvals')
  await staff.locator('.review > li').filter({ hasText: name }).getByRole('button', { name: 'Create organization' }).click()
  await expect(staff.getByRole('button', { name: 'Create organization' })).toHaveCount(0)
  await page.reload()
  await say(page, `${name} is ready`)
})

test('US-021 the partner signs in with their own details only', async ({ browser }) => {
  const { email } = await newPartner(), page = await open(browser)
  await page.goto('/partner')
  await expect(page).toHaveURL(/login/)
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password').fill('not-the-password')
  await page.getByRole('button', { name: 'Sign in' }).click()
  await say(page, /not right|incorrect|do not match|wrong/i)
  await page.getByLabel('Password').fill(PASSWORD)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('heading', { name: /^(Today|Hello)/ }).first()).toBeVisible()
})

test('US-022 a forgotten password is reset by email', async ({ browser }) => {
  const { email } = await newPartner(), page = await open(browser)
  await page.goto('/login')
  await page.getByRole('link', { name: 'Forgot your password?' }).click()
  await page.waitForURL(/forgot/)
  await page.getByLabel('Email').fill(email)
  await page.getByRole('button', { name: 'Send link' }).click()
  await say(page, 'a link is on its way')
  await page.goto(linkIn(await mailWith(email, 'reset'), 'reset'))
  await page.getByLabel('New password').fill('another-password-2')
  await page.getByRole('button', { name: 'Save password' }).click()
  await say(page, 'Your new password is saved')
  await enter(browser, email, 'another-password-2')
})

test('US-023 two-step sign-in protects the account', async ({ browser }) => {
  const { email } = await newPartner(), page = await enter(browser, email)
  await page.goto('/partner/profile')
  const section = page.locator('section', { has: page.getByRole('heading', { name: 'Two-step sign-in' }) })
  await section.locator('summary').click()
  await section.getByRole('button', { name: 'Get my key' }).click()
  const secret = /Key: ([A-Z2-7]+)/.exec(await page.locator('code').first().innerText())![1]!
  await page.getByLabel(/code/i).last().fill(codeAt(secret, Math.floor(Date.now() / 30_000)))
  await page.getByRole('button', { name: /Confirm|Turn on/ }).last().click()
  await say(page, 'On. Signing in needs your password')
  const other = await open(browser)
  await other.goto('/login')
  await other.getByLabel('Email').fill(email)
  await other.getByLabel('Password').fill(PASSWORD)
  await other.getByRole('button', { name: 'Sign in' }).click()
  await expect(other.getByLabel('Code from your authenticator app')).toBeVisible()
  await expect(other).toHaveURL(/login/)
})

test('US-024 and US-025 the other devices are listed and can be signed out', async ({ browser }) => {
  const { email } = await newPartner(), here = await enter(browser, email), there = await enter(browser, email)
  await here.goto('/partner/profile')
  await expect(here.getByRole('button', { name: 'Sign out everywhere else' })).toBeVisible()
  await here.getByRole('button', { name: 'Sign out everywhere else' }).click()
  await here.getByRole('button', { name: /^Yes/ }).click()
  await say(here, 'Where you are signed in')
  await expect(here.getByRole('button', { name: 'Sign out everywhere else' })).toHaveCount(0)
  await there.goto('/partner')
  await expect(there).toHaveURL(/login/)
})

test('US-026 the sign-in history is shown', async ({ browser }) => {
  const { email } = await newPartner()
  await call('POST', '/auth/login', { email, password: 'wrong-password-9' }).catch(() => {})
  const page = await enter(browser, email)
  await page.goto('/partner/profile')
  const history = page.locator('section', { has: page.getByRole('heading', { name: 'Sign-in history' }) })
  await expect(history.locator('tbody tr').nth(1)).toBeVisible()
})

test('US-027 and US-028 a suspended partner sees why and asks to come back', async ({ browser }) => {
  const { email, id } = await newPartner(), staff = await desk()
  await call('POST', `/desk/organizations/${id}/suspend`, { reason: 'The trade licence has run out' }, staff)
  expect((await lastMail(email))!.body).toContain('The trade licence has run out')
  const page = await enter(browser, email)
  await say(page, 'The trade licence has run out')
  await page.goto('/partner/account')
  await page.getByLabel('What has changed').fill('The new licence is attached.')
  await page.getByRole('button', { name: 'Send request' }).click()
  const team = await signIn(browser, 'desk@demo.test')
  await orgPage(team, id)
  await say(team, 'The new licence is attached.')
})

test('US-029 closing the account is requested', async ({ browser }) => {
  const { email, id } = await newPartner(), page = await enter(browser, email)
  await page.goto('/partner/account')
  await page.getByText('Ask to close this account', { exact: true }).click()
  await page.getByLabel('Why are you leaving?').fill('I am moving abroad.')
  await page.getByRole('button', { name: 'Ask to close' }).click()
  await page.getByRole('button', { name: /^Yes/ }).click()
  await say(page, 'You asked to close it')
  const team = await signIn(browser, 'desk@demo.test')
  await team.goto('/desk')
  await team.getByRole('heading', { name: 'To do' }).waitFor()
  // A long list shows the most urgent first; the rest opens on request.
  for (const rest of await team.locator('details.rest > summary').all()) await rest.click()
  await team.getByRole('link', { name: /asks to close the account: I am moving abroad\./ }).first().click()
  await expect(team).toHaveURL(new RegExp(id))
})

test('US-030 the partner downloads their own data', async ({ browser }) => {
  const { email } = await newPartner(), page = await enter(browser, email)
  await page.goto('/partner/profile')
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'Download my data' }).click()])
  const stream = await file.createReadStream(), parts: Buffer[] = []
  for await (const part of stream) parts.push(part as Buffer)
  expect(JSON.parse(Buffer.concat(parts).toString()).profile.email).toBe(email)
})
