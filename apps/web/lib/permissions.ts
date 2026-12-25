import { PERMISSIONS } from '@app/domain'

export { PERMISSIONS }
export const permissionList = (keys: string[]) => keys.map((k) => PERMISSIONS[k] ?? k).join(', ')
