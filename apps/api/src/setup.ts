import { createApp } from './app.ts'
import { loadReference } from './reference.ts'
import { Db } from './shared/core.ts'

/** Prepares an empty, migrated database for real use: settings, entities, categories, the draft agreement and the first admin. */
process.env.SWEEP = 'off'
const { ADMIN_NAME: name, ADMIN_EMAIL: email, ADMIN_PASSWORD: password } = process.env
if (!name || !email || !password || password.length < 10) throw new Error('Set ADMIN_NAME, ADMIN_EMAIL and ADMIN_PASSWORD (at least 10 characters)')
const app = await createApp()
try {
  await loadReference(app.get(Db), { name, email: email.trim().toLowerCase(), password }, process.env.PLATFORM_NAME ?? 'Referral Program')
  console.log(`Ready. Sign in as ${email}.`)
} finally { await app.close() }
