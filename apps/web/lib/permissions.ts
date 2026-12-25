export const PERMISSIONS: Record<string, string> = {
  team: 'manage the team', account: 'change the account and payout accounts', catalogue: 'products and sales material', leads: 'leads', deals: 'deals', delivery: 'delivery', support: 'support',
  money: 'see money', pay: 'withdraw and record payments', approve: 'approve share rules', insights: 'results', referrals: 'referrals',
}
export const permissionList = (keys: string[]) => keys.map((k) => PERMISSIONS[k] ?? k).join(', ')
