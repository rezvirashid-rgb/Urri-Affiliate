import { databaseUrls, migrate, recreate } from './index.ts'

const { admin, app } = databaseUrls()
const command = process.argv[2]
if (command === 'reset') await recreate(admin)
else if (command !== 'migrate') throw new Error('Usage: cli.ts migrate | reset')
const applied = await migrate(admin, app)
console.log(applied.length ? `Applied ${applied.join(', ')}` : 'Database is up to date')
