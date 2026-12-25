import '@fontsource-variable/anek-bangla/standard.css'
import '@fontsource/hind-siliguri/400.css'
import '@fontsource/hind-siliguri/600.css'
import './globals.css'
import type { Metadata } from 'next'
import type { ReactNode } from 'react'
import { PLATFORM } from '@/lib/api.ts'
import { lang } from '@/lib/i18n.ts'

export const metadata: Metadata = { title: PLATFORM, description: 'Software and services for your business, with one team from the first question to support.' }
export default async function Layout({ children }: { children: ReactNode }) { return <html lang={await lang()}><body>{children}</body></html> }
