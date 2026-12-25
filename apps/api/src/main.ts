import { createApp } from './app.ts'
import { Db } from './shared/core.ts'

const port = Number(process.env.PORT ?? 4000)
const app = await createApp()
// One setting names the platform: pages read it directly, and emails read the name kept here.
if (process.env.PLATFORM_NAME) await app.get(Db).system((tx) => tx.rows(`UPDATE core.organizations SET name = $1 WHERE kind = 'platform' AND name <> $1`, [process.env.PLATFORM_NAME]))
await app.listen(port)
console.log(`API ready on port ${port}`)
