// src/app/listings/new/page.tsx
import { Suspense } from 'react'
import NewListingClient from './NewListingClient'

export default function Page() {
  return (
    <Suspense
      fallback={
        <main className="max-w-3xl mx-auto px-6 py-10">
          <p className="text-gray-500">로딩 중...</p>
        </main>
      }
    >
      <NewListingClient />
    </Suspense>
  )
}
