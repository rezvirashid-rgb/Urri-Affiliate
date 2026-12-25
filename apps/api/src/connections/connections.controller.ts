import { Controller, Get, HttpCode, Inject, Param, Post } from '@nestjs/common'
import { Audience, Me, Roles } from '../shared/http.ts'
import { type Actor, Db } from '../shared/core.ts'
import { ConnectionsService } from './connections.service.ts'

/** Outside services, for the Super admin only. */
@Audience('platform') @Controller('desk/connections')
export class ConnectionsController {
  constructor(@Inject(ConnectionsService) private connections: ConnectionsService, @Inject(Db) private db: Db) {}
  @Get() @Roles() list() { return this.connections.list() }
  @Post(':id/test') @Roles() @HttpCode(200) async test(@Me() me: Actor, @Param('id') id: string) {
    // A test message goes to the person pressing the button, never to an address typed here.
    const user = await this.db.system((tx) => tx.row(`SELECT email, phone FROM core.users WHERE id = $1`, [me.userId]))
    return this.connections.test(id, user as { email: string; phone: string | null })
  }
}
