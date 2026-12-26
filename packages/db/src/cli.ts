import { backup, restore } from './backup.ts'
import { databaseUrls, migrate, recreate } from './index.ts'

const { admin, app } = databaseUrls()
const command = process.argv[2]
if (command === 'backup' || command === 'restore') {
  const file = process.argv[3]
  if (!file) throw new Error(`Usage: cli.ts ${command} <file>`)
  const done = command === 'backup' ? await backup(admin, file) : await restore(admin, file)
  console.log(`${command === 'backup' ? 'Backed up' : 'Restored'} in ${done.seconds.toFixed(1)} seconds`)
  // After a restore, the login used by the application is set up again and newer changes are applied.
  if (command === 'restore') await migrate(admin, app)
} else {
  if (command === 'reset') await recreate(admin)
  else if (command !== 'migrate') throw new Error('Usage: cli.ts migrate | reset | backup <file> | restore <file>')
  const applied = await migrate(admin, app)
  console.log(applied.length ? `Applied ${applied.join(', ')}` : 'Database is up to date')
}
