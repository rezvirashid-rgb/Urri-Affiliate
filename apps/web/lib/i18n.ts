import { cookies } from 'next/headers'

/** English is the source. A text without a Bangla entry stays in English. */
const BN: Record<string, string> = {
  Home: 'হোম', Products: 'পণ্য', Campaigns: 'ক্যাম্পেইন', Referrals: 'রেফারেল', Leads: 'লিড', Deals: 'ডিল', Customers: 'গ্রাহক', Earnings: 'আয়', 'Member shares': 'সদস্যদের ভাগ', 'My share': 'আমার ভাগ',
  Promote: 'প্রচার', 'Links and codes': 'লিংক ও কোড', 'Posts and flyers': 'পোস্ট ও ফ্লায়ার', Library: 'লাইব্রেরি', Training: 'প্রশিক্ষণ', Planner: 'পরিকল্পনা', Tasks: 'কাজ', Meetings: 'মিটিং', Messages: 'বার্তা', Reports: 'রিপোর্ট',
  Team: 'দল', People: 'সদস্য', Roles: 'ভূমিকা', History: 'ইতিহাস', Incentives: 'প্রণোদনা', Help: 'সহায়তা', Account: 'অ্যাকাউন্ট', Notifications: 'নোটিফিকেশন', 'Sign out': 'সাইন আউট', More: 'আরও',
  Today: 'আজ', 'To do': 'করণীয়', 'Your money': 'আপনার টাকা', 'Your target this month': 'এ মাসের লক্ষ্য', 'What happened': 'কী ঘটেছে', Statements: 'স্টেটমেন্ট', Profile: 'প্রোফাইল',
}
export const LANG = 'lang'
export const lang = async (): Promise<'en' | 'bn'> => ((await cookies()).get(LANG)?.value === 'bn' ? 'bn' : 'en')
export async function translator(): Promise<(text: string) => string> {
  return (await lang()) === 'bn' ? (text) => BN[text] ?? text : (text) => text
}
