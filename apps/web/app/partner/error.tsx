'use client'
import { Failure } from '@/components/failure.tsx'
/** Inside the signed-in shell, so the menu stays and the person can go elsewhere. */
export default function PageError(props: { error: Error & { digest?: string }; reset: () => void }) { return <Failure {...props} home="/partner" /> }
