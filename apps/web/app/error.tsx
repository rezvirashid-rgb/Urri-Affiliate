'use client'
import { Failure } from '@/components/failure.tsx'
export default function Error(props: { error: Error & { digest?: string }; reset: () => void }) { return <main className="inside"><Failure {...props} /></main> }
